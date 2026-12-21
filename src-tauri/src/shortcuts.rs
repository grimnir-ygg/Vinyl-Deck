use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};

use crate::state;

pub const MEDIA_EVENT: &str = "media://action";

/// Media keys are global shortcuts so they work while the window is hidden in
/// the tray. Failure (another app already owns the key) is logged and reported
/// once to the frontend via `take_shortcut_error`.
pub fn register(app: &AppHandle) {
    let bindings = [
        (Code::MediaPlayPause, "play-pause"),
        (Code::MediaTrackNext, "next"),
        (Code::MediaTrackPrevious, "prev"),
    ];
    let mut failures = Vec::new();

    for (code, action) in bindings {
        let shortcut = Shortcut::new(None, code);
        let result = app
            .global_shortcut()
            .on_shortcut(shortcut, move |app, _shortcut, event| {
                if matches!(event.state, ShortcutState::Pressed) {
                    let _ = app.emit(MEDIA_EVENT, action);
                }
            });
        if let Err(error) = result {
            let entry = format!("{code:?}: {error}");
            eprintln!("Vinyl Deck: не удалось зарегистрировать медиа-клавишу {entry}");
            failures.push(entry);
        }
    }

    if !failures.is_empty() {
        state::set_shortcut_error(
            app,
            "Не удалось зарегистрировать медиа-клавиши. Управляйте воспроизведением из окна."
                .to_string(),
        );
    }
}
