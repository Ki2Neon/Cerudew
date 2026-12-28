import { ArrowUpRight, Crop, FileCode2, LayoutTemplate, Presentation, Printer, Sheet, Workflow } from "lucide-react";
import quote from "./assets/quote.png";
import analysis from "./assets/sales-analysis.png";
import grid from "./assets/grid.png";
import flow from "./assets/flow.png";
import presenter from "./assets/presenter.png";
import editing from "./assets/editing.png";
import handout from "./assets/handout.png";

const features = [
  { key: "templates", icon: LayoutTemplate, title: "36種類のテンプレート", topic: "start.templates",
    text: "見積書や発表資料の見本を選んで、文章や数字を差し替える。" },
  { key: "budget", icon: Sheet, title: "文書の中で表計算", topic: "writing.grid",
    text: "明細を変えると、別の表の合計も自動で更新。" },
  { key: "flow", icon: Workflow, title: "テキストから図解へ", topic: "media.diagrams",
    text: "Mermaid、PlantUML、Graphvizに対応。" },
  { key: "present", icon: Presentation, title: "そのままプレゼン", topic: "paper.presenter",
    text: "スライドを投影しながら、手元でメモと残り時間を確認。" },
  { key: "editing", icon: Crop, title: "画像を切り抜く、書き込む", topic: "media.edit",
    text: "デスクトップ版では、背景を消したり、矢印や文字を後から直したりできます。" },
  { key: "export", icon: Printer, title: "印刷も、HTML配布も", topic: "paper.portable",
    text: "用紙に合わせて印刷。デスクトップ版なら、動画や3DもひとつのHTMLにまとめて配布。" },
] as const;

export function Features() {
  return <section className="section features" id="features" aria-labelledby="features-heading">
    <p className="eyebrow" lang="en">Features</p>
    <h2 id="features-heading">草案から、発表・配布まで。</h2>
    <div className="feature-grid">
      {features.map(({ key, icon: Icon, title, text, topic }) =>
        <a key={key} href={`./help.html?lang=ja&topic=${topic}`} className={`feature ${key}`}
          target="_blank" rel="noopener" aria-label={`${title}のヘルプを開く`}>
          <div className="feature-title">
            <Icon /><h3>{title}</h3><ArrowUpRight />
          </div>
          <p>{text}</p>
          <div className="feature-visual" aria-hidden="true">
            {key === "templates" && <>
              <img className="print-sample" src={quote} alt="" loading="lazy" />
              <img className="slide-sample" src={analysis} alt="" loading="lazy" />
            </>}
            {key === "budget" && <div className="budget-sample">
              <img src={grid} alt="" loading="lazy" />
              <code>=SUM(材料!D2:D4)</code>
            </div>}
            {key === "flow" && <img className="flow-sample" src={flow} alt="" loading="lazy" />}
            {key === "present" && <img src={presenter} alt="" loading="lazy" />}
            {key === "editing" && <img src={editing} alt="" loading="lazy" />}
            {key === "export" && <>
              <img className="handout" src={handout} alt="" loading="lazy" />
              <span className="html-label"><FileCode2 />HTML</span>
            </>}
          </div>
        </a>)}
    </div>
  </section>;
}
