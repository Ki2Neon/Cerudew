//! A dry run against the immutable formatting index. Render the whole context
//! (definitions, numbering and page rules), then return only the target page.
use super::*;

const TYPING: &str = "Aa あア漢字 123";

pub struct FormatPreviewRequest<'a> {
    pub ranges: &'a [FormatRange],
    pub main: usize,
    pub field: &'a str,
    pub scope: FormatScope,
    /// Empty for "before" and incomplete input.
    pub values: Values,
    pub pending: Values,
    pub explicit: Vec<String>,
    /// A sample never incorporates the user's document or pending fields.
    pub sample_group: Option<&'a str>,
    pub language: &'a str,
    pub file_path: Option<&'a str>,
}

pub struct FormatPreview {
    pub page: Option<crate::RenderedPage>,
    pub line: usize,
    pub count: usize,
    pub typing: bool,
}

impl FormatDocument {
    pub fn preview(&self, req: FormatPreviewRequest<'_>) -> Result<FormatPreview, &'static str> {
        let spec = param_spec(req.field).ok_or("項目が見つからない")?;
        let mut typing = false;
        let mut section = 0;
        let (source, line, count) = if let Some(group) = req.sample_group {
            (sample(group, req.field, &req.values)?, 0, 1)
        } else {
            let selected = self.selections(req.ranges)?;
            let main = selected.get(req.main).ok_or("主選択が不正")?;
            // Formatting never inserts a page break. Reuse the parser's break
            // index so markers inside fenced examples do not shift the page.
            let first = self.line(main.start);
            section = self.blocks.body_breaks().take_while(|&n| n < first).count();
            let current = self.inspect(req.ranges, req.main)?;
            typing = selected.iter().all(Range::is_empty)
                && current.can_type
                && matches!(req.scope, FormatScope::Auto | FormatScope::Inline)
                && spec.group == "text"
                && spec.contexts.contains(&"inline");
            let count = if req.scope == FormatScope::Document
                || (page_key(req.field)
                    && req.scope == FormatScope::Auto
                    && !current.has_page_scope)
            {
                1
            } else if typing {
                selected.len()
            } else if req.field == "ratio" && req.scope == FormatScope::Block {
                current.ratio_table.as_ref().map_or(0, |t| t.count)
            } else if spec.group == "layout" {
                // Multiple cursors can edit the same layout. Count its direct
                // slots only once, even from a child or the opening marker.
                let mut targets = BTreeSet::new();
                let mut count = 0;
                for r in &selected {
                    match self.layout_target(r) {
                        ratio::LayoutTarget::Existing(layer) => {
                            if targets.insert((true, layer.marker)) {
                                count += self.layout_counts[&layer.marker];
                            }
                        }
                        ratio::LayoutTarget::New(lines) => {
                            for block in self.blocks.slots(lines) {
                                count += usize::from(targets.insert((false, block.first)));
                            }
                        }
                    }
                }
                count
            } else if block_key(req.field) {
                let mut targets = BTreeSet::new();
                for r in &selected {
                    let lines = self.selected_lines(r);
                    if paper_block_key(req.field) {
                        if let Some(definition) = self.blocks.running_at(lines.start) {
                            targets.insert(definition.marker);
                            continue;
                        }
                    }
                    targets.extend(self.blocks.runs(lines).map(|b| b.first));
                }
                targets.len()
            } else {
                selected
                    .iter()
                    .flat_map(|r| {
                        let first = self.target_line(self.line(r.start));
                        let end = self.selected_lines(r).end.max(first + 1);
                        first..end
                    })
                    .filter(|&n| self.element_line(n))
                    .map(|n| self.target_line(n))
                    .collect::<BTreeSet<_>>()
                    .len()
            };
            let mut text = self.text.clone();
            let mut line = self.line(main.start);
            if typing && req.pending.is_empty() && req.values.is_empty() {
                text.insert_str(main.start, TYPING);
            } else if typing || !req.values.is_empty() {
                let (action, values, keys) = if typing {
                    let mut pending = req.pending;
                    let mut keys = req.explicit;
                    keys.extend(req.values.keys().cloned());
                    pending.extend(req.values);
                    (FormatAction::Insert(TYPING.to_owned()), pending, keys)
                } else {
                    (FormatAction::Set, req.values, vec![])
                };
                let edit = self.edit(req.ranges, req.main, action, req.scope, values, keys)?;
                // All offsets refer to the original UTF-16 snapshot.
                for change in edit.changes.iter().rev() {
                    let from = self.byte(change.from)?;
                    let to = self.byte(change.to)?;
                    text.replace_range(from..to, &change.insert);
                }
                if let Some(range) = edit.ranges.get(req.main) {
                    let mut position = range.anchor.min(range.head);
                    line = 0;
                    for ch in text.chars() {
                        if position == 0 {
                            break;
                        }
                        position = position.saturating_sub(ch.len_utf16());
                        line += usize::from(ch == '\n');
                    }
                }
            }
            (text, line, count)
        };
        let path = if req.sample_group.is_some() {
            None
        } else {
            req.file_path
        };
        let result = crate::render_markdown_preview_with_syntax(
            &source,
            path,
            self.syntax.with_dummy_language(req.language),
        );
        let range = result.source_section_page_ranges.get(section);
        let page = result
            .pages
            .into_iter()
            .enumerate()
            .filter(|(i, _)| range.is_none_or(|r| r.is_empty() || r.contains(i)))
            .min_by_key(|(_, page)| {
                // A newly assigned header/footer has left the body. Its own
                // source coordinates still identify the first affected page.
                std::iter::once(&page.html)
                    .chain(page.page_chrome_config.blocks.iter().map(|b| &b.html))
                    .flat_map(|html| html.split("data-source-line-start=\"").skip(1))
                    .filter_map(|rest| rest.split_once('"')?.0.parse::<usize>().ok())
                    .map(|n| n.abs_diff(line))
                    .min()
                    .unwrap_or(usize::MAX)
            })
            .map(|(_, page)| page);
        Ok(FormatPreview {
            page,
            line,
            count,
            typing,
        })
    }
}

/// Provide prerequisites only in example mode. For example a border color
/// needs an existing border, but adding a border to a real target would lie.
fn sample(group: &str, name: &str, values: &Values) -> Result<String, &'static str> {
    let field = edit::encode_values(values)?;
    let setup = match name {
        "dummy_text_lang" => "dummy_text:80",
        "page_width" => "page_size:custom page_height:220mm",
        "page_height" => "page_size:custom page_width:160mm",
        "valign" => "border_size:1px height:80px",
        "rotate" => "width:50% border_size:1px",
        "layout" | "border_size" | "toc" | "heading_number" => "",
        "layout_align" | "layout_valign" => "layout:row ratio:1:1",
        "3d_fov" => "3d_projection:perspective",
        "video_autoplay" => "video_muted:true",
        _ if group == "layout" && !values.contains_key("layout") => "layout:row",
        _ if group == "paragraph" => "border_size:1px",
        _ if group == "heading" => "heading_number:true",
        _ if group == "toc" => "toc:true",
        _ => "",
    };
    let args = format!("{setup} {field}");
    let prefix = if args.trim().is_empty() {
        String::new()
    } else {
        format!("<!-- cerudew {args} -->\n")
    };
    let scope = |body: &str| format!("<!-- cerudew {{ {args} -->\n{body}\n<!-- cerudew }} -->");
    let headings = "# Overview\n\n## Details\n\n### Note\n\n# Summary";
    Ok(match group {
        "text" => format!("{prefix}{TYPING}"),
        "heading" => scope(headings),
        "toc" => format!("{prefix}{headings}"),
        "table" => format!("{prefix}| A | B |\n| --- | --- |\n| Paper | 12 |\n| Ink | 2 |"),
        _ if name == "layout_align" || name == "layout_valign" => format!("<!-- cerudew height:80px -->\n{}", scope("A\n\nB")),
        "layout" => scope("<!-- cerudew border_size:1px padding:4px -->\nA\n\n<!-- cerudew border_size:1px padding:4px -->\nB"),
        "image" => format!("<!-- cerudew dummy_image:true {args} -->"),
        "video" => format!("<!-- cerudew dummy_movie:true {args} -->"),
        "model" => format!("<!-- cerudew dummy_3d:true {args} -->"),
        "dummy" => prefix,
        "style" if name == "define" && values.contains_key("define") => format!("<!-- cerudew {field} color:#2563eb font_weight:bold -->\n\n<!-- cerudew use:{} -->\n{TYPING}", values[name]),
        "style" => format!("<!-- cerudew define:accent color:#2563eb font_weight:bold -->\n<!-- cerudew define:note color:#b91c1c -->\n\n{prefix}{TYPING}"),
        "mermaid" if name.starts_with("mermaid_gantt") => format!("{prefix}~~~mermaid\ngantt\n  dateFormat YYYY-MM-DD\n  section Plan\n  Review :2026-01-01, 2d\n  Publish :2026-01-03, 1d\n~~~"),
        "mermaid" => format!("{prefix}~~~mermaid\nflowchart LR\n A --> B\n~~~"),
        "page" if name == "page_role" => format!("{}\n\n{TYPING}", scope("Report")),
        "page" if name == "page_side" => format!("<!-- cerudew page_layout:spread -->\n<!-- cerudew page_role:footer {field} -->\n{{{{page}}}}\n\n{TYPING}\n<!-- --- -->\nReport"),
        "page" => format!("{prefix}<!-- cerudew page_role:footer align:outside -->\n{{{{page}}}}\n\n# Report\n\n{TYPING}"),
        _ => format!("{prefix}{TYPING}  \nSample"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request<'a>(
        ranges: &'a [FormatRange],
        field: &'a str,
        value: &str,
    ) -> FormatPreviewRequest<'a> {
        FormatPreviewRequest {
            ranges,
            main: 0,
            field,
            scope: FormatScope::Auto,
            values: Values::from([(field.to_owned(), value.to_owned())]),
            pending: Values::new(),
            explicit: vec![],
            sample_group: None,
            language: "ja",
            file_path: None,
        }
    }

    #[test]
    fn preview_does_not_edit_the_snapshot_and_keeps_page_context() {
        let text = "<!-- cerudew define:accent color:red -->\n\nA\n<!-- --- -->\n<!-- cerudew use:accent -->\n😀本";
        let doc = FormatDocument::new(text.into());
        let end = text.encode_utf16().count();
        let ranges = [FormatRange {
            anchor: end,
            head: end - 1,
        }];
        let html = doc
            .preview(request(&ranges, "font_size", "24px"))
            .unwrap()
            .page
            .unwrap()
            .html;
        assert!(
            html.contains("24px") && html.contains("red") && html.contains("😀"),
            "{html}"
        );
        assert_eq!(doc.text, text);
        assert!(doc.preview(request(&ranges, "font_size", "bad")).is_err());
        let mut before = request(&ranges, "font_size", "");
        before.values.clear();
        assert!(!doc
            .preview(before)
            .unwrap()
            .page
            .unwrap()
            .html
            .contains("24px"));
    }

    #[test]
    fn role_preview_uses_source_blocks_and_the_page_where_the_role_takes_effect() {
        let text = "Before\n\n# Name\nSecond\n\nAfter";
        let doc = FormatDocument::new(text.into());
        let range = [FormatRange {
            anchor: 8,
            head: 21,
        }];
        let one = doc.preview(request(&range, "page_role", "header")).unwrap();
        assert_eq!(one.count, 1);
        let page = one.page.unwrap();
        assert!(
            page.html.contains("After") && !page.html.contains("Name"),
            "{page:?}"
        );
        assert!(page.page_chrome_config.blocks[0].html.contains("Second"));

        let text = "# Name\nSecond\n\nNext\n\nBody";
        let doc = FormatDocument::new(text.into());
        let range = [FormatRange {
            anchor: 0,
            head: 19,
        }];
        let many = doc.preview(request(&range, "page_role", "footer")).unwrap();
        assert_eq!(many.count, 2);
        assert!(many.page.unwrap().page_chrome_config.blocks[0]
            .html
            .contains("Next"));
    }

    #[test]
    fn layout_preview_counts_body_slots_only() {
        let text = "<!-- c page_role:header -->\nTitle\n\nA\n\nB\n\n<!-- c { page_role:footer -->\nPage\n<!-- } -->";
        check_layout_count(text, 2);
    }

    #[test]
    fn layout_preview_counts_the_active_layouts_children() {
        check_layout_count("<!-- c { layout:row ratio:1:1 -->\nA\n\nB\n<!-- } -->", 2);
    }

    fn check_layout_count(text: &str, expected: usize) {
        let doc = FormatDocument::new(text.into());
        let ranges = [FormatRange {
            anchor: 0,
            head: text.encode_utf16().count(),
        }];
        let mut req = request(&ranges, "ratio", "1:1");
        req.scope = FormatScope::Scope;
        assert_eq!(
            doc.inspect(&ranges, 0).unwrap().ratio_layout.count,
            expected
        );
        assert_eq!(doc.preview(req).unwrap().count, expected);
    }

    #[test]
    fn same_block_cursors_have_one_width_target() {
        let doc = FormatDocument::new("# A\nB\n\nC".into());
        let ranges = [
            FormatRange { anchor: 2, head: 2 },
            FormatRange { anchor: 4, head: 4 },
        ];
        let mut req = request(&ranges, "width", "20mm");
        req.scope = FormatScope::Block;
        assert_eq!(doc.preview(req).unwrap().count, 1);
    }

    #[test]
    fn several_blocks_in_one_running_definition_edit_one_marker() {
        let source = "<!-- c { page_role:header -->\nOne\n\nTwo\n<!-- } -->\nBody";
        let doc = FormatDocument::new(source.into());
        let ranges = ["One", "Two"].map(|name| {
            let anchor = source.find(name).unwrap();
            FormatRange {
                anchor,
                head: anchor + name.len(),
            }
        });
        let preview = doc
            .preview(request(&ranges, "page_role", "footer"))
            .unwrap();
        assert_eq!(preview.count, 1);
        let page = preview.page.unwrap();
        assert_eq!(page.page_chrome_config.blocks.len(), 1);
        assert_eq!(page.page_chrome_config.blocks[0].role.as_str(), "footer");
    }

    #[test]
    fn a_break_inside_a_running_scope_cannot_move_the_preview() {
        let source = "<!-- c { page_role:header -->\nName\n<!-- --- -->\nPart\n<!-- } -->\nHere\n<!-- --- -->\nLater";
        let anchor = source.find("Here").unwrap();
        let ranges = [FormatRange {
            anchor,
            head: anchor + 4,
        }];
        let doc = FormatDocument::new(source.into());
        let html = doc
            .preview(request(&ranges, "color", "red"))
            .unwrap()
            .page
            .unwrap()
            .html;
        assert!(
            html.contains("Here") && html.contains("color:red") && !html.contains("Later"),
            "{html}"
        );
    }

    #[test]
    fn next_input_combines_pending_values_and_uses_the_main_range() {
        let doc = FormatDocument::new("A\n\nB".into());
        let ranges = [
            FormatRange { anchor: 0, head: 0 },
            FormatRange { anchor: 4, head: 4 },
        ];
        let mut req = request(&ranges, "font_size", "22px");
        req.main = 1;
        req.pending.insert("color".into(), "red".into());
        let result = doc.preview(req).unwrap();
        assert!(result.typing);
        assert_eq!((result.line, result.count), (2, 2));
        let html = result.page.unwrap().html;
        assert!(
            html.contains(TYPING) && html.contains("red") && html.contains("22px"),
            "{html}"
        );
        assert_eq!(doc.text, "A\n\nB");
    }

    #[test]
    fn fenced_break_examples_do_not_move_the_preview_to_a_later_page() {
        let text = "~~~md\n<!-- --- -->\n~~~\n\nhere\n<!-- --- -->\nthere";
        let start = text.find("here").unwrap();
        let doc = FormatDocument::new(text.into());
        let ranges = [FormatRange {
            anchor: start,
            head: start + 4,
        }];
        let html = doc
            .preview(request(&ranges, "color", "red"))
            .unwrap()
            .page
            .unwrap()
            .html;
        assert!(html.contains("here") && !html.contains("there"), "{html}");
    }

    #[test]
    fn example_does_not_leak_document_text_or_styles() {
        let doc = FormatDocument::new("private".into());
        let mut req = request(&[], "ratio", "1:2");
        req.sample_group = Some("table");
        let html = doc.preview(req).unwrap().page.unwrap().html;
        assert!(
            html.contains("<table") && html.contains("colgroup"),
            "{html}"
        );
        assert!(!html.contains("private"));
    }
}
