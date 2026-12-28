//! Local model storage. No network client is reachable from an image command.
//! An external file belongs to its owner, even when a newer managed copy exists.
#[cfg(windows)]
mod receipt;
#[cfg(windows)]
mod setup;
#[cfg(windows)]
pub(crate) mod worker;
#[cfg(windows)]
pub(crate) use setup::installer_command;

use super::workspace::{check_components, error};
use cerudew_image::models::{self, Catalogue, Model, Release};
use std::{fs, io::Read, path::Path, sync::Mutex};
use tauri::{AppHandle, Manager};

const EXTERNAL: &str = "birefnet-general.onnx";
const MANAGED: &str = "birefnet-managed.onnx";
#[cfg(windows)]
const RECEIPT: &str = "birefnet-managed.receipt";
enum Engine {
    Local(Model),
    #[cfg(windows)]
    Worker(worker::Worker),
}
#[derive(Default)]
pub(crate) struct Inference(Mutex<Option<Engine>>);

fn approved(dir: &Path) -> Vec<Release> {
    let known = Catalogue::bundled().models;
    #[cfg(windows)]
    let known = {
        let mut known = known;
        if let Some(info) = receipt::read(dir) {
            for release in info {
                if !known.iter().any(|old| old.generation == release.generation) {
                    known.push(release);
                }
            }
        }
        known
    };
    #[cfg(not(windows))]
    let _ = dir;
    known
}

fn regular(dir: &Path, gpu: bool) -> Option<Model> {
    let known = approved(dir);
    for file in [MANAGED, EXTERNAL] {
        let path = dir.join(file);
        if check_components(&path, false).is_err() {
            continue;
        }
        let Ok(handle) = fs::File::open(path) else {
            continue;
        };
        let Ok(metadata) = handle.metadata() else {
            continue;
        };
        let bytes = metadata.len();
        if !metadata.is_file() || !known.iter().any(|r| r.bytes == bytes) {
            continue;
        }
        let mut data = Vec::new();
        if data.try_reserve_exact(bytes as usize + 1).is_err()
            || handle.take(bytes + 1).read_to_end(&mut data).is_err()
        {
            continue;
        }
        let hash = cerudew_image::archive::digest(&data);
        if known
            .iter()
            .any(|r| r.bytes == data.len() as u64 && r.sha256 == hash)
        {
            if let Ok(model) = models::load(data, &hash, gpu) {
                return Some(model);
            }
        }
    }
    None
}

fn load(resources: &Path, external: Option<&Path>, gpu: bool) -> Result<Model, String> {
    match external.and_then(|dir| regular(dir, gpu)) {
        Some(model) => Ok(model),
        None => models::lite(
            fs::File::open(resources.join(models::LITE_FILE)).map_err(error)?,
            gpu,
        ),
    }
}

fn local_engine(app: &AppHandle) -> Result<Engine, String> {
    let resources = app
        .path()
        .resource_dir()
        .map_err(error)?
        .join("image-models");
    #[cfg(windows)]
    let external = Some(resources.clone());
    #[cfg(not(windows))]
    let external = app
        .path()
        .app_local_data_dir()
        .ok()
        .map(|p| p.join("image-models"));
    load(&resources, external.as_deref(), false).map(Engine::Local)
}

impl Inference {
    /// Called on a blocking thread. A simultaneous request waits for the
    /// initial load under this lock, never loading a second copy of the model.
    pub(crate) fn prepare(&self, app: &AppHandle) {
        let Ok(mut engine) = self.0.try_lock() else {
            return;
        };
        if engine.is_some() {
            return;
        }
        #[cfg(windows)]
        if let Ok(child) = worker::Worker::spawn() {
            *engine = Some(Engine::Worker(child));
            return;
        }
        // A failed warm-up is retryable by the foreground request.
        *engine = local_engine(app).ok();
    }

    pub(crate) fn segment(
        &self,
        app: &AppHandle,
        input: &image::RgbaImage,
        check: impl Fn() -> Result<(), String>,
    ) -> Result<image::GrayImage, String> {
        // Serialize across all editor windows to bound peak CPU/GPU memory.
        let mut engine = self.0.lock().unwrap_or_else(|e| e.into_inner());
        check()?;
        #[cfg(windows)]
        {
            if engine.is_none() {
                *engine = worker::Worker::spawn().ok().map(Engine::Worker);
            }
            if let Some(Engine::Worker(child)) = engine.as_mut() {
                let mask = child.infer(input, &check);
                if mask.is_ok() || mask.as_ref().is_err_and(|e| e == "no_subject") {
                    check()?;
                    return mask;
                }
                // A stopped job must not start a second inference on the CPU.
                engine.take();
                check()?;
            }
        }
        if engine.is_none() {
            *engine = Some(local_engine(app)?);
        }
        match engine.as_ref() {
            Some(Engine::Local(model)) => cerudew_image::cutout::segment(input, model, check),
            _ => Err("invalid_model".into()),
        }
    }
}
