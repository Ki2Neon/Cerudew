//! Optional interactive NSIS action. No Tauri window, plugins, preferences,
//! document store or normal application startup are involved.
mod dialog;

use super::{
    approved, check_components, error, fs, receipt, Catalogue, Path, Release, EXTERNAL, MANAGED,
    RECEIPT,
};
use cerudew_core::image_edit::models::{LocalModel, ModelOffer};
use dialog::Progress;
use reqwest::{redirect::Policy, Client};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    sync::atomic::Ordering,
    time::Duration,
};
use tempfile::NamedTempFile;

const INDEX: &str = "https://ki2neon.github.io/Cerudew/models/birefnet-v1.json";
const LIMIT: usize = 64 * 1024;

/// Returns None for an ordinary application launch. Destinations and URLs
/// cannot be supplied on the command line or by a WebView.
pub(crate) fn installer_command() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    let command = args.next()?;
    let verify = command == "--check-owned-image-model";
    if !verify && command != "--setup-image-model" || args.next().is_some() {
        return None;
    }
    let Ok(exe) = std::env::current_exe() else {
        return Some(1);
    };
    let dir = exe.parent()?.join("image-models");
    if verify {
        return Some(i32::from(!owned(&dir)));
    }
    if let Err(detail) = install(&dir) {
        if detail != "cancelled" {
            dialog::report_failure();
        }
        return Some(1);
    }
    Some(0)
}

fn digest(path: &Path) -> Option<(u64, String)> {
    check_components(path, false).ok()?;
    let file = fs::File::open(path).ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.len() > cerudew_image::models::MAX_BYTES {
        return None;
    }
    let mut hash = Sha256::new();
    if std::io::copy(&mut file.take(meta.len() + 1), &mut hash).ok()? != meta.len() {
        return None;
    }
    Some((meta.len(), format!("{:x}", hash.finalize())))
}

fn identify(dir: &Path, file: &str, known: &[Release]) -> Option<Release> {
    let (bytes, hash) = digest(&dir.join(file))?;
    known
        .iter()
        .find(|m| m.bytes == bytes && m.sha256 == hash)
        .cloned()
}

fn owned(dir: &Path) -> bool {
    receipt::read(dir).is_some_and(|list| identify(dir, MANAGED, &list).is_some())
}

fn current(dir: &Path, known: &[Release]) -> LocalModel {
    for file in [MANAGED, EXTERNAL] {
        if let Some(found) = identify(dir, file, known) {
            return LocalModel::Verified(found.generation);
        }
    }
    if dir.join(MANAGED).exists() || dir.join(EXTERNAL).exists() {
        LocalModel::Unrecognized
    } else {
        LocalModel::Missing
    }
}

fn install(dir: &Path) -> Result<(), String> {
    check_components(dir, true)?;
    let initial = current(dir, &approved(dir));
    let bundled = Catalogue::bundled();
    let default = bundled.latest();
    if initial == LocalModel::Missing && !dialog::confirm(ModelOffer::Install, default)? {
        return Ok(());
    }
    let catalogue = online();
    // A local copy is authoritative during offline reinstalls. Never invite
    // an update based on a stale fallback index.
    if catalogue.is_none() && matches!(initial, LocalModel::Verified(_)) {
        return Ok(());
    }
    let candidates = catalogue.as_ref().unwrap_or(&bundled);
    let release = candidates.latest();
    let local = if initial == LocalModel::Unrecognized {
        current(dir, &candidates.models)
    } else {
        initial
    };
    let offer = local.offer(Some(release.generation));
    if offer == ModelOffer::Keep {
        return Ok(());
    }
    if (offer != ModelOffer::Install || release != default) && !dialog::confirm(offer, release)? {
        return Ok(());
    }
    fs::create_dir_all(dir).map_err(error)?;
    check_components(dir, false)?;
    let before = digest(&dir.join(MANAGED));
    dialog::download(|state| {
        let mut partial = NamedTempFile::new_in(dir).map_err(error)?;
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(error)?;
        runtime.block_on(fetch(release, &mut partial, state))?;
        partial.as_file().sync_all().map_err(error)?;
        state.check()?;
        let data = fs::read(partial.path()).map_err(error)?;
        if !release.matches(&data) {
            return Err("invalid_model".into());
        }
        // Confirm that this installed binary can load it offline before
        // transferring ownership. The CPU engine is the guaranteed fallback.
        drop(cerudew_image::models::load(data, &release.sha256, false)?);
        state.check()?;
        commit(dir, partial, release, before)
    })
}

fn commit(
    dir: &Path,
    partial: NamedTempFile,
    release: &Release,
    before: Option<(u64, String)>,
) -> Result<(), String> {
    let dest = dir.join(MANAGED);
    check_components(&dest, true)?;
    let previous = receipt::read(dir);
    if previous.is_none() && dir.join(RECEIPT).exists() {
        return Err("unknown_receipt".into());
    }
    if digest(&dest) != before || dest.exists() && before.is_none() {
        return Err("model_changed".into());
    }
    let old = previous.as_ref().and_then(|list| {
        list.iter().find(|m| {
            before
                .as_ref()
                .is_some_and(|(n, hash)| m.bytes == *n && m.sha256 == *hash)
        })
    });
    // Never overwrite a manually copied file. An explicitly requested repair
    // may replace damaged installer bytes only when there is a valid receipt.
    if dest.exists() && previous.is_none() {
        return Err("unknown_model".into());
    }
    let mut recognized = vec![release.clone()];
    if let Some(old) = old {
        recognized.push(old.clone())
    }
    receipt::write(dir, &recognized)?;
    if before.is_some() {
        partial.persist(dest).map_err(error)?;
    } else {
        partial.persist_noclobber(dest).map_err(error)?;
    }
    Ok(())
}

fn online() -> Option<Catalogue> {
    let client = reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(Policy::none())
        .user_agent("Cerudew")
        .timeout(Duration::from_secs(8))
        .build()
        .ok()?;
    let res = client.get(INDEX).send().ok()?;
    if res.status() != 200 {
        return None;
    }
    let mut data = Vec::new();
    res.take(LIMIT as u64 + 1).read_to_end(&mut data).ok()?;
    if data.len() > LIMIT {
        return None;
    }
    Catalogue::online(&data)
}

fn model_host(host: &str) -> bool {
    host == "huggingface.co" || host.ends_with(".huggingface.co") || host.ends_with(".hf.co")
}
async fn fetch(
    release: &Release,
    dest: &mut NamedTempFile,
    state: &Progress,
) -> Result<(), String> {
    let client = Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(1800))
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() <= 5
                && attempt.url().scheme() == "https"
                && attempt.url().host_str().is_some_and(model_host)
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .user_agent("Cerudew")
        .build()
        .map_err(error)?;
    let transfer = async {
        let mut res = client.get(release.url()).send().await.map_err(error)?;
        if res.status() != 200
            || res
                .content_length()
                .is_some_and(|size| size != release.bytes)
        {
            return Err("invalid_download".into());
        }
        let mut count = 0;
        while let Some(chunk) = res.chunk().await.map_err(error)? {
            state.check()?;
            count += chunk.len() as u64;
            if count > release.bytes {
                return Err("invalid_download".into());
            }
            dest.write_all(&chunk).map_err(error)?;
            state
                .percent
                .store((100 * count / release.bytes) as u32, Ordering::Release);
        }
        if count != release.bytes {
            return Err("invalid_download".into());
        }
        Ok(())
    };
    tokio::pin!(transfer);
    loop {
        tokio::select! {
            result=&mut transfer=>return result,
            _=tokio::time::sleep(Duration::from_millis(100))=>state.check()?,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(generation: u32, bytes: &[u8]) -> Release {
        Release {
            generation,
            bytes: bytes.len() as u64,
            sha256: format!("{:x}", Sha256::digest(bytes)),
            ..Catalogue::bundled().latest().clone()
        }
    }
    fn temp(dir: &Path, bytes: &[u8]) -> NamedTempFile {
        let mut file = NamedTempFile::new_in(dir).unwrap();
        file.write_all(bytes).unwrap();
        file
    }
    #[test]
    fn reinstall_keeps_verified_model_and_never_claims_external_files() {
        let tempdir = tempfile::tempdir().unwrap();
        let dir = tempdir.path();
        let path = dir.join(MANAGED);
        let external = dir.join(EXTERNAL);
        let v1 = release(11, b"old");
        let v2 = release(12, b"new");
        assert_eq!(current(dir, &approved(dir)), LocalModel::Missing);
        fs::write(&external, b"custom").unwrap();
        assert_eq!(current(dir, &approved(dir)), LocalModel::Unrecognized);
        assert!(!owned(dir));
        commit(dir, temp(dir, b"old"), &v1, None).unwrap();
        let verified = current(dir, &approved(dir));
        assert_eq!(verified, LocalModel::Verified(11));
        assert!(owned(dir));
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(verified.offer(None), ModelOffer::Keep);
        assert_eq!(verified.offer(Some(11)), ModelOffer::Keep);
        assert_eq!(
            verified.offer(Some(12)),
            ModelOffer::Update { from: 11, to: 12 }
        );
        drop(temp(dir, b"partial"));
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), modified);
        let previous = digest(&path);
        commit(dir, temp(dir, b"new"), &v2, previous.clone()).unwrap();
        assert_eq!(current(dir, &approved(dir)), LocalModel::Verified(12));
        assert!(commit(dir, temp(dir, b"old"), &v1, previous).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(fs::read(external).unwrap(), b"custom");
        fs::write(path, b"external replacement").unwrap();
        assert!(!owned(dir));
    }

    #[test]
    fn unknown_file_is_not_overwritten_and_redirects_are_limited() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let path = dir.join(MANAGED);
        fs::write(&path, b"manual").unwrap();
        assert!(commit(dir, temp(dir, b"new"), &release(2, b"new"), digest(&path)).is_err());
        assert_eq!(fs::read(path).unwrap(), b"manual");
        assert!(!owned(dir));
        assert!(model_host("cas-bridge.xethub.hf.co"));
        assert!(!model_host("huggingface.co.example.org"));
        assert!(!model_host("fakehf.co"));
    }

    #[tokio::test]
    #[ignore = "installer integration: downloads the pinned 973 MB file into a temporary directory"]
    async fn download_and_verify_installer_model() {
        let catalogue = Catalogue::bundled();
        let release = catalogue.latest();
        let tmp = tempfile::tempdir().unwrap();
        let mut partial = NamedTempFile::new_in(tmp.path()).unwrap();
        let state = Progress::default();
        fetch(release, &mut partial, &state).await.unwrap();
        assert_eq!(state.percent.load(Ordering::Acquire), 100);
        let data = fs::read(partial.path()).unwrap();
        assert!(release.matches(&data));
        drop(cerudew_image::models::load(data, &release.sha256, false).unwrap());
        commit(tmp.path(), partial, release, None).unwrap();
        assert!(owned(tmp.path()));
        assert_eq!(
            current(tmp.path(), &approved(tmp.path())),
            LocalModel::Verified(release.generation)
        );
    }
}
