// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if let Some(status) = cerudew_lib::installer_command() {
        std::process::exit(status);
    }
    cerudew_lib::run()
}
