//! Physical, zero-based source lines define Cerudew blocks. Parser-inserted
//! separators and HTML tags never introduce a block. A nested layout occupies
//! one position in its parent's run and owns a separate sequence of runs.
use super::*;

#[path = "cerudew_block_render.rs"]
mod render;

#[cfg(test)]
#[path = "cerudew_block_tests.rs"]
mod tests;

#[derive(Clone, Copy, Debug)]
pub(super) struct Block {
    /// First attached directive, first actual target and inclusive last line.
    pub start: usize,
    pub first: usize,
    pub last: usize,
    pub parent: Option<usize>,
}

/// Half-open Markdown event interval. The physical start includes any
/// directive chain already read by the emitter at the first event.
pub(super) struct BlockEvents {
    pub events: Range<usize>,
    pub start_line: usize,
}

/// A running definition occupies source lines but no slot in the outer
/// layout. A scoped definition can own several blocks, each with its own
/// children. The directive line identifies the editable marker even when a
/// preceding chain supplies the box around a layout.
#[derive(Debug)]
pub(super) struct RunningBlock {
    pub lines: Range<usize>,
    pub marker: usize,
    pub role: PageRole,
    pub side: PageSide,
    pub side_marker: Option<usize>,
    /// Sheet settings written in a single comment with the role must still
    /// reach page flow when the visible content is removed from the body.
    pub page: PartialPageDirective,
    /// Transparent formatting scopes opened here but closed in the body.
    pub resume: Vec<Range<usize>>,
    pub scoped: bool,
    pub empty: bool,
    pub presets: std::sync::Arc<HashMap<String, CerudewParams>>,
}

#[derive(Clone, Copy)]
struct Prelude {
    first: usize,
    side: Option<(usize, PageSide)>,
}

struct SourceScope {
    wrapped: bool,
    opening: Range<usize>,
}

struct OpenRole {
    block: RunningBlock,
    depth: usize,
    body_start: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Part {
    Content,
    Directive,
    Open,
    Close,
    Metadata,
    PageBreak,
    Separator,
}

/// An attachment is narrower than a block. A directive between elements
/// belongs to the next element, while a block's prelude decorates the run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum DirectiveTarget {
    Detached,
    Element(usize),
    Standalone(&'static str),
    Scope { layout: bool },
    Definition,
}

#[derive(Debug, Clone, Copy)]
pub(super) struct DirectiveGroup {
    /// Inclusive physical lines of the participating marker chain.
    pub first: usize,
    pub last: usize,
    pub target: DirectiveTarget,
}

impl DirectiveGroup {
    pub fn through(self) -> usize {
        match self.target {
            DirectiveTarget::Element(line) => line,
            _ => self.last,
        }
    }
}

#[derive(Debug, Default)]
pub(super) struct BlockIndex {
    blocks: Vec<Block>,
    lines: Vec<(Option<usize>, Part)>,
    groups: Vec<DirectiveGroup>,
    pub running: Vec<RunningBlock>,
    pub right_binding: bool,
    pub cover: bool,
}

impl BlockIndex {
    pub fn at(&self, line: usize) -> Option<&Block> {
        self.id(line).map(|id| &self.blocks[id])
    }

    pub(super) fn id(&self, line: usize) -> Option<usize> {
        self.lines.get(line)?.0
    }

    pub fn opens(&self, line: usize) -> bool {
        self.lines
            .get(line)
            .is_some_and(|(_, part)| *part == Part::Open)
    }

    pub fn metadata(&self, line: usize) -> bool {
        matches!(self.lines.get(line), Some((_, Part::Metadata)))
    }

    pub fn directive(&self, line: usize) -> bool {
        matches!(
            self.lines.get(line),
            Some((_, Part::Directive | Part::Open | Part::Close))
        ) || self.group(line).is_some_and(|g| line <= g.last)
    }

    pub fn separator(&self, line: usize) -> bool {
        matches!(
            self.lines.get(line),
            Some((_, Part::Separator | Part::PageBreak))
        )
    }

    pub fn body_break(&self, line: usize) -> bool {
        matches!(self.lines.get(line), Some((_, Part::PageBreak)))
            && self.running_at(line).is_none()
    }

    pub fn body_breaks(&self) -> impl Iterator<Item = usize> + '_ {
        (0..self.lines.len()).filter(|&line| self.body_break(line))
    }

    pub fn groups(&self) -> &[DirectiveGroup] {
        &self.groups
    }

    /// Resolve from either a marker or its attached element, never through
    /// a blank, another role or the start of a nested scope.
    pub fn group(&self, line: usize) -> Option<DirectiveGroup> {
        let i = self.groups.partition_point(|g| g.first <= line);
        self.groups
            .get(i.checked_sub(1)?)
            .copied()
            .filter(|g| line <= g.through())
    }

    fn record_group(&mut self, first: usize, last: usize, target: DirectiveTarget) {
        if let Some(previous) = self.groups.last_mut() {
            if previous.first == first {
                previous.last = last;
                previous.target = target;
                return;
            }
            // A role can reclaim the tail of a pending chain while earlier
            // sheet settings remain attached to the body.
            if previous.last >= first {
                previous.last = (previous.first..first)
                    .rev()
                    .find(|&n| self.lines[n].1 != Part::Metadata)
                    .unwrap_or(previous.first);
            }
        }
        self.groups.push(DirectiveGroup {
            first,
            last,
            target,
        });
    }

    pub fn running_at(&self, line: usize) -> Option<&RunningBlock> {
        self.running
            .get(self.running.partition_point(|b| b.lines.end <= line))
            .filter(|b| b.lines.contains(&line))
    }

    /// Only a layout inside the definition can count its contents.
    pub fn slots(&self, lines: Range<usize>) -> impl Iterator<Item = Block> + '_ {
        self.runs(lines.clone()).filter(move |b| {
            self.running_at(b.first).is_none_or(|definition| {
                definition.lines.start < lines.start && lines.end < definition.lines.end
            })
        })
    }

    /// Grow to whole blocks, keeping declarations at the edges in the
    /// original parent. A selection wholly inside a scope edits its children.
    pub fn layout_lines(&self, lines: Range<usize>) -> Range<usize> {
        let start = self.at(lines.start).map_or(lines.start, |b| b.start);
        let end = self.at(lines.end - 1).map_or(lines.end, |b| b.last + 1);
        let mut range = start..end;
        if self.intersecting_definitions(&range).next().is_none() {
            return range;
        }
        let mut slots = self.slots(range.clone());
        let Some(head) = slots.next() else {
            return start..start;
        };
        let tail = slots.last().unwrap_or(head);
        for def in self.intersecting_definitions(&(start..end)) {
            if def.lines.end <= head.start {
                range.start = def.lines.end;
            } else if def.lines.start > tail.last {
                range.end = def.lines.start;
                break;
            }
        }
        // Keep transparent scope delimiters paired around the original text.
        // Unattached sheet settings and notes remain outside the new layout.
        if range.start != start {
            range.start = (range.start..head.start)
                .find(|&n| {
                    self.group(n)
                        .is_some_and(|g| matches!(g.target, DirectiveTarget::Scope { .. }))
                })
                .unwrap_or(head.start);
        }
        if range.end != end {
            range.end = (tail.last + 1..range.end)
                .rev()
                .find(|&n| {
                    self.lines
                        .get(n)
                        .is_some_and(|(_, part)| *part == Part::Close)
                })
                .unwrap_or(tail.last)
                + 1;
        }
        range
    }

    fn intersecting_definitions(
        &self,
        lines: &Range<usize>,
    ) -> impl Iterator<Item = &RunningBlock> {
        let first = self.running.partition_point(|b| b.lines.end <= lines.start);
        let end = self.running.partition_point(|b| b.lines.start < lines.end);
        let (start, stop) = (lines.start, lines.end);
        self.running[first..end]
            .iter()
            .filter(move |b| !(b.lines.start < start && stop < b.lines.end))
    }

    pub fn validate_layout(&self, lines: &Range<usize>) -> Result<(), &'static str> {
        if lines.is_empty() {
            return Err("適用可能な文字・ブロックがない");
        }
        if self.intersecting_definitions(lines).next().is_some() {
            return Err("選択範囲の途中でヘッダー・フッターが切り替わるため、レイアウトを適用できません。範囲を分けて選択してください。");
        }
        if lines.clone().any(|line| self.body_break(line)) {
            return Err("レイアウトやページ番号リセットの境界で選択範囲を分けてから適用");
        }
        Ok(())
    }

    /// The parent's line range overlaps all descendants. Jump over that
    /// range when visiting its siblings, but allow a selection inside it.
    pub fn runs(&self, lines: Range<usize>) -> impl Iterator<Item = Block> + '_ {
        let mut cursor = lines.start;
        std::iter::from_fn(move || {
            while cursor < lines.end {
                if let Some(block) = self.at(cursor) {
                    cursor = block.last + 1;
                    return Some(*block);
                }
                cursor += 1;
            }
            None
        })
    }

    /// Commit a single role using the actual source block, never a second
    /// "look for a blank line" scan. A child layout owns its own separators.
    /// Return true only when an unattached directive chain must be discarded.
    fn finish_single(&mut self, active: &mut Option<OpenRole>, scopes: &[SourceScope]) -> bool {
        let Some(open) = active.as_ref() else {
            return false;
        };
        if open.block.scoped || scopes[open.depth..].iter().any(|scope| scope.wrapped) {
            return false;
        }
        let mut open = active.take().unwrap();
        let Some(target) = self.at(open.block.marker) else {
            return true;
        };
        open.block.lines.end = target.last + 1;
        // If a style crosses the blank line, its opening still belongs to
        // the body. The running fragment closes it implicitly at its end.
        open.block.resume.extend(
            scopes[open.depth..]
                .iter()
                .filter(|scope| scope.opening.end <= open.block.lines.end)
                .map(|scope| scope.opening.clone()),
        );
        self.running.push(open.block);
        false
    }

    pub fn new(
        source: &str,
        comments: &MarkdownCommentIndex,
        inherited: &CerudewInheritedStyles,
    ) -> Self {
        let mut index = Self::default();
        let mut current = None;
        let mut parent = None;
        let mut scopes = Vec::<SourceScope>::new();
        let mut presets = inherited.presets.clone();
        let mut pending: Option<(usize, CerudewParamBundle)> = None;
        let mut prelude: Option<Prelude> = None;
        let mut active: Option<OpenRole> = None;
        let mut toc = None;
        let mut in_comment = false;
        // Reference definitions are metadata. Their labels and optional
        // title lines must not consume empty slots between visible blocks.
        let mut references = Vec::new();
        if source.contains("]:") {
            let parser = Parser::new_ext(source, markdown_options());
            references.extend(
                parser
                    .reference_definitions()
                    .iter()
                    .map(|(_, def)| def.span.clone()),
            );
            references.sort_unstable_by_key(|r| r.start);
        }
        for (first, last, span) in logical_markdown_lines(source, comments) {
            index.lines.resize(last + 1, (None, Part::Metadata));
            let line = &source[span.start..span.content_end];
            if in_comment {
                in_comment = !line.contains(PAGE_BREAK_TOKEN_CLOSE);
                continue;
            }
            let text = line.trim();
            let offset = span.start + line.len() - line.trim_start().len();
            if !text.is_empty() && protected_range_at(&references, offset).is_some() {
                continue;
            }
            let protected = protected_range_at(&comments.protected, span.start).or_else(|| {
                (!text.is_empty())
                    .then(|| protected_range_at(&comments.protected, offset))
                    .flatten()
            });
            // A multi-line HTML note is protected against syntax scanning
            // but invisible, unlike a fenced example containing a comment.
            if starts_standalone_html_comment_block(line)
                && protected.is_none_or(|r| r.start == offset)
            {
                in_comment = !begins_named_cerudew_comment(line);
                continue;
            }
            let literal = protected.is_some();
            let comment = (!literal)
                .then(|| standalone_html_comment_line(line))
                .flatten();
            let directive = comment.and_then(parse_cerudew_comment);
            let page_break = !literal && is_page_break_line(line);
            if comment.is_some() && directive.is_none() && !page_break {
                continue;
            }
            let mut preceding = prelude.take();
            index.lines[first..=last].fill((None, Part::Directive));
            let depth = scopes.len();
            let params = match &directive {
                Some(CerudewComment::Params(b) | CerudewComment::ScopeStart(b)) => Some(b),
                _ => None,
            };
            let role = params.and_then(|b| b.page_directive.role).filter(|_| {
                active
                    .as_ref()
                    .is_none_or(|r| !r.block.scoped && r.depth == depth)
            });
            // A numbering directive after a TOC belongs to the following
            // heading or scope. Ordinary TOC styling can still span comments.
            if role.is_some()
                || !matches!(directive, Some(CerudewComment::Params(ref b))
                    if b.dummy.is_none() && b.heading_number == CerudewHeadingNumberParams::default())
            {
                if let Some((start, first, end)) = toc.take() {
                    index.append(&mut current, parent, start, first, end, Part::Content);
                    pending = None;
                    preceding = None;
                }
            }
            if page_break || !literal && text.trim_matches(['>', ' ', '\t']).is_empty() {
                index.lines[first].1 = if page_break {
                    Part::PageBreak
                } else {
                    Part::Separator
                };
                current = None;
                pending = None;
                index.finish_single(&mut active, &scopes);
                continue;
            }
            if let Some(bundle) = params.filter(|_| active.as_ref().is_none_or(|r| !r.block.scoped))
            {
                let d = &bundle.page_directive;
                index.right_binding = d.right_binding.unwrap_or(index.right_binding);
                index.cover = d.cover.unwrap_or(index.cover);
                let opening = matches!(directive, Some(CerudewComment::ScopeStart(_)));
                if let Some(role) = role {
                    // Another role starts a new run even without a blank.
                    // Page settings before the prelude stay in the body.
                    if index.finish_single(&mut active, &scopes) {
                        pending = None;
                    }
                    current = None;
                    let start = preceding.map_or(first, |p| p.first);
                    if start == first {
                        pending = None;
                    } else if let Some((line, _)) = &mut pending {
                        *line = start;
                    }
                    let side = d
                        .side
                        .map(|s| (first, s))
                        .or_else(|| preceding.and_then(|p| p.side));
                    let mut page = PartialPageDirective::default();
                    if !opening {
                        page.merge(d);
                    }
                    active = Some(OpenRole {
                        depth,
                        body_start: span.end,
                        block: RunningBlock {
                            lines: start..last + 1,
                            marker: first,
                            role,
                            side: side.map_or(PageSide::Both, |(_, side)| side),
                            side_marker: side.map(|(line, _)| line),
                            page,
                            resume: Vec::new(),
                            scoped: opening,
                            empty: false,
                            presets: presets.clone(),
                        },
                    });
                } else if let Some(open) = active
                    .as_mut()
                    .filter(|r| r.depth == depth && index.id(r.block.marker).is_none())
                {
                    // An adjacent directive chain can introduce either a
                    // single target or an entire (even transparent) scope.
                    if opening {
                        open.block.scoped = true;
                        open.body_start = span.end;
                    } else {
                        open.block.page.merge(d);
                    }
                    if let Some(side) = d.side {
                        open.block.side = side;
                        open.block.side_marker = Some(first);
                    }
                } else if !opening
                    && !d.has_sheet_settings()
                    && bundle.dummy.is_none()
                    && bundle.toc.enabled != Some(true)
                {
                    prelude = Some(Prelude {
                        first: preceding.map_or(first, |p| p.first),
                        side: d
                            .side
                            .map(|side| (first, side))
                            .or_else(|| preceding.and_then(|p| p.side)),
                    });
                }
            }
            let mut closes_role = false;
            let mut part = Part::Content;
            match directive {
                Some(CerudewComment::Params(bundle)) => {
                    let (start, combined) =
                        pending.get_or_insert_with(|| (first, CerudewParamBundle::default()));
                    combined.merge(&bundle);
                    let target = match combined.dummy {
                        Some(sample) => DirectiveTarget::Standalone(sample.target()),
                        None if combined.toc.enabled == Some(true) => {
                            DirectiveTarget::Standalone("toc")
                        }
                        None => DirectiveTarget::Detached,
                    };
                    index.record_group(*start, last, target);
                    if combined.dummy.is_none() {
                        toc = (combined.toc.enabled == Some(true)).then_some((*start, first, last));
                        continue;
                    }
                }
                Some(CerudewComment::Define { name, bundle }) => {
                    // A preset consumes the pending chain but is not a visible target.
                    if active
                        .as_ref()
                        .is_some_and(|r| !r.block.scoped && index.id(r.block.marker).is_none())
                    {
                        active = None;
                    }
                    let (start, mut value) = pending
                        .take()
                        .unwrap_or_else(|| (first, CerudewParamBundle::default()));
                    index.record_group(start, last, DirectiveTarget::Definition);
                    value.merge(&bundle);
                    let params = value.layer(&presets).resolved_params();
                    std::sync::Arc::make_mut(&mut presets).insert(name, params);
                    continue;
                }
                Some(CerudewComment::ScopeStart(opening)) => {
                    let preceding = pending.as_ref().map(|p| &p.1);
                    let scope = preceding
                        .unwrap_or(&CerudewParamBundle::default())
                        .scope_params(&opening, &presets);
                    let wrapped = scope.defaults.is_layout()
                        || scope.defaults.block.has_box_directives()
                        || scope.defaults.page.valign.is_some();
                    let start = pending.as_ref().map_or(first, |p| p.0);
                    index.record_group(
                        start,
                        last,
                        DirectiveTarget::Scope {
                            layout: scope.defaults.is_layout(),
                        },
                    );
                    scopes.push(SourceScope {
                        wrapped,
                        opening: start..last + 1,
                    });
                    if !wrapped {
                        pending = None;
                        continue;
                    }
                    part = Part::Open;
                }
                Some(CerudewComment::ScopeEnd) => {
                    index.lines[first..=last].fill((None, Part::Close));
                    pending = None;
                    if active
                        .as_ref()
                        .is_some_and(|r| !r.block.scoped && r.depth == depth)
                    {
                        index.finish_single(&mut active, &scopes);
                        current = None;
                    }
                    let Some(scope) = scopes.pop() else { continue };
                    if active
                        .as_ref()
                        .is_some_and(|r| r.block.scoped && r.depth == scopes.len())
                    {
                        let mut open = active.take().unwrap();
                        open.block.lines.end = last + 1;
                        open.block.empty = source[open.body_start..span.start].trim().is_empty();
                        presets = open.block.presets.clone();
                        index.running.push(open.block);
                        closes_role = true;
                    }
                    if scope.wrapped {
                        current = parent;
                        parent = current.and_then(|id: usize| index.blocks[id].parent);
                        part = Part::Close;
                    } else {
                        if closes_role {
                            current = None;
                        } else if current.is_some()
                            && active.as_ref().is_some_and(|r| {
                                !r.block.scoped && index.id(r.block.marker) == current
                            })
                        {
                            // Keep a balanced inner text scope in the same
                            // block, including its otherwise invisible close.
                            index.append(&mut current, parent, first, first, last, Part::Close);
                        }
                        continue;
                    }
                }
                None => {
                    if let Some(group) = index.groups.last_mut().filter(|_| pending.is_some()) {
                        group.target = DirectiveTarget::Element(first);
                    }
                }
            }
            let start = pending.take().map_or(first, |p| p.0);
            index.append(&mut current, parent, start, first, last, part);
            if part == Part::Open {
                parent = current.take();
            } else if closes_role {
                current = None;
            }
        }
        if let Some((start, first, end)) = toc {
            index.append(&mut current, parent, start, first, end, Part::Content);
        }
        // An unfinished layout still owns its content while typing.
        while let Some(id) = parent {
            index.blocks[id].last = index.lines.len().saturating_sub(1);
            parent = index.blocks[id].parent;
        }
        index.finish_single(&mut active, &scopes);
        index
    }

    fn append(
        &mut self,
        current: &mut Option<usize>,
        parent: Option<usize>,
        start: usize,
        first: usize,
        last: usize,
        part: Part,
    ) {
        let id = *current.get_or_insert_with(|| {
            self.blocks.push(Block {
                start,
                first,
                last,
                parent,
            });
            self.blocks.len() - 1
        });
        self.blocks[id].last = last;
        for line in &mut self.lines[start..first] {
            if line.1 != Part::Metadata {
                *line = (Some(id), Part::Directive);
            }
        }
        self.lines[first..=last].fill((Some(id), part));
    }
}
