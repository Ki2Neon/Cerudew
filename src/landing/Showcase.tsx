import { useState, type KeyboardEvent } from "react";
import { Box, FileText, Maximize2, Presentation, Printer, Table2, Workflow } from "lucide-react";
import { Lightbox } from "./Lightbox";
import documentImage from "./assets/document.png";
import sheets from "./assets/sheets.png";
import diagram from "./assets/diagram.png";
import media from "./assets/media.png";
import slides from "./assets/slides.png";
import paper from "./assets/paper.png";

// Captured by tools/capture-landing.mjs. The two panes are equal widths.
const scenes = [
  { name: "文書作成", icon: FileText, image: documentImage, file: "ワークショップ企画書.md",
    description: "見出し、画像、表を書いたMarkdownと、その場で組み上がった企画書" },
  { name: "表計算", icon: Table2, image: sheets, file: "ワークショップ予算表.md",
    description: "材料費をSUM関数で集計するセルと、金額を反映した予算表" },
  { name: "図解", icon: Workflow, image: diagram, file: "制作フロー.md",
    description: "Mermaidのコードと、配色と構図からポスターができるまでのフロー図" },
  { name: "メディア", icon: Box, image: media, file: "動きをデザインする.md",
    description: "文書内に配置した歯車の3Dモデルと、動くポスターの動画" },
  { name: "スライド", icon: Presentation, image: slides, file: "色と形で伝える.md",
    description: "改ページで区切った文章と、16対9のスライド2枚" },
  { name: "印刷", icon: Printer, image: paper, file: "参加のしおり.md",
    description: "用紙サイズと余白の指定、見出しと時間割を配置したA5の印刷プレビュー" },
];

export function Showcase() {
  const [selected, select] = useState(0);
  const [showSource, setShowSource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const scene = scenes[selected];
  const move = (step: number) => select(current => (current + step + scenes.length) % scenes.length);

  function navigate(event: KeyboardEvent<HTMLElement>) {
    const keys: Record<string, number> = { ArrowRight: selected + 1, ArrowLeft: selected - 1, Home: 0, End: scenes.length - 1 };
    if (!Object.prototype.hasOwnProperty.call(keys, event.key)) return;
    event.preventDefault();
    const index = (keys[event.key] + scenes.length) % scenes.length;
    select(index);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]?.focus();
  }

  return <section className="showcase" aria-label="Cerudewの操作画面">
    <div className="scene-tabs" role="tablist" aria-label="機能別の画面" onKeyDown={navigate}>
      {scenes.map(({ icon: Icon, name }, i) =>
        <button key={name} id={`scene-${i}`} role="tab" aria-selected={selected === i}
          aria-controls="scene-panel" tabIndex={selected === i ? 0 : -1} onClick={() => select(i)}>
          <Icon size={18} />{name}
        </button>)}
    </div>
    <div className="screen" id="scene-panel" role="tabpanel" aria-labelledby={`scene-${selected}`}>
      <div className="window-bar">
        <span className="window-dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="filename"><FileText size={15} />{scene.file}</span>
        <div className="pane-switch" role="group" aria-label="表示範囲">
          <button aria-pressed={showSource} onClick={() => setShowSource(true)}>編集</button>
          <button aria-pressed={!showSource} onClick={() => setShowSource(false)}>プレビュー</button>
        </div>
        <button className="icon-button" aria-label="操作画面を拡大" title="操作画面を拡大" onClick={() => setExpanded(true)}>
          <Maximize2 size={17} />
        </button>
      </div>
      <button className="screen-image" data-pane={showSource ? "source" : "preview"}
        aria-label={scene.description + "を拡大"} onClick={() => setExpanded(true)}>
        <img src={scene.image} alt={scene.description} width="2240" height="1352" fetchPriority="high" />
      </button>
    </div>
    {expanded && <Lightbox title={`${scene.name}　${selected + 1} / ${scenes.length}`}
      onClose={() => setExpanded(false)} onMove={move}>
      <div className="viewer-image" tabIndex={0}>
        <img src={scene.image} alt={scene.description} width="2240" height="1352" />
      </div>
    </Lightbox>}
  </section>;
}
