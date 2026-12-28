//! Fixed CSS colors shared by the editor and renderer. Only numeric tokens
//! and the listed spaces cross the CSS boundary. A display-dependent value
//! (currentColor, var, etc.) never becomes an editable literal.
use color::{ColorSpaceTag as Space, DynamicColor};
use cssparser::{
    color::{parse_hash_color, parse_named_color},
    Parser, ParserInput, Token,
};
use std::ops::Range;

mod picker;
pub use picker::{ColorEdit, ColorIntent, ColorView};

const PROFILES: &[(&str, Space)] = &[
    ("srgb", Space::Srgb),
    ("srgb-linear", Space::LinearSrgb),
    ("display-p3", Space::DisplayP3),
    ("a98-rgb", Space::A98Rgb),
    ("prophoto-rgb", Space::ProphotoRgb),
    ("rec2020", Space::Rec2020),
    ("xyz-d50", Space::XyzD50),
    ("xyz-d65", Space::XyzD65),
    ("xyz", Space::XyzD65),
];

const FUNCTIONS: &[(&str, Space)] = &[
    ("rgb", Space::Srgb),
    ("rgba", Space::Srgb),
    ("hsl", Space::Hsl),
    ("hsla", Space::Hsl),
    ("hwb", Space::Hwb),
    ("lab", Space::Lab),
    ("lch", Space::Lch),
    ("oklab", Space::Oklab),
    ("oklch", Space::Oklch),
];

pub(crate) fn is_value_function(name: &str) -> bool {
    name.eq_ignore_ascii_case("var")
        || name.eq_ignore_ascii_case("color")
        || FUNCTIONS
            .iter()
            .any(|(id, _)| name.eq_ignore_ascii_case(id))
}

/// Split a shadow at top-level whitespace only. Invalid or nested expressions
/// are rejected by the length and color parsers, not evaluated as CSS.
pub(crate) fn shadow_parts(raw: &str) -> impl Iterator<Item = &str> {
    let mut depth = 0usize;
    raw.split(move |c: char| {
        match c {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            _ => {}
        }
        depth == 0 && c.is_whitespace()
    })
    .filter(|part| !part.is_empty())
}

pub(crate) fn fixed_css(raw: &str) -> Option<String> {
    let literal = parse(raw)?;
    Some(if literal.format == "named" {
        raw.to_ascii_lowercase()
    } else {
        raw.replace(['\t', '\r', '\n'], " ")
    })
}

#[derive(Clone, Debug)]
struct Field {
    // Numeric digits only. Trivia, units and comments stay in the template.
    digits: Range<usize>,
    scale: f32,
}

#[derive(Clone, Debug)]
struct Literal {
    format: &'static str,
    color: DynamicColor,
    fields: Vec<Field>,
    legacy: bool,
}

fn color(cs: Space, components: [f32; 4]) -> DynamicColor {
    DynamicColor {
        cs,
        components,
        flags: Default::default(),
    }
}

fn from_bytes(r: u8, g: u8, b: u8, a: f32) -> DynamicColor {
    color(
        Space::Srgb,
        [r as f32 / 255., g as f32 / 255., b as f32 / 255., a],
    )
}

fn is_hue(space: Space, index: usize) -> bool {
    matches!(
        (space, index),
        (Space::Hsl | Space::Hwb, 0) | (Space::Lch | Space::Oklch, 2)
    )
}

// Percentage reference ranges are those of CSS Color 4. In particular LCH
// chroma uses 150, whereas Lab a/b use 125. color(srgb) has a 0..1 scale.
fn component(text: &str, space: Space, rgb: bool, index: usize) -> Option<(f32, f32, usize)> {
    let mut input = ParserInput::new(text);
    let mut parser = Parser::new(&mut input);
    let angle = is_hue(space, index);
    let (scale, suffix) = match parser.next().ok()? {
        Token::Number { .. } => (if rgb && index < 3 { 1. / 255. } else { 1. }, 0),
        Token::Dimension { unit, .. } if angle => {
            let factor = match unit.to_ascii_lowercase().as_str() {
                "deg" => 1.,
                "turn" => 360.,
                "rad" => 180. / std::f32::consts::PI,
                "grad" => 0.9,
                _ => return None,
            };
            (factor, unit.len())
        }
        Token::Percentage { .. } if !angle => {
            let factor = match (space, index) {
                (_, 3) => 0.01,
                (Space::Hsl | Space::Hwb, _) | (Space::Lab | Space::Lch, 0) => 1.,
                (Space::Lab, _) => 1.25,
                (Space::Lch, _) => 1.5,
                (Space::Oklab | Space::Oklch, 1 | 2) => 0.004,
                _ => 0.01,
            };
            (factor, 1)
        }
        _ => return None,
    };
    if !parser.is_exhausted() {
        return None;
    }
    let digits = text.len().checked_sub(suffix)?;
    let value = text[..digits].parse::<f32>().ok()? * scale;
    value.is_finite().then_some((value, scale, digits))
}

fn parse(raw: &str) -> Option<Literal> {
    let plain = |format, color| Literal {
        format,
        color,
        fields: vec![],
        legacy: false,
    };
    if let Some(hex) = raw.strip_prefix('#') {
        let (r, g, b, a) = parse_hash_color(hex.as_bytes()).ok()?;
        return Some(plain("hex", from_bytes(r, g, b, a)));
    }
    if !raw.contains('(') {
        if raw.eq_ignore_ascii_case("transparent") {
            return Some(plain("named", from_bytes(0, 0, 0, 0.)));
        }
        let (r, g, b) = parse_named_color(raw).ok()?;
        return Some(plain("named", from_bytes(r, g, b, 1.)));
    }
    // Do not pass CSS escapes, comments, declarations or arbitrary functions
    // through to style attributes. Editor comments are masked before parsing.
    if !raw.bytes().all(|b| {
        b.is_ascii_alphanumeric()
            || b.is_ascii_whitespace()
            || matches!(b, b'.' | b'%' | b'+' | b'-' | b',' | b'/' | b'(' | b')')
    }) {
        return None;
    }
    let (name, mut body) = raw.strip_suffix(')')?.split_once('(')?;
    let profile = name.eq_ignore_ascii_case("color");
    let (format, cs) = if profile {
        let (id, rest) = body.trim_start().split_once(char::is_whitespace)?;
        body = rest;
        *PROFILES.iter().find(|(f, _)| id.eq_ignore_ascii_case(f))?
    } else {
        *FUNCTIONS
            .iter()
            .find(|(f, _)| name.eq_ignore_ascii_case(f))?
    };
    let rgb = !profile && cs == Space::Srgb;
    let legacy = body.contains(',');
    let mut parts = [""; 4];
    if legacy {
        if !rgb && cs != Space::Hsl {
            return None;
        }
        let mut tokens = body.split(',').map(str::trim);
        for part in &mut parts[..3] {
            *part = tokens.next()?;
        }
        if let Some(alpha) = tokens.next() {
            if alpha.is_empty() || tokens.next().is_some() {
                return None;
            }
            parts[3] = alpha;
        }
        if rgb
            && parts[1..3]
                .iter()
                .any(|p| p.ends_with('%') != parts[0].ends_with('%'))
        {
            return None;
        }
        if cs == Space::Hsl && !parts[1..3].iter().all(|part| part.ends_with('%')) {
            return None;
        }
    } else {
        if let Some((channels, alpha)) = body.split_once('/') {
            body = channels;
            parts[3] = alpha.trim();
            if parts[3].is_empty() {
                return None;
            }
        }
        let mut tokens = body.split_ascii_whitespace();
        for part in &mut parts[..3] {
            *part = tokens.next()?;
        }
        if tokens.next().is_some() {
            return None;
        }
    }
    let mut fields = Vec::with_capacity(4);
    let mut values = [0., 0., 0., 1.];
    for (i, part) in parts.iter().enumerate() {
        if i == 3 && part.is_empty() {
            break;
        }
        let (n, scale, len) = component(part, cs, rgb, i)?;
        let start = part.as_ptr() as usize - raw.as_ptr() as usize;
        fields.push(Field {
            digits: start..start + len,
            scale,
        });
        values[i] = match (cs, i) {
            (_, 3) => n.clamp(0., 1.),
            (Space::Srgb, _) if rgb => n.clamp(0., 1.),
            (Space::Hsl, 1 | 2) | (Space::Hwb, 1 | 2) | (Space::Lab | Space::Lch, 0) => {
                n.clamp(0., 100.)
            }
            (Space::Oklab | Space::Oklch, 0) => n.clamp(0., 1.),
            (Space::Lch | Space::Oklch, 1) => n.max(0.),
            _ if is_hue(cs, i) => n.rem_euclid(360.),
            _ => n,
        };
    }
    Some(Literal {
        format,
        color: color(cs, values),
        fields,
        legacy,
    })
}
