import {
  type AppFontId,
  type EditFontId,
  type EditFontSizePx,
  type IconSizes,
  type SystemFontSizePx,
} from "../../domain/editorPreferences";
import { type AppThemeId } from "../../domain/theme";

export type AppShellDocumentTheme = {
  readonly iconSizes: IconSizes;
  readonly appFontId: AppFontId;
  readonly appThemeId: AppThemeId;
  readonly editFontId: EditFontId;
  readonly editFontSizePx: EditFontSizePx;
  readonly systemFontSizePx: SystemFontSizePx;
  readonly previewUsesAppThemeColors: boolean;
};

export type AppDocumentThemeResolver = {
  resolveAppFontFamily(appFontId: AppFontId): string;
  resolveEditFontFamily(editFontId: EditFontId): string;
};

export type AppDocumentThemeGateway = {
  applyDocumentTheme(theme: IconSizes & {
    readonly appFontFamily: string;
    readonly appThemeId: AppThemeId;
    readonly editFontFamily: string;
    readonly editFontSizePx: EditFontSizePx;
    readonly systemFontSizePx: SystemFontSizePx;
    readonly previewUsesAppThemeColors: boolean;
  }): void;
};
