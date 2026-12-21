use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_plugin_fs::FsExt;
use walkdir::WalkDir;

use crate::state::{self, NativeState};

const AUDIO_EXTENSIONS: [&str; 4] = ["mp3", "wav", "ogg", "flac"];

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct ImportResult {
    pub accepted: Vec<String>,
    pub rejected: Vec<String>,
    pub missing: Vec<String>,
}

pub fn is_audio_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            let lower = extension.to_ascii_lowercase();
            AUDIO_EXTENSIONS.contains(&lower.as_str())
        })
}

/// Only paths that a user explicitly passed through the dialog, drag-drop or
/// file association are accepted. The runtime fs scope is granted per accepted
/// file in `import_audio_paths`, never for whole drives.
fn absolutize(path: &Path) -> PathBuf {
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(path))
            .unwrap_or_else(|_| path.to_path_buf())
    }
}

fn dedupe_key(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn push_unique(
    target: &mut Vec<String>,
    seen: &mut HashSet<PathBuf>,
    key_path: &Path,
    display_path: &Path,
) {
    if seen.insert(dedupe_key(key_path)) {
        target.push(display_path.to_string_lossy().into_owned());
    }
}

fn push_if_readable(
    path: &Path,
    result: &mut ImportResult,
    accepted: &mut HashSet<PathBuf>,
    missing: &mut HashSet<PathBuf>,
) {
    match fs::File::open(path) {
        Ok(_) => push_unique(&mut result.accepted, accepted, path, path),
        Err(_) => push_unique(&mut result.missing, missing, path, path),
    }
}

fn scan_directory(
    directory: &Path,
    result: &mut ImportResult,
    accepted: &mut HashSet<PathBuf>,
    missing: &mut HashSet<PathBuf>,
) {
    let entries = WalkDir::new(directory)
        .follow_links(false)
        .sort_by_file_name();
    for entry in entries {
        match entry {
            Ok(entry) => {
                if !entry.file_type().is_file() || !is_audio_path(entry.path()) {
                    continue;
                }
                push_if_readable(entry.path(), result, accepted, missing);
            }
            Err(error) => {
                if let Some(path) = error.path() {
                    push_unique(&mut result.missing, missing, path, path);
                }
            }
        }
    }
}

/// Expands folders recursively, filters by audio extension and checks that the
/// file can actually be opened before it is handed to the webview.
pub fn scan_audio_paths(paths: &[PathBuf]) -> ImportResult {
    let mut result = ImportResult::default();
    let mut accepted = HashSet::new();
    let mut rejected = HashSet::new();
    let mut missing = HashSet::new();

    for raw in paths {
        let path = absolutize(raw);
        let metadata = match fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(_) => {
                push_unique(&mut result.missing, &mut missing, &path, &path);
                continue;
            }
        };

        if metadata.is_dir() {
            scan_directory(&path, &mut result, &mut accepted, &mut missing);
        } else if !metadata.is_file() {
            push_unique(&mut result.missing, &mut missing, &path, &path);
        } else if is_audio_path(&path) {
            push_if_readable(&path, &mut result, &mut accepted, &mut missing);
        } else {
            push_unique(&mut result.rejected, &mut rejected, &path, &path);
        }
    }

    result
}

/// Launch arguments are raw argv (including the executable path). Flags,
/// non-audio files and missing paths are ignored; folders are kept and expanded
/// later by `import_audio_paths`.
pub fn parse_launch_files(args: &[String]) -> Vec<String> {
    let mut files = Vec::new();
    let mut seen = HashSet::new();

    for arg in args {
        if arg.is_empty() || arg.starts_with('-') {
            continue;
        }
        let path = absolutize(Path::new(arg));
        let metadata = match fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        let is_launchable = metadata.is_dir() || (metadata.is_file() && is_audio_path(&path));
        if !is_launchable {
            continue;
        }
        push_unique(&mut files, &mut seen, &path, &path);
    }

    files
}

#[tauri::command]
pub fn import_audio_paths(app: AppHandle, paths: Vec<String>) -> ImportResult {
    let requested: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let mut result = scan_audio_paths(&requested);

    let scope = app.fs_scope();
    let mut granted = Vec::with_capacity(result.accepted.len());
    for path in std::mem::take(&mut result.accepted) {
        match scope.allow_file(&path) {
            Ok(()) => granted.push(path),
            Err(_) => result.missing.push(path),
        }
    }
    result.accepted = granted;
    result
}

#[tauri::command]
pub fn take_launch_files(native: State<'_, NativeState>) -> Vec<String> {
    state::drain_launch_files(native.inner())
}

#[tauri::command]
pub fn sync_native_state(app: AppHandle, player: String, fps_cap: u32, playing: bool) {
    state::apply_native_state(&app, &player, fps_cap, playing);
}

#[tauri::command]
pub fn take_shortcut_error(native: State<'_, NativeState>) -> Option<String> {
    state::take_shortcut_error(native.inner())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::{is_audio_path, parse_launch_files, scan_audio_paths};

    struct TempWorkspace {
        root: PathBuf,
    }

    impl TempWorkspace {
        fn new(label: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or(0);
            let root = std::env::temp_dir()
                .join(format!("vinyl-deck-{label}-{}-{nanos}", std::process::id()));
            fs::create_dir_all(&root).expect("create temp workspace");
            Self { root }
        }

        fn file(&self, relative: &str) -> PathBuf {
            let path = self.root.join(relative);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).expect("create temp parent");
            }
            fs::write(&path, b"fixture").expect("write temp file");
            path
        }

        fn dir(&self, relative: &str) -> PathBuf {
            let path = self.root.join(relative);
            fs::create_dir_all(&path).expect("create temp directory");
            path
        }
    }

    impl Drop for TempWorkspace {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn as_string(path: &std::path::Path) -> String {
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn recognizes_supported_audio_extensions_case_insensitively() {
        assert!(is_audio_path(std::path::Path::new("song.mp3")));
        assert!(is_audio_path(std::path::Path::new("C:\\Music\\SONG.FLAC")));
        assert!(is_audio_path(std::path::Path::new("loop.ogg")));
        assert!(is_audio_path(std::path::Path::new("sample.Wav")));

        assert!(!is_audio_path(std::path::Path::new("cover.jpg")));
        assert!(!is_audio_path(std::path::Path::new("archive.mp3.zip")));
        assert!(!is_audio_path(std::path::Path::new("mp3")));
        assert!(!is_audio_path(std::path::Path::new("track.")));
    }

    #[test]
    fn scan_expands_folders_recursively_and_filters_files() {
        let workspace = TempWorkspace::new("scan");
        let direct = workspace.file("direct.WAV");
        let _nested_flac = workspace.file("Album/Disc 1/nested.flac");
        let _nested_mp3 = workspace.file("Album/nested.mp3");
        let _notes = workspace.file("Album/notes.txt");
        let cover = workspace.file("cover.jpg");
        let empty = workspace.dir("Empty");
        let missing = workspace.root.join("missing.ogg");
        let nested_flac = workspace
            .root
            .join("Album")
            .join("Disc 1")
            .join("nested.flac");
        let nested_mp3 = workspace.root.join("Album").join("nested.mp3");

        let result = scan_audio_paths(&[
            direct.clone(),
            workspace.root.join("Album"),
            cover.clone(),
            empty,
            missing.clone(),
        ]);

        let mut accepted = result.accepted.clone();
        accepted.sort();
        let mut expected = vec![
            as_string(&direct),
            as_string(&nested_flac),
            as_string(&nested_mp3),
        ];
        expected.sort();
        assert_eq!(accepted, expected);

        assert_eq!(result.rejected, vec![as_string(&cover)]);
        assert_eq!(result.missing, vec![as_string(&missing)]);
    }

    #[test]
    fn scan_skips_empty_folders_and_non_audio_files_inside_them() {
        let workspace = TempWorkspace::new("empty");
        let empty = workspace.dir("Nothing here");
        let _readme = workspace.file("Documents/readme.md");
        let documents = workspace.root.join("Documents");

        let result = scan_audio_paths(&[empty, documents]);

        assert!(result.accepted.is_empty());
        assert!(result.rejected.is_empty());
        assert!(result.missing.is_empty());
    }

    #[test]
    fn scan_ignores_directories_that_only_look_like_audio_files() {
        let workspace = TempWorkspace::new("trap");
        let trap = workspace.dir("Album/trap.mp3");

        let result = scan_audio_paths(&[trap, workspace.root.join("Album")]);

        assert!(result.accepted.is_empty());
        assert!(result.rejected.is_empty());
        assert!(result.missing.is_empty());
    }

    #[test]
    fn scan_deduplicates_files_coming_from_folders_and_direct_paths() {
        let workspace = TempWorkspace::new("dupes");
        let direct = workspace.file("single.mp3");
        let nested = workspace.file("Album/nested.flac");
        let album = workspace.root.join("Album");

        let result = scan_audio_paths(&[
            album.clone(),
            nested.clone(),
            album,
            direct.clone(),
            nested,
            direct,
        ]);

        assert_eq!(result.accepted.len(), 2);
        assert_eq!(
            result
                .accepted
                .iter()
                .filter(|path| path.ends_with("nested.flac"))
                .count(),
            1
        );
        assert_eq!(
            result
                .accepted
                .iter()
                .filter(|path| path.ends_with("single.mp3"))
                .count(),
            1
        );
    }

    #[test]
    fn scan_reports_missing_and_unreadable_paths_without_panicking() {
        let workspace = TempWorkspace::new("missing");
        let missing = workspace.root.join("gone.flac");
        let mut invalid = workspace.root.join("invalid").into_os_string();
        invalid.push(".mp3\0broken");
        let invalid = PathBuf::from(invalid);

        let result = scan_audio_paths(&[missing.clone(), invalid, missing.clone()]);

        assert!(result.accepted.is_empty());
        assert!(result.rejected.is_empty());
        assert_eq!(result.missing.len(), 2);
        assert_eq!(result.missing[0], as_string(&missing));
    }

    #[test]
    fn parse_launch_files_keeps_existing_audio_files_and_folders() {
        let workspace = TempWorkspace::new("launch");
        let audio = workspace.file("song.ogg");
        let folder = workspace.dir("Album");
        let _nested = workspace.file("Album/track.wav");
        let text = workspace.file("readme.txt");
        let missing = workspace.root.join("gone.mp3");

        let args = vec![
            String::from("C:\\Program Files\\Vinyl Deck\\vinyl-deck.exe"),
            String::from("--hidden"),
            as_string(&audio),
            as_string(&text),
            as_string(&missing),
            as_string(&folder),
            as_string(&audio),
        ];

        let parsed = parse_launch_files(&args);

        assert_eq!(parsed, vec![as_string(&audio), as_string(&folder)]);
    }

    #[test]
    fn parse_launch_files_ignores_flags_and_missing_arguments() {
        let workspace = TempWorkspace::new("flags");
        let text = workspace.file("notes.txt");
        let args = vec![
            String::from("vinyl-deck.exe"),
            String::from("--profile"),
            String::new(),
            as_string(&text),
            as_string(&workspace.root.join("absent")),
        ];

        assert!(parse_launch_files(&args).is_empty());
    }
}
