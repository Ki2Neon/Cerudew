//! Sheet boundaries depend on what would be drawn on the sheet. Keep raw
//! directives intact for inheritance, serialization and later re-enabling.
use super::{CssLength, DocumentPageConfig, PageSide, PageStyle, PreviewTextStyle};

impl DocumentPageConfig {
    pub(super) fn requires_new_sheet(&self, next: &Self) -> bool {
        next.page_number_config.reset
            || !self
                .default_page_style
                .same_geometry(&next.default_page_style)
            || self.page_number_config.count != next.page_number_config.count
            || self.page_number_config.style != next.page_number_config.style
            || !self
                .page_chrome_config
                .same_printable_regions(&next.page_chrome_config)
    }
}

impl super::PageChromeConfig {
    /// Ignore inactive declarations here but keep them in the inherited page
    /// directive. A later spread can still use the author's original values.
    fn same_printable_regions(&self, next: &Self) -> bool {
        if self.spread != next.spread {
            return false;
        }
        if self.spread {
            let same = |a: &Option<String>, b: &Option<String>| match (a, b) {
                (Some(x), Some(y)) => same_length(x, y),
                _ => a == b,
            };
            same(&self.inside, &next.inside)
                && same(&self.outside, &next.outside)
                && self.blocks == next.blocks
        } else {
            self.blocks
                .iter()
                .filter(|b| b.side == PageSide::Both && !b.html.is_empty())
                .eq(next
                    .blocks
                    .iter()
                    .filter(|b| b.side == PageSide::Both && !b.html.is_empty()))
        }
    }
}

impl PageStyle {
    fn same_geometry(&self, other: &Self) -> bool {
        self.width.equivalent(&other.width)
            && self.height.equivalent(&other.height)
            && self.margin_top.equivalent(&other.margin_top)
            && self.margin_right.equivalent(&other.margin_right)
            && self.margin_bottom.equivalent(&other.margin_bottom)
            && self.margin_left.equivalent(&other.margin_left)
    }
}

impl CssLength {
    fn equivalent(&self, other: &Self) -> bool {
        same_length(self.as_str(), other.as_str())
    }
}

/// Physical CSS lengths use 96 px per inch. Relative units require the
/// same basis, which is resolved by the WebView and unavailable here.
fn same_length(a: &str, b: &str) -> bool {
    fn normalized(value: &str) -> Option<(f64, &str)> {
        let end = value
            .find(|c: char| !c.is_ascii_digit() && c != '.')
            .unwrap_or(value.len());
        let number = value[..end].parse::<f64>().ok()?;
        if number == 0.0 {
            return Some((0.0, "px"));
        }
        let scale = match &value[end..] {
            "mm" => 96.0 / 25.4,
            "cm" => 96.0 / 2.54,
            "in" => 96.0,
            "pt" => 96.0 / 72.0,
            "pc" => 16.0,
            unit => return Some((number, unit)),
        };
        Some((number * scale, "px"))
    }
    a == b
        || normalized(a)
            .zip(normalized(b))
            .is_some_and(|((x, u), (y, v))| {
                u == v && (x - y).abs() <= 4.0 * f64::EPSILON * x.abs().max(y.abs())
            })
}

/// A run starts at an original source line. A missing override restores
/// the sheet's base typography. No extra container may alter document flow.
#[derive(Clone)]
pub(super) struct PageTextRun {
    line: usize,
    style: Option<String>,
}

impl PageTextRun {
    pub(super) fn changes_between(runs: &[Self], start: usize, end: usize) -> bool {
        runs.get(runs.partition_point(|run| run.line <= start))
            .is_some_and(|run| run.line <= end)
    }

    pub(super) fn record(
        runs: &mut Vec<Self>,
        line: usize,
        base: &PreviewTextStyle,
        text: &PreviewTextStyle,
    ) {
        let style = (!base.font_size.equivalent(&text.font_size)
            || base.font_family != text.font_family
            || base.heading_font_family != text.heading_font_family)
            .then(|| {
                let heading = if text.heading_font_family.is_empty() {
                    &text.font_family
                } else {
                    &text.heading_font_family
                };
                format!(
                    "--cerudew-paper-size:{};--cerudew-paper-family:{};--cerudew-paper-heading:{};",
                    text.font_size.as_str(),
                    text.font_family,
                    heading
                )
            });
        if runs.last().and_then(|r| r.style.as_ref()) != style.as_ref() {
            runs.push(Self { line, style });
        }
    }

    pub(super) fn at(runs: &[Self], line: usize) -> Option<&str> {
        let end = runs.partition_point(|run| run.line <= line);
        runs[..end].last()?.style.as_deref()
    }
}
