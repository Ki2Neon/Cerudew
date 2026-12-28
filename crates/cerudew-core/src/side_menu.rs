//! Desktop workspace preferences. The list keeps each command's position even
//! while hidden. The two ends of the rail are projections of the same order.
use crate::image_edit::{Drawing, ImagePreferences};
use std::collections::HashSet;

const TOP: &[&str] = &["view.filer", "file.recent", "file.memos", "file.templates"];
const OTHER: &[&str] = &[
    "file.new",
    "file.open",
    "file.save",
    "file.saveAs",
    "file.print",
    "file.exportHtml",
    "file.folder",
    "file.library",
    "view.subwindow",
    "view.presenter",
    "preview.regenerate",
    "help.manual",
    "help.shortcuts",
    "view.settings",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Placement {
    Top,
    Bottom,
    Hidden,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SideMenuItem {
    pub id: String,
    pub placement: Placement,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspacePreferences {
    pub show_side_menu: bool,
    pub auto_open_on_document: bool,
    pub show_managed_files: bool,
    pub image: ImagePreferences,
    pub drawing: Drawing,
    items: Vec<SideMenuItem>,
}

fn separator_id(id: &str) -> Option<u32> {
    id.strip_prefix("separator:")?.parse().ok()
}

impl Default for WorkspacePreferences {
    fn default() -> Self {
        let items = TOP
            .iter()
            .chain(OTHER)
            .map(|&id| SideMenuItem {
                id: id.to_owned(),
                placement: if TOP.contains(&id) {
                    Placement::Top
                } else if id == "view.settings" {
                    Placement::Bottom
                } else {
                    Placement::Hidden
                },
            })
            .collect();
        Self {
            show_side_menu: true,
            auto_open_on_document: false,
            show_managed_files: false,
            image: ImagePreferences::default(),
            drawing: Drawing::default(),
            items,
        }
    }
}

impl WorkspacePreferences {
    /// Restore recognized commands once and append missing entries in catalogue
    /// order. A later release can add commands without resetting the user's rail.
    pub fn restore(
        show_side_menu: bool,
        auto_open_on_document: bool,
        show_managed_files: bool,
        items: impl IntoIterator<Item = SideMenuItem>,
    ) -> Self {
        let mut seen = HashSet::new();
        let items = items
            .into_iter()
            .chain(Self::default().items)
            .filter(|item| {
                let id = item.id.as_str();
                (TOP.contains(&id) || OTHER.contains(&id) || separator_id(id).is_some())
                    && seen.insert(item.id.clone())
            })
            .collect();
        Self {
            show_side_menu,
            auto_open_on_document,
            show_managed_files,
            image: ImagePreferences::default(),
            drawing: Drawing::default(),
            items,
        }
    }

    pub fn items(&self) -> &[SideMenuItem] {
        &self.items
    }

    pub fn place(&mut self, id: &str, placement: Placement) {
        if let Some(item) = self.items.iter_mut().find(|entry| entry.id == id) {
            item.placement = placement;
        }
    }

    /// Resolve both IDs against current state. A stale gesture must not move
    /// another item when preferences have changed in a second window.
    pub fn move_item(&mut self, id: &str, target: &str, after: bool) {
        let index = |id: &str| self.items.iter().position(|item| item.id == id);
        let (Some(from), Some(to)) = (index(id), index(target)) else {
            return;
        };
        if from != to {
            let item = self.items.remove(from);
            self.items
                .insert(to - usize::from(from < to) + usize::from(after), item);
        }
    }

    /// Insert below the chosen row so a divider can be added in place, even
    /// when the list is scrolled. Each divider is an independent, movable row.
    pub fn insert_separator(&mut self, after: &str) {
        let Some(index) = self.items.iter().position(|item| item.id == after) else {
            return;
        };
        let used: HashSet<_> = self
            .items
            .iter()
            .filter_map(|i| separator_id(&i.id))
            .collect();
        let Some(next) = (1..=u32::MAX).find(|value| !used.contains(value)) else {
            return;
        };
        let placement = match self.items[index].placement {
            Placement::Bottom => Placement::Bottom,
            _ => Placement::Top,
        };
        self.items.insert(
            index + 1,
            SideMenuItem {
                id: format!("separator:{next}"),
                placement,
            },
        );
    }

    pub fn remove_separator(&mut self, id: &str) {
        if separator_id(id).is_some() {
            self.items.retain(|item| item.id != id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_have_four_top_commands_and_settings_at_the_bottom() {
        let prefs = WorkspacePreferences::default();
        assert!(prefs.show_side_menu);
        assert!(!prefs.auto_open_on_document);
        let mut unique = HashSet::new();
        for item in prefs.items() {
            assert!(unique.insert(&item.id));
            assert!(crate::shortcuts::COMMANDS
                .iter()
                .any(|cmd| cmd.id == item.id && cmd.scope == "global"));
        }
        let visible: Vec<_> = prefs
            .items()
            .iter()
            .filter(|item| item.placement != Placement::Hidden)
            .map(|item| item.id.as_str())
            .collect();
        assert_eq!(
            visible,
            [
                "view.filer",
                "file.recent",
                "file.memos",
                "file.templates",
                "view.settings"
            ]
        );
        assert_eq!(prefs.items().last().unwrap().placement, Placement::Bottom);
    }

    #[test]
    fn move_and_place_keep_stable_command_and_separator_identities() {
        let mut prefs = WorkspacePreferences::default();
        prefs.place("file.memos", Placement::Bottom);
        prefs.insert_separator("file.memos");
        prefs.insert_separator("view.filer");
        assert_eq!(prefs.items()[1].id, "separator:2");
        assert_eq!(prefs.items()[4].placement, Placement::Bottom);
        prefs.move_item("separator:1", "view.filer", false);
        prefs.move_item("view.filer", "file.templates", true);
        assert_eq!(prefs.items()[0].id, "separator:1");
        assert_eq!(prefs.items()[5].id, "view.filer");
        prefs.remove_separator("separator:2");
        let unchanged = prefs.clone();
        prefs.move_item("file.recent", "separator:2", true);
        prefs.remove_separator("file.recent");
        assert_eq!(prefs, unchanged);
        assert_eq!(
            WorkspacePreferences::restore(true, false, false, prefs.items().iter().cloned()),
            prefs
        );
    }

    #[test]
    fn restoration_repairs_partial_layouts_without_losing_placements() {
        let item = |id: &str| SideMenuItem {
            id: id.to_owned(),
            placement: Placement::Bottom,
        };
        let prefs = WorkspacePreferences::restore(
            false,
            true,
            false,
            [
                item("file.templates"),
                item("file.templates"),
                item("removed.command"),
                item("separator:invalid"),
                item("separator:1"),
            ],
        );
        assert!(!prefs.show_side_menu);
        assert!(prefs.auto_open_on_document);
        assert_eq!(prefs.items().len(), TOP.len() + OTHER.len() + 1);
        assert_eq!(prefs.items()[0], item("file.templates"));
        assert_eq!(prefs.items()[1], item("separator:1"));
        assert_eq!(prefs.items()[2].id, "view.filer");
    }
}
