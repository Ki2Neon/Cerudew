//! On Linux a number of file managers only enable Paste when a native
//! copied-files target is present. Publish that and the URI list together
//! under one clipboard owner. Reading URI lists still goes through arboard.
use super::error;
use gtk::{gdk, glib, Clipboard, TargetEntry, TargetFlags};
use std::{path::PathBuf, sync::mpsc};

pub(crate) fn set_clipboard(
    window: &tauri::Window,
    paths: Vec<PathBuf>,
    cut: bool,
) -> Result<(), String> {
    let (tx, rx) = mpsc::channel();
    window
        .run_on_main_thread(move || {
            let set = || -> Result<(), String> {
                let uris = file_uris(&paths)?;
                let operation = if cut { "cut" } else { "copy" };
                let files = format!("{operation}\n{}", uris.join("\n"));
                let targets = [
                    TargetEntry::new("text/uri-list", TargetFlags::empty(), 0),
                    TargetEntry::new("x-special/gnome-copied-files", TargetFlags::empty(), 1),
                    TargetEntry::new("application/x-kde-cutselection", TargetFlags::empty(), 2),
                ];
                let clipboard = Clipboard::get(&gdk::SELECTION_CLIPBOARD);
                if !clipboard.set_with_data(&targets, move |_, data, kind| match kind {
                    1 => data.set(&data.target(), 8, files.as_bytes()),
                    2 => data.set(&data.target(), 8, if cut { b"1" } else { b"0" }),
                    _ => {
                        data.set_uris(&uris.iter().map(String::as_str).collect::<Vec<_>>());
                    }
                }) {
                    return Err("clipboard_unavailable".into());
                }
                Ok(())
            };
            let _ = tx.send(set());
        })
        .map_err(error)?;
    rx.recv().map_err(error)?
}

fn file_uris(paths: &[PathBuf]) -> Result<Vec<String>, String> {
    paths
        .iter()
        .map(|p| {
            glib::filename_to_uri(p, None)
                .map(|s| s.to_string())
                .map_err(error)
        })
        .collect()
}

/// A destination can request the final URI list after drop-performed, at
/// which point drag-rs has already removed its data-get handler. Serve the
/// escaped URIs through drag-end, then discard both short-lived handlers.
pub(crate) fn serve_until_drag_end(
    owner: &gtk::ApplicationWindow,
    paths: &[PathBuf],
) -> Result<(), String> {
    use gtk::prelude::*;
    use std::{cell::RefCell, rc::Rc};
    let uris = file_uris(paths)?;
    let handlers = Rc::new(RefCell::new(Vec::new()));
    let data = owner.connect_drag_data_get(move |_, _, data, _, _| {
        if data.target().name().as_str() == "text/uri-list" {
            data.set_uris(&uris.iter().map(String::as_str).collect::<Vec<_>>());
        }
    });
    let active = handlers.clone();
    let end = owner.connect_drag_end(move |owner, _| {
        for handler in active.borrow_mut().drain(..) {
            owner.disconnect(handler);
        }
    });
    handlers.borrow_mut().extend([data, end]);
    Ok(())
}
