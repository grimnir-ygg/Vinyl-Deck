use tauri::menu::{CheckMenuItem, Menu, MenuBuilder, MenuItem, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Wry};

use crate::state::{
    self, MenuHandles, FPS_120, FPS_30, FPS_60, PLAYER_DJ, PLAYER_HIFI, PLAYER_SOVIET,
};

pub const MENU_EVENT: &str = "menu://action";

pub const ACTION_OPEN_FILES: &str = "open-files";
pub const ACTION_OPEN_FOLDER: &str = "open-folder";
pub const ACTION_QUIT: &str = "quit";
pub const ACTION_ABOUT: &str = "about";

const ACTION_PLAYER_HIFI: &str = "player:hifi";
const ACTION_PLAYER_DJ: &str = "player:dj";
const ACTION_PLAYER_SOVIET: &str = "player:soviet";
const ACTION_FPS_30: &str = "fps:30";
const ACTION_FPS_60: &str = "fps:60";
const ACTION_FPS_120: &str = "fps:120";

pub fn build_menu(app: &AppHandle) -> tauri::Result<(Menu<Wry>, MenuHandles)> {
    let open_files = MenuItem::with_id(
        app,
        ACTION_OPEN_FILES,
        "Открыть файлы…",
        true,
        Some("CmdOrCtrl+O"),
    )?;
    let open_folder = MenuItem::with_id(
        app,
        ACTION_OPEN_FOLDER,
        "Открыть папку…",
        true,
        Some("CmdOrCtrl+Shift+O"),
    )?;
    let quit = MenuItem::with_id(app, ACTION_QUIT, "Выход", true, Some("CmdOrCtrl+Q"))?;
    let file_menu = SubmenuBuilder::new(app, "Файл")
        .item(&open_files)
        .item(&open_folder)
        .separator()
        .item(&quit)
        .build()?;

    let hifi = CheckMenuItem::with_id(app, ACTION_PLAYER_HIFI, "Hi-Fi", true, true, None::<&str>)?;
    let dj = CheckMenuItem::with_id(app, ACTION_PLAYER_DJ, "DJ", true, false, None::<&str>)?;
    let soviet = CheckMenuItem::with_id(
        app,
        ACTION_PLAYER_SOVIET,
        "Советский",
        true,
        false,
        None::<&str>,
    )?;
    let player_menu = SubmenuBuilder::new(app, "Проигрыватель")
        .item(&hifi)
        .item(&dj)
        .item(&soviet)
        .build()?;

    let fps_30 =
        CheckMenuItem::with_id(app, ACTION_FPS_30, "30 кадров/с", true, false, None::<&str>)?;
    let fps_60 =
        CheckMenuItem::with_id(app, ACTION_FPS_60, "60 кадров/с", true, true, None::<&str>)?;
    let fps_120 = CheckMenuItem::with_id(
        app,
        ACTION_FPS_120,
        "120 кадров/с",
        true,
        false,
        None::<&str>,
    )?;
    let fps_menu = SubmenuBuilder::new(app, "Частота кадров")
        .item(&fps_30)
        .item(&fps_60)
        .item(&fps_120)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, "Вид")
        .item(&player_menu)
        .item(&fps_menu)
        .build()?;

    let about = MenuItem::with_id(
        app,
        ACTION_ABOUT,
        "О программе Vinyl Deck",
        true,
        None::<&str>,
    )?;
    let help_menu = SubmenuBuilder::new(app, "Помощь").item(&about).build()?;

    let menu = MenuBuilder::new(app)
        .item(&file_menu)
        .item(&view_menu)
        .item(&help_menu)
        .build()?;

    let handles = MenuHandles {
        players: vec![
            (PLAYER_HIFI, hifi),
            (PLAYER_DJ, dj),
            (PLAYER_SOVIET, soviet),
        ],
        fps_caps: vec![(FPS_30, fps_30), (FPS_60, fps_60), (FPS_120, fps_120)],
    };

    Ok((menu, handles))
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let (menu, handles) = build_menu(app)?;
    let _ = app.set_menu(menu)?;
    state::set_menu_handles(app, handles);
    Ok(())
}

/// Menu radio items are reflected immediately in the native menu, then the
/// action is forwarded to the frontend which owns the actual state.
pub fn handle_event(app: &AppHandle, id: &str) {
    if let Some(player) = id.strip_prefix("player:") {
        let current = state::snapshot(app);
        state::apply_native_state(app, player, current.fps_cap, current.playing);
    } else if let Some(fps) = id
        .strip_prefix("fps:")
        .and_then(|value| value.parse::<u32>().ok())
    {
        let current = state::snapshot(app);
        state::apply_native_state(app, current.player, fps, current.playing);
    }

    let _ = app.emit(MENU_EVENT, id);

    if id == ACTION_QUIT {
        state::request_exit(app);
    }
}
