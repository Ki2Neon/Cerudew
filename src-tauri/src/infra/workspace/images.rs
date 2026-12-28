//! Bounded file reads and recoverable two-file publication. Locks and backups
//! live in the existing workspace journal, outside user content.
use super::{check_components, error, fingerprint, physical_path, Journal, LocalFiles};
use cerudew_application::image_edit::{companion, png_copy, ImageSession, MarkdownOrigin, Origin};
use cerudew_core::image_edit::{Document, Scene, MAX_EDGE};
use cerudew_image::{
    archive::{self, digest},
    encode, render, Source,
};
use std::{
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

fn read(path: &Path, limit: usize) -> Result<Vec<u8>, String> {
    check_components(path, false)?;
    let file = fs::File::open(path).map_err(error)?;
    let meta = file.metadata().map_err(error)?;
    if !meta.is_file() || meta.len() > limit as u64 {
        return Err("image_too_large".into());
    }
    let mut bytes = vec![];
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() > limit {
        return Err("image_too_large".into());
    }
    Ok(bytes)
}
fn ext(path: &Path) -> Result<String, String> {
    let f = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(f.as_str(), "jpg" | "jpeg" | "png" | "bmp" | "webp") {
        return Err("unsupported_image".into());
    }
    Ok(f)
}
fn exists(p: &Path) -> Result<bool, String> {
    check_components(p, true)?;
    p.try_exists().map_err(error)
}
/// Resolve '..' lexically. Never canonicalize through a link before checking it.
pub fn markdown_path(origin: &MarkdownOrigin) -> Result<PathBuf, String> {
    let parent = origin.document.parent().ok_or("save_first")?;
    let mut target = PathBuf::new();
    for part in parent.join(&origin.reference.path).components() {
        match part {
            Component::ParentDir => {
                if !target.pop() {
                    return Err("invalid_path".into());
                }
            }
            Component::CurDir => (),
            Component::Normal(s) => {
                if !s
                    .to_str()
                    .is_some_and(cerudew_core::file_workspace::valid_component)
                {
                    return Err("invalid_path".into());
                }
                target.push(s);
            }
            _ => target.push(part),
        }
    }
    check_components(&target, false)?;
    physical_path(&target)
}
pub fn open(
    path: PathBuf,
    markdown: Option<MarkdownOrigin>,
) -> Result<(Source, ImageSession), String> {
    ext(&path)?;
    let file = read(&path, cerudew_image::MAX_ORIGINAL)?;
    let mut origin = Origin {
        version: digest(&file),
        companion_version: None,
        path,
        markdown,
        warning: None,
    };
    let side = companion(&origin.path);
    if exists(&side)? {
        let project = read(&side, archive::MAX_ARCHIVE).and_then(|bytes| {
            origin.companion_version = Some(digest(&bytes));
            archive::unpack(&bytes, &file).map_err(error)
        });
        match project {
            Ok(p) => {
                let source = Source::from_decoded(p.original, p.raster);
                return Ok((source, ImageSession::new(p.document, origin)));
            }
            Err(e) => origin.warning = Some(e),
        }
    }
    let (source, doc) = Source::open(file, None)?;
    Ok((source, ImageSession::new(doc, origin)))
}

pub struct Prepared {
    pub path: PathBuf,
    pub converted: bool,
    image: Vec<u8>,
    project: Option<Vec<u8>>,
}
fn available(path: &Path) -> Result<PathBuf, String> {
    if !exists(path)? && !exists(&companion(path))? {
        return Ok(path.to_owned());
    }
    let stem = path
        .file_stem()
        .and_then(|n| n.to_str())
        .ok_or("invalid_path")?;
    let suffix = ext(path)?;
    for n in 2..=100_000 {
        let p = path.with_file_name(format!("{stem} ({n}).{suffix}"));
        if !exists(&p)? && !exists(&companion(&p))? {
            return Ok(p);
        }
    }
    Err("name_exhausted".into())
}
pub fn prepare(
    source: &Source,
    doc: &Document,
    origin: &Origin,
    chosen: Option<&Path>,
    export: bool,
    check: impl Fn() -> cerudew_core::image_edit::Result<()>,
) -> Result<Prepared, String> {
    if chosen.is_none() && origin.warning.is_some() {
        return Err("sidecar_conflict".into());
    }
    let target = chosen.unwrap_or(&origin.path);
    let format = ext(target)?;
    let scene = doc.scene();
    let (bytes, converted) = if !export
        && scene == &Scene::default()
        && image::guess_format(&source.original).ok() == image::ImageFormat::from_extension(&format)
    {
        ((*source.original).clone(), false)
    } else {
        let view = render::View::fit(scene, doc.size(), MAX_EDGE)?;
        let frame = render::render(source, scene, view, true, &check)?;
        check()?;
        encode(frame, &format)?
    };
    check()?;
    if bytes.len() > cerudew_image::MAX_ORIGINAL {
        return Err("image_too_large".into());
    }
    let path = if converted {
        png_copy(target, exists)?
    } else if chosen.is_some() {
        available(target)?
    } else {
        target.to_owned()
    };
    let project = if export {
        None
    } else {
        Some(archive::pack(doc, &source.original, &bytes)?)
    };
    check()?;
    Ok(Prepared {
        path,
        converted,
        image: bytes,
        project,
    })
}

impl Prepared {
    pub fn publish(
        self,
        local: &LocalFiles,
        old: &Origin,
        save_as: bool,
    ) -> Result<Origin, String> {
        let side = companion(&self.path);
        let same = old.path == self.path;
        let parent = self.path.parent().ok_or("invalid_path")?;
        check_components(parent, false)?;
        if self.path.starts_with(&local.state) || physical_path(parent)? != parent {
            return Err("invalid_path".into());
        }
        let mut journal = Journal::begin(local)?;
        if !save_as {
            if fingerprint(&old.path)? != old.version {
                return Err("image_changed".into());
            }
            let prev = companion(&old.path);
            let current = if exists(&prev)? {
                Some(fingerprint(&prev)?)
            } else {
                None
            };
            if current != old.companion_version {
                return Err("image_changed".into());
            }
        }
        journal.include_temporary_root(parent.to_owned())?;
        let version = digest(&self.image);
        let project_version = self.project.as_deref().map(digest);
        let write = (|| -> Result<(), String> {
            // A valid sidecar containing the original is durable before the
            // first replacement of the user's photo. Recovery rolls both back.
            if let Some(project) = &self.project {
                journal.publish_image(
                    &side,
                    if same {
                        old.companion_version.as_deref()
                    } else {
                        None
                    },
                    project,
                )?;
            }
            journal.publish_image(&self.path, same.then_some(&old.version[..]), &self.image)?;
            if fingerprint(&self.path)? != version {
                return Err("image_changed".into());
            }
            if let Some(hash) = &project_version {
                if fingerprint(&side)? != *hash {
                    return Err("image_changed".into());
                }
            }
            journal.seal()
        })();
        if let Err(e) = write {
            journal
                .rollback()
                .map_err(|r| format!("recovery_required: {e} / {r}"))?;
            return Err(e);
        }
        journal
            .cleanup()
            .map_err(|e| format!("recovery_required: {e}"))?;
        local.invalidate(&self.path);
        local.invalidate(&side);
        Ok(Origin {
            path: self.path,
            version,
            companion_version: project_version,
            markdown: if same { old.markdown.clone() } else { None },
            warning: None,
        })
    }
}
