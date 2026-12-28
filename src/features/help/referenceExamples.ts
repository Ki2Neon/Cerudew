import type { CerudewParamSpec } from "../cerudew-completion/core/types";
import { referenceCopy } from "./referenceContent";
import { translations } from "./referenceTranslations";
import type { HelpExample } from "./types";

/** Parentheses abbreviate the canonical path. They never open a formatting scope. */
export function groupedPath(spec: CerudewParamSpec, value: string): string {
  return spec.path.reduceRight((child, name) => child ? name + "(" + child + ")" : name + ":" + value, "");
}

const prerequisites: Readonly<Record<string, string>> = {
  dummy_text_lang: "dummy_text:400",
  valign: "height:64px border_size:1px",
  width: "border_size:1px",
  height: "border_size:1px",
  border_color: "border_size:2px",
  border_style: "border_size:2px",
  radius: "border_size:1px",
  margin: "border_size:1px",
  padding: "border_size:1px",
  rotate: "border_size:1px width:50%",
  opacity: "border_size:1px",
  gap: "layout:row",
  wrap: "layout:row",
  page_width: "page_size:custom page_height:220mm",
  page_height: "page_size:custom page_width:160mm",
  video_autoplay: "video_muted:true",
  "3d_fov": "3d_projection:perspective",
  "3d_auto_rotate_speed": "3d_auto_rotate:true",
  "3d_turn_table_speed": "3d_turn_table:true",
  "3d_turn_table_axis": "3d_turn_table:true",
  mermaid_init_merge: "mermaid_font_size:16px",
};

function setup(name: string): string {
  if (name in prerequisites) return prerequisites[name];
  if (name.startsWith("margin_") || name.startsWith("padding_")) return "border_size:1px";
  if (name.startsWith("toc_")) return "toc:true";
  if (name.startsWith("heading_number_")) return "heading_number:true";
  if (/^mermaid_gantt_(?:min_|max_|text_|bar_padding)/u.test(name)) return "mermaid_gantt_auto_bar_size:true";
  return "";
}

const headings = "# Overview\n\n## Details\n\n### Note\n\n# Summary";
const gantt = "~~~mermaid\ngantt\n  dateFormat YYYY-MM-DD\n  section Plan\n  Review :2026-01-01, 2d\n  Publish :2026-01-03, 1d\n~~~";
const table = "| Item | Qty |\n| --- | ---: |\n| Paper | 12 |\n| Ink | 2 |";
const definition = "<!-- cerudew define:accent color:#2563eb font_weight:bold -->";
const directive = (args: string) => "<!-- cerudew " + args + " -->";
const scope = (args: string, content: string) => directive("{ " + args) + "\n" + content + "\n<!-- cerudew } -->";
const pageBreak = "\n<!-- --- -->\n";

/** Every sample can be pasted as a complete Markdown fragment. Media samples
 * explicitly require source files. Paper output uses the paginated viewer.
 */
function source(spec: CerudewParamSpec, field: string): string {
  const name = spec.name;
  const args = [setup(name), field].filter(Boolean).join(" ");
  const prefix = directive(args) + "\n";
  if (name === "layout_align" || name === "layout_valign") {
    return directive("height:80px") + "\n" + scope("layout:row ratio:1:1 " + field + " border_size:1px padding:4px", "A\n\nB");
  }
  switch (spec.group) {
    case "dummy": return directive(args);
    case "toc": return prefix + headings;
    case "heading": return scope(args, headings);
    case "layout": {
      const width = name === "wrap" ? "width:60% " : "";
      const box = directive(width + "border_size:1px padding:4px");
      return scope(args, box + "\nA\n\n" + box + "\nB");
    }
    case "image": return prefix + "![Sample](photo.png)";
    case "video": return prefix + "![Clip](clip.mp4)";
    case "model": return prefix + (name.startsWith("3d_convert") ? "![Part](part.obj)" : "![Part](part.glb)");
    case "table": return prefix + table;
    case "mermaid": {
      if (name.startsWith("mermaid_gantt")) return prefix + gantt;
      const init = name === "mermaid_init_merge" ? '%%{init: {"themeVariables":{"fontSize":"10px"}}}%%\n' : "";
      return prefix + "~~~mermaid\n" + init + "flowchart LR\n  A --> B\n~~~";
    }
    case "page": {
      const pair = "A" + pageBreak + "B";
      const number = scope("page_role:footer align:outside", "{{page}} / {{total}}") + "\n";
      if (name === "page_role") return scope(field, "Report") + "\n" + pair;
      if (name === "page_side") return scope("page_layout:spread", scope("page_role:header " + field, "Report") + "\n" + pair);
      if (name === "page_binding" || name === "page_cover") return prefix + pair;
      if (name === "page_margin_inside" || name === "page_margin_outside") return scope("page_layout:spread " + field, pair);
      if (name === "page_number_reset") return number + "Part A" + pageBreak + scope(field, "Part B");
      if (name === "page_number_count") return scope(field, "Cover") + pageBreak + number + "Chapter";
      if (name.startsWith("page_number_")) return scope(field, number + pair);
      return scope(args, name === "page_layout" ? pair : "# Report\n\nSample");
    }
    case "text": {
      const before = name === "underline" ? directive("underline:true") + "\n" : "";
      const text = name === "ruby" ? "基板" : "Sample";
      return before + "A " + directive("{ " + args) + text + "<!-- cerudew } --> B";
    }
    case "style":
      return definition + "\n\n" + directive(name === "use" ? "use:accent color:red" : "use:accent") + "\nSample";
    default:
      if (name === "page_valign") return prefix + "Signature";
      if (name === "line_height") return prefix + "First line  \nSecond line";
      return prefix + "Sample";
  }
}

export function parameterExample(spec: CerudewParamSpec, grouped: boolean): HelpExample {
  const { value, result } = referenceCopy[spec.name];
  const field = grouped ? groupedPath(spec, value) : spec.name + ":" + value;
  const render = !["image", "video", "model", "mermaid", "page"].includes(spec.group)
    && (spec.group !== "dummy" || spec.name.startsWith("dummy_text"))
    && spec.name !== "page_valign";
  const { zh, ko, vi } = translations[spec.name];
  return { code: source(spec, field), result: { ...result, zh: zh.result, ko: ko.result, vi: vi.result }, render };
}
