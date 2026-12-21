#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod menu;
mod shortcuts;
mod state;
mod tray;

use std::sync::atomic::Ordering;

use tauri::{Emitter, Manager};

fn main() {
    tauri::Builder::default()
        // single-instance must be registered first so a second launch never
        // creates a competing app instance.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            tray::show_main_window(app);
            let files = commands::parse_launch_files(&args);
            if !files.is_empty() {
                let _ = app.emit("open-files", files);
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(state::NativeState::default())
        .setup(|app| {
            let handle = app.handle();
            let launch_args: Vec<String> = std::env::args().collect();
            state::set_launch_files(handle, commands::parse_launch_files(&launch_args));
            menu::setup(handle)?;
            tray::setup(handle)?;
            shortcuts::register(handle);
            Ok(())
        })
        .on_menu_event(|app, event| menu::handle_event(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let exiting = window
                    .app_handle()
                    .state::<state::NativeState>()
                    .exit_requested
                    .load(Ordering::SeqCst);
                if !exiting {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::import_audio_paths,
            commands::take_launch_files,
            commands::sync_native_state,
            commands::take_shortcut_error,
        ])
        .run(tauri::generate_context!())
        .expect("не удалось запустить Vinyl Deck");
}
