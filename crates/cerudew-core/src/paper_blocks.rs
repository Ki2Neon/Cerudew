//! Repeating block definitions are scoped declarations, not body content.
//! Keep the physical line count intact for selection, TOC and preview patches.
use super::*;
use std::borrow::Cow;

pub(super) struct PaperBlock {
    region: PageChromeRegionConfig,
    page: PartialPageDirective,
}

#[derive(Default)]
pub(super) struct PaperSource<'a> {
    pub body: Cow<'a, str>,
    pub blocks: HashMap<usize, PaperBlock>,
    pub binding: bool,
    pub cover: bool,
}

impl<'a> PaperSource<'a> {
    pub fn extract(
        content: &'a str,
        index: &BlockIndex,
        file: Option<&str>,
        assets: &dyn ModelAssets,
        target: RenderTarget,
        syntax: MarkdownSyntax,
    ) -> Self {
        let mut paper = Self {
            body: Cow::Borrowed(content),
            ..Default::default()
        };
        paper.binding = index.right_binding;
        paper.cover = index.cover;
        if index.running.is_empty() {
            return paper;
        }
        let starts = collect_line_starts(content);
        let mut masked = String::with_capacity(content.len());
        let mut cursor = 0;
        let mut next_diagram = 1;
        for definition in &index.running {
            let start = definition.lines.start;
            let offset = starts[start];
            let end = starts
                .get(definition.lines.end)
                .copied()
                .unwrap_or(content.len());
            let source = &content[offset..end];
            let html = if definition.empty {
                String::new()
            } else {
                let context = PreviewDocumentContext::collect(source, target, syntax);
                let segment = MarkdownPageSegment {
                    content: source.into(),
                    line_offset: start,
                    inherited: CerudewInheritedStyles {
                        presets: definition.presets.clone(),
                        ..Default::default()
                    },
                    page_directive: PartialPageDirective {
                        right_binding: Some(paper.binding),
                        ..Default::default()
                    },
                    text_runs: Vec::new(),
                };
                let result = render_markdown_page(&segment, file, assets, &context, next_diagram);
                next_diagram = result.next_mermaid_block_index;
                result.html
            };
            paper.blocks.insert(
                start,
                PaperBlock {
                    region: PageChromeRegionConfig {
                        role: definition.role,
                        side: definition.side,
                        html,
                    },
                    page: definition.page.clone(),
                },
            );
            masked.push_str(&content[cursor..offset]);
            // Keep the original source coordinates, including the opening of
            // any formatting scope that continues past this running block.
            let mut hide = offset;
            for lines in &definition.resume {
                let resume = starts[lines.start];
                let through = starts.get(lines.end).copied().unwrap_or(end);
                mask_lines(&mut masked, &content[hide..resume]);
                masked.push_str(&content[resume..through]);
                hide = through;
            }
            mask_lines(&mut masked, &content[hide..end]);
            cursor = end;
        }
        if cursor != 0 {
            masked.push_str(&content[cursor..]);
            paper.body = Cow::Owned(masked);
        }
        paper
    }
}

fn mask_lines(body: &mut String, hidden: &str) {
    body.extend(hidden.chars().filter(|&c| c == '\n' || c == '\r'));
}

impl PageSplitState {
    pub(super) fn define_block(&mut self, definition: &PaperBlock, offset: usize, line: usize) {
        if self.first_page.is_some() && self.pending_boundary.is_none() {
            self.pending_boundary = Some(self.marker(offset, offset, line));
        }
        self.page.overlay(&definition.page);
        let block = &definition.region;
        let blocks = &mut self.page.blocks;
        if let Some(prior) = blocks
            .iter_mut()
            .find(|p| p.role == block.role && p.side == block.side)
        {
            prior.clone_from(block);
        } else {
            blocks.push(block.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_breaks_inside_running_scopes_do_not_split_the_body() {
        let text = "A\n\n<!-- c { page_role:header -->\nTitle\n<!-- --- -->\nX\n<!-- } -->\n\nB\n<!-- --- -->\nC";
        let doc = crate::EditorDocument::open_markdown(text, 1, false);
        let sections = crate::index_explicit_source_sections(&doc);
        let rendered = render_markdown_preview(text);
        assert_eq!(rendered.source_section_page_ranges.len(), 2);
        assert_eq!(sections.len(), rendered.source_section_page_ranges.len());
        assert_eq!(sections[1].start_line, 10);
    }

    #[test]
    fn single_role_owns_one_source_block_and_stops_at_the_next_role() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_role:header font_size:10pt -->\n",
            "# Company\nSecond line\n<!-- c color:red -->\nDepartment\n",
            "<!-- c page(role:footer side:both) align:outside -->\n",
            "{{page}} / {{total}}\n \t \n",
            "# Body\n<!-- --- -->\nAfter",
        ));
        assert_eq!(doc.pages.len(), 2);
        for page in &doc.pages {
            let blocks = &page.page_chrome_config.blocks;
            assert_eq!(blocks.len(), 2, "{page:?}");
            assert_eq!(blocks[0].role.as_str(), "header");
            for value in [
                "Company",
                "Second line",
                "Department",
                "color:red",
                "font-size:10pt",
            ] {
                assert!(blocks[0].html.contains(value), "{}", blocks[0].html);
            }
            assert!(!blocks[0].html.contains("data-cerudew-variable"));
            assert_eq!(blocks[1].role.as_str(), "footer");
            assert!(blocks[1].html.contains("data-cerudew-variable=\"page\""));
            assert!(!blocks[1].html.contains("Body"));
        }
        assert!(!doc.html.contains("Company") && !doc.html.contains("Department"));
        assert!(doc.html.contains("data-source-line-start=\"8\""));
        assert!(doc.html.contains("After"));
    }

    #[test]
    fn single_role_is_local_to_its_parent_and_an_unattached_one_is_inert() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_role:header -->\nBase\n\nA\n",
            "<!-- c { -->\n<!-- c page_role:header -->\nChapter\n<!-- c } -->\n",
            "B\n<!-- c page_role:footer -->\n\nC\n<!-- --- -->\nD",
        ));
        assert_eq!(doc.pages.len(), 2, "{doc:?}");
        for page in &doc.pages {
            let blocks = &page.page_chrome_config.blocks;
            assert_eq!(blocks.len(), 1);
            assert!(blocks[0].html.contains("Base"));
        }
        assert!(!doc.html.contains("Chapter"));
        assert!(doc.html.contains(">C<"));
    }

    #[test]
    fn running_directive_chains_keep_page_settings_and_follow_last_side() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_role:header page_layout:spread page_margin_inside:26mm -->\n",
            "<!-- c page_side:left -->\n# First\nSecond\n",
            "<!-- c page_side:left -->\n<!-- c page_role:footer page_side:right -->\nLast\n",
            "\nBody",
        ));
        let config = &doc.pages[0].page_chrome_config;
        assert!(config.spread);
        assert_eq!(config.inside.as_deref(), Some("26mm"));
        assert_eq!(config.blocks.len(), 2);
        assert_eq!(config.blocks[0].side.as_str(), "left");
        assert_eq!(config.blocks[1].side.as_str(), "right");
        assert!(config.blocks[0].html.contains("Second"));
        assert!(doc.html.contains("Body"));
    }

    #[test]
    fn single_role_can_target_nested_formatting_without_capturing_the_body() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_role:header -->\n<!-- c { color:red -->\n# Brand\nText\n<!-- } -->\n",
            "<!-- c page_role:footer -->\n<!-- c { layout:row ratio:1:1 -->\n",
            "Foot\n\n{{page}}\n<!-- } -->\n\nBody",
        ));
        let blocks = &doc.pages[0].page_chrome_config.blocks;
        assert_eq!(blocks.len(), 2, "{doc:?}");
        assert!(blocks[0].html.contains("color:red") && blocks[0].html.contains("Brand"));
        assert!(blocks[1].html.contains("Foot") && blocks[1].html.contains("data-cerudew-ratio"));
        assert!(!doc.html.contains("Brand") && !doc.html.contains("Foot"));
        assert!(doc.html.contains(">Body<"));
    }

    #[test]
    fn nested_text_scope_ends_do_not_close_the_parent_of_a_single_role() {
        let doc = render_markdown_preview(concat!(
            "<!-- c { color:blue -->\n",
            "<!-- c page_role:header -->\nTitle\n<!-- c { font_size:10pt -->\nSub\n<!-- } -->\n",
            "\nBody\n<!-- } -->\nAfter",
        ));
        assert_eq!(doc.pages.len(), 2);
        let header = &doc.pages[0].page_chrome_config.blocks[0];
        assert!(header.html.contains("Title") && header.html.contains("Sub"));
        assert!(header.html.contains("font-size:10pt"));
        assert!(doc.pages[0].html.contains("color:blue") && doc.pages[0].html.contains("Body"));
        assert!(doc.pages[1].page_chrome_config.blocks.is_empty());
        assert!(!doc.pages[1].html.contains("color:blue"));
    }

    #[test]
    fn a_text_scope_crossing_a_single_block_boundary_still_applies_in_the_body() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_role:header -->\nTitle\n<!-- c { color:red -->\nSub\n",
            "\nBody\n<!-- } -->\nAfter",
        ));
        let header = &doc.pages[0].page_chrome_config.blocks[0];
        assert!(header.html.contains("color:red") && !header.html.contains("Body"));
        assert!(
            doc.html.contains("color:red") && doc.html.contains("Body"),
            "{}",
            doc.html
        );
        assert!(!doc.html.contains("Sub"));
    }

    #[test]
    fn an_unattached_role_does_not_supply_style_or_side_to_the_next_one() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_role:header page_side:left color:red -->\n",
            "<!-- c page_role:footer -->\nActual\n\nBody",
        ));
        let blocks = &doc.pages[0].page_chrome_config.blocks;
        assert_eq!(blocks.len(), 1);
        assert_eq!(blocks[0].side.as_str(), "both");
        assert!(!blocks[0].html.contains("color:red"));
    }

    #[test]
    fn single_and_scoped_definitions_share_content_and_style() {
        for (open, close) in [("", ""), ("{ ", "<!-- c } -->\r\n")] {
            let doc = render_markdown_preview(&format!(
                "<!-- c define:brand font_size:9pt color:blue -->\r\n<!-- c {open}page_role:header use:brand -->\r\nTitle\r\nTwo\r\n{close}\r\n<!-- c toc:true -->\r\n# Body"
            ));
            let header = &doc.pages[0].page_chrome_config.blocks[0].html;
            assert!(
                header.contains("Title") && header.contains("Two"),
                "{header}"
            );
            assert!(
                header.contains("font-size:9pt") && header.contains("color:blue"),
                "{header}"
            );
            assert!(!doc.html.contains("Title") && doc.html.contains("Body"));
        }
    }

    #[test]
    fn mixed_heading_image_and_table_render_identically_and_never_enter_the_body_toc() {
        let render = |open: &str, close: &str| {
            let doc = render_markdown_preview(&format!(
                "<!-- c toc:true -->\n\n<!-- c {open}page_role:header align:inside font_size:10pt -->\n\
                 # Brand\nCaption\n![Logo](icon.png)\n| Col | Value |\n| --- | --- |\n| A | B |\n\
                 {close} \t\n# Body\nParagraph"
            ));
            assert_eq!(doc.pages.len(), 2);
            assert!(doc.pages[0].page_chrome_config.blocks.is_empty());
            let header = &doc.pages[1].page_chrome_config.blocks[0].html;
            for fragment in [
                "Brand",
                "Caption",
                "icon.png",
                "<table",
                "Value",
                "font-size:10pt",
                "data-source-line-start=\"3\"",
            ] {
                assert!(header.contains(fragment), "{header}");
            }
            assert!(doc.html.contains("Body") && doc.html.contains("cerudew-toc"));
            for fragment in ["Brand", "Caption", "icon.png", "Value"] {
                assert!(!doc.html.contains(fragment), "{}", doc.html);
            }
            header.clone()
        };
        assert_eq!(render("", ""), render("{ ", "<!-- c } -->\n"));
    }

    #[test]
    fn single_redefinitions_follow_the_enclosing_scope_and_revert_on_close() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_role:footer -->\nBase\n\nA\n",
            "<!-- c { -->\n<!-- c page_role:footer -->\nLocal\n\nB\n",
            "<!-- c page_role:footer -->\nOverride\n\nC\n<!-- } -->\nD",
        ));
        assert_eq!(doc.pages.len(), 4);
        for (page, name) in doc.pages.iter().zip(["Base", "Local", "Override", "Base"]) {
            assert_eq!(page.page_chrome_config.blocks.len(), 1);
            assert!(page.page_chrome_config.blocks[0].html.contains(name));
            assert!(!doc.html.contains(name));
        }
    }

    #[test]
    fn single_roles_respect_fences_breaks_and_protected_lines() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_role:header -->\n~~~md\nFirst\n\n<!-- c page_role:footer -->\nLast\n~~~\n",
            "<!-- --- -->\n# Body\n",
            "<!-- c page_role:footer -->\n<!-- --- -->\nAfter",
        ));
        assert!(!doc.html.contains("First") && doc.html.contains("After"));
        for p in doc.pages {
            assert_eq!(p.page_chrome_config.blocks.len(), 1);
            let html = &p.page_chrome_config.blocks[0].html;
            assert!(html.contains("First") && html.contains("Last"), "{html}");
        }
    }

    #[test]
    fn removed_number_and_margin_fields_are_inert() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_layout:spread page_margin_inner:25mm page_margin_outer:8mm -->\n",
            "<!-- c page(margin(inner:20mm outer:10mm)) -->\n",
            "<!-- c { page_role:number page_position:top color:red -->\nOld {{page}}\n<!-- } -->\nBody",
        ));
        let config = &doc.pages[0].page_chrome_config;
        assert!(config.blocks.is_empty() && config.inside.is_none() && config.outside.is_none());
        assert!(
            doc.html.contains("Old") && doc.html.contains("color:red") && doc.html.contains("Body"),
            "{}",
            doc.html
        );
    }

    #[test]
    fn relative_alignment_falls_back_to_document_binding_in_continuous_output() {
        for (binding, text, position) in [("left", "left", "end"), ("right", "right", "start")] {
            let doc = render_markdown_preview(&format!(
                "<!-- c page(binding:{binding} layout:spread) -->\n<!-- c {{ layout:row ratio:1:1 layout_align:outside align:inside -->\nA\n\nB\n<!-- }} -->"
            ));
            assert!(
                doc.html.contains(&format!("var(--cerudew-inside,{text})")),
                "{}",
                doc.html
            );
            assert!(
                doc.html
                    .contains(&format!("var(--cerudew-outside-pos,{position})")),
                "{}",
                doc.html
            );
        }
    }

    #[test]
    fn paper_blocks_follow_scopes_and_never_become_body_headings() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page(binding:right cover:true layout:spread margin(inside:22mm outside:8mm)) -->\n",
            "<!-- c { page_role:header layout:row ratio:1:2 -->\n",
            "# Logo\n",
            "\n",
            "{{page}}\n",
            "<!-- } -->\n",
            "A\n",
            "<!-- c { -->\n",
            "<!-- c { page_role:header page_side:left -->\n",
            "Chapter\n",
            "<!-- } -->\n",
            "B\n",
            "<!-- --- -->\n",
            "C\n",
            "<!-- } -->\n",
            "D",
        ));
        assert_eq!(doc.pages.len(), 4, "{}", doc.html);
        let cfg = &doc.pages[0].page_chrome_config;
        assert!(cfg.spread && cfg.right_binding && cfg.cover);
        assert_eq!(cfg.inside.as_deref(), Some("22mm"));
        assert_eq!(cfg.outside.as_deref(), Some("8mm"));
        assert!(
            cfg.blocks[0].html.contains("data-cerudew-ratio=\"row\""),
            "{:?}",
            cfg.blocks
        );
        assert!(cfg.blocks[0]
            .html
            .contains("data-cerudew-variable=\"page\""));
        assert!(!doc.html.contains("Logo") && !doc.html.contains("Chapter"));
        for page in &doc.pages[1..3] {
            assert_eq!(page.page_chrome_config.blocks[1].side.as_str(), "left");
        }
        assert_eq!(&doc.pages[3].page_chrome_config, cfg);
    }

    #[test]
    fn outer_box_directives_travel_with_the_running_block() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_layout:spread -->\n",
            "<!-- c height:72px -->\n<!-- c ratio:1:2 -->\n",
            "<!-- c { page_role:header layout:col -->\n",
            "Top\n\n{{page}}\n<!-- } -->\nBody",
        ));
        let config = &doc.pages[0].page_chrome_config;
        assert!(config.spread);
        let header = &config.blocks[0].html;
        assert!(
            header.contains("data-cerudew-ratio-height=\"72px\""),
            "{header}"
        );
        assert!(!doc.html.contains("72px"));
    }

    #[test]
    fn empty_block_suppresses_inherited_role_and_restores_it_afterwards() {
        let doc = render_markdown_preview(concat!(
            "<!-- c { page_role:footer -->\n",
            "Print\n",
            "<!-- } -->\n",
            "A\n",
            "<!-- c { -->\n",
            "<!-- c { page_role:footer -->\n",
            "<!-- } -->\n",
            "B\n",
            "<!-- } -->\n",
            "C",
        ));
        assert_eq!(doc.pages.len(), 3);
        assert!(doc.pages[1].page_chrome_config.blocks[0].html.is_empty());
        assert_eq!(
            doc.pages[2].page_chrome_config,
            doc.pages[0].page_chrome_config
        );
    }

    #[test]
    fn variables_are_atomic_in_prose_and_literal_in_protected_text() {
        let doc = render_markdown_preview(concat!(
            "{{page}} **{{total}}** {{missing}} \\{{year}} `{{date}}` [link](https://example.com/{{time}})\n",
            "\n",
            "~~~\n",
            "<!-- c { page_role:header -->\n",
            "{{page}}\n",
            "<!-- } -->\n",
            "~~~",
        ));
        assert_eq!(
            doc.html.matches("data-cerudew-variable=").count(),
            2,
            "{}",
            doc.html
        );
        assert!(doc.html.contains("{{missing}}"));
        assert!(doc.pages[0].page_chrome_config.blocks.is_empty());
    }

    #[test]
    fn single_pages_ignore_inactive_spread_settings_without_inserting_sheets() {
        let doc = render_markdown_preview(concat!(
            "A\n",
            "<!-- c page_margin_inside:23mm -->\n",
            "B\n",
            "<!-- c { page_role:header page_side:left -->\n",
            "Left\n",
            "<!-- } -->\n",
            "C\n",
            "<!-- c { page_layout:spread -->\n",
            "D\n",
            "<!-- } -->",
        ));
        assert_eq!(doc.pages.len(), 2, "{:#?}", doc.pages);
        assert_eq!(
            doc.pages[1].page_chrome_config.inside.as_deref(),
            Some("23mm")
        );
        assert_eq!(
            doc.pages[1].page_chrome_config.blocks[0].side.as_str(),
            "left"
        );
    }

    #[test]
    fn retired_fields_do_not_create_page_content() {
        let doc = render_markdown_preview(concat!(
            "<!-- c page_header_left:Old page_footer_center:Old page_number:bottom-center page_number_format:Old ",
            "-->\n",
            "Text",
        ));
        assert!(doc.pages[0].page_chrome_config.blocks.is_empty());
        assert!(!doc.html.contains("Old"));
    }
}
