import { createContext } from "react";
import type { WorkspaceSettings } from "./hooks/useEditorPreferences";

/** The desktop rail and Settings share one persisted workspace preference state. */
export const WorkspaceSettingsContext = createContext<WorkspaceSettings | null>(null);
