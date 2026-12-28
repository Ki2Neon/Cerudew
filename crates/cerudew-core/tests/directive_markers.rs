use cerudew_core::{render_markdown_preview, sheets::Cell};

#[test]
fn only_c_and_cerudew_activate_parameters_and_formulas() {
    for marker in [
        "c", "cerudew", "k", "color", "ceru", "cerudew2", "c-tag", "c_note",
    ] {
        let active = matches!(marker, "c" | "cerudew");
        let text = format!("<!-- {marker} color:red -->\n# Title");
        let html = &render_markdown_preview(&text).pages[0].html;
        assert_eq!(html.contains("color:red;"), active, "{text}: {html}");

        let source = format!("2<!-- {marker} =1+1 --><!-- {marker} @stale -->");
        let cell = Cell::parse(&source);
        assert_eq!(
            cell.formula.as_deref(),
            active.then_some("=1+1"),
            "{source}"
        );
        assert_eq!(cell.stale, active, "{source}");
        assert_eq!(cell.markdown, if active { "2" } else { &source });

        let table = format!("| Price |\n| --- |\n| 2<!-- {marker} ='[items.md]Prices'!A2 --> |");
        let links = cerudew_core::sheets::file_links(&table);
        assert_eq!(links.len(), usize::from(active), "{table}");
        for (_, _, path) in links {
            assert_eq!(path, "items.md");
        }
    }
    assert_eq!(Cell::input("=1+1", true).source(), "<!-- c =1+1 -->");
}

#[test]
fn short_and_long_scope_markers_can_be_mixed() {
    for (open, close) in [("c", "cerudew"), ("cerudew", "c")] {
        let text =
            format!("<!--{open}{{\n color:red\n-->\nFirst\n\nSecond\n<!--{close}}}-->\nThird");
        let html = &render_markdown_preview(&text).pages[0].html;
        assert_eq!(html.matches("color:red;").count(), 2, "{text}: {html}");
        assert!(html.contains("Third"), "{html}");
    }
}
