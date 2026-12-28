export type PreviewDisplayMode = "standard" | "a4";

export type PreviewDisplayModeOption = {
  readonly id: PreviewDisplayMode;
  readonly label: string;
};

export type PreviewPreferences = {
  readonly previewDisplayMode: PreviewDisplayMode;
  readonly isPreviewVisible: boolean;
  readonly twoPageView: boolean;
  readonly plantumlHttpsHosts: readonly string[];
};

export type PageStyle = {
  readonly width: string;
  readonly height: string;
  readonly marginTop: string;
  readonly marginRight: string;
  readonly marginBottom: string;
  readonly marginLeft: string;
};

export type PreviewTextStyle = {
  readonly fontSize: string;
  readonly fontFamily: string;
  readonly headingFontFamily: string;
};

export type PageNumberConfig = {
  readonly start: number;
  readonly reset: boolean;
  readonly count: boolean;
  readonly style: string;
};

export type PageChromeRegionConfig = {
  readonly role: "header" | "footer";
  readonly side: "both" | "left" | "right";
  readonly html: string;
};

export type PageChromeConfig = {
  readonly rightBinding: boolean;
  readonly cover: boolean;
  readonly spread: boolean;
  /** Set only after projection onto a physical sheet. */
  readonly insideRight?: boolean;
  readonly inside: string | null;
  readonly outside: string | null;
  readonly blocks: readonly PageChromeRegionConfig[];
};

export type RenderedPreviewPage = {
  readonly html: string;
  readonly pageStyle: PageStyle;
  readonly textStyle: PreviewTextStyle;
  readonly pageNumberConfig: PageNumberConfig;
  readonly pageChromeConfig: PageChromeConfig;
};

export type RenderedPreview =
  | {
      readonly mode: "standard";
      readonly html: string;
      readonly paperPages?: readonly RenderedPreviewPage[] | null;
      readonly sectionHtmls?: readonly string[];
      readonly defaultPageStyle: PageStyle;
      readonly defaultTextStyle: PreviewTextStyle;
    }
  | {
      readonly mode: "a4";
      readonly pages: readonly RenderedPreviewPage[];
      readonly sectionPages?: readonly (readonly RenderedPreviewPage[])[];
      readonly defaultPageStyle: PageStyle;
      readonly defaultTextStyle: PreviewTextStyle;
    };

export const PREVIEW_DISPLAY_MODE_OPTIONS: readonly PreviewDisplayModeOption[] = [
  { id: "standard", label: "通常" },
  { id: "a4", label: "用紙" },
] as const;

export const CSS_MM_TO_PX = 96 / 25.4;

export const A4_PAGE_WIDTH_MM = 210;
export const A4_PAGE_HEIGHT_MM = 297;
export const A4_MARGIN_TOP_MM = 16;
export const A4_MARGIN_RIGHT_MM = 16;
export const A4_MARGIN_BOTTOM_MM = 18;
export const A4_MARGIN_LEFT_MM = 16;
export const DEFAULT_PREVIEW_FONT_SIZE = "10.5pt";
export const DEFAULT_PREVIEW_FONT_FAMILY = "BIZ UDPGothic";

export const DEFAULT_PAGE_STYLE: PageStyle = {
  width: `${A4_PAGE_WIDTH_MM}mm`,
  height: `${A4_PAGE_HEIGHT_MM}mm`,
  marginTop: `${A4_MARGIN_TOP_MM}mm`,
  marginRight: `${A4_MARGIN_RIGHT_MM}mm`,
  marginBottom: `${A4_MARGIN_BOTTOM_MM}mm`,
  marginLeft: `${A4_MARGIN_LEFT_MM}mm`,
} as const;

export const DEFAULT_PREVIEW_TEXT_STYLE: PreviewTextStyle = {
  fontSize: DEFAULT_PREVIEW_FONT_SIZE,
  fontFamily: DEFAULT_PREVIEW_FONT_FAMILY,
  headingFontFamily: "",
} as const;

export const DEFAULT_PAGE_NUMBER_CONFIG: PageNumberConfig = {
  start: 1, reset: false, count: true, style: "decimal",
};

export const DEFAULT_PAGE_CHROME_CONFIG: PageChromeConfig = {
  spread: false, cover: false, rightBinding: false, inside: null, outside: null, blocks: [],
};

const PREVIEW_DISPLAY_MODE_SET = new Set<PreviewDisplayMode>(
  PREVIEW_DISPLAY_MODE_OPTIONS.map((previewDisplayModeOption) => previewDisplayModeOption.id),
);

export function isPreviewDisplayMode(value: string): value is PreviewDisplayMode {
  return PREVIEW_DISPLAY_MODE_SET.has(value as PreviewDisplayMode);
}

export function normalizePlantUmlHttpsHostsText(text: string): readonly string[] {
  const normalized: string[] = [];
  for (const rawLine of text.split(/\r\n|\r|\n/u)) {
    const host = rawLine.trim().toLowerCase();
    if (host.length === 0) {
      continue;
    }
    if (!isValidPlantUmlHttpsHost(host)) {
      throw new Error(`無効なHost: ${rawLine}`);
    }
    const canonicalHost = host.endsWith(":443") ? host.slice(0, -4) : host;
    if (!normalized.includes(canonicalHost)) {
      normalized.push(canonicalHost);
    }
  }
  return normalized;
}

function isValidPlantUmlHttpsHost(value: string): boolean {
  if (/[\\/@*?#\s]/u.test(value)) {
    return false;
  }
  const separator = value.lastIndexOf(":");
  const hostname = separator >= 0 ? value.slice(0, separator) : value;
  const port = separator >= 0 ? value.slice(separator + 1) : null;
  if (port !== null && (!/^\d+$/u.test(port) || Number(port) < 1 || Number(port) > 65_535)) {
    return false;
  }
  return hostname.length <= 253 && hostname.split(".").every((label) => (
    label.length >= 1
    && label.length <= 63
    && !label.startsWith("-")
    && !label.endsWith("-")
    && /^[a-z0-9-]+$/u.test(label)
  ));
}
