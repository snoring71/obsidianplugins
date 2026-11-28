# Notes Database (0.21.0)

How the Obsidian Notes Database matches Zach's Notion Notes Database.

## "All" view

`Notion/Notes Database/Notes Database.base` (copy in [bases/Notes Database.base](bases/Notes%20Database.base)) has one view, **All**, built from Notion's "All" view. Since 0.21.0 it uses the plugin's **Notion Table** view type (`type: notion-table`):

- Columns: Name, Topic, Sub-topic, Status, Date, Created, Task Board Item, Related (Notion's order and widths). Drag a header's right edge to resize; widths are saved in the view's `columnSize`.
- Name shows the page icon (the `icon` property; click it to change) and the real title. Pages without an icon show a gray `sticky-note` (view option "Icon for pages without one").
- Notion-style select properties (Topic, Sub-topic, Status) show as colored chips; click a cell to change it. Their options come from the database's own lists in data.json.
- Linked pages (Task Board Item, Related) show each page's icon and title, one per line.
- Dates read like Notion ("November 23, 2026"); datetime properties add the time.
- Grouped by Status (Needs work, Future, Closed; view option "Group order"); click a group to collapse it. Sorted by Date, newest first.
- Notion's other views (Needs Work, Future, Needs Transcription, Release Planning, calendar, Full Table, Other) aren't rebuilt yet. Any base can use Notion Table: pick it in the view's layout menu.

## Page icons by Topic

The importer didn't bring page icons. Command **Set page icons by property value (e.g. Topic)** lists each value of a property (default Topic) in a database, with how many pages have it and how many have no icon. Each value's icon is suggested from the database's templates (e.g. Templates/Notes Database/RM Standup.md has Topic RM Standup and icon document_blue), else from icons its pages already use. Tick the values to apply, change an icon by clicking it, and choose whether to replace icons already set.

## Date

In Notion, every Notes template fills **Date** with the date and time the page is made, and you change it to the meeting's date when they differ. The Obsidian Notes templates (`Templates/Notes Database/`) now do the same with `Date: "{{now:YYYY-MM-DDTHH:mm}}"`. Repeating templates use the time the run was due. **Created** stays the moment the note was made.

## Status: separate options per database

Notion keeps properties per database, so Notes Database's Status (Needs work, Future, Closed) and RM Tasks' Status (Not started, Up next, In progress, Done, Closed) never clashed. In Obsidian, property names are shared by the whole vault, and the plugin's option lists and colors were too.

Since 0.19.0 a database can have its own option list for a property. Notes keep the property name `Status`, the same as Notion.

- Right-click a property's icon in a note's properties panel → **Separate options for <database>**. The database gets its own copy of the list (the options its notes use, with their colors). Click it again to go back to the shared list.
- Stored in `data.json` as `databaseProperties: { "<database>": { "<property>": { type, options } } }`. A note's database is its `base` property; a template's is its `Templates/<database>/` folder.
- Boards, the properties panel and the option editor use the note's database list. Renaming or deleting an option only changes notes in that database.
- Command **Move "Notes Status" back into Status** copies any `Notes Status` value into `Status` and removes `Notes Status` (for notes changed before this release).
