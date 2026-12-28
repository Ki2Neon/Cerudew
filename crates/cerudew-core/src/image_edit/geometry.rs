//! Coordinates are pixel edges. EXIF orientation is applied once, before any
//! editing. The crop is a fraction of the oriented, rotated bounding rectangle.
use super::Result;

pub const MAX_EDGE: u32 = 32768;
pub const MAX_PIXELS: u64 = 64_000_000;

pub fn dimensions(w: u32, h: u32) -> Result<()> {
    if w == 0 || h == 0 || w.max(h) > MAX_EDGE || w as u64 * h as u64 > MAX_PIXELS {
        Err("image_dimensions")
    } else {
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub x: f32,
    pub y: f32,
    pub pressure: f32,
}
impl Point {
    pub fn at(x: f32, y: f32) -> Self {
        Self { x, y, pressure: 1. }
    }
    pub fn valid(self) -> bool {
        self.x.abs() <= 1e7 && self.y.abs() <= 1e7 && (0.0..=1.).contains(&self.pressure)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}
impl Rect {
    pub const FULL: Self = Self {
        x: 0.,
        y: 0.,
        w: 1.,
        h: 1.,
    };
    pub fn center(self) -> Point {
        Point::at(self.x + self.w / 2., self.y + self.h / 2.)
    }
    pub fn corners(self) -> [Point; 4] {
        [
            Point::at(self.x, self.y),
            Point::at(self.x + self.w, self.y),
            Point::at(self.x + self.w, self.y + self.h),
            Point::at(self.x, self.y + self.h),
        ]
    }
    pub fn around(p: &[Point]) -> Self {
        let mut min = Point::at(f32::INFINITY, f32::INFINITY);
        let mut max = Point::at(f32::NEG_INFINITY, f32::NEG_INFINITY);
        for a in p {
            min.x = min.x.min(a.x);
            min.y = min.y.min(a.y);
            max.x = max.x.max(a.x);
            max.y = max.y.max(a.y);
        }
        Self {
            x: min.x,
            y: min.y,
            w: max.x - min.x,
            h: max.y - min.y,
        }
    }
}

/// Column-vector affine matrix, also used by tiny-skia and CSS matrix().
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Matrix(pub [f32; 6]);
impl Matrix {
    pub const ID: Self = Self([1., 0., 0., 1., 0., 0.]);
    pub fn apply(self, p: Point) -> Point {
        let [a, b, c, d, e, f] = self.0;
        Point {
            x: a * p.x + c * p.y + e,
            y: b * p.x + d * p.y + f,
            ..p
        }
    }
    pub fn inverse(self) -> Result<Self> {
        let [a, b, c, d, e, f] = self.0;
        let det = a * d - b * c;
        if !det.is_finite() || det.abs() < 1e-12 || !self.0.iter().all(|v| v.is_finite()) {
            return Err("invalid_transform");
        }
        Ok(Self([
            d / det,
            -b / det,
            -c / det,
            a / det,
            (c * f - d * e) / det,
            (b * e - a * f) / det,
        ]))
    }
    /// Apply self first, then next.
    pub fn then(self, next: Self) -> Self {
        let [a, b, c, d, e, f] = self.0;
        let [g, h, i, j, k, l] = next.0;
        Self([
            g * a + i * b,
            h * a + j * b,
            g * c + i * d,
            h * c + j * d,
            g * e + i * f + k,
            h * e + j * f + l,
        ])
    }
    pub fn translate(x: f32, y: f32) -> Self {
        Self([1., 0., 0., 1., x, y])
    }
    pub fn scale(w: f32, h: f32) -> Self {
        Self([w, 0., 0., h, 0., 0.])
    }
    pub fn rotate(deg: f32) -> Self {
        let (s, c) = deg.to_radians().sin_cos();
        let snap = |v: f32| if v.abs() < 1e-6 { 0. } else { v };
        Self([snap(c), snap(s), -snap(s), snap(c), 0., 0.])
    }
    pub fn bounds(self, rect: Rect) -> Rect {
        Rect::around(&rect.corners().map(|p| self.apply(p)))
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Geometry {
    pub angle: f32,
    pub flip_x: bool,
    pub flip_y: bool,
    pub crop: Rect,
    pub output: Option<(u32, u32)>,
}
impl Default for Geometry {
    fn default() -> Self {
        Self {
            angle: 0.,
            flip_x: false,
            flip_y: false,
            crop: Rect::FULL,
            output: None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Layout {
    pub width: u32,
    pub height: u32,
    pub natural: (f32, f32),
    pub extent: (f32, f32),
    pub transform: Matrix,
}

impl Geometry {
    /// Map the two ends of a displayed guideline back through crop, aspect
    /// changes and reflections. Choose the nearest horizontal orientation.
    pub fn level(self, size: (u32, u32), line: [f32; 4]) -> Result<f32> {
        let inv = self.layout(size)?.transform.inverse()?;
        let [x, y, u, v] = line;
        let a = inv.apply(Point::at(x, y));
        let b = inv.apply(Point::at(u, v));
        if !a.valid() || !b.valid() || (u - x).hypot(v - y) < 0.01 {
            return Err("invalid_path");
        }
        let target = -(b.y - a.y).atan2(b.x - a.x).to_degrees();
        Ok((target + 180. * ((self.angle - target) / 180.).round() + 180.).rem_euclid(360.) - 180.)
    }

    pub fn corrected(self, tilt: f32) -> f32 {
        (tilt + 90. * ((self.angle - tilt) / 90.).round() + 180.).rem_euclid(360.) - 180.
    }

    pub fn layout(self, (width, height): (u32, u32)) -> Result<Layout> {
        dimensions(width, height)?;
        let (w, h) = (width as f32, height as f32);
        let r = self.crop;
        if !(self.angle.abs() <= 360.
            && r.x >= 0.
            && r.y >= 0.
            && r.w > 0.
            && r.h > 0.
            && r.x + r.w <= 1.00001
            && r.y + r.h <= 1.00001)
        {
            return Err("invalid_crop");
        }
        let rotate = Matrix::rotate(self.angle).then(Matrix::scale(
            if self.flip_x { -1. } else { 1. },
            if self.flip_y { -1. } else { 1. },
        ));
        let b = rotate.bounds(Rect { x: 0., y: 0., w, h });
        let (cw, ch) = (r.w * b.w, r.h * b.h);
        if cw < 0.499 || ch < 0.499 {
            return Err("invalid_crop");
        }
        let (ow, oh) = self
            .output
            .unwrap_or((cw.round().max(1.) as u32, ch.round().max(1.) as u32));
        dimensions(ow, oh)?;
        let transform = rotate
            .then(Matrix::translate(-b.x - r.x * b.w, -b.y - r.y * b.h))
            .then(Matrix::scale(ow as f32 / cw, oh as f32 / ch));
        Ok(Layout {
            width: ow,
            height: oh,
            natural: (cw, ch),
            extent: (b.w, b.h),
            transform,
        })
    }
    /// Largest centered, axis-aligned rectangle inside a rotated photograph.
    pub fn trim(&mut self, (w, h): (u32, u32)) {
        let (w, h) = (w as f32, h as f32);
        let (s, c) = self.angle.to_radians().sin_cos();
        let (s, c) = (s.abs(), c.abs());
        if s.min(c) < 1e-6 {
            self.crop = Rect::FULL;
            return;
        }
        let (cw, ch) = if w.min(h) <= 2. * s * c * w.max(h) || (s - c).abs() < 1e-6 {
            let half = w.min(h) / 2.;
            if w >= h {
                (half / s, half / c)
            } else {
                (half / c, half / s)
            }
        } else {
            let d = c * c - s * s;
            ((w * c - h * s) / d, (h * c - w * s) / d)
        };
        let (nw, nh) = (
            (cw / (w * c + h * s)).min(1.),
            (ch / (w * s + h * c)).min(1.),
        );
        self.crop = Rect {
            x: (1. - nw) / 2.,
            y: (1. - nh) / 2.,
            w: nw,
            h: nh,
        };
    }
    pub fn quarter_turn(&mut self, clockwise: bool) {
        let dir = if clockwise ^ self.flip_x ^ self.flip_y {
            90.
        } else {
            -90.
        };
        self.angle = (self.angle + dir + 180.).rem_euclid(360.) - 180.;
        let Rect { x, y, w, h } = self.crop;
        self.crop = if clockwise {
            Rect {
                x: (1. - y - h).max(0.),
                y: x,
                w: h,
                h: w,
            }
        } else {
            Rect {
                x: y,
                y: (1. - x - w).max(0.),
                w: h,
                h: w,
            }
        };
        self.output = self.output.map(|(w, h)| (h, w));
    }
    pub fn flip(&mut self, horizontal: bool) {
        if horizontal {
            self.flip_x = !self.flip_x;
            self.crop.x = (1. - self.crop.x - self.crop.w).max(0.);
        } else {
            self.flip_y = !self.flip_y;
            self.crop.y = (1. - self.crop.y - self.crop.h).max(0.);
        }
    }
    pub fn resize(
        &mut self,
        size: (u32, u32),
        width: f32,
        height: f32,
        percent: bool,
        locked: bool,
        by_height: bool,
    ) -> Result<()> {
        let (w, h) = self.layout(size)?.natural;
        let (mut x, mut y) = if percent {
            (width * w / 100., height * h / 100.)
        } else {
            (width, height)
        };
        if locked {
            if by_height {
                x = y * w / h
            } else {
                y = x * h / w
            }
        }
        let target = (x.round() as u32, y.round() as u32);
        dimensions(target.0, target.1)?;
        self.output = Some(target);
        Ok(())
    }
}
