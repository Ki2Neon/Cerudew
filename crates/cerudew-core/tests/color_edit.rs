use cerudew_core::{is_valid_cerudew_value, render_markdown_preview};

#[test]
fn color_functions_reach_the_same_renderer_as_the_editor() {
    for value in [
        "hsl(20 4% 5%)",
        "HSLA(.25turn, 70%, 60%, .4)",
        "hwb(200grad 5% 20%)",
        "lab(60% 20 -30)",
        "lch(60% 40 270)",
        "oklab(70% .1 -.1)",
        "oklch(70% .2 250 / 80%)",
        "color(display-p3 1 0.2 0)",
    ] {
        assert!(is_valid_cerudew_value("color", value), "{value}");
        let source = format!("<!-- c color: {value} shadow:0 2px 4px {value} -->\nBody");
        let html = &render_markdown_preview(&source).pages[0].html;
        assert!(html.contains(&format!("color:{value};")), "{html}");
        assert!(
            html.contains(&format!("box-shadow:0 2px 4px {value};")),
            "{html}"
        );
    }
}

use cerudew_core::{
    editor_color::{ColorEdit, ColorIntent::*},
    FormatDocument,
};

fn detected(src: &str) -> Vec<String> {
    let utf16 = src.encode_utf16().collect::<Vec<_>>();
    let colors = FormatDocument::new(src.to_owned()).edit_colors();
    assert!(colors.windows(2).all(|w| w[0].1 <= w[1].0));
    colors
        .into_iter()
        .map(|(start, end, css)| {
            assert!(is_valid_cerudew_value("color", &css), "{css}");
            String::from_utf16(&utf16[start..end]).unwrap()
        })
        .collect()
}

#[test]
fn original_source_ranges_and_literal_context() {
    let source = r##"🖊️赤#AbCと #12345678 and `orange` `color:blue` `#def`
<!-- c color:"#333" shadow:0 1px rgb(2, /* 🎨 */ 0, 3) /* color:red */ -->
Title

| ❁ | Value |
|---|---|
| 📄 | hsl(9 40% 20%) |

~~~css
#abc { background: cyan; color:#bada55; border: 1px solid red; }
~~~

<span style="color: gold; background: color(display-p3 1 0.2 0)">text</span>
"##;
    assert_eq!(
        detected(source),
        [
            "#AbC",
            "#12345678",
            "orange",
            "blue",
            "#def",
            "#333",
            "rgb(2, /* 🎨 */ 0, 3)",
            "hsl(9 40% 20%)",
            "cyan",
            "#bada55",
            "red",
            "gold",
            "color(display-p3 1 0.2 0)"
        ]
    );
}

#[test]
fn links_comments_and_dynamic_colors_are_not_edit_targets() {
    let source = r##"red and orange, myred, azure `a red apple`
[link](#abc) ![example](abc#123456) [link](https://example.org/#ffe)
https://example.org/#aabbcc <https://example.org/#1234>
\#abc #12345 #1111111 #12345678Z x#1234 #abcdef-foo
url(#abc) var(--ink, #fff) currentColor color-mix(in srgb, #000, #fff)
<!-- ordinary comment #ccc -->
<!-- c
 color:currentColor // color:orange
 /* text_background:#ff0 */ shadow:sm
-->
<a href="#abc" id="red">red</a>
~~~css
#666, #ffff > a:hover { fill: url('#aaa'); }
#ccc:hover { background: var(--bg, #c00); }
~~~
"##;
    assert_eq!(detected(source), Vec::<String>::new());
}

#[test]
fn format_switches_round_trip_without_clipping_a_representable_color() {
    for format in [
        "rgb",
        "rgba",
        "hsl",
        "hsla",
        "hwb",
        "lab",
        "lch",
        "oklab",
        "oklch",
        "srgb",
        "srgb-linear",
        "display-p3",
        "a98-rgb",
        "prophoto-rgb",
        "rec2020",
        "xyz",
        "xyz-d50",
        "xyz-d65",
    ] {
        let mut edit = ColorEdit::open("#2871bf99").unwrap();
        let next = edit.apply(Format(format)).unwrap();
        assert!(
            is_valid_cerudew_value("color", &next.source),
            "{}",
            next.source
        );
        let mut reopened = ColorEdit::open(&next.source).unwrap();
        assert_eq!(
            reopened.apply(Format("hex")).unwrap().source,
            "#2871bf99",
            "{format}: {}",
            next.source
        );
    }
}

#[test]
fn opacity_and_direct_input_preserve_the_original_components() {
    for (source, expected) in [
        ("#ABC", "#AABBCC80"),
        ("#abc8", "#aabbcc80"),
        ("RGB(10%,20%,30%)", "RGB(10%,20%,30%,0.5)"),
        ("hsla(.1turn, 25%, 65%, 30%)", "hsla(.1turn, 25%, 65%, 50%)"),
        ("rgb(1, /* old */ 2, 3)", "rgb(1, /* old */ 2, 3, 0.5)"),
        (
            "color(display-p3 1 .2345678 0)",
            "color(display-p3 1 .2345678 0 / 0.5)",
        ),
        ("red", "#ff000080"),
    ] {
        let mut edit = ColorEdit::open(source).unwrap();
        assert_eq!(edit.view().source, source);
        assert_eq!(edit.apply(Alpha(0.5)).unwrap().source, expected);
        assert!(edit.apply(Text("rgb(1,")).is_none());
        assert_eq!(edit.view().source, expected);
    }
    let mut edit = ColorEdit::open("#ABC").unwrap();
    assert_eq!(edit.apply(Channel(0, "255")).unwrap().source, "#FBC");
    assert_eq!(edit.apply(Channel(1, "42")).unwrap().source, "#FF2ACC");
    let mut edit = ColorEdit::open("color(display-p3 1 .1 0)").unwrap();
    assert!(edit.view().outside_srgb);
    assert!(!edit.apply(Alpha(0.4)).unwrap().clipped);
    assert!(edit.apply(Format("hex")).unwrap().clipped);
}

#[test]
fn distinguish_color_properties_from_urls_selectors_and_prose() {
    let document = r##"Talk about red, blue and dark orange. Watercolor: green paint.
color: red and blue; foo: purple
#abc:hover { background: #abcd; }
https://host.example/colors?color=red &#123; #abc.svg #bada55.png
<a href = "#333" id = "#bbb" style="color: teal">red</a>
<img src = "#abc" alt="red" />

~~~css
#aaa, #123:first-child { background: linear-gradient(red, blue); }
.example { --accent: rebeccapurple; color: VAR(--accent, rgb(12 14 16)); }
span { filter: url("#def"); fill: #fab; /* color: #add; */ }
~~~

~~~cerudew
color:green // color:blue
/* color:#ff0 */
shadow:0 0 2px oklch(40% 0.1 240)
~~~
"##;
    assert_eq!(
        detected(document),
        [
            "red",
            "#abcd",
            "teal",
            "red",
            "blue",
            "rebeccapurple",
            "#fab",
            "green",
            "oklch(40% 0.1 240)"
        ]
    );
}

#[test]
fn names_alpha_and_units_survive_repeated_edits() {
    let mut named = ColorEdit::open("red").unwrap();
    assert_eq!(named.apply(Channel(1, "255")).unwrap().source, "yellow");
    assert_eq!(named.apply(Channel(1, "3")).unwrap().source, "#ff0300");
    assert!(named.apply(Format("named")).is_none());
    assert_eq!(
        ColorEdit::open("#0000")
            .unwrap()
            .apply(Format("named"))
            .unwrap()
            .source,
        "transparent"
    );
    for (raw, expected) in [
        ("HsL(.25TURN 90% 50% / 25%)", "HsL(.5TURN 90% 50% / 25%)"),
        ("hsl(100grad, 80%, 50%)", "hsl(200grad, 80%, 50%)"),
        ("hwb(1.5rad 15% 20%)", "hwb(3rad 15% 20%)"),
        ("HSL(60deg 90% 50%)", "HSL(120deg 90% 50%)"),
    ] {
        let mut edit = ColorEdit::open(raw).unwrap();
        let double = edit.view().channels[0].parse::<f32>().unwrap() * 2.;
        assert_eq!(
            edit.apply(Channel(0, &double.to_string())).unwrap().source,
            expected
        );
    }
    let mut edit = ColorEdit::open("rgb(1, /* 🎨 old */ 2, 3)").unwrap();
    assert_eq!(
        edit.apply(Format("hex")).unwrap().source,
        "#010203 /* 🎨 old */"
    );
    assert_eq!(edit.apply(Text("red")).unwrap().source, "red /* 🎨 old */");
    assert_eq!(
        edit.apply(Alpha(0.5)).unwrap().source,
        "#ff000080 /* 🎨 old */"
    );
}

#[test]
fn reject_nonliteral_and_malformed_values_without_mutation() {
    let mut edit = ColorEdit::open("#123").unwrap();
    for raw in [
        "#12",
        "#12345",
        "rgb(0, 0 0)",
        "rgb(10%, 20, 30)",
        "rgba(0, 0, 0,)",
        "rgb(1. 2 3)",
        "hsl(1deg,2%,3% / 20%)",
        "hwb(10, 0%, 0%)",
        "lab(1% 2px 0)",
        "color(bogus 1 0 0)",
        "oklch(1 .2 30 / NaN)",
        "oklab(1 1e5000 1)",
        "hsl(.2foo 1 2)",
        "rgb(0 0 calc(1 + 2))",
        "url(#fff)",
        "color-mix(in srgb,red,blue)",
        "red;opacity:0",
        "rgb(1 2 3)\"><script>",
        "rgb(1 2 3 / 0.1/0.2)",
        "rgb(1 2 3 /)",
    ] {
        assert!(!is_valid_cerudew_value("color", raw), "{raw}");
        assert!(ColorEdit::open(raw).is_none(), "{raw}");
        assert!(edit.apply(Text(raw)).is_none(), "{raw}");
    }
    for raw in ["currentColor", "var(--fg)"] {
        assert!(is_valid_cerudew_value("color", raw));
        assert!(ColorEdit::open(raw).is_none());
    }
    for intent in [
        Channel(3, "2"),
        Channel(1, "2."),
        Channel(0, "1e"),
        Channel(0, "NaN"),
        Alpha(1.1),
        Hue(f32::NAN),
        Plane {
            saturation: 0.5,
            brightness: -0.1,
        },
        Format("invalid"),
    ] {
        assert!(edit.apply(intent).is_none());
    }
    assert_eq!(edit.view().source, "#123");
}

#[test]
fn profile_components_keep_their_range_and_precision() {
    let mut edit = ColorEdit::open("COLOR(REC2020 1.15 -0.013579 .0625 / 90%)").unwrap();
    let view = edit.apply(Channel(2, ".875")).unwrap();
    assert_eq!(view.source, "COLOR(REC2020 1.15 -0.013579 .875 / 90%)");
    assert!(view.outside_srgb);
    let wide = edit.apply(Format("xyz-d50")).unwrap();
    assert!(!wide.clipped);
    assert!(wide.outside_srgb);
    assert!(edit.apply(Format("hsl")).unwrap().clipped);
    assert!(!edit.view().outside_srgb);
    assert_eq!(edit.view().alpha, 0.9);
}

#[test]
fn keep_hue_on_gray_and_hex_case_by_channel() {
    let mut grey = ColorEdit::open("HSL(210deg 0% 40%)").unwrap();
    let red = grey.apply(Hue(10.)).unwrap();
    assert_eq!(red.source, "HSL(10deg 0% 40%)");
    assert_eq!(red.channels[0], "10");
    assert_eq!(
        grey.apply(Channel(1, "75")).unwrap().source,
        "HSL(10deg 75% 40%)"
    );
    let mut mixed = ColorEdit::open("#aBc").unwrap();
    assert_eq!(mixed.apply(Alpha(0.5)).unwrap().source, "#aaBBcc80");
    let mut name = ColorEdit::open("CyAn").unwrap();
    assert_eq!(name.apply(Alpha(1.)).unwrap().source, "CyAn");
}

#[test]
fn a_line_comment_cannot_disable_the_setting_after_an_edited_function() {
    let literal = "rgb(1, // preserve\n 2, 3)";
    let line = format!("<!-- c color:{literal} text_background:#eee -->\nText");
    assert_eq!(detected(&line), [literal, "#eee"]);
    let mut edit = ColorEdit::open(literal).unwrap();
    assert_eq!(
        edit.apply(Channel(0, "4")).unwrap().source,
        "rgb(4, // preserve\n 2, 3)"
    );
    let hex = edit.apply(Format("hex")).unwrap().source;
    assert!(hex.contains("// preserve\n"));
    let written = line.replace(literal, &hex);
    assert_eq!(detected(&written), ["#040203", "#eee"]);
    let html = &render_markdown_preview(&written).pages[0].html;
    assert!(html.contains("color:#040203;"), "{html}");
    assert!(html.contains("#eee;"), "{html}");
}
