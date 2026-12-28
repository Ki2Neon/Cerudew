//! Non-destructive image editing. Source pixels are owned by the native adapter.
//! Instances contain only edit parameters and immutable shared references. The
//! bounded history retains changed objects and masks, never rendered frames.
mod drawing;
mod geometry;
pub use drawing::Drawing;
pub mod models;
#[cfg(test)]
mod tests;
pub mod tools;
pub use geometry::*;
use std::sync::Arc;
pub type Result<T> = std::result::Result<T, &'static str>;
pub const HISTORY_LIMIT: usize = 100;
pub const MAX_POINTS: usize = 262_144;
pub const MAX_OBJECTS: usize = 4096;

/// The five top-level modes. Selection and lettering are drawing tools.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Mode {
    #[default]
    Draw,
    Crop,
    Size,
    Tone,
    Background,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImagePreferences {
    pub initial_mode: Mode,
    pub escape_hold_ms: u32,
    pub close_after_save: bool,
}
impl Default for ImagePreferences {
    fn default() -> Self {
        Self {
            initial_mode: Mode::Draw,
            escape_hold_ms: 200,
            close_after_save: true,
        }
    }
}
impl ImagePreferences {
    pub fn set_hold(&mut self, ms: u32) {
        self.escape_hold_ms = ms.clamp(50, 5000);
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Tone {
    pub brightness: f32,
    pub exposure: f32,
    pub contrast: f32,
    pub saturation: f32,
    pub hue: f32,
    pub temperature: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub gamma: f32,
}
impl Default for Tone {
    fn default() -> Self {
        Self {
            brightness: 0.,
            exposure: 0.,
            contrast: 0.,
            saturation: 0.,
            hue: 0.,
            temperature: 0.,
            highlights: 0.,
            shadows: 0.,
            gamma: 1.,
        }
    }
}
impl Tone {
    pub fn valid(&self) -> bool {
        [
            self.brightness,
            self.contrast,
            self.saturation,
            self.temperature,
            self.highlights,
            self.shadows,
        ]
        .iter()
        .all(|v| v.abs() <= 100.)
            && self.exposure.abs() <= 4.
            && self.hue.abs() <= 180.
            && (0.1..=4.).contains(&self.gamma)
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Settings {
    pub geometry: Geometry,
    pub tone: Tone,
    pub feather: f32,
    /// Colors use packed 0xRRGGBB. None preserves transparency.
    pub background: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Line,
    Arrow,
    DoubleArrow,
    Rect,
    Rounded,
    Ellipse,
    Triangle,
    Polygon,
    Pen,
    Marker,
    Text,
    Erase,
    Restore,
}
impl Kind {
    pub fn brush(self) -> bool {
        matches!(self, Self::Erase | Self::Restore)
    }
    pub fn line(self) -> bool {
        matches!(self, Self::Arrow | Self::DoubleArrow | Self::Line)
    }
    pub fn stroke(self) -> bool {
        matches!(self, Self::Pen | Self::Marker | Self::Erase | Self::Restore)
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Alignment {
    Left,
    Center,
    Right,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArrowHead {
    Open,
    Triangle,
    Diamond,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Style {
    pub stroke: u32,
    pub fill: Option<u32>,
    pub thickness: f32,
    pub dashed: bool,
    pub opacity: f32,
    pub head: ArrowHead,
    pub head_scale: f32,
    pub font: String,
    pub font_size: f32,
    pub bold: bool,
    pub align: Alignment,
    pub outline: Option<u32>,
}
impl Default for Style {
    fn default() -> Self {
        Self {
            stroke: 0xdc3030,
            fill: None,
            thickness: 4.,
            dashed: false,
            opacity: 1.,
            head: ArrowHead::Triangle,
            head_scale: 6.,
            font: String::new(),
            font_size: 32.,
            bold: false,
            align: Alignment::Left,
            outline: None,
        }
    }
}
impl Style {
    /// A short shaft limits both arrowheads, including after a stretch.
    pub fn head_length(&self, length: f32) -> f32 {
        (self.thickness * self.head_scale).min(length * 0.46)
    }

    pub fn valid(&self) -> bool {
        self.stroke <= 0xffffff
            && self.fill.is_none_or(|v| v <= 0xffffff)
            && self.outline.is_none_or(|v| v <= 0xffffff)
            && (0.1..=2048.).contains(&self.thickness)
            && (1.0..=20.).contains(&self.head_scale)
            && (0.0..=1.).contains(&self.opacity)
            && (1.0..=2048.).contains(&self.font_size)
            && self.font.len() <= 256
    }
}

/// The font adapter reports the visual line count at the object's local
/// width. History stores the resulting box, so replay needs no font metrics.
#[derive(Clone, Debug, Default)]
pub struct Caption {
    pub text: String,
    pub rows: usize,
}
impl Caption {
    pub fn width(bounds: Rect, layout: Layout, font_size: f32) -> f32 {
        if bounds.w < 2. {
            (layout.width as f32 - bounds.x).max(font_size * 6.)
        } else {
            bounds.w
        }
    }
    fn height(&self, font_size: f32) -> f32 {
        font_size * 1.4 * self.rows.max(self.text.lines().count()).max(1) as f32
    }
}
impl From<&str> for Caption {
    fn from(text: &str) -> Self {
        Self {
            text: text.into(),
            rows: 0,
        }
    }
}

/// The placement maps local pixel coordinates into the original photograph.
/// Resizing, rotating or cropping the photo never rewrites path data.
#[derive(Debug, Clone, PartialEq)]
pub struct Object {
    pub id: u32,
    pub kind: Kind,
    pub placement: Matrix,
    /// Local path -> stroke space. Placement still maps the original box to
    /// source pixels so older v1 readers see the same object positions.
    pub path_matrix: Matrix,
    pub size: (f32, f32),
    pub points: Arc<Vec<Point>>,
    pub style: Style,
    pub text: String,
    pub locked: bool,
    pub visible: bool,
}
impl Object {
    /// Segment endpoints in stroke space, shared by the rasterizer and
    /// interaction geometry. Selection cannot rely on a one-pixel layout box.
    pub fn segment(&self) -> Option<(Point, Point)> {
        if !self.kind.line() {
            return None;
        }
        let [start, end] = self.points.as_slice() else {
            return None;
        };
        Some((self.path_matrix.apply(*start), self.path_matrix.apply(*end)))
    }

    /// The ink tile is axis aligned in stroke space. Its inverse places the
    /// tile in the original object box for both the WebView and compositor.
    pub fn ink_box(&self) -> (Rect, Matrix) {
        let mut r = self.path_matrix.bounds(self.rect());
        if self.path_matrix != Matrix::ID {
            // Preserve whole output pixel boundaries. A horizontal line can
            // have a half-pixel bounding box after a vertical stretch.
            r.w = (r.x + r.w).ceil() - r.x.floor();
            r.h = (r.y + r.h).ceil() - r.y.floor();
            r.x = r.x.floor();
            r.y = r.y.floor();
        }
        (
            r,
            Matrix::translate(r.x, r.y)
                .then(self.path_matrix.inverse().expect("checked path matrix")),
        )
    }
    fn transform(&mut self, change: Matrix, layout: Layout) -> Result<()> {
        let [a, b, c, d, _, _] = change.0;
        let (sx, sy) = (a.hypot(b), c.hypot(d));
        let orthogonal = (a * c + b * d).abs() <= 1e-6 * sx * sy;
        if self.kind == Kind::Text && (!orthogonal || (sx - sy).abs() > 1e-6 * sx.max(sy)) {
            return Err("invalid_transform");
        }
        let rigid = (sx - 1.).abs() < 1e-6 && (sy - 1.).abs() < 1e-6 && orthogonal;
        let before = self.placement.then(layout.transform);
        let after = before.then(change);
        if !rigid && self.kind != Kind::Text {
            // Conjugate a screen-axis stretch into the existing stroke
            // space. This also handles a rotated object or a resized photo.
            let ink_to_view = self.path_matrix.inverse()?.then(before);
            let [a, b, c, d, _, _] = after.then(ink_to_view.inverse()?).0;
            self.path_matrix = Matrix([a, b, c, d, 0., 0.]);
        }
        self.placement = after.then(layout.transform.inverse()?);
        Ok(())
    }
    pub fn rect(&self) -> Rect {
        Rect {
            x: 0.,
            y: 0.,
            w: self.size.0,
            h: self.size.1,
        }
    }
    pub fn margin(&self) -> f32 {
        let factor = if matches!(self.kind, Kind::Arrow | Kind::DoubleArrow) {
            self.style.head_scale + 1.
        } else {
            1.
        };
        (self.style.thickness * factor).ceil() + 2.
    }
    pub fn check(&self) -> Result<()> {
        let n = self.points.len();
        if self.id == 0
            || self.id >= u32::MAX - 1
            || !self.style.valid()
            || self.text.len() > 65536
            || !(0.0..=131072.).contains(&self.size.0)
            || !(0.0..=131072.).contains(&self.size.1)
            || self.size.0 == 0.
            || self.size.1 == 0.
            || n > MAX_POINTS
            || n == 0
            || self.kind.line() && n != 2
            || self.kind == Kind::Polygon && n < 3
            || !self.points.iter().all(|p| p.valid())
        {
            return Err("invalid_object");
        }
        self.placement.inverse()?;
        self.path_matrix.inverse()?;
        if self.path_matrix != Matrix::ID {
            let r = self.path_matrix.bounds(self.rect());
            if self.kind == Kind::Text
                || self.kind.brush()
                || self.path_matrix.0[4..] != [0., 0.]
                || self.path_matrix.0[..4].iter().any(|n| n.abs() > 100000.)
                || !(0.0..=1e7).contains(&r.w)
                || !(0.0..=1e7).contains(&r.h)
                || r.w == 0.
                || r.h == 0.
            {
                return Err("invalid_transform");
            }
        }
        if self.placement.0[..4].iter().any(|n| n.abs() > 100000.)
            || !self
                .rect()
                .corners()
                .iter()
                .all(|p| self.placement.apply(*p).valid())
        {
            return Err("invalid_transform");
        }
        Ok(())
    }
    fn create(
        id: u32,
        kind: Kind,
        mut points: Vec<Point>,
        style: Style,
        caption: Caption,
        layout: Layout,
    ) -> Result<Self> {
        if points.is_empty() || points.len() > MAX_POINTS || !points.iter().all(|p| p.valid()) {
            return Err("invalid_path");
        }
        let mut bounds = Rect::around(&points);
        if kind == Kind::Text {
            // A click creates a box wide enough for free text. A drag defines the box.
            bounds.w = Caption::width(bounds, layout, style.font_size);
            bounds.h = bounds.h.max(caption.height(style.font_size));
        }
        for p in &mut points {
            p.x -= bounds.x;
            p.y -= bounds.y;
        }
        let obj = Self {
            id,
            kind,
            placement: Matrix::translate(bounds.x, bounds.y).then(layout.transform.inverse()?),
            path_matrix: Matrix::ID,
            size: (bounds.w.max(1.), bounds.h.max(1.)),
            points: Arc::new(points),
            style,
            text: caption.text,
            locked: false,
            visible: true,
        };
        obj.check()?;
        Ok(obj)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Mask {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Scene {
    pub settings: Settings,
    pub objects: Vec<Arc<Object>>,
    pub mask: Option<Arc<Mask>>,
    pub brushes: Vec<Arc<Object>>,
}
impl Scene {
    pub fn validate(&self, size: (u32, u32)) -> Result<Layout> {
        let s = self.settings;
        if !s.tone.valid()
            || !(0.0..=64.).contains(&s.feather)
            || s.background.is_some_and(|v| v > 0xffffff)
            || self.objects.len() + self.brushes.len() > MAX_OBJECTS
        {
            return Err("invalid_image_settings");
        }
        if let Some(m) = &self.mask {
            if m.width == 0
                || m.height == 0
                || m.width > 4096
                || m.height > 4096
                || m.pixels.len() != m.width as usize * m.height as usize
            {
                return Err("invalid_mask");
            }
        }
        s.geometry.layout(size)
    }
    pub fn object(&self, id: u32) -> Option<&Object> {
        self.objects.iter().find(|o| o.id == id).map(AsRef::as_ref)
    }
    pub fn same_photo(&self, other: &Self) -> bool {
        self.settings == other.settings
            && match (&self.mask, &other.mask) {
                (Some(a), Some(b)) => Arc::ptr_eq(a, b),
                (None, None) => true,
                _ => false,
            }
            && self.brushes.len() == other.brushes.len()
            && self
                .brushes
                .iter()
                .zip(&other.brushes)
                .all(|(a, b)| Arc::ptr_eq(a, b))
    }
}
/// A drawing detached from its document, positioned in output pixels.
/// It contains no photo, mask, undo stack or document reference.
#[derive(Clone, Debug)]
pub struct Clipping(Object);

#[derive(Clone, Debug)]
pub enum Action {
    Settings(Settings),
    Turn(bool),
    Flip(bool),
    Trim(f32),
    Resize {
        width: f32,
        height: f32,
        percent: bool,
        locked: bool,
        by_height: bool,
    },
    Insert(Kind, Vec<Point>, Style, Caption),
    Paste(Clipping, Point),
    Change(u32, Style, Caption),
    Transform(u32, Matrix),
    Duplicate(u32),
    Delete(u32),
    Raise(u32, bool),
    Lock(u32),
    Visibility(u32),
    Mask(Arc<Mask>),
    ClearMask,
    Reset,
}
/// A snapshot of persistent collections. Equal references are stored only once
/// across all revisions on disk. Selection and viewport never enter history.
#[derive(Clone, Debug)]
pub struct Document {
    size: (u32, u32),
    steps: Vec<Scene>,
    cursor: usize,
    saved: Option<usize>,
    next_id: u32,
    revision: u64,
}
impl Document {
    pub fn new(size: (u32, u32)) -> Result<Self> {
        Self::restore(size, vec![Scene::default()], 0)
    }
    pub fn restore(size: (u32, u32), steps: Vec<Scene>, cursor: usize) -> Result<Self> {
        if steps.len() > HISTORY_LIMIT + 1 || cursor >= steps.len() {
            return Err("invalid_history");
        }
        let mut max = 0;
        let mut checked = std::collections::HashSet::new();
        for s in &steps {
            s.validate(size)?;
            let mut ids = std::collections::HashSet::new();
            for (list, brush) in [(&s.objects, false), (&s.brushes, true)] {
                for o in list {
                    if o.kind.brush() != brush || !ids.insert(o.id) {
                        return Err("invalid_history");
                    }
                    if checked.insert(Arc::as_ptr(o)) {
                        o.check()?;
                    }
                    max = max.max(o.id);
                }
            }
        }
        Ok(Self {
            size,
            steps,
            cursor,
            saved: Some(cursor),
            next_id: max + 1,
            revision: 0,
        })
    }
    pub fn scene(&self) -> &Scene {
        &self.steps[self.cursor]
    }
    pub fn steps(&self) -> &[Scene] {
        &self.steps
    }
    pub fn cursor(&self) -> usize {
        self.cursor
    }
    pub fn size(&self) -> (u32, u32) {
        self.size
    }
    pub fn dirty(&self) -> bool {
        self.saved != Some(self.cursor)
    }
    pub fn can_undo(&self) -> bool {
        self.cursor > 0
    }
    pub fn can_redo(&self) -> bool {
        self.cursor + 1 < self.steps.len()
    }
    pub fn revision(&self) -> u64 {
        self.revision
    }
    pub fn mark_saved(&mut self) {
        self.saved = Some(self.cursor);
    }
    pub fn history(&mut self, redo: bool) -> Result<()> {
        if redo && self.can_redo() {
            self.cursor += 1;
        } else if !redo && self.can_undo() {
            self.cursor -= 1;
        } else {
            return Err("history_boundary");
        }
        self.revision += 1;
        Ok(())
    }
    pub fn copy_object(&self, id: u32) -> Result<Clipping> {
        let scene = self.scene();
        let mut obj = scene.object(id).ok_or("missing_object")?.clone();
        obj.placement = obj.placement.then(scene.validate(self.size)?.transform);
        Ok(Clipping(obj))
    }
    pub fn apply(&mut self, action: Action) -> Result<Option<u32>> {
        let mut s = self.scene().clone();
        let layout = s.validate(self.size)?;
        let mut selected = None;
        let mut added = false;
        match action {
            Action::Settings(settings) => s.settings = settings,
            Action::Turn(cw) => s.settings.geometry.quarter_turn(cw),
            Action::Flip(x) => s.settings.geometry.flip(x),
            Action::Trim(angle) => {
                s.settings.geometry.angle = angle;
                s.settings.geometry.trim(self.size);
                s.settings.geometry.output = None;
            }
            Action::Resize {
                width,
                height,
                percent,
                locked,
                by_height,
            } => s
                .settings
                .geometry
                .resize(self.size, width, height, percent, locked, by_height)?,
            Action::Insert(kind, points, style, text) => {
                let o = Arc::new(Object::create(
                    self.next_id,
                    kind,
                    points,
                    style,
                    text,
                    layout,
                )?);
                added = true;
                if kind.brush() {
                    s.brushes.push(o);
                } else {
                    selected = Some(o.id);
                    s.objects.push(o);
                }
            }
            Action::Paste(Clipping(mut obj), at) => {
                let center = obj.placement.apply(obj.rect().center());
                obj.id = self.next_id;
                obj.visible = true;
                obj.locked = false;
                obj.placement = obj
                    .placement
                    .then(Matrix::translate(at.x - center.x, at.y - center.y))
                    .then(layout.transform.inverse()?);
                obj.check()?;
                selected = Some(obj.id);
                added = true;
                s.objects.push(Arc::new(obj));
            }
            Action::Mask(m) => {
                s.mask = Some(m);
                s.brushes.clear();
            }
            Action::ClearMask => {
                s.mask = None;
                s.brushes.clear();
                s.settings.background = None;
                s.settings.feather = 0.;
            }
            Action::Reset => s = Scene::default(),
            Action::Change(id, _, _)
            | Action::Transform(id, _)
            | Action::Duplicate(id)
            | Action::Delete(id)
            | Action::Raise(id, _)
            | Action::Visibility(id)
            | Action::Lock(id) => {
                let i = s
                    .objects
                    .iter()
                    .position(|o| o.id == id)
                    .ok_or("missing_object")?;
                let mut obj = (*s.objects[i]).clone();
                if obj.locked && !matches!(action, Action::Lock(_) | Action::Visibility(_)) {
                    return Err("locked_object");
                }
                selected = Some(id);
                let transform = |m: Matrix| {
                    layout
                        .transform
                        .then(m)
                        .then(layout.transform.inverse().expect("validated geometry"))
                };
                match action {
                    Action::Change(_, style, caption) => {
                        if obj.kind == Kind::Text {
                            obj.size.1 = Rect::around(&obj.points)
                                .h
                                .max(caption.height(style.font_size));
                            obj.text = caption.text;
                        }
                        obj.style = style;
                    }
                    Action::Transform(_, m) => obj.transform(m, layout)?,
                    Action::Duplicate(_) => {
                        obj.id = self.next_id;
                        let dx = (layout.width.min(layout.height) as f32 / 40.).max(1.);
                        obj.placement = obj.placement.then(transform(Matrix::translate(dx, dx)));
                        selected = Some(obj.id);
                        added = true;
                    }
                    Action::Delete(_) => {
                        s.objects.remove(i);
                        selected = None;
                    }
                    Action::Raise(_, up) => {
                        let j = if up {
                            (i + 1).min(s.objects.len() - 1)
                        } else {
                            i.saturating_sub(1)
                        };
                        s.objects.swap(i, j);
                    }
                    Action::Visibility(_) => obj.visible = !obj.visible,
                    Action::Lock(_) => obj.locked = !obj.locked,
                    _ => unreachable!(),
                }
                obj.check()?;
                if added {
                    s.objects.insert(i + 1, Arc::new(obj));
                } else if s.objects.get(i).is_some_and(|o| o.id == id) {
                    s.objects[i] = Arc::new(obj);
                }
            }
        }
        s.validate(self.size)?;
        if &s == self.scene() {
            return Ok(selected);
        }
        if added {
            self.next_id += 1;
        }
        if self.saved.is_some_and(|n| n > self.cursor) {
            self.saved = None;
        }
        self.steps.truncate(self.cursor + 1);
        self.steps.push(s);
        if self.steps.len() > HISTORY_LIMIT + 1 {
            self.steps.remove(0);
            self.saved = self.saved.and_then(|i| i.checked_sub(1));
        } else {
            self.cursor += 1;
        }
        self.revision += 1;
        Ok(selected)
    }
}
