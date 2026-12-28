//! Tool state lives for a single image editing session. It does not change
//! document history and is independent of the currently selected object.
use super::{Drawing, ImagePreferences, Kind, Mode, Style};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tool {
    Select,
    Pan,
    Crop,
    Baseline,
    Mark(Kind),
}

#[derive(Debug)]
pub struct Toolbox {
    pub mode: Mode,
    pub tool: Tool,
    pub drawing: Drawing,
    pub shorter: u32,
    brush: Option<Style>,
    preferences: ImagePreferences,
}
impl Toolbox {
    pub fn new(preferences: ImagePreferences) -> Self {
        let mut tools = Self {
            mode: preferences.initial_mode,
            tool: Tool::Select,
            drawing: Drawing::default(),
            shorter: 720,
            brush: None,
            preferences,
        };
        tools.switch(preferences.initial_mode);
        tools
    }

    pub fn switch(&mut self, mode: Mode) {
        self.mode = mode;
        self.tool = match mode {
            Mode::Draw => Tool::Select,
            Mode::Crop => Tool::Crop,
            Mode::Background => Tool::Mark(Kind::Erase),
            Mode::Tone | Mode::Size => Tool::Pan,
        };
    }

    pub fn choose(&mut self, tool: Tool) {
        let valid = match (self.mode, tool) {
            (Mode::Draw, Tool::Select) | (Mode::Crop, Tool::Crop | Tool::Baseline) => true,
            (Mode::Draw, Tool::Mark(k)) => !k.brush(),
            (Mode::Background, Tool::Mark(k)) => k.brush(),
            _ => false,
        };
        if valid {
            self.tool = tool;
        }
    }

    /// Short presses are consumed in every mode. A long press requests the
    /// ordinary guarded close without mutating any document state.
    pub fn escape(&mut self, held_ms: u32) -> bool {
        if held_ms >= self.preferences.escape_hold_ms {
            return true;
        }
        if self.mode == Mode::Draw {
            self.tool = Tool::Select;
        }
        false
    }

    pub fn remember(&mut self, kind: Kind, before: Style, style: Style) {
        if !style.valid() {
            return;
        }
        if kind.brush() {
            self.brush = Some(style);
        } else {
            self.drawing.remember(kind, &before, &style);
        }
    }
    pub fn style(&self) -> Style {
        match self.tool {
            Tool::Mark(kind) if kind.brush() => self
                .brush
                .clone()
                .unwrap_or_else(|| self.drawing.style(kind, self.shorter)),
            Tool::Mark(kind) => self.drawing.style(kind, self.shorter),
            _ => Style::default(),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn drawing_style_survives_selection_and_esc_is_scoped() {
        let mut t = Toolbox::new(ImagePreferences::default());
        t.remember(
            Kind::Arrow,
            Style::default(),
            Style {
                thickness: 24.,
                head_scale: 9.,
                ..Default::default()
            },
        );
        t.choose(Tool::Mark(Kind::Arrow));
        assert_eq!(t.style().thickness, 24.);
        assert!(!t.escape(199));
        assert_eq!(t.tool, Tool::Select);
        assert!(!t.escape(1));
        t.choose(Tool::Mark(Kind::Arrow));
        assert_eq!(t.style().head_scale, 9.);
        for mode in [Mode::Crop, Mode::Size, Mode::Tone, Mode::Background] {
            t.switch(mode);
            let tool = t.tool;
            assert!(!t.escape(100));
            assert_eq!(t.tool, tool);
            assert!(t.escape(200));
        }
    }
}
