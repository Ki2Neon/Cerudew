//! Shared preference wire format for desktop storage and the WASM reducer.
use crate::image_edit::{ImageDrawing, ImageMode};
use cerudew_core::side_menu::{Placement, SideMenuItem, WorkspacePreferences};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(export))]
pub enum SideMenuPlacementPayload {
    Top,
    Bottom,
    Hidden,
}

impl From<SideMenuPlacementPayload> for Placement {
    fn from(value: SideMenuPlacementPayload) -> Self {
        match value {
            SideMenuPlacementPayload::Top => Self::Top,
            SideMenuPlacementPayload::Bottom => Self::Bottom,
            SideMenuPlacementPayload::Hidden => Self::Hidden,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(export))]
pub struct SideMenuItemPayload {
    pub id: String,
    pub placement: SideMenuPlacementPayload,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(export))]
pub enum WorkspacePreferenceActionPayload {
    ImageInitialMode {
        mode: ImageMode,
    },
    ImageEscapeHold {
        ms: u32,
    },
    ImageCloseAfterSave {
        enabled: bool,
    },
    ImageDrawing {
        drawing: ImageDrawing,
    },
    ShowSideMenu {
        visible: bool,
    },
    AutoOpenOnDocument {
        enabled: bool,
    },
    ShowManagedFiles {
        visible: bool,
    },
    Place {
        id: String,
        placement: SideMenuPlacementPayload,
    },
    Move {
        id: String,
        target: String,
        after: bool,
    },
    InsertSeparator {
        after: String,
    },
    RemoveSeparator {
        id: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS), ts(export))]
pub struct WorkspacePreferencesPayload {
    #[serde(default)]
    pub layout_version: u8,
    pub image_initial_mode: ImageMode,
    pub image_escape_hold_ms: u32,
    pub image_close_after_save: bool,
    pub image_drawing: ImageDrawing,
    pub show_side_menu: bool,
    pub auto_open_on_document: bool,
    pub show_managed_files: bool,
    pub side_menu_items: Vec<SideMenuItemPayload>,
}

impl Default for WorkspacePreferencesPayload {
    fn default() -> Self {
        Self::from(&WorkspacePreferences::default())
    }
}

impl From<&WorkspacePreferences> for WorkspacePreferencesPayload {
    fn from(value: &WorkspacePreferences) -> Self {
        Self {
            layout_version: 1,
            image_initial_mode: value.image.initial_mode.into(),
            image_escape_hold_ms: value.image.escape_hold_ms,
            image_close_after_save: value.image.close_after_save,
            image_drawing: value.drawing.clone().into(),
            show_side_menu: value.show_side_menu,
            auto_open_on_document: value.auto_open_on_document,
            show_managed_files: value.show_managed_files,
            side_menu_items: value
                .items()
                .iter()
                .map(|item| SideMenuItemPayload {
                    id: item.id.clone(),
                    placement: match item.placement {
                        Placement::Top => SideMenuPlacementPayload::Top,
                        Placement::Bottom => SideMenuPlacementPayload::Bottom,
                        Placement::Hidden => SideMenuPlacementPayload::Hidden,
                    },
                })
                .collect(),
        }
    }
}

impl From<WorkspacePreferencesPayload> for WorkspacePreferences {
    fn from(value: WorkspacePreferencesPayload) -> Self {
        let mut prefs = Self::restore(
            value.show_side_menu,
            value.auto_open_on_document,
            value.show_managed_files,
            // Release the hidden legacy slot once. The default layout appends the gear.
            value
                .side_menu_items
                .into_iter()
                .filter(|item| {
                    value.layout_version > 0
                        || item.id != "view.settings"
                        || item.placement != SideMenuPlacementPayload::Hidden
                })
                .map(|item| SideMenuItem {
                    id: item.id,
                    placement: item.placement.into(),
                }),
        );
        prefs.image.initial_mode = value.image_initial_mode.into();
        prefs.image.set_hold(value.image_escape_hold_ms);
        prefs.image.close_after_save = value.image_close_after_save;
        prefs.drawing = cerudew_core::image_edit::Drawing::from(value.image_drawing).normalized();
        prefs
    }
}
