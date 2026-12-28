/** UTF-16 editor positions. Display CSS may omit comments preserved in the source. */
export type ColorRange = readonly [from: number, to: number, css: string];
export type ColorIntent =
  | { readonly kind: "format" | "text"; readonly value: string }
  | { readonly kind: "channel"; readonly index: number; readonly value: string }
  | { readonly kind: "hue" | "alpha"; readonly value: number }
  | { readonly kind: "plane"; readonly saturation: number; readonly brightness: number };

export type ColorView = Readonly<{
  source: string;
  css: string;
  opaque: string;
  format: string;
  labels: readonly string[];
  channels: readonly string[];
  units: readonly string[];
  hue: number;
  hueCss: string;
  saturation: number;
  brightness: number;
  alpha: number;
  outsideSrgb: boolean;
  clipped: boolean;
  canName: boolean;
}>;
