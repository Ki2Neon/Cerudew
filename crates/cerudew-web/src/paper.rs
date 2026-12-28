//! DOM measurements stay in the view. Project only the resulting paper inputs.
use cerudew_core::paper;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn paper_variables_json(content: &str, from: usize) -> String {
    super::stringify(&paper::variable_candidates(content, from))
}

#[wasm_bindgen]
pub fn paper_right_page(index: usize, right_binding: bool, cover: bool) -> bool {
    paper::is_right(index, right_binding, cover)
}

#[wasm_bindgen]
pub fn paper_numbers_json(input: &str) -> String {
    let configs: Vec<cerudew_contract::PageNumberConfigPayload> =
        serde_json::from_str(input).unwrap_or_default();
    let counters: Vec<_> = configs
        .iter()
        .map(|c| paper::Counter {
            start: c.start,
            reset: c.reset,
            count: c.count,
            style: &c.style,
        })
        .collect();
    super::stringify(&paper::numbers(&counters))
}

#[wasm_bindgen]
pub fn paper_clock_json(
    year: u32,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    second: u32,
) -> String {
    super::stringify(&paper::clock_fields([
        year, month, day, hour, minute, second,
    ]))
}

/// Compute both variants together once per source configuration.
#[wasm_bindgen]
pub fn paper_faces_json(input: &str) -> Result<String, JsValue> {
    #[derive(serde::Deserialize)]
    struct Input<'a> {
        spread: bool,
        #[serde(rename = "rightBinding")]
        right_binding: bool,
        inside: Option<&'a str>,
        outside: Option<&'a str>,
        blocks: Vec<(
            cerudew_contract::PageRolePayload,
            cerudew_contract::PageSidePayload,
        )>,
    }
    let input: Input =
        serde_json::from_str(input).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let blocks: Vec<_> = input
        .blocks
        .into_iter()
        .map(|(role, side)| (role.into(), side.into()))
        .collect();
    Ok(super::stringify(&[false, true].map(|right| {
        paper::face(
            input.spread,
            right,
            input.right_binding,
            input.inside,
            input.outside,
            &blocks,
        )
    })))
}

#[cfg(test)]
mod tests {
    use cerudew_contract::PageChromeConfigPayload;

    #[test]
    fn fixed_page_payload_rejects_unknown_roles_and_preserves_the_measured_edge() {
        let input = r#"{"spread":true,"rightBinding":false,"cover":true,
            "inside":"22mm","outside":"14mm","insideRight":true,
            "blocks":[{"role":"footer","side":"left","html":"Page"}]}"#;
        let sheet: PageChromeConfigPayload = serde_json::from_str(input).unwrap();
        assert_eq!(sheet.inside_right, Some(true));
        let json = serde_json::to_value(sheet).unwrap();
        assert_eq!(json["blocks"][0]["role"], "footer");
        assert!(json["blocks"][0].get("top").is_none());
        for invalid in [
            input.replace("footer", "number"),
            input.replace("left", "bottom"),
        ] {
            assert!(serde_json::from_str::<PageChromeConfigPayload>(&invalid).is_err());
        }
    }
}
