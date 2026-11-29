# Notion-style sidebar

A side panel (ribbon icon **Notion sidebar**, or the command "Open Notion sidebar") that lists the
vault the way Notion's sidebar lists a workspace. It opens in the left sidebar the first time the
plugin loads, next to the file explorer. It uses no Node or Electron APIs, so it works on iOS, where
it sits in the left drawer and closes itself after you open something.

## What it shows

- **Search** opens the quick switcher. **Inbox** opens the reminders inbox (with the unread count). **New page** makes an empty page in the root folder.
- **Favorites**: anything you starred. Star from a row's ⋯ menu, or right-click any note, base or
  folder in the file explorer and choose "Add to Favorites".
- **Private**: everything under the root folder (`Notion` by default, the importer's output).
  The pages inside it are the top level, the way Notion lists them, so the `Notion` folder itself has
  no row. To list a different folder (or the whole vault, with `Templates` and loose files), run the
  command **Choose the Notion sidebar's top folder**. Nothing on disk moves.
- **Recents**: the pages and databases you opened most recently, newest first, with their icon and
  title. Opening a database's own note or base shows the database. Set how many in the plugin's
  settings under **Notion sidebar → Recent pages to show** (default 5, up to 50; 0 hides the section).
  Each device keeps its own recents in Obsidian's local storage (`nk-sidebar-recent`), not in
  `data.json`, so they never cause Sync conflicts. On a device's first run the list starts from
  Obsidian's own recent files.
- **Upcoming events**: the next few events from your calendars (default 5), grouped under a small
  header per day (Today, Tomorrow, Tue, Dec 1, …) with a line between days. Each row has the
  calendar's color as a square, the title and the start time (**All day**, or **Now** while it is
  happening). Click an event for its details (time, place, notes, and a button that opens Apple
  Calendar on that day on a Mac, iPhone or iPad, or iCloud Calendar on Windows). **View all** lists the
  next 30 days. The refresh icon on the section header fetches the calendars again right away.

## Connecting Apple (iCloud) calendars

Obsidian cannot read Apple's Calendar database on any platform, so each calendar is read from its
**public link** (an `.ics` feed), which works the same on Windows, Mac, iPhone and iPad:

1. Share the calendar as a public calendar and copy its link (it starts with `webcal://`).
   - Mac: Calendar → right-click the calendar → **Sharing Settings…** / **Share Calendar…** → tick
     **Public Calendar** → copy the link.
   - iPhone/iPad: Calendar → **Calendars** → ⓘ next to the calendar → turn on **Public Calendar** →
     **Share Link…** → **Copy**.
2. In Obsidian: **Settings → Notion-style Kanban → Calendars → Add a calendar**, paste, **Add**.
   Do this once; Sync copies the link to your other devices.

Each calendar row in settings can be renamed, given another color (the reset button goes back to the
calendar's own Apple color, read from the feed), hidden, or removed. **Upcoming events to show** sets
how many rows the sidebar shows (0 hides the section).

Notes:

- Anyone who has a public link can view that calendar (not change it). The links are stored in
  `data.json` (`sidebar.calendars`), which Obsidian Sync copies (encrypted) to your devices. No
  Apple ID password or app-specific password is used or stored.
- Feeds are fetched when Obsidian opens and then every 15 minutes. Apple can take a little while to
  publish changes to a public calendar, so a just-made edit may show up a few minutes late.
- The next 60 days of events are cached per device in local storage (`nk-sidebar-calendar`), so the
  section shows instantly and works offline.
- Repeating events (daily, weekly, monthly such as "last Friday", yearly), moved or deleted single
  occurrences, all-day and multi-day events, and time zones are handled. Cancelled events are hidden.

Rows are laid out like Notion's: no chevron column, a small indent per level, and on desktop the
chevron shows in place of the icon while you hover an expandable row. Phones and tablets have no
hover, so there the chevron keeps a narrow column of its own.

Each folder is read the way the Notion importer laid it out:

| On disk | In the sidebar |
| --- | --- |
| folder with `<name>.base` (or any `.base`) | database: click opens the base, the chevron lists its views; click a view to open it. Its notes are not listed (RM Tasks has ~1,900). |
| folder with `<name>.md` | page with sub-pages: click opens the note, the chevron lists the rest of the folder |
| other folder | plain folder (folders with no notes or bases inside, like attachment folders, are hidden) |
| `.md` file | page |

Names use the note's `title` property when it has one.

## Row actions

- **+** on a page adds a sub-page (a page without sub-pages first becomes a folder with its note
  inside, like the importer does it; links are updated by Obsidian). **+** on a database opens the
  template "New" menu.
- **⋯** (or right-click): Open in new tab, Change icon, Add a page inside / New entry, Move up / Move
  down, then Obsidian's own file menu (rename, delete, Add to Favorites, …).
- Drag a row up or down to reorder it among its siblings (desktop). On a phone, use Move up / down.

## Where things are saved

Page icons are the note's `icon` property (the same icon shows on cards and above the title).
View icons are the ones set on the view tab bar. Everything else is in `data.json` under `sidebar`:

| Key | What |
| --- | --- |
| `root` | the folder the Private section lists (`""` = whole vault; only kept when `rootChosen` is set, otherwise it means `Notion`) |
| `rootChosen` | set when the top folder was picked with "Choose the Notion sidebar's top folder" |
| `order` | parent path → child paths, in the order you dragged them |
| `expanded` | open rows, as `<section>\|<path>` |
| `favorites` | starred paths (a page's or database's folder) |
| `icons` | icons for databases and folders, by path |
| `closedSections` | collapsed section headers |
| `recentCount` | how many Recents to show (unset = 5) |
| `eventCount` | how many Upcoming events to show (unset = 5, 0 hides) |
| `calendars` | calendars as `{ url, name?, color?, off? }`: the public link, plus your own name, color and hidden flag |
| `seeded` | first-run flag for the Notion seed. (`placed` is no longer used: whether the panel was already put in the left sidebar is remembered per device, because each device has its own layout.) |

On first run the Private order and icons are copied from Notion's sidebar (RM Tasks, Notes Database,
Release Management, Reference Library, To-Do List, Scratch Pad, Personal, Backup Strategy, Backup
Tasks, Timesheet, Archive). Renaming or moving files keeps their order, icons and favorites.
