use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::state;

pub const TRAY_ID: &str = "vinyl-deck-tray";
pub const TRAY_EVENT: &str = "tray://action";

const ACTION_PLAY_PAUSE: &str = "tray:play-pause";
const ACTION_NEXT: &str = "tray:next";
const ACTION_PREV: &str = "tray:prev";
const ACTION_TOGGLE_WINDOW: &str = "tray:toggle-window";
const ACTION_QUIT: &str = "tray:quit";

fn payload_for(id: &str) -> Option<&'static str> {
    match id {
        ACTION_PLAY_PAUSE => Some("play-pause"),
        ACTION_NEXT => Some("next"),
        ACTION_PREV => Some("prev"),
        ACTION_TOGGLE_WINDOW => Some("toggle-window"),
        ACTION_QUIT => Some("quit"),
        _ => None,
    }
}

pub fn show_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn toggle_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    if visible {
        let _ = window.hide();
    } else {
        show_main_window(app);
    }
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let play_pause = MenuItem::with_id(
        app,
        ACTION_PLAY_PAUSE,
        "Воспроизведение",
        true,
        None::<&str>,
    )?;
    let next = MenuItem::with_id(app, ACTION_NEXT, "Следующий трек", true, None::<&str>)?;
    let prev = MenuItem::with_id(app, ACTION_PREV, "Предыдущий трек", true, None::<&str>)?;
    let toggle = MenuItem::with_id(
        app,
        ACTION_TOGGLE_WINDOW,
        "Показать / скрыть окно",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, ACTION_QUIT, "Выход", true, None::<&str>)?;

    let menu = MenuBuilder::new(app)
        .item(&play_pause)
        .item(&next)
        .item(&prev)
        .separator()
        .item(&toggle)
        .item(&quit)
        .build()?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Vinyl Deck")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| handle_menu_event(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let _tray = builder.build(app)?;
    state::set_tray_play_pause(app, play_pause);
    Ok(())
}

/// Window toggling and quitting are handled natively so the tray keeps working
/// even if the webview is busy; the event is still mirrored for the frontend.
pub fn handle_menu_event(app: &AppHandle, id: &str) {
    let Some(action) = payload_for(id) else {
        return;
    };
    let _ = app.emit(TRAY_EVENT, action);
    match id {
        ACTION_TOGGLE_WINDOW => toggle_main_window(app),
        ACTION_QUIT => state::request_exit(app),
        _ => {}
    }
}
