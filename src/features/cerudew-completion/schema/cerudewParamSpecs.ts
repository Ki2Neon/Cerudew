import { type CerudewParamSpec } from "../core/types";
import cerudewParamSchemaJson from "./cerudew-param-schema.json";
import { coreValueValidator } from "./cerudewValueValidator";

export type CerudewParamSchema = {
  readonly schemaVersion: number;
  readonly colorNames: readonly string[];
  /** Keys which a layout and its direct children can set independently. */
  readonly layoutLocalKeys: readonly string[];
  /** Syntax groups, distinct from toolbar categories. */
  readonly paramGroups: readonly string[];
  readonly params: readonly CerudewParamSpec[];
};

export const CERUDEW_PARAM_SCHEMA = cerudewParamSchemaJson as CerudewParamSchema;
export const CERUDEW_PARAM_SPECS = CERUDEW_PARAM_SCHEMA.params;
export const CERUDEW_PARAM_GROUPS = CERUDEW_PARAM_SCHEMA.paramGroups;

export const layoutLocalKeys: ReadonlySet<string> = new Set(CERUDEW_PARAM_SCHEMA.layoutLocalKeys);
const paramGroups = new Set(CERUDEW_PARAM_GROUPS);
export function isCerudewGroup(name: string): boolean {
  return paramGroups.has(name);
}

const specByName = new Map<string, CerudewParamSpec>();
for (const spec of CERUDEW_PARAM_SPECS) {
  for (const key of [spec.name, ...(spec.aliases ?? [])]) specByName.set(key, spec);
}

export function findCerudewParamSpec(name: string): CerudewParamSpec | undefined {
  return specByName.get(name);
}

export function canonicalCerudewValue(name: string, rawValue: string): string {
  const trimmed = rawValue.trim();
  const value = trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'") && trimmed[trimmed.length - 1] === trimmed[0]
    ? trimmed.slice(1, -1)
    : trimmed;
  if (name === "layout" && value === "col") return "column";
  if (findCerudewParamSpec(name)?.name === "page_direction") {
    switch (value.toLowerCase()) {
      case "portrait": case "vertical": return "vertical";
      case "landscape": case "horizontal": return "horizontal";
    }
  }
  return value;
}

const finiteNumber = (value: string): boolean =>
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u.test(value) && Number.isFinite(Number(value));

function validLength(value: string, spec: CerudewParamSpec): boolean {
  if (spec.rule !== "physicalLength" && /^\d+$/u.test(value)) return true;
  const match = /^([\d.]+)([A-Za-z%]+)$/u.exec(value);
  return match !== null && finiteNumber(match[1]) && spec.units.includes(match[2]);
}

const colorNames = new Set(CERUDEW_PARAM_SCHEMA.colorNames);

// Schema-only hosts have no WASM picker. Keep the numeric grammar aligned
// with the common cerudew-values corpus, without performing color conversion.
function validColorFunction(value: string): boolean {
  const match = /^(rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color)\(([^()]*)\)$/iu.exec(value);
  if (!match) return false;
  const name = match[1].toLowerCase();
  const number = (token: string) => !/\.(?:e[+-]?\d+)?$/iu.test(token) && finiteNumber(token) && Number.isFinite(Math.fround(Number(token)));
  const channel = (token: string) => number(token.replace(/%$/u, ""));
  const comma = match[2].includes(",");
  if (comma && !/^(?:rgba?|hsla?)$/u.test(name)) return false;
  const [channels, alpha, extra] = match[2].split("/");
  if (extra !== undefined || (comma && alpha !== undefined)) return false;
  const parts = channels.trim().split(comma ? /\s*,\s*/u : /\s+/u);
  if (name === "color" && !/^(?:srgb(?:-linear)?|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz(?:-d(?:50|65))?)$/iu.test(parts.shift() ?? "")) return false;
  const opacity = comma && parts.length === 4 ? parts.pop() : alpha?.trim();
  if (parts.length !== 3 || (opacity !== undefined && !channel(opacity))) return false;
  const angle = name.startsWith("h") ? 0 : name.endsWith("lch") ? 2 : -1;
  return parts.every((v, i) => i === angle ? number(v.replace(/(?:deg|grad|rad|turn)$/iu, ""))
    : channel(v) && (!comma || v.endsWith("%") === (angle === 0 || parts[0].endsWith("%"))));
}

function validColor(value: string): boolean {
  return !/script/iu.test(value) && (
    /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu.test(value)
    || colorNames.has(value.toLowerCase())
    || validColorFunction(value)
    || /^var\(\s*--[a-zA-Z0-9_-]+\s*\)$/u.test(value)
  );
}

function validShadow(value: string): boolean {
  const parts = value.match(/(?:[^\s()]|\([^()]*\))+|[()]/gu) ?? [];
  if (parts.length > 6) return false;
  if (parts[0] === "inset") parts.shift();
  let lengths = 0;
  let colors = 0;
  for (const item of parts) {
    const signedLength = /^(-?[\d.]+)(?:px|em|rem|mm|cm|in|pt|pc)$/u.exec(item);
    if (item === "0" || (signedLength && finiteNumber(signedLength[1]))) lengths += 1;
    else if (validColor(item)) colors += 1;
    else return false;
  }
  return lengths >= 2 && colors <= 1;
}

function validNumber(spec: CerudewParamSpec, value: string): boolean {
  if (!finiteNumber(value)) return false;
  const number = Number(value);
  if (spec.rule === "integer" && !/^\+?\d+$/u.test(value)) return false;
  return (spec.min === undefined || (spec.minExclusive ? number > spec.min : number >= spec.min))
    && (spec.max === undefined || number <= spec.max)
    && (spec.name !== "3d_convert_scale" || Math.fround(number) > 0);
}

export function isValidCerudewValue(spec: CerudewParamSpec, rawValue: string): boolean {
  const decoded = canonicalCerudewValue(spec.name, rawValue);
  return coreValueValidator ? coreValueValidator(spec.name, decoded) : matchesCerudewSchema(spec, decoded);
}

/** Pure schema checks for hosts without WASM (Node unit and performance tests).
 * The browser cross-checks this path against the parser used to render documents.
 */
export function matchesCerudewSchema(spec: CerudewParamSpec, decoded: string): boolean {
  if (decoded.includes("-->") || /\p{Cc}/u.test(decoded)) return false;
  const value = decoded.trim();
  if (value === "") return spec.rule === "optionalText";
  switch (spec.rule) {
    case "enum": return spec.values?.includes(value) === true;
    case "enumIgnoreCase": return spec.values?.some(v => v.toLowerCase() === value.toLowerCase()) === true;
    case "boolean": return value === "true" || value === "false";
    case "integer": case "number": return validNumber(spec, value);
    case "numberOrAuto": return value === "auto" || validNumber(spec, value);
    case "angle": return finiteNumber(value.replace(/(?:deg|rad|turn)$/u, ""));
    case "ratio": return value.split(value.includes(":") ? ":" : ",").every(track => {
      const token = track.trim();
      if (/^\d+$/u.test(token)) return Number(token) > 0 && Number(token) <= 0xffff_ffff;
      const match = /^(\d+(?:\.\d+)?|\.\d+)([a-z]+)$/u.exec(token);
      return match !== null && spec.units.includes(match[2]) && Number(match[1]) > 0 && Number.isFinite(Number(match[1]));
    });
    case "vector3": {
      const coordinates = value.split(",");
      return coordinates.length === 3 && coordinates.every(v => finiteNumber(v.trim()));
    }
    case "marginSide": return value.toLowerCase() === "auto" || validLength(value, spec);
    case "color": return spec.values?.includes(value) === true || validColor(value);
    case "shadow": return spec.values?.includes(value) === true || validShadow(value);
    case "length": case "physicalLength": return validLength(value, spec);
    case "lineHeight": return value === "normal" || validNumber(spec, value) || validLength(value, spec);
    case "size": return spec.values?.includes(value) === true || value.toLowerCase() === "auto" || validLength(value, spec);
    case "margin": case "padding": case "tablePadding": {
      const tokens = value.split(/\s+/u);
      return tokens.length <= (spec.rule === "tablePadding" ? 2 : 4)
        && tokens.every(v => (spec.rule === "margin" && v.toLowerCase() === "auto") || validLength(v, spec));
    }
    case "identifier": return /^[A-Za-z0-9_-]+$/u.test(value);
    case "theme": return /^[A-Za-z0-9_-]{1,64}$/u.test(value);
    case "font": return !/[\\;{}<>]/u.test(value);
    case "ruby": return !/[<>\x60]/u.test(value);
    case "path": return !/^(?:javascript|vbscript):/iu.test(value);
    case "time": {
      const parts = value.replace(/[sS]$/u, "").trim().split(":");
      const seconds = parts.pop() ?? "";
      return parts.length <= 2 && parts.every(v => /^\d+$/u.test(v.trim()))
        && finiteNumber(seconds.trim()) && Number(seconds) >= 0;
    }
    case "optionalText": case "string": return true;
    default: return false;
  }
}
