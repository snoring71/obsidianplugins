# Remembered folds (0.35.0)

Collapsed headings, list items and the Properties block stay collapsed after a note is closed and
reopened, on every device, and a note made from a template starts with the template's folds.

## Why Obsidian forgets them

Obsidian saves folds in `localStorage` (`<appId>-note-fold-<path>`), so they never leave the
device. Each save records the note's line count, and on load Obsidian ignores all of the folds if
the count changed (a property added by a board or button, an edit synced from another device).

## What the plugin does

`FoldSync` (main.js) wraps `app.foldManager.loadPath` / `savePath`:

- **Save**: besides Obsidian's own copy, the folds go into `data.json` → `folds[path]`, each one
  anchored to the folded line's text and its line number counted from the end of the properties
  block. Sync carries data.json to the other devices.
- **Load**: the saved folds are matched to the note as it is now. A fold stays on its line if the
  text there is unchanged, otherwise it moves to the nearest line with the same text (indent is
  ignored, so Tab/Shift+Tab doesn't lose it), otherwise it is dropped.
- **Unfolding everything** leaves a `{ t, f: [] }` marker so an older fold from another device
  doesn't come back. Markers (and entries for deleted notes) are cleared after 60 days.
- **First visit** of a note after updating: folds this device already had are kept and shared,
  if they still fit the note.
- **Templates**: `TemplateLibrary.create` (New page / repeating templates) and the button
  "Add page" step copy the template's folds to the new note. If a folded line reads differently in
  the new note (for example a heading with `{{date}}`), the fold stays at the same line of the body.
  Duplicating a template copies its folds too.
- Rename and delete keep `folds` in step with the vault. `onExternalSettingsChange` merges the
  synced `folds` with this device's, newest entry per note wins.

Notes made with Obsidian's core Templates plugin (inserting a template into an existing note) are
not covered.
