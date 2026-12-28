use super::*;
use cssparser::color::all_named_colors;

/// Session-scoped intent. Pointer coordinates are normalized to the color
/// plane, independent of DPI, device and editor layout.
pub enum ColorIntent<'a> {
    Text(&'a str),
    Format(&'a str),
    Channel(usize, &'a str),
    Hue(f32),
    Plane { saturation: f32, brightness: f32 },
    Alpha(f32),
}

pub struct ColorView {
    pub source: String,
    pub css: String,
    pub opaque: String,
    pub format: &'static str,
    pub labels: [&'static str; 3],
    pub channels: [String; 3],
    pub units: [String; 3],
    pub hue: f32,
    pub saturation: f32,
    pub brightness: f32,
    pub hue_css: String,
    pub alpha: f32,
    pub outside_srgb: bool,
    pub clipped: bool,
    pub can_name: bool,
}

#[derive(Clone)]
pub struct ColorEdit {
    template: String,
    syntax: Literal,
    source: String,
    // Replacing a function with a HEX literal leaves its comments next to it.
    trailing_comments: String,
    // Keep the unrounded color across format changes and pointer updates.
    value: DynamicColor,
    hsv: [f32; 3],
    p3_plane: bool,
    clipped: bool,
}

fn decimal(v: f32) -> String {
    if v.abs() < 0.0000005 {
        return "0".to_owned();
    }
    if (v - v.round()).abs() <= v.abs() * f32::EPSILON * 2. {
        return v.round().to_string();
    }
    format!("{v:.6}")
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_owned()
}

fn outside_srgb(c: DynamicColor) -> bool {
    c.convert(Space::Srgb).components[..3]
        .iter()
        .any(|&n| !(-0.00001..=1.00001).contains(&n))
}

fn bytes(c: DynamicColor) -> [u8; 4] {
    c.convert(Space::Srgb)
        .components
        .map(|n| (n * 255.).round().clamp(0., 255.) as u8)
}

fn named(c: DynamicColor) -> Option<&'static str> {
    let rgb = c.convert(Space::Srgb).components;
    let [r, g, b, a] = bytes(c);
    if rgb
        .iter()
        .zip([r, g, b, a])
        .any(|(n, byte)| (n - byte as f32 / 255.).abs() > 0.00001)
    {
        return None;
    }
    match a {
        0 if [r, g, b] == [0; 3] => Some("transparent"),
        255 => all_named_colors()
            .find(|(_, value)| *value == (r, g, b))
            .map(|(id, _)| id),
        _ => None,
    }
}

fn hex(c: DynamicColor, template: &str) -> String {
    let mut out = String::from("#");
    let channels = bytes(c);
    let len = if channels[3] < 255 || matches!(template.len(), 5 | 9) {
        4
    } else {
        3
    };
    let original_short = matches!(template.len(), 4 | 5);
    let short = original_short && channels[..len].iter().all(|n| n % 17 == 0);
    let upper = template.bytes().any(|b| b.is_ascii_uppercase());
    for (index, n) in channels[..len].iter().enumerate() {
        let digits = if short {
            format!("{:x}", n / 17)
        } else {
            format!("{n:02x}")
        };
        for ch in digits.chars() {
            let pos = if original_short { index + 1 } else { out.len() };
            let uppercase = match template.as_bytes().get(pos) {
                Some(c) if c.is_ascii_alphabetic() => c.is_ascii_uppercase(),
                _ => upper,
            };
            out.push(if uppercase {
                ch.to_ascii_uppercase()
            } else {
                ch
            });
        }
    }
    out
}

fn default_template(format: &str) -> Option<String> {
    Some(match format {
        "hex" => "#000000".into(),
        "named" => "black".into(),
        "rgb" => "rgb(0 0 0)".into(),
        "rgba" => "rgba(0, 0, 0, 1)".into(),
        "hsl" => "hsl(0 0% 0%)".into(),
        "hsla" => "hsla(0, 0%, 0%, 1)".into(),
        "hwb" => "hwb(0 0% 0%)".into(),
        "lab" | "lch" | "oklab" | "oklch" => format!("{format}(0% 0 0)"),
        _ if PROFILES.iter().any(|(id, _)| *id == format) => format!("color({format} 0 0 0)"),
        _ => return None,
    })
}

fn literal(raw: &str) -> Option<Literal> {
    if raw.contains("/*") || raw.contains("//") {
        parse(&crate::cerudew_syntax::mask_comments(raw))
    } else {
        parse(raw)
    }
}

fn serialize(c: DynamicColor, template: &str, syntax: &Literal) -> String {
    if c.cs == syntax.color.cs && c.components == syntax.color.components {
        return template.to_owned();
    }
    match syntax.format {
        "hex" => return hex(c, template),
        "named" => return named(c).map_or_else(|| hex(c, ""), str::to_owned),
        _ => {}
    }
    let mut result = String::with_capacity(template.len() + 24);
    let components = c.convert(syntax.color.cs).components;
    let mut pos = 0;
    for (i, field) in syntax.fields.iter().enumerate() {
        if components[i] == syntax.color.components[i] {
            continue;
        }
        result.push_str(&template[pos..field.digits.start]);
        let mut number = decimal(components[i] / field.scale);
        if template[field.digits.clone()]
            .trim_start_matches(['-', '+'])
            .starts_with('.')
        {
            if number.starts_with("0.") {
                number.remove(0);
            }
            if number.starts_with("-0.") {
                number.remove(1);
            }
        }
        result.push_str(&number);
        pos = field.digits.end;
    }
    if syntax.fields.len() == 3 && components[3] < 1. {
        result.push_str(&template[pos..template.len() - 1]);
        result.push_str(if syntax.legacy {
            if template.contains(", ") {
                ", "
            } else {
                ","
            }
        } else {
            " / "
        });
        result.push_str(&decimal(components[3]));
        result.push(')');
    } else {
        result.push_str(&template[pos..]);
    }
    result
}

fn plane(c: DynamicColor, p3: bool, old_hue: f32) -> [f32; 3] {
    let cs = if p3 { Space::DisplayP3 } else { Space::Srgb };
    let rgb = color(Space::Srgb, c.convert(cs).clip().components);
    let [h, w, b, _] = rgb.convert(Space::Hwb).components;
    let v = (1. - b / 100.).clamp(0., 1.);
    let s = if v == 0. {
        0.
    } else {
        (1. - w / (v * 100.)).clamp(0., 1.)
    };
    let hue = if s > 0.00001 && h.is_finite() {
        h.rem_euclid(360.)
    } else if is_hue(c.cs, 0) {
        c.components[0]
    } else if is_hue(c.cs, 2) {
        c.components[2]
    } else {
        old_hue
    };
    [hue, s, v]
}

fn from_plane([h, s, v]: [f32; 3], alpha: f32, p3: bool) -> DynamicColor {
    let hwb = color(Space::Hwb, [h, 100. * v * (1. - s), 100. * (1. - v), alpha]);
    let mut rgb = hwb.convert(Space::Srgb).clip();
    if p3 {
        rgb.cs = Space::DisplayP3;
    }
    rgb
}

fn finite(c: DynamicColor) -> bool {
    c.components
        .iter()
        .chain(c.convert(Space::Srgb).components.iter())
        .all(|v| v.is_finite())
}

impl ColorEdit {
    pub fn open(raw: &str) -> Option<Self> {
        let syntax = literal(raw)?;
        let value = syntax.color;
        if !finite(value) {
            return None;
        }
        let p3_plane = value.cs == Space::DisplayP3 || outside_srgb(value);
        Some(Self {
            template: raw.to_owned(),
            syntax,
            source: raw.to_owned(),
            value,
            trailing_comments: String::new(),
            hsv: plane(value, p3_plane, 0.),
            p3_plane,
            clipped: false,
        })
    }

    /// Invalid draft input leaves the last valid source and controls intact.
    pub fn apply(&mut self, action: ColorIntent<'_>) -> Option<ColorView> {
        let mut next = self.clone();
        next.update(action)?;
        let view = next.view();
        *self = next;
        Some(view)
    }

    fn preserve_comments(&mut self) {
        for comment in crate::cerudew_syntax::comments(&self.template) {
            self.trailing_comments.push(' ');
            let raw = &self.template[comment.span];
            self.trailing_comments.push_str(raw);
            // A line comment must not consume the next directive field.
            if raw.starts_with("//") {
                self.trailing_comments.push('\n');
            }
        }
    }

    fn update(&mut self, action: ColorIntent<'_>) -> Option<()> {
        let mut c = self.value;
        let mut reset_plane = false;
        match action {
            ColorIntent::Text(raw) => {
                let raw = raw.trim();
                if raw.chars().any(char::is_control) || parse(raw).is_none() {
                    return None;
                }
                self.preserve_comments();
                let mut next = Self::open(raw)?;
                next.trailing_comments = std::mem::take(&mut self.trailing_comments);
                *self = next;
                return Some(());
            }
            ColorIntent::Format(id) => {
                if id == "named" && named(c).is_none() {
                    return None;
                }
                if id == self.syntax.format {
                    return Some(());
                }
                self.preserve_comments();
                self.template = default_template(id)?;
                self.syntax = parse(&self.template)?;
                self.clipped = outside_srgb(c)
                    && matches!(id, "hex" | "rgb" | "rgba" | "hsl" | "hsla" | "hwb");
                if self.clipped {
                    c = c.convert(Space::Srgb).clip();
                }
                reset_plane = true;
            }
            ColorIntent::Channel(i, input) if i < 3 => {
                let input = input.trim();
                let (n, _, digits) = component(input, Space::Srgb, false, 0)?;
                if digits != input.len() {
                    return None;
                }
                c = c.convert(self.syntax.color.cs);
                let scale = self.syntax.fields.get(i).map_or(1. / 255., |f| f.scale);
                c.components[i] = n * scale;
                if !finite(c) {
                    return None;
                }
                if !PROFILES.iter().any(|(id, _)| *id == self.syntax.format) {
                    c = c.clip();
                }
                if is_hue(c.cs, i) {
                    c.components[i] = c.components[i].rem_euclid(360.);
                }
                reset_plane = true;
            }
            ColorIntent::Alpha(a) if (0.0..=1.0).contains(&a) => c.components[3] = a,
            ColorIntent::Hue(h) if (0.0..=360.).contains(&h) => {
                self.hsv[0] = h;
                if is_hue(c.cs, 0) {
                    c.components[0] = h;
                } else {
                    c = from_plane(self.hsv, c.components[3], self.p3_plane);
                }
            }
            ColorIntent::Plane {
                saturation,
                brightness,
            } if (0.0..=1.0).contains(&saturation) && (0.0..=1.0).contains(&brightness) => {
                self.hsv[1] = saturation;
                self.hsv[2] = brightness;
                c = from_plane(self.hsv, c.components[3], self.p3_plane);
                // An achromatic RGB triple cannot carry the selected hue.
                if is_hue(self.syntax.color.cs, 0) {
                    c = c.convert(self.syntax.color.cs);
                    c.components[0] = self.hsv[0];
                }
            }
            _ => return None,
        }
        c = c.convert(self.syntax.color.cs);
        if !finite(c) {
            return None;
        }
        self.source = serialize(c, &self.template, &self.syntax);
        // Only HEX quantizes to bytes. Reparse the selected representation so
        // the displayed components track rounding, including a 4-digit alpha.
        let written = literal(&self.source)?;
        if !finite(written.color) {
            return None;
        }
        self.value = if written.format == "hex" {
            written.color
        } else {
            c
        };
        if reset_plane {
            self.p3_plane = c.cs == Space::DisplayP3 || outside_srgb(c);
            self.hsv = plane(self.value, self.p3_plane, self.hsv[0]);
        }
        Some(())
    }

    pub fn view(&self) -> ColorView {
        let syntax = literal(&self.source).expect("only validated colors are committed");
        let format = syntax.format;
        let css =
            crate::cerudew_syntax::mask_comments(&self.source).replace(['\r', '\n', '\t'], " ");
        let (labels, channels) = if syntax.fields.is_empty() {
            let [r, g, b, _] = bytes(self.value);
            (["R", "G", "B"], [r, g, b].map(|v| v.to_string()))
        } else {
            let labels = match self.value.cs {
                Space::Hsl => ["H", "S", "L"],
                Space::Hwb => ["H", "W", "B"],
                Space::Lab | Space::Oklab => ["L", "a", "b"],
                Space::Lch | Space::Oklch => ["L", "C", "H"],
                Space::XyzD50 | Space::XyzD65 => ["X", "Y", "Z"],
                _ => ["R", "G", "B"],
            };
            (
                labels,
                std::array::from_fn(|i| css[syntax.fields[i].digits.clone()].to_owned()),
            )
        };
        let units = std::array::from_fn(|i| {
            syntax.fields.get(i).map_or_else(String::new, |f| {
                css[f.digits.end..]
                    .chars()
                    .take_while(|c| c.is_ascii_alphabetic() || *c == '%')
                    .collect()
            })
        });
        let [hue, saturation, brightness] = self.hsv;
        let hue_css = if self.p3_plane {
            let [r, g, b, _] = from_plane([hue, 1., 1.], 1., true).components;
            format!("color(display-p3 {r} {g} {b})")
        } else {
            format!("hsl({hue} 100% 50%)")
        };
        let mut opaque = syntax.color;
        opaque.components[3] = 1.;
        let opaque = if syntax.fields.is_empty() {
            hex(opaque, "")
        } else {
            serialize(opaque, &css, &syntax)
        };
        ColorView {
            source: self.source.clone() + &self.trailing_comments,
            css,
            opaque,
            format,
            labels,
            channels,
            units,
            hue,
            saturation,
            brightness,
            hue_css,
            alpha: syntax.color.components[3],
            outside_srgb: outside_srgb(self.value),
            clipped: self.clipped,
            can_name: named(self.value).is_some(),
        }
    }
}
