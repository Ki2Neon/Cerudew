//! Window-independent image editor use cases. No filesystem calls or IPC types.
use cerudew_core::{
    file_workspace::{ImageReference, EDIT_SUFFIX},
    image_edit::{Action, Clipping, Document, Point, Result, Scene},
};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
};

/// The full extension is part of the key, so a.jpg and a.png can coexist.
pub fn companion(path: &Path) -> PathBuf {
    let mut p = path.as_os_str().to_owned();
    p.push(EDIT_SUFFIX);
    p.into()
}
pub fn png_copy(
    path: &Path,
    exists: impl Fn(&Path) -> std::result::Result<bool, String>,
) -> std::result::Result<PathBuf, String> {
    let stem = path
        .file_stem()
        .and_then(|n| n.to_str())
        .ok_or("invalid_name")?;
    for i in 1..=100_000 {
        let p = if i == 1 {
            path.with_extension("png")
        } else {
            path.with_file_name(format!("{stem} ({i}).png"))
        };
        if !exists(&p)? && !exists(&companion(&p))? {
            return Ok(p);
        }
    }
    Err("name_exhausted".into())
}
#[derive(Clone, Debug)]
pub struct MarkdownOrigin {
    pub session_id: String,
    pub revision: u64,
    pub document: PathBuf,
    pub reference: ImageReference,
}
/// On conversion to PNG only this occurrence will be replaced. The frontend
/// applies the proposed edit using its normal, revision-checked undo queue.
#[derive(Clone, Debug)]
pub struct Origin {
    pub path: PathBuf,
    pub version: String,
    pub companion_version: Option<String>,
    pub markdown: Option<MarkdownOrigin>,
    /// Corrupt, mismatched or future-version sidecars are never overwritten.
    pub warning: Option<String>,
}

pub enum Intent {
    Edit(Action),
    Undo,
    Redo,
    Select(Option<u32>),
    Snapshot,
}
#[derive(Default)]
pub struct Delta {
    pub items: Vec<u32>,
    pub order: bool,
    /// A move, resize, lock or photo change never needs to echo caption text.
    pub selection: bool,
}
pub struct ImageSession {
    pub document: Document,
    pub origin: Origin,
    pub selected: Option<u32>,
    pub photo: u64,
    pub rasters: HashMap<u32, u64>,
}

/// Process-scoped clipboard for annotations only. A failed cut cannot
/// overwrite the previous clipping and a copy never dirties the document.
#[derive(Default)]
pub struct ImageClipboard(Option<Clipping>);
impl ImageClipboard {
    pub fn available(&self) -> bool {
        self.0.is_some()
    }
    pub fn copy(
        &mut self,
        session: &mut ImageSession,
        expected: u64,
        id: u32,
        cut: bool,
    ) -> Result<Delta> {
        if session.document.revision() != expected {
            return Err("stale_image");
        }
        let clipping = session.document.copy_object(id)?;
        let delta = if cut {
            session.dispatch(expected, Intent::Edit(Action::Delete(id)))?
        } else {
            Delta::default()
        };
        self.0 = Some(clipping);
        Ok(delta)
    }
    pub fn paste(&self, session: &mut ImageSession, expected: u64, at: Point) -> Result<Delta> {
        let clip = self.0.clone().ok_or("empty_clipboard")?;
        session.dispatch(expected, Intent::Edit(Action::Paste(clip, at)))
    }
}
impl ImageSession {
    pub fn new(document: Document, origin: Origin) -> Self {
        let rasters = document.scene().objects.iter().map(|o| (o.id, 0)).collect();
        Self {
            document,
            origin,
            selected: None,
            photo: 0,
            rasters,
        }
    }
    pub fn snapshot(&self) -> Delta {
        Delta {
            items: self.document.scene().objects.iter().map(|o| o.id).collect(),
            order: true,
            selection: true,
        }
    }
    pub fn dispatch(&mut self, expected: u64, intent: Intent) -> Result<Delta> {
        if matches!(intent, Intent::Snapshot) {
            return Ok(self.snapshot());
        }
        if self.document.revision() != expected {
            return Err("stale_image");
        }
        if let Intent::Select(id) = intent {
            if id.is_some_and(|v| self.document.scene().object(v).is_none()) {
                return Err("missing_object");
            }
            let selection = self.selected != id;
            self.selected = id;
            return Ok(Delta {
                selection,
                ..Delta::default()
            });
        }
        let selected = self.selected;
        let previous = self.document.scene().clone();
        match intent {
            Intent::Undo => self.document.history(false)?,
            Intent::Redo => self.document.history(true)?,
            Intent::Edit(action) => {
                let id = self.document.apply(action)?;
                self.selected = id.or(self.selected);
            }
            _ => unreachable!(),
        }
        if self
            .selected
            .is_some_and(|id| self.document.scene().object(id).is_none())
        {
            self.selected = None;
        }
        let mut delta = self.diff(&previous);
        delta.selection |= self.selected != selected;
        Ok(delta)
    }
    fn diff(&mut self, old: &Scene) -> Delta {
        let scene = self.document.scene();
        let revision = self.document.revision();
        if !scene.same_photo(old) {
            self.photo = revision;
        }
        let mut diff = Delta {
            order: !scene
                .objects
                .iter()
                .map(|o| o.id)
                .eq(old.objects.iter().map(|o| o.id)),
            ..Default::default()
        };
        let by_id: HashMap<_, _> = old.objects.iter().map(|o| (o.id, o)).collect();
        for o in &scene.objects {
            if let Some(prev) = by_id.get(&o.id) {
                if Arc::ptr_eq(o, prev) {
                    continue;
                }
                if self.selected == Some(o.id) && (o.style != prev.style || o.text != prev.text) {
                    diff.selection = true;
                }
                // Moves and rotations reuse the raster. A stretch changes
                // the path before stroking, so the old raster is no longer valid.
                if o.style != prev.style
                    || o.path_matrix != prev.path_matrix
                    || o.size != prev.size
                    || o.text != prev.text
                    || !Arc::ptr_eq(&o.points, &prev.points)
                {
                    self.rasters.insert(o.id, revision);
                }
            } else {
                self.rasters.insert(o.id, revision);
            }
            diff.items.push(o.id);
        }
        if diff.order {
            self.rasters.retain(|id, _| scene.object(*id).is_some());
        }
        diff
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cerudew_core::image_edit::{Kind, Matrix, Point, Style};

    #[test]
    fn clipboard_is_independent_and_atomic_across_sessions() {
        let origin = Origin {
            path: "a.png".into(),
            version: "a".into(),
            companion_version: None,
            markdown: None,
            warning: None,
        };
        let mut a = ImageSession::new(Document::new((600, 400)).unwrap(), origin.clone());
        let mut b = ImageSession::new(Document::new((400, 600)).unwrap(), origin);
        let mut clipboard = ImageClipboard::default();
        assert!(!clipboard.available());
        a.dispatch(
            0,
            Intent::Edit(Action::Insert(
                Kind::Text,
                vec![Point::at(20., 30.)],
                Style::default(),
                "図".into(),
            )),
        )
        .unwrap();
        a.dispatch(1, Intent::Edit(Action::Turn(true))).unwrap();
        clipboard.copy(&mut a, 2, 1, false).unwrap();
        assert_eq!(a.document.revision(), 2);
        a.dispatch(
            2,
            Intent::Edit(Action::Change(1, Style::default(), "変更".into())),
        )
        .unwrap();
        a.dispatch(3, Intent::Edit(Action::Lock(1))).unwrap();
        assert!(clipboard.copy(&mut a, 4, 1, true).is_err());
        assert!(clipboard.copy(&mut a, 3, 1, false).is_err());
        b.dispatch(0, Intent::Edit(Action::Flip(true))).unwrap();
        clipboard.paste(&mut b, 1, Point::at(230., 120.)).unwrap();
        let scene = b.document.scene();
        let o = scene.object(b.selected.unwrap()).unwrap();
        assert_eq!(o.text, "図");
        let position = o
            .placement
            .then(scene.validate(b.document.size()).unwrap().transform);
        assert_eq!(position.apply(o.rect().center()), Point::at(230., 120.));
        let id = o.id;
        clipboard.copy(&mut b, 2, id, true).unwrap();
        assert!(b.document.scene().objects.is_empty());
        b.dispatch(3, Intent::Undo).unwrap();
        clipboard.paste(&mut b, 4, Point::at(80., 90.)).unwrap();
        assert_eq!(b.selected, Some(2));
        assert_eq!(b.document.scene().objects.len(), 2);
        b.dispatch(5, Intent::Undo).unwrap();
        assert_eq!(b.document.scene().objects.len(), 1);
    }
    #[test]
    fn moving_a_mark_never_invalidates_photo_or_stroke_raster() {
        let mut s = ImageSession::new(
            Document::new((4000, 3000)).unwrap(),
            Origin {
                path: "a.jpg".into(),
                version: "a".into(),
                companion_version: None,
                markdown: None,
                warning: None,
            },
        );
        s.dispatch(
            0,
            Intent::Edit(Action::Insert(
                Kind::Pen,
                vec![Point::at(10., 20.); 2000],
                Style::default(),
                Default::default(),
            )),
        )
        .unwrap();
        let d = s
            .dispatch(
                1,
                Intent::Edit(Action::Transform(1, Matrix::translate(10., -1.))),
            )
            .unwrap();
        assert_eq!(d.items, vec![1]);
        assert!(!d.order);
        assert!(!d.selection);
        assert_eq!((s.photo, s.rasters[&1]), (0, 1));
        assert!(s.dispatch(1, Intent::Undo).is_err());
        s.dispatch(2, Intent::Undo).unwrap();
        assert_eq!((s.photo, s.rasters[&1]), (0, 1));
        let d = s.dispatch(3, Intent::Select(None)).unwrap();
        assert!(d.selection && d.items.is_empty());
        assert!(s.dispatch(3, Intent::Select(Some(1))).unwrap().selection);
        let d = s
            .dispatch(
                3,
                Intent::Edit(Action::Change(
                    1,
                    Style {
                        opacity: 0.25,
                        ..Default::default()
                    },
                    Default::default(),
                )),
            )
            .unwrap();
        assert!(d.selection);
        assert!(s.dispatch(4, Intent::Undo).unwrap().selection);
        s.dispatch(5, Intent::Edit(Action::Transform(1, Matrix::rotate(18.))))
            .unwrap();
        assert_eq!(s.rasters[&1], 5);
        s.dispatch(
            6,
            Intent::Edit(Action::Transform(1, Matrix::scale(2., 0.75))),
        )
        .unwrap();
        assert_eq!((s.photo, s.rasters[&1]), (0, 7));
        s.dispatch(7, Intent::Undo).unwrap();
        assert_eq!(s.rasters[&1], 8);
    }
    #[test]
    fn png_names_never_collide_with_an_orphaned_project() {
        let path = png_copy(Path::new("a.jpg"), |p| {
            Ok(p == Path::new("a.png.cerudew-edit") || p == Path::new("a (2).png"))
        })
        .unwrap();
        assert_eq!(path, Path::new("a (3).png"));
    }
}
