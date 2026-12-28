//! App-wide drawing preferences. A missing dimension is relative to the
//! shorter image edge until the user sets a size. No document content here.
use super::{Alignment, ArrowHead, Kind, Style};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Drawing {
    pub stroke: u32,
    pub fill: Option<u32>,
    pub thickness: Option<u32>,
    pub dashed: bool,
    pub opacity: u32,
    pub head: ArrowHead,
    pub head_scale: u32,
    pub marker_color: u32,
    pub marker_size: Option<u32>,
    pub marker_opacity: u32,
    pub text_color: u32,
    pub text_background: Option<u32>,
    pub outline: Option<u32>,
    pub outline_size: Option<u32>,
    pub font: String,
    pub font_size: Option<u32>,
    pub bold: bool,
    pub align: Alignment,
    pub recent: Vec<u32>,
}

impl Default for Drawing {
    fn default() -> Self {
        let style = Style::default();
        Self {
            stroke: style.stroke,
            fill: None,
            thickness: None,
            dashed: false,
            opacity: 100,
            head: style.head,
            head_scale: style.head_scale as u32,
            marker_color: 0xffda13,
            marker_size: None,
            marker_opacity: 42,
            text_color: 0x17212f,
            text_background: None,
            outline: Some(0xffffff),
            outline_size: None,
            font: String::new(),
            font_size: None,
            bold: false,
            align: Alignment::Left,
            recent: vec![],
        }
    }
}

impl Drawing {
    pub fn normalized(mut self) -> Self {
        self.stroke &= 0xffffff;
        self.marker_color &= 0xffffff;
        self.text_color &= 0xffffff;
        for color in [&mut self.fill, &mut self.outline, &mut self.text_background] {
            *color = color.filter(|c| *c <= 0xffffff);
        }
        self.opacity = self.opacity.min(100);
        self.marker_opacity = self.marker_opacity.min(100);
        self.head_scale = self.head_scale.clamp(1, 20);
        for size in [
            &mut self.thickness,
            &mut self.marker_size,
            &mut self.outline_size,
            &mut self.font_size,
        ] {
            *size = size.map(|n| n.clamp(1, 2048));
        }
        if self.font.len() > 256 {
            self.font.clear()
        }
        let mut recent = Vec::new();
        for color in self.recent {
            if color <= 0xffffff && !recent.contains(&color) {
                recent.push(color);
            }
            if recent.len() == 14 {
                break;
            }
        }
        self.recent = recent;
        self
    }
    pub fn style(&self, kind: Kind, shorter: u32) -> Style {
        let size = |fixed: Option<u32>, ratio: f32| {
            fixed.map_or_else(
                || (shorter as f32 / ratio).round().clamp(1., 2048.),
                |s| s as f32,
            )
        };
        let mut s = Style {
            stroke: self.stroke,
            thickness: size(self.thickness, 180.),
            opacity: self.opacity as f32 / 100.,
            ..Style::default()
        };
        match kind {
            Kind::Text => {
                s.stroke = self.text_color;
                s.fill = self.text_background;
                s.outline = self.outline;
                s.thickness = size(self.outline_size, 180.);
                s.font = self.font.clone();
                s.font_size = self
                    .font_size
                    .map_or_else(|| size(None, 14.).max(8.), |n| n as f32);
                s.bold = self.bold;
                s.align = self.align;
            }
            Kind::Marker => {
                s.stroke = self.marker_color;
                s.opacity = self.marker_opacity as f32 / 100.;
                s.thickness = size(self.marker_size, 28.);
            }
            Kind::Erase | Kind::Restore => {
                s = Style {
                    thickness: size(None, 16.),
                    ..Style::default()
                };
            }
            Kind::Pen => {}
            _ => {
                s.dashed = self.dashed;
                if !kind.line() {
                    s.fill = self.fill;
                }
                if matches!(kind, Kind::Arrow | Kind::DoubleArrow) {
                    s.head = self.head;
                    s.head_scale = self.head_scale as f32;
                }
            }
        }
        s
    }

    pub fn color(&mut self, color: u32) {
        if color > 0xffffff {
            return;
        }
        self.recent.retain(|&c| c != color);
        self.recent.insert(0, color);
        self.recent.truncate(14);
    }

    /// Selecting a historical object must not import unrelated formatting.
    /// Compare with its own style, not with the defaults for the next mark.
    pub fn remember(&mut self, kind: Kind, old: &Style, new: &Style) {
        if kind.brush() || !new.valid() {
            return;
        }
        let text = kind == Kind::Text;
        let marker = kind == Kind::Marker;
        if old.stroke != new.stroke {
            if marker {
                self.marker_color = new.stroke;
            } else if text {
                self.text_color = new.stroke;
            } else {
                self.stroke = new.stroke;
            }
            self.color(new.stroke);
        }
        if old.thickness != new.thickness {
            let size = Some(new.thickness.round().max(1.) as u32);
            if marker {
                self.marker_size = size;
            } else if text {
                self.outline_size = size;
            } else {
                self.thickness = size;
            }
        }
        if old.opacity != new.opacity {
            let percent = (new.opacity * 100.).round() as u32;
            if marker {
                self.marker_opacity = percent;
            } else {
                self.opacity = percent;
            }
        }
        if !kind.line() && !kind.stroke() && old.fill != new.fill {
            if text {
                self.text_background = new.fill;
            } else {
                self.fill = new.fill;
            }
            if let Some(c) = new.fill {
                self.color(c);
            }
        }
        if !text && !kind.stroke() && old.dashed != new.dashed {
            self.dashed = new.dashed;
        }
        if matches!(kind, Kind::Arrow | Kind::DoubleArrow) {
            if old.head != new.head {
                self.head = new.head;
            }
            if old.head_scale != new.head_scale {
                self.head_scale = new.head_scale.round() as u32;
            }
        }
        if text {
            if old.outline != new.outline {
                self.outline = new.outline;
                if let Some(c) = new.outline {
                    self.color(c);
                }
            }
            if old.font != new.font {
                self.font.clone_from(&new.font);
            }
            if old.font_size != new.font_size {
                self.font_size = Some(new.font_size.round() as u32);
            }
            if old.bold != new.bold {
                self.bold = new.bold;
            }
            if old.align != new.align {
                self.align = new.align;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changed_fields_are_shared_by_purpose_only() {
        let mut d = Drawing::default();
        let marker = d.style(Kind::Marker, 400);
        let old = Style {
            stroke: 0xabc,
            ..Style::default()
        };
        let new = Style {
            thickness: 14.,
            head_scale: 9.,
            ..old.clone()
        };
        d.remember(Kind::Arrow, &old, &new);
        assert_eq!(d.style(Kind::Pen, 800).thickness, 14.);
        assert_eq!(d.style(Kind::Rect, 800).stroke, Style::default().stroke);
        assert_eq!(d.style(Kind::DoubleArrow, 800).head_scale, 9.);
        assert_eq!(marker, d.style(Kind::Marker, 400));
        d.remember(
            Kind::Marker,
            &marker,
            &Style {
                stroke: 4,
                opacity: 0.55,
                thickness: 20.,
                ..marker.clone()
            },
        );
        assert_eq!(d.style(Kind::Pen, 400).opacity, 1.);
        assert_eq!(d.style(Kind::Marker, 800).thickness, 20.);
        assert_eq!(d.style(Kind::Marker, 800).opacity, 0.55);
        assert_eq!(d.recent, vec![4]);
        for c in 0..25 {
            d.color(c);
        }
        d.color(20);
        assert_eq!(&d.recent[..3], &[20, 24, 23]);
        assert_eq!(d.recent.len(), 14);
        assert_eq!(d.clone().normalized(), d);
    }
}
