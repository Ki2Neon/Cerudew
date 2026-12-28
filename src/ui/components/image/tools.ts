import {
  ArrowRight, ArrowLeftRight, Circle, Crop, Maximize2, MousePointer2, Scan, SlidersHorizontal, Eraser, Highlighter, Minus, PenLine, Pentagon, RotateCcw,
  Square, SquareRoundCorner, Triangle, Type, type LucideIcon,
} from "lucide-react";
import type { ImageActiveTool, ImageMode, ImageItem, ImageTool } from "../../../contracts/generated";
import { getUiLanguage, t } from "../../../i18n";
import { COMMANDS, commandLabel } from "../../../domain/shortcuts";

export type Panel = ImageMode;
export type Tool = ImageActiveTool;
export const panels: [Panel, LucideIcon][] = [
  ["draw", PenLine], ["crop", Crop], ["size", Maximize2], ["tone", SlidersHorizontal], ["background", Scan],
];
// In the file menu 切り取り means Cut. The image command translates to Crop.
export const panelTitle = (mode: Panel) =>
  commandLabel(COMMANDS.find(command => command.id === "image." + mode)!, getUiLanguage());
export const toolIcons: Record<ImageTool | "select", [LucideIcon, string]> = {
  select: [MousePointer2, "選択"],
  rect: [Square, "四角形"], rounded: [SquareRoundCorner, "角丸四角形"], ellipse: [Circle, "楕円"],
  triangle: [Triangle, "三角形"], polygon: [Pentagon, "多角形"], line: [Minus, "直線"],
  arrow: [ArrowRight, "矢印"], doubleArrow: [ArrowLeftRight, "両矢印"], pen: [PenLine, "ペン"],
  marker: [Highlighter, "マーカー"], text: [Type, "文字"], erase: [Eraser, "消す"], restore: [RotateCcw, "戻す"],
};
export const nameOf = (item: ImageItem) => item.label || `${t(toolIcons[item.tool][1])} ${item.id}`;

export function isStroke(tool: Tool): tool is "pen" | "marker" | "erase" | "restore" {
  return tool === "marker" || tool === "pen" || tool === "erase" || tool === "restore";
}

export function rgb(value: number) {
  return "#" + value.toString(16).padStart(6, "0");
}
