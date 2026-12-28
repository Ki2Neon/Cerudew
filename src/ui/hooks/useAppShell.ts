import { useLayoutEffect, useRef } from "react";
import { createBrowserDocumentThemeGateway } from "../../adapters/browser/browserDocumentThemeGateway";
import { createBrowserDocumentThemeResolver } from "../../adapters/browser/browserDocumentThemeResolver";
import { AppShellController } from "../../application/appShell/appShellController";
import type { AppShellDocumentTheme } from "../../application/appShell/appShellPorts";

function useAppShellController() {
  const controllerRef = useRef<AppShellController | null>(null);

  if (controllerRef.current === null) {
    controllerRef.current = new AppShellController({
      documentThemeGateway: createBrowserDocumentThemeGateway(),
      documentThemeResolver: createBrowserDocumentThemeResolver(),
    });
  }

  return controllerRef.current;
}

export function useAppShell({
  appFontId,
  appThemeId,
  editFontId,
  editFontSizePx,
  systemFontSizePx,
  iconSizes,
  previewUsesAppThemeColors,
}: AppShellDocumentTheme) {
  const controller = useAppShellController();

  useLayoutEffect(() => {
    controller.applyDocumentTheme({
      appFontId,
      appThemeId,
      editFontId,
      editFontSizePx,
      systemFontSizePx,
      iconSizes,
      previewUsesAppThemeColors,
    });
  }, [appFontId, appThemeId, controller, editFontId, editFontSizePx, iconSizes, previewUsesAppThemeColors, systemFontSizePx]);
}
