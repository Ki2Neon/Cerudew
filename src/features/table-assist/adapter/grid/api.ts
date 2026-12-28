import { isCerudewWebInitialized, loadCerudewWebModuleSync } from "../../../../wasm/cerudewWeb";
import type { GridAction, GridFile, GridFunction, GridReference, GridResult, GridView } from "../../../../contracts/generated";

export type Rect = [number, number, number, number];
export type Point = [number, number];
export const gridModule = loadCerudewWebModuleSync;
export function projection(source: string): GridView {
  return isCerudewWebInitialized() && source.includes("|")
    ? JSON.parse(gridModule().grid_view(source)) : { tables: [], links: [], mode: null };
}
export function remotePatches(before: string, after: string): GridResult["patches"] | null {
  if (!isCerudewWebInitialized() || !before.includes("|") || !after.includes("|")) return null;
  return JSON.parse(gridModule().grid_repairs(before, after));
}
export function calculate(source: string, action: GridAction, files: GridFile[]): GridResult {
  return JSON.parse(gridModule().grid_command(source, JSON.stringify(action), JSON.stringify(files)));
}
export function reference(file: string | undefined, name: string | undefined, rect: Rect): string {
  return gridModule().grid_reference(file, name, JSON.stringify(rect));
}
export function references(formula: string, height: number, width: number): GridReference[] {
  return JSON.parse(gridModule().grid_ranges(formula, height, width));
}
let catalog: GridFunction[] | undefined;
export function functions(): GridFunction[] {
  return catalog ??= JSON.parse(gridModule().grid_functions()) as GridFunction[];
}
export function rectangle([r, c]: Point, [y, x]: Point): Rect {
  return [Math.min(r, y), Math.min(c, x), Math.max(r, y), Math.max(c, x)];
}
export function contains([top, left, bottom, right]: Rect, r: number, c: number) {
  return top <= r && r <= bottom && left <= c && c <= right;
}
