//! Validation used before a toolbar edit. Reuse the rendering parsers so the
//! toolbar cannot insert a field that the renderer will later discard.
use super::*;
use crate::cerudew_param_schema::CerudewParamSpec;

pub(crate) fn accepts_cerudew_value(spec: &CerudewParamSpec, raw: &str) -> bool {
    let value = raw.trim();
    if value.is_empty() {
        return spec.rule == "optionalText";
    }
    match spec.rule {
        "integer" | "number" | "numberOrAuto" => {
            if spec.rule == "numberOrAuto" && value == "auto" {
                return true;
            }
            if spec.rule == "integer" && value.parse::<u32>().is_err() {
                return false;
            }
            let Ok(number) = value.parse::<f64>() else {
                return false;
            };
            let (min, max, exclusive) = spec.numeric_range();
            number.is_finite()
                && min.is_none_or(|bound| number > bound || (!exclusive && number == bound))
                && max.is_none_or(|bound| number <= bound)
                && (spec.name != "3d_convert_scale" || number as f32 > 0.)
        }
        "enum" => spec.values.contains(&value),
        "enumIgnoreCase" => spec.values.iter().any(|v| v.eq_ignore_ascii_case(value)),
        "boolean" => parse_cerudew_bool_value(value).is_some(),
        "vector3" => parse_cerudew_model_vector_value(value).is_some(),
        "marginSide" => parse_css_length_value(value, true).is_some(),
        "angle" => parse_cerudew_rotate_value(value).is_some(),
        "font" => parse_cerudew_font_family_value(value).is_some(),
        "lineHeight" => parse_cerudew_line_height_value(value).is_some(),
        "path" => parse_cerudew_video_poster_value(value).is_some(),
        "time" => parse_cerudew_video_poster_time_value(value).is_some(),
        "identifier" => normalize_cerudew_preset_name(value).is_some(),
        "theme" => parse_cerudew_mermaid_theme_value(value).is_some(),
        "ruby" => parse_cerudew_ruby_value(value).is_some(),
        "color" if spec.name == "mermaid_background" => {
            parse_cerudew_mermaid_background_value(value).is_some()
        }
        "color" => parse_cerudew_color_value(value).is_some(),
        "physicalLength" => parse_css_physical_length_value(value).is_some(),
        "ratio" => crate::cerudew_ratio::Ratio::parse(value).is_some(),
        "size" => parse_cerudew_size_value(value).is_some(),
        "length" => parse_css_length_value(value, false).is_some(),
        "margin" => parse_cerudew_margin_value(value).is_some(),
        "padding" => parse_cerudew_padding_value(value).is_some(),
        "tablePadding" => parse_cerudew_table_cell_padding_value(value).is_some(),
        "shadow" => parse_cerudew_shadow_value(value).is_some(),
        "string" if spec.name == "table_name" => crate::sheets::valid_name(value),
        "optionalText" | "string" => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use crate::cerudew_param_schema::{is_valid_cerudew_value, CERUDEW_PARAM_SPECS};
    use crate::render_markdown_preview::{
        parse_cerudew_param_bundle_parts, split_cerudew_param_pairs, trim_cerudew_quotes,
        CerudewParamBundle,
    };

    #[test]
    fn every_public_example_has_an_effect_in_the_real_directive_parser() {
        for spec in CERUDEW_PARAM_SPECS {
            for example in spec.examples {
                let mut matched = false;
                for source in example.split("<!--").skip(1) {
                    let (comment, _) = source.split_once("-->").expect("valid example comment");
                    let comment = comment.trim();
                    let Some(body) = crate::strip_directive_marker(comment) else {
                        continue;
                    };
                    for (name, value) in
                        split_cerudew_param_pairs(body.trim().trim_start_matches('{'))
                    {
                        if spec.name != name {
                            continue;
                        }
                        matched = true;
                        assert!(
                            is_valid_cerudew_value(&name, trim_cerudew_quotes(&value)),
                            "{name}:{value}"
                        );
                        let (definition, bundle) =
                            parse_cerudew_param_bundle_parts(&format!("{name}:{value}"));
                        assert!(
                            definition.is_some() || bundle != CerudewParamBundle::default(),
                            "renderer ignores {name}:{value}"
                        );
                    }
                }
                assert!(matched, "missing {} in {example}", spec.name);
            }
        }
    }
}
