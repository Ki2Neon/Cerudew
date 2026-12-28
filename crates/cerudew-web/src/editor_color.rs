//! One short-lived picker per view. No document copy or platform state.
use cerudew_core::editor_color::{ColorEdit, ColorIntent, ColorView};
use serde::Deserialize;
use serde_json::json;
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Input {
    Text { value: String },
    Format { value: String },
    Channel { index: usize, value: String },
    Hue { value: f32 },
    Plane { saturation: f32, brightness: f32 },
    Alpha { value: f32 },
}

fn view(v: ColorView) -> String {
    json!({
        "source": v.source, "css": v.css, "opaque": v.opaque, "format": v.format,
        "labels": v.labels, "channels": v.channels, "units": v.units, "hue": v.hue,
        "saturation": v.saturation, "brightness": v.brightness, "hueCss": v.hue_css,
        "alpha": v.alpha, "outsideSrgb": v.outside_srgb, "clipped": v.clipped, "canName": v.can_name
    })
    .to_string()
}

#[wasm_bindgen]
pub struct WebColorEdit(ColorEdit);

#[wasm_bindgen]
impl WebColorEdit {
    pub fn open(source: &str) -> Option<WebColorEdit> {
        ColorEdit::open(source).map(Self)
    }

    pub fn view_json(&self) -> String {
        view(self.0.view())
    }

    pub fn apply_json(&mut self, request: &str) -> Option<String> {
        let input: Input = serde_json::from_str(request).ok()?;
        self.0
            .apply(match &input {
                Input::Text { value } => ColorIntent::Text(value),
                Input::Format { value } => ColorIntent::Format(value),
                Input::Channel { index, value } => ColorIntent::Channel(*index, value),
                Input::Hue { value } => ColorIntent::Hue(*value),
                Input::Plane {
                    saturation,
                    brightness,
                } => ColorIntent::Plane {
                    saturation: *saturation,
                    brightness: *brightness,
                },
                Input::Alpha { value } => ColorIntent::Alpha(*value),
            })
            .map(view)
    }
}
