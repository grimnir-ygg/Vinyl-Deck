use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::menu::{CheckMenuItem, MenuItem};
use tauri::{AppHandle, Manager, Wry};

pub const PLAYER_HIFI: &str = "hifi";
pub const PLAYER_DJ: &str = "dj";
pub const PLAYER_SOVIET: &str = "soviet";

pub const FPS_30: u32 = 30;
pub const FPS_60: u32 = 60;
pub const FPS_120: u32 = 120;

pub fn normalize_player(player: &str) -> &'static str {
    match player {
        PLAYER_DJ => PLAYER_DJ,
        PLAYER_SOVIET => PLAYER_SOVIET,
        _ => PLAYER_HIFI,
    }
}

pub fn normalize_fps_cap(fps_cap: u32) -> u32 {
    match fps_cap {
        FPS_30 => FPS_30,
        FPS_120 => FPS_120,
        _ => FPS_60,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NativeSnapshot {
    pub player: &'static str,
    pub fps_cap: u32,
    pub playing: bool,
}

impl Default for NativeSnapshot {
    fn default() -> Self {
        Self {
            player: PLAYER_HIFI,
            fps_cap: FPS_60,
            playing: false,
        }
    }
}

/// Native menu items are created during `setup` and kept here so that the
/// frontend can synchronize radio checks and the tray label via a command.
#[derive(Default)]
pub struct MenuHandles {
    pub players: Vec<(&'static str, CheckMenuItem<Wry>)>,
    pub fps_caps: Vec<(u32, CheckMenuItem<Wry>)>,
}

#[derive(Default)]
pub struct NativeState {
    pub exit_requested: AtomicBool,
    launch_files: Mutex<Vec<String>>,
    shortcut_error: Mutex<Option<String>>,
    player_items: Mutex<Vec<(&'static str, CheckMenuItem<Wry>)>>,
    fps_items: Mutex<Vec<(u32, CheckMenuItem<Wry>)>>,
    tray_play_pause: Mutex<Option<MenuItem<Wry>>>,
    snapshot: Mutex<NativeSnapshot>,
}

pub fn set_launch_files(app: &AppHandle, files: Vec<String>) {
    if let Ok(mut guard) = app.state::<NativeState>().launch_files.lock() {
        *guard = files;
    }
}

pub fn drain_launch_files(state: &NativeState) -> Vec<String> {
    state
        .launch_files
        .lock()
        .map(|mut guard| std::mem::take(&mut *guard))
        .unwrap_or_default()
}

pub fn set_shortcut_error(app: &AppHandle, message: String) {
    if let Ok(mut guard) = app.state::<NativeState>().shortcut_error.lock() {
        *guard = Some(message);
    }
}

pub fn take_shortcut_error(state: &NativeState) -> Option<String> {
    state
        .shortcut_error
        .lock()
        .ok()
        .and_then(|mut guard| guard.take())
}

pub fn set_menu_handles(app: &AppHandle, handles: MenuHandles) {
    let state = app.state::<NativeState>();
    if let Ok(mut items) = state.player_items.lock() {
        *items = handles.players;
    }
    if let Ok(mut items) = state.fps_items.lock() {
        *items = handles.fps_caps;
    };
}

pub fn set_tray_play_pause(app: &AppHandle, item: MenuItem<Wry>) {
    if let Ok(mut guard) = app.state::<NativeState>().tray_play_pause.lock() {
        *guard = Some(item);
    }
}

pub fn snapshot(app: &AppHandle) -> NativeSnapshot {
    app.state::<NativeState>()
        .snapshot
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

/// Applies the frontend state to native UI: menu radio items, tray label and
/// tooltip. Unknown values fall back to the same defaults as the frontend.
pub fn apply_native_state(app: &AppHandle, player: &str, fps_cap: u32, playing: bool) {
    let active_player = normalize_player(player);
    let active_fps_cap = normalize_fps_cap(fps_cap);
    let state = app.state::<NativeState>();

    if let Ok(items) = state.player_items.lock() {
        for (id, item) in items.iter() {
            let _ = item.set_checked(*id == active_player);
        }
    }
    if let Ok(items) = state.fps_items.lock() {
        for (cap, item) in items.iter() {
            let _ = item.set_checked(*cap == active_fps_cap);
        }
    }
    if let Ok(item) = state.tray_play_pause.lock() {
        if let Some(item) = item.as_ref() {
            let label = if playing {
                "Пауза"
            } else {
                "Воспроизведение"
            };
            let _ = item.set_text(label);
        }
    }
    if let Some(tray) = app.tray_by_id(crate::tray::TRAY_ID) {
        let tooltip = if playing {
            "Vinyl Deck — воспроизведение"
        } else {
            "Vinyl Deck"
        };
        let _ = tray.set_tooltip(Some(tooltip));
    }
    if let Ok(mut snapshot) = state.snapshot.lock() {
        *snapshot = NativeSnapshot {
            player: active_player,
            fps_cap: active_fps_cap,
            playing,
        };
    };
}

pub fn request_exit(app: &AppHandle) {
    app.state::<NativeState>()
        .exit_requested
        .store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::{normalize_fps_cap, normalize_player, NativeSnapshot};

    #[test]
    fn normalizes_player_ids_with_hifi_fallback() {
        assert_eq!(normalize_player("hifi"), "hifi");
        assert_eq!(normalize_player("dj"), "dj");
        assert_eq!(normalize_player("soviet"), "soviet");
        assert_eq!(normalize_player("hologram"), "hifi");
        assert_eq!(normalize_player(""), "hifi");
    }

    #[test]
    fn normalizes_fps_caps_with_sixty_fallback() {
        assert_eq!(normalize_fps_cap(30), 30);
        assert_eq!(normalize_fps_cap(60), 60);
        assert_eq!(normalize_fps_cap(120), 120);
        assert_eq!(normalize_fps_cap(144), 60);
        assert_eq!(normalize_fps_cap(0), 60);
    }

    #[test]
    fn default_native_snapshot_matches_frontend_defaults() {
        let snapshot = NativeSnapshot::default();
        assert_eq!(snapshot.player, "hifi");
        assert_eq!(snapshot.fps_cap, 60);
        assert!(!snapshot.playing);
    }
}
