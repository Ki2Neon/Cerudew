import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { ChevronLeft, ChevronRight, CodeXml, Eye, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { renderDemoPreview } from "../adapters/browser/browserDemoPreview";
import "./demo.css";

const samples = [
  { name: "企画メモ", source: `# デザインワークショップ

**色と形**でポスターを作ろう。

<!-- --- -->

## 開催日時

- 6月14日　13:00〜15:00
- 会場は **第2アトリエ**

> 画材は会場に用意しています。` },
  { name: "チェックリスト", source: `# 会場の準備

- [x] テーブルを並べる
- [x] 受付の看板を出す
- [ ] 画材を配る

<!-- --- -->

## 記録

- [ ] 完成したポスターを撮影する` },
  { name: "表計算", source: `# 材料費の見積もり

| 品目 | 数量 | 単価 | 金額 |
| --- | ---: | ---: | ---: |
| 色紙 | 20 | 150 | <!-- c =B2*C2 --> |
| 画材 | 10 | 500 | <!-- c =B3*C3 --> |
| 合計 | | | <!-- c =SUM(D2:D3) --> |` },
];

const highlight = HighlightStyle.define([
  { tag: tags.heading, color: "var(--blue)", fontWeight: "bold" },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: [tags.processingInstruction, tags.link], color: "var(--blue)" },
]);

// Only this transient view owns the example. No app session, draft or file gateway.
function DemoInput({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [initial] = useState(value);
  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: initial,
      extensions: [
        markdown(), history(), keymap.of([...defaultKeymap, ...historyKeymap]), lineNumbers(),
        EditorView.lineWrapping, syntaxHighlighting(highlight),
        EditorView.contentAttributes.of({ "aria-label": "デモのMarkdown", spellcheck: "false" }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) onChange(update.state.doc.toString());
        }),
      ],
    });
    return () => view.destroy();
  }, [initial, onChange]);
  return <div className="demo-input" ref={host} />;
}

function DemoPreview({ source, slides }: { source: string; slides: boolean }) {
  const [pages, setPages] = useState<readonly string[] | null>();
  const [currentPage, setCurrentPage] = useState(0);
  useEffect(() => {
    let current = true;
    // A stale render (e.g. a delayed code highlight) must never replace a newer edit.
    const frame = requestAnimationFrame(() => {
      if (current) void renderDemoPreview(source, slides).then(
        result => {
          if (!current) return;
          setPages(result);
          setCurrentPage(page => Math.max(0, Math.min(page, result.length - 1)));
        },
        () => { if (current) setPages(null); },
      );
    });
    return () => { current = false; cancelAnimationFrame(frame); };
  }, [source, slides]);

  if (pages === undefined) return <p className="demo-status" role="status">プレビューを準備中…</p>;
  if (pages === null) return <p className="demo-status" role="alert">プレビューを表示できません。</p>;
  const content = <article key={currentPage} className="demo-preview" aria-label="デモのプレビュー" tabIndex={0}
    onClick={event => event.preventDefault()} dangerouslySetInnerHTML={{ __html: pages[currentPage] ?? "" }} />;
  if (!slides) return content;
  return <div className="demo-slides">
    {content}
    <div className="slide-navigation">
      <button aria-label="前のスライド" className="icon-button" disabled={!currentPage}
        onClick={() => setCurrentPage(currentPage - 1)}><ChevronLeft size={18} /></button>
      <span aria-live="polite">{currentPage + 1} / {pages.length || 1}</span>
      <button aria-label="次のスライド" className="icon-button" disabled={currentPage + 1 >= pages.length}
        onClick={() => setCurrentPage(currentPage + 1)}><ChevronRight size={18} /></button>
    </div>
  </div>;
}

export default function LiveDemo() {
  const [index, setIndex] = useState(0);
  const [slides, setSlides] = useState(false);
  const [drafts, setDrafts] = useState(() => samples.map(sample => sample.source));
  const [revision, resetView] = useState(0);
  const edit = useCallback((text: string) => {
    setDrafts(previous => previous.map((draft, i) => i === index ? text : draft));
  }, [index]);

  return <>
    <div className="demo-controls">
      <div role="group" aria-label="デモのサンプル">
        {samples.map(({ name }, i) =>
          <button key={name} aria-pressed={i === index} onClick={() => setIndex(i)}>{name}</button>)}
      </div>
      <button className="reset" aria-label="サンプルをリセット" title="サンプルをリセット"
        disabled={drafts[index] === samples[index].source}
        onClick={() => { edit(samples[index].source); resetView(value => value + 1); }}>
        <RotateCcw size={16} /><span>リセット</span>
      </button>
    </div>
    <div className="demo-panels" key={index + "-" + revision}>
      <div>
        <div className="demo-bar"><h3><CodeXml />Markdown</h3></div>
        <DemoInput value={drafts[index]} onChange={edit} />
      </div>
      <div>
        <div className="demo-bar">
          <h3><Eye />プレビュー</h3>
          <div role="group" aria-label="プレビュー形式">
            <button aria-pressed={!slides} onClick={() => setSlides(false)}>文書</button>
            <button aria-pressed={slides} onClick={() => setSlides(true)}>スライド</button>
          </div>
        </div>
        <DemoPreview key={slides ? "slides" : "document"} source={drafts[index]} slides={slides} />
      </div>
    </div>
    <p className="demo-note">デモの内容は保存されません。</p>
  </>;
}
