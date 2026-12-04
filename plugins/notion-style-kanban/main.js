/* Notion-style Kanban — a Bases view for Obsidian.
 * Plain JavaScript (no build step). Reads frontmatter directly so it works with
 * the property names created by the Notion importer.
 */
"use strict";
const obsidian = require("obsidian");

const VIEW_TYPE = "notion-kanban";
const HOVER_SOURCE = "notion-style-kanban";
const NO_VALUE = "No value";

const COLORS = {
  default: "155, 155, 155",
  gray: "155, 155, 155",
  brown: "186, 133, 111",
  orange: "199, 125, 72",
  yellow: "202, 152, 73",
  green: "82, 158, 114",
  blue: "55, 154, 211",
  purple: "157, 104, 211",
  pink: "209, 87, 150",
  red: "223, 84, 82",
};
const HASH_COLORS = ["blue", "purple", "pink", "orange", "green", "yellow", "brown", "red", "gray"];

const DEFAULT_COLUMN_ORDER = ["Not started", "Up next", "In progress", "Done"];
const DEFAULT_COLUMN_COLORS = ["Not started=gray", "Up next=pink", "In progress=blue", "Done=green", "Closed=gray", "Blocked=red", "Backlog=brown"];
const DEFAULT_TAG_COLORS = ["Monitoring=purple", "Waiting on individual(s)=yellow", "Expedite=orange", "Weekly=blue", "Blocked=red"];
const DEFAULT_DONE_VALUES = ["Done", "Closed"];

// ---------- helpers ----------

function propKey(id) {
  if (!id || typeof id !== "string") return null;
  if (id.startsWith("note.")) return id.slice(5);
  if (id.startsWith("file.") || id.startsWith("formula.")) return null;
  return id;
}

function asList(v) {
  if (v === undefined || v === null || v === "") return [];
  if (Array.isArray(v)) return v.filter((x) => x !== null && x !== undefined && x !== "");
  return [v];
}

function asString(v) {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.map(asString).filter(Boolean).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function parseMap(list, fallback) {
  const map = new Map();
  for (const line of [...(fallback || []), ...asList(list)]) {
    const s = String(line);
    const i = s.lastIndexOf("=");
    if (i <= 0) continue;
    map.set(s.slice(0, i).trim().toLowerCase(), s.slice(i + 1).trim().toLowerCase());
  }
  return map;
}

function hashColor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return HASH_COLORS[h % HASH_COLORS.length];
}

function rgbFor(colorName) {
  return COLORS[colorName] || COLORS.default;
}

// "[[path|alias]]" -> { linkpath, alias }
function parseLink(raw) {
  const s = String(raw).trim();
  const m = s.match(/^!?\[\[([^\]|#]*)(#[^\]|]*)?(?:\|([^\]]*))?\]\]$/);
  if (m) return { linkpath: m[1], alias: m[3] || null };
  const md = s.match(/^\[([^\]]*)\]\(([^)]*)\)$/);
  if (md) return { linkpath: decodeURI(md[2]).replace(/\.md$/, ""), alias: md[1] };
  return { linkpath: s, alias: null };
}

// ---------- display titles ----------
// Obsidian names a note after its file, and two files in one folder can't share a name, so the
// Notion importer numbered repeated titles ("Create release planning document 1") and replaced
// characters files can't hold ("/" became "-"). A note can carry its real title in this property;
// the board, links, tabs and the note header show it, while the file name stays unique.
const TITLE_KEY = "title";
let APP = null;

function titleOf(fm) {
  const t = fm ? fm[TITLE_KEY] : undefined;
  if (typeof t === "string") return t.trim();
  if (typeof t === "number") return String(t);
  return "";
}

function displayTitle(file, app) {
  if (!file) return "";
  const a = app || APP;
  const c = a ? a.metadataCache.getFileCache(file) : null;
  return titleOf(c && c.frontmatter) || file.basename;
}

// text that is safe inside [[target|text]]
function linkAlias(text) {
  return String(text).replace(/\|/g, "-").replace(/\[\[|\]\]/g, "").trim();
}

// "Name", "Name 1", "Name 12" all count as the file for the title "Name"
function fileFitsTitle(basename, title) {
  const want = safeFileName(title || "Untitled");
  if (basename === want) return true;
  return basename.startsWith(want + " ") && /^\d+$/.test(basename.slice(want.length + 1));
}

function uniqueNotePath(app, folder, name) {
  const pathFor = (nm) => obsidian.normalizePath(`${folder && folder !== "/" ? folder + "/" : ""}${nm}.md`);
  let target = name;
  let n = 1;
  while (app.vault.getAbstractFileByPath(pathFor(target))) target = `${name} ${n++}`;
  return pathFor(target);
}

function setIconSafe(el, names) {
  for (const n of names) {
    obsidian.setIcon(el, n);
    if (el.querySelector("svg")) return true;
  }
  return false;
}

// Notion icon names (as returned by Notion's API, e.g. "icons/no_yellow") -> Lucide icons
const NOTION_ICON_MAP = {
  location: ["map-pin"], "grid-wide-six": ["layout-grid"], torii: ["landmark"], layers: ["layers"],
  no: ["ban"], "checkmark-square": ["square-check", "check-square"], checkbox: ["square"],
  "checkmark-square-filled": ["square-check"], checkmark: ["check"], "checkmark-line": ["check"],
  more: ["ellipsis", "more-horizontal"], "dots-horizontal": ["ellipsis"], ellipsis: ["ellipsis"],
  calendar: ["calendar"], "calendar-month": ["calendar"], "calendar-day": ["calendar"],
  flask: ["flask-conical"], "science-flask": ["flask-conical"], apple: ["apple"], pin: ["pin"], pushpin: ["pin"],
  "push-pin": ["pin"], pill: ["pill"], medicine: ["pill"], circle: ["circle"], "circle-dashed": ["circle-dashed"],
  "circle-four": ["circle"], "arrows-swap": ["repeat"], repeat: ["repeat"], sync: ["refresh-cw"],
  book: ["book"], "book-closed": ["book"], bookmark: ["bookmark"], document: ["file-text"], page: ["file-text"],
  clock: ["clock"], alarm: ["alarm-clock"], warning: ["triangle-alert", "alert-triangle"], star: ["star"],
  flag: ["flag"], bug: ["bug"], gear: ["settings"], wrench: ["wrench"], rocket: ["rocket"], lightbulb: ["lightbulb"],
  "light-bulb": ["lightbulb"], mail: ["mail"], envelope: ["mail"], person: ["user"], people: ["users"],
  heart: ["heart"], home: ["house", "home"], lock: ["lock"], "hourglass": ["hourglass"], pause: ["pause"],
  stop: ["octagon"], play: ["play"], "arrow-right": ["arrow-right"], "question-mark": ["circle-help", "help-circle"],
  database: ["database"], categories: ["shapes", "layout-grid"], clipping: ["clipboard"], checklist: ["list-checks"],
  archive: ["archive"], "clipboard": ["clipboard"],
  // Backup Strategy page icons (0.25.0)
  "list-indent": ["list-indent-increase", "indent"], key: ["key-round", "key"], cloud: ["cloud"],
  eject: ["nk-eject"], "photo-landscape": ["image"], translate: ["languages"], extension: ["puzzle"],
  gradebook: ["notebook-tabs", "notebook"], "alien-pixel": ["space-invader", "ghost"], music: ["music"],
  "new-folder": ["folder-plus"], dependency: ["workflow", "git-fork"], shogi: ["pentagon"], leaf: ["leaf"],
  "vinyl-record": ["disc-3", "disc"], script: ["scroll", "scroll-text"], description: ["file-text"],
  ghost: ["ghost"], "volume-high": ["volume-2"], token: ["coins"], copy: ["copy"],
  "person-feminine": ["user-round", "user"], "movie-camera": ["video", "clapperboard"], folder: ["folder"],
  "video-game": ["gamepad-2", "gamepad"], shell: ["shell"], banana: ["banana"],
  "video-game-classic": ["joystick", "gamepad"], cd: ["disc"],
  "triangle-dashed": ["triangle-dashed", "triangle"], git: ["git-branch", "git-fork"],
};
// Notion's eject icon has no Lucide twin
try {
  obsidian.addIcon("nk-eject", '<g fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"><path d="M50 18 L84 60 L16 60 Z"/><path d="M16 80 L84 80"/></g>');
} catch (e) {}

const IMAGE_ICON_RE = /\.(png|jpe?g|gif|svg|webp|avif|bmp)$/i;
const NOTION_ICON_COLORS = {
  gray: "gray", lightgray: "gray", brown: "brown", orange: "orange", yellow: "orange",
  green: "green", blue: "blue", purple: "purple", pink: "pink", red: "red",
};

// An image file in the vault used as an icon (Notion's custom image icons): "path/to/icon.png" or "[[icon.png]]"
function renderImageIcon(el, value) {
  if (!APP) return false;
  const target = value.replace(/^!?\[\[|\]\]$/g, "").split("|")[0].trim();
  let file = APP.vault.getAbstractFileByPath(obsidian.normalizePath(target));
  if (!(file instanceof obsidian.TFile)) file = APP.metadataCache.getFirstLinkpathDest(target, "");
  if (!(file instanceof obsidian.TFile)) return false;
  el.empty();
  el.addClass("nk-img-icon");
  el.createEl("img", { attr: { src: APP.vault.getResourcePath(file), alt: "", draggable: "false" } });
  return true;
}

/** Render an icon value: Notion "icons/name_color", "lucide:name" / "name:color", or an emoji.
 *  Returns false if nothing could be drawn. */
function renderIconValue(el, value) {
  const v = String(value || "").trim();
  if (!v) return false;
  if (IMAGE_ICON_RE.test(v.replace(/^!?\[\[|\]\]$/g, "").split("|")[0]) && renderImageIcon(el, v)) return true;
  let name = null, color = null;
  const notion = v.match(/^(?:icons\/)([a-z0-9-]+?)(?:_([a-z]+))?$/i);
  const lucide = v.match(/^(?:lucide:)?([a-z0-9-]+)(?::([a-z]+))?$/i);
  if (notion) { name = notion[1]; color = notion[2] && (NOTION_ICON_COLORS[notion[2].toLowerCase()] || notion[2]); }
  else if (lucide && !/\p{Extended_Pictographic}/u.test(v)) { name = lucide[1]; color = lucide[2]; }
  if (name) {
    const drawn = setIconSafe(el, [...(NOTION_ICON_MAP[name] || []), name]);
    if (!drawn) setIconSafe(el, ["circle"]);
    const c = color && color.toLowerCase();
    if (c && COLORS[c]) el.style.color = `rgb(${COLORS[c]})`;
    return true;
  }
  el.setText(v); // emoji or other text
  el.addClass("nk-emoji");
  return true;
}

// ---------- the view ----------

class NotionKanbanView extends obsidian.BasesView {
  constructor(controller, containerEl, plugin) {
    super(controller);
    this.type = VIEW_TYPE;
    this.plugin = plugin;
    this.containerEl = containerEl;
    this.rootEl = null;
    this.childPaths = new Set();
    this.dragPath = null;
    this.collapsedLanes = null;
    this.renderSoon = obsidian.debounce(() => this.render(), 150, true);
  }

  onload() {
    if (this.plugin.kanbanViews) this.plugin.kanbanViews.add(this);
    this.rootEl = this.containerEl.createDiv({ cls: "nk-root" });
    this.initZoom();
    // Sub-tasks are usually filtered out of the board, so watch them directly.
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (this.childPaths.has(file.path)) this.renderSoon();
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (this.childPaths.has(oldPath)) this.renderSoon();
      })
    );
    this.registerEvent(this.app.workspace.on("nk:schema-changed", () => this.renderSoon()));
  }

  onunload() {
    if (this.plugin.kanbanViews) this.plugin.kanbanViews.delete(this);
    this.stopZoom();
    if (this.rootEl) this.rootEl.remove();
    this.rootEl = null;
  }

  onDataUpdated() {
    if (this.dragPath) return; // don't redraw mid-drag; drop triggers a refresh
    this.render();
  }

  // ----- config -----

  cfg(key, fallback) {
    try {
      const v = this.config.get(key);
      return v === undefined || v === null || v === "" ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  settings() {
    const columnKey = propKey(this.cfg("columnProperty", "note.Status")) || "Status";
    const laneRaw = this.cfg("laneProperty", "note.Team");
    const laneId = !laneRaw || laneRaw === "none" ? null : String(laneRaw);
    // laneKey is set only for frontmatter properties, which drag-and-drop can write to.
    const laneKey = laneId ? propKey(laneId) : null;
    const subRaw = this.cfg("subtaskProperty", "note.Sub-task");
    const order = asList(this.cfg("columnOrder", []));
    return {
      columnKey,
      laneId,
      laneKey,
      laneOrder: asList(this.cfg("laneOrder", [])).map(String),
      laneColors: parseMap(this.cfg("laneColors", []), []),
      hideEmptyLanes: !!this.cfg("hideEmptyLanes", false),
      showPropertyLabels: !!this.cfg("showPropertyLabels", false),
      columnOrder: order.length ? order.map(String) : DEFAULT_COLUMN_ORDER,
      hideUnlisted: !!this.cfg("hideUnlistedColumns", false),
      hideEmptyColumns: !!this.cfg("hideEmptyColumns", false),
      columnColors: parseMap(this.cfg("columnColors", []), DEFAULT_COLUMN_COLORS),
      subtaskKey: subRaw === "none" ? null : propKey(subRaw),
      tagKey: propKey(this.cfg("tagProperty", "note.Tag")),
      tagColors: parseMap(this.cfg("tagColors", []), DEFAULT_TAG_COLORS),
      waitingKey: propKey(this.cfg("waitingProperty", "note.Waiting")),
      blockedKey: propKey(this.cfg("blockedProperty", "note.Blocked by")),
      iconKey: propKey(this.cfg("iconProperty", "note.icon")),
      orderKey: propKey(this.cfg("orderProperty", "note.manual_order")),
      doneValues: new Set(
        (asList(this.cfg("doneValues", [])).length ? asList(this.cfg("doneValues", [])) : DEFAULT_DONE_VALUES).map((s) =>
          String(s).toLowerCase()
        )
      ),
      showDoneSubtasks: this.cfg("showDoneSubtasks", true) !== false,
      defaultIcon: this.cfg("defaultIcon", "circle"),
      cardWidth: this.cfg("cardWidth", "medium"),
    };
  }

  fm(file) {
    const c = this.app.metadataCache.getFileCache(file);
    return (c && c.frontmatter) || {};
  }

  resolve(raw, sourcePath) {
    const { linkpath, alias } = parseLink(raw);
    const file = this.app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath);
    const name = file ? displayTitle(file, this.app) : alias || linkpath.split("/").pop();
    return { file, name, linkpath };
  }

  // ----- data shaping -----

  collect(s) {
    const entries = ((this.data && this.data.data) || []).filter((e) => e && e.file instanceof obsidian.TFile);
    const cards = entries.map((e, idx) => {
      const fm = this.fm(e.file);
      const status = asString(asList(fm[s.columnKey])[0]) || NO_VALUE;
      const lane = s.laneId ? this.laneValue(e, fm, s) : null;
      const ord = s.orderKey ? Number(fm[s.orderKey]) : NaN;
      return { entry: e, file: e.file, fm, status, lane, order: Number.isFinite(ord) ? ord : null, idx };
    });

    // columns
    const seen = new Set(cards.map((c) => c.status));
    const lower = (x) => x.toLowerCase();
    let columns = [...s.columnOrder];
    if (!s.hideUnlisted) {
      const listed = new Set(columns.map(lower));
      const extra = [...seen].filter((v) => !listed.has(lower(v))).sort((a, b) => (a === NO_VALUE ? 1 : b === NO_VALUE ? -1 : a.localeCompare(b)));
      columns = columns.concat(extra);
    }
    if (s.hideEmptyColumns) columns = columns.filter((c) => [...seen].some((v) => lower(v) === lower(c)));
    const colIndex = new Map(columns.map((c, i) => [lower(c), i]));

    // lanes
    let lanes = [null];
    if (s.laneId) {
      const counts = new Map();
      for (const c of cards) {
        // with "Hide empty swimlanes", a lane whose cards all sit in hidden columns counts as empty
        if (s.hideEmptyLanes && !colIndex.has(lower(c.status))) continue;
        counts.set(c.lane, (counts.get(c.lane) || 0) + 1);
      }
      // lanes listed in "Lane order" come first, in that order; the rest follow alphabetically
      const rank = new Map(s.laneOrder.map((v, i) => [v.toLowerCase(), i]));
      const found = [...counts.keys()];
      if (!s.hideEmptyLanes) {
        for (const v of s.laneOrder) if (!found.some((f) => f.toLowerCase() === v.toLowerCase())) found.push(v);
      }
      lanes = found.sort((a, b) => {
        const ra = rank.has(a.toLowerCase()) ? rank.get(a.toLowerCase()) : Infinity;
        const rb = rank.has(b.toLowerCase()) ? rank.get(b.toLowerCase()) : Infinity;
        if (ra !== rb) return ra - rb;
        return a === NO_VALUE ? 1 : b === NO_VALUE ? -1 : a.localeCompare(b);
      });
      if (!lanes.length) lanes = [NO_VALUE];
    }

    // buckets
    const buckets = new Map();
    for (const c of cards) {
      const ci = colIndex.get(lower(c.status));
      if (ci === undefined) continue;
      const key = `${c.lane}\u0000${ci}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(c);
    }
    for (const list of buckets.values()) {
      list.sort((a, b) => {
        if (a.order !== null && b.order !== null) return a.order - b.order || a.idx - b.idx;
        if (a.order !== null) return -1;
        if (b.order !== null) return 1;
        return a.idx - b.idx;
      });
    }
    return { cards, columns, lanes, buckets };
  }

  laneValue(entry, fm, s) {
    if (s.laneKey) return asString(asList(fm[s.laneKey])[0]) || NO_VALUE;
    // formula.* and file.* values come from Bases itself
    try {
      const v = entry.getValue(s.laneId);
      const t = v ? v.toString() : "";
      return t && t !== "null" ? t : NO_VALUE;
    } catch (e) {
      return NO_VALUE;
    }
  }

  subtaskState(file, s) {
    const fm = this.fm(file);
    const status = asString(asList(fm[s.columnKey])[0]).toLowerCase();
    const tags = asList(s.tagKey ? fm[s.tagKey] : []).map((t) => String(t).toLowerCase());
    const waiting = s.waitingKey ? asString(fm[s.waitingKey]).toLowerCase() : "";
    const blockedBy = s.blockedKey ? asList(fm[s.blockedKey]) : [];
    if (s.doneValues.has(status)) return "done";
    if (blockedBy.length || tags.includes("blocked") || status === "blocked") return "blocked";
    if (status === "in progress") return "progress";
    if (tags.some((t) => t.includes("waiting")) || waiting === "true" || fm[s.waitingKey] === true) return "waiting";
    return "todo";
  }

  // ----- rendering -----

  render() {
    if (!this.rootEl) return;
    const scrollLeft = this.rootEl.scrollLeft;
    const scrollTop = this.rootEl.scrollTop;
    const s = this.settings();
    this.s = s;
    this.scope = this.plugin.schemas.scopeOf(this.boardBaseFile()); // the database, for its own option lists
    if (this.collapsedLanes === null) this.collapsedLanes = new Set(asList(this.cfg("collapsedLanes", [])).map(String));
    const { columns, lanes, buckets } = this.collect(s);
    this.childPaths = new Set();

    const root = this.rootEl;
    root.empty();
    root.className = `nk-root nk-width-${s.cardWidth}`;
    const board = root.createDiv({ cls: "nk-board" });
    board.style.setProperty("--nk-cols", String(columns.length));

    // column headers
    const header = board.createDiv({ cls: "nk-row nk-header-row" });
    columns.forEach((col, ci) => {
      const rgb = rgbFor(this.plugin.schemas.colorOf(s.columnKey, col, this.scope) || s.columnColors.get(col.toLowerCase()) || "gray");
      const h = header.createDiv({ cls: "nk-col-header" });
      h.style.setProperty("--nk-rgb", rgb);
      const pill = h.createSpan({ cls: "nk-status-pill" });
      pill.createSpan({ cls: "nk-dot" });
      pill.createSpan({ text: col });
      let total = 0;
      for (const lane of lanes) total += (buckets.get(`${lane}\u0000${ci}`) || []).length;
      h.createSpan({ cls: "nk-count", text: String(total) });
      const add = h.createSpan({ cls: "nk-header-add", attr: { "aria-label": "New task" } });
      setIconSafe(add, ["plus"]);
      add.onclick = () => this.createCard(col, lanes.length === 1 ? lanes[0] : null);
    });

    for (const lane of lanes) {
      if (s.laneId) {
        const collapsed = this.collapsedLanes.has(lane);
        const lh = board.createDiv({ cls: "nk-lane-header" + (collapsed ? " is-collapsed" : "") });
        const caret = lh.createSpan({ cls: "nk-caret" });
        setIconSafe(caret, ["chevron-down"]);
        const lanePill = lh.createSpan({ cls: "nk-lane-pill", text: lane });
        lanePill.style.setProperty("--nk-rgb", rgbFor((s.laneKey && this.plugin.schemas.colorOf(s.laneKey, lane, this.scope)) || s.laneColors.get(lane.toLowerCase()) || s.tagColors.get(lane.toLowerCase()) || "blue"));
        let n = 0;
        columns.forEach((_, ci) => (n += (buckets.get(`${lane}\u0000${ci}`) || []).length));
        lh.createSpan({ cls: "nk-count", text: String(n) });
        lh.onclick = () => this.toggleLane(lane);
        if (collapsed) continue;
      }
      const row = board.createDiv({ cls: "nk-row" });
      columns.forEach((col, ci) => {
        const rgb = rgbFor(this.plugin.schemas.colorOf(s.columnKey, col, this.scope) || s.columnColors.get(col.toLowerCase()) || "gray");
        const cell = row.createDiv({ cls: "nk-cell" });
        cell.style.setProperty("--nk-rgb", rgb);
        const list = buckets.get(`${lane}\u0000${ci}`) || [];
        for (const c of list) this.renderCard(cell, c, s);
        const add = cell.createDiv({ cls: "nk-add" });
        setIconSafe(add.createSpan({ cls: "nk-add-icon" }), ["plus"]);
        add.createSpan({ text: "New task" });
        add.onclick = () => this.createCard(col, lane);
        this.wireDrop(cell, col, lane, list);
      });
    }

    this.applyZoom();
    root.scrollLeft = scrollLeft;
    root.scrollTop = scrollTop;
  }

  renderCard(cell, c, s) {
    const card = cell.createDiv({ cls: "nk-card", attr: { draggable: "true", "data-path": c.file.path } });

    const titleRow = card.createDiv({ cls: "nk-title-row" });
    const iconVal = s.iconKey ? asString(c.fm[s.iconKey]) : "";
    let titleIcon = null;
    if (iconVal) {
      titleIcon = titleRow.createSpan({ cls: "nk-title-icon" });
      renderIconValue(titleIcon, iconVal);
    } else if (s.defaultIcon !== "none") {
      titleIcon = titleRow.createSpan({ cls: "nk-title-icon nk-default-icon" });
      setIconSafe(titleIcon, ["circle"]);
    }
    if (titleIcon && s.iconKey) {
      titleIcon.addClass("is-clickable");
      titleIcon.setAttr("aria-label", "Change icon");
      titleIcon.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.plugin.openIconPicker(c.file, s.iconKey, titleIcon);
      };
    }
    titleRow.createSpan({ cls: "nk-title", text: displayTitle(c.file, this.app) });

    // tags
    const tags = s.tagKey ? asList(c.fm[s.tagKey]).map(String) : [];
    if (tags.length) {
      const tagRow = card.createDiv({ cls: "nk-tags" });
      for (const t of tags) {
        const p = tagRow.createSpan({ cls: "nk-tag", text: t });
        p.style.setProperty("--nk-rgb", rgbFor(this.plugin.schemas.colorOf(s.tagKey, t, c.file) || s.tagColors.get(t.toLowerCase()) || hashColor(t.toLowerCase())));
      }
    }

    // extra properties chosen in the Bases "Properties" menu
    const skip = new Set(["file.name", "note." + s.subtaskKey, "note." + s.tagKey, "note." + s.iconKey, "note." + s.orderKey]);
    let order = [];
    try { order = this.config.getOrder() || []; } catch (e) { order = []; }
    const extras = order.filter((id) => !skip.has(id));
    if (extras.length) {
      const props = card.createDiv({ cls: "nk-props" });
      for (const id of extras) {
        let text = "";
        let links = [];
        const k = propKey(id);
        if (k) {
          const vals = asList(c.fm[k]);
          links = vals.filter((x) => typeof x === "string" && x.startsWith("[["));
          text = vals.filter((x) => !links.includes(x)).map(asString).filter(Boolean).join(", ");
        } else {
          try { const v = c.entry.getValue(id); text = v ? v.toString() : ""; } catch (e) { text = ""; }
        }
        if (text === "null") text = "";
        if (!text && !links.length) continue;
        const pr = props.createDiv({ cls: "nk-prop" });
        if (s.showPropertyLabels) {
          let label = id;
          try { label = this.config.getDisplayName(id); } catch (e) {}
          pr.createSpan({ cls: "nk-prop-label", text: label });
        }
        const val = pr.createSpan({ cls: "nk-prop-value" });
        for (const raw of links) this.renderLinkChip(val, raw, c, s);
        if (text) val.createSpan({ text });
      }
      if (!props.childElementCount) props.remove();
    }

    // sub-tasks
    const subs = s.subtaskKey ? asList(c.fm[s.subtaskKey]) : [];
    if (subs.length) {
      const list = card.createDiv({ cls: "nk-subtasks" });
      for (const raw of subs) {
        const r = this.resolve(raw, c.file.path);
        const state = r.file ? this.subtaskState(r.file, s) : "todo";
        if (state === "done" && !s.showDoneSubtasks) continue;
        if (r.file) this.childPaths.add(r.file.path);
        const row = list.createDiv({ cls: `nk-sub nk-sub-${state}` });
        const box = row.createSpan({ cls: "nk-sub-icon", attr: { "aria-label": "Toggle done" } });
        const icons = {
          done: ["square-check", "check-square"],
          blocked: ["ban"],
          waiting: ["ban"],
          progress: ["ellipsis", "more-horizontal"],
          todo: ["square"],
        };
        // A sub-task's own icon (e.g. backfilled from Notion) wins over the status-based guess,
        // except when it's done, which always shows a checked box like Notion.
        const childIcon = r.file && s.iconKey ? asString(this.fm(r.file)[s.iconKey]) : "";
        if (!(childIcon && state !== "done" && renderIconValue(box, childIcon))) setIconSafe(box, icons[state]);
        if (childIcon && state !== "done") row.addClass("has-own-icon");
        box.onclick = (ev) => {
          ev.stopPropagation();
          if (r.file) this.toggleSubtask(r.file, state === "done");
        };
        const link = row.createSpan({ cls: "nk-sub-link" + (r.file ? "" : " is-unresolved"), text: r.name });
        link.onclick = (ev) => {
          ev.stopPropagation();
          // a link to a deleted page would otherwise make a new, empty note with that name
          if (!r.file) return new obsidian.Notice(`"${r.name}" no longer exists. Open "${displayTitle(c.file, this.app)}" to remove it from its sub-tasks.`);
          this.app.workspace.openLinkText(r.file.path, c.file.path, obsidian.Keymap.isModEvent(ev));
        };
        link.onmouseover = (ev) => {
          this.app.workspace.trigger("hover-link", {
            event: ev, source: HOVER_SOURCE, hoverParent: this, targetEl: link,
            linktext: r.file ? r.file.path : r.linkpath, sourcePath: c.file.path,
          });
        };
        if (r.file) {
          row.oncontextmenu = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const menu = new obsidian.Menu();
            this.app.workspace.trigger("file-menu", menu, r.file, HOVER_SOURCE);
            menu.showAtMouseEvent(ev);
          };
        }
      }
    }

    card.onclick = (ev) => {
      if (ev.defaultPrevented) return;
      this.app.workspace.getLeaf(obsidian.Keymap.isModEvent(ev) || false).openFile(c.file);
    };
    card.onmouseover = (ev) => {
      if (ev.target !== card && !ev.target.closest(".nk-title-row")) return;
      this.app.workspace.trigger("hover-link", {
        event: ev, source: HOVER_SOURCE, hoverParent: this, targetEl: card, linktext: c.file.path, sourcePath: "",
      });
    };
    card.oncontextmenu = (ev) => {
      ev.preventDefault();
      const menu = new obsidian.Menu();
      this.app.workspace.trigger("file-menu", menu, c.file, HOVER_SOURCE);
      menu.showAtMouseEvent(ev);
    };
    card.addEventListener("dragstart", (ev) => {
      this.dragPath = c.file.path;
      ev.dataTransfer.effectAllowed = "move";
      ev.dataTransfer.setData("text/plain", c.file.path);
      window.setTimeout(() => card.addClass("is-dragging"), 0);
    });
    card.addEventListener("dragend", () => {
      card.removeClass("is-dragging");
      this.rootEl && this.rootEl.querySelectorAll(".nk-drop-marker").forEach((m) => m.remove());
      if (this.dragPath) { this.dragPath = null; this.renderSoon(); }
    });
  }

  // A linked note, drawn like a Notion relation: its icon, then its underlined name.
  renderLinkChip(parent, raw, c, s) {
    const r = this.resolve(raw, c.file.path);
    const chip = parent.createSpan({ cls: "nk-link" + (r.file ? "" : " is-unresolved") });
    const iconVal = r.file && s.iconKey ? asString(this.fm(r.file)[s.iconKey]) : "";
    const ic = chip.createSpan({ cls: "nk-link-icon" });
    if (!(iconVal && renderIconValue(ic, iconVal))) setIconSafe(ic, ["file-text", "file"]);
    chip.createSpan({ cls: "nk-link-name", text: r.name });
    if (r.file) this.childPaths.add(r.file.path);
    chip.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.app.workspace.openLinkText(r.file ? r.file.path : r.linkpath, c.file.path, obsidian.Keymap.isModEvent(ev));
    };
    chip.onmouseover = (ev) => {
      this.app.workspace.trigger("hover-link", {
        event: ev, source: HOVER_SOURCE, hoverParent: this, targetEl: chip,
        linktext: r.file ? r.file.path : r.linkpath, sourcePath: c.file.path,
      });
    };
  }

  // ----- drag & drop -----

  wireDrop(cell, column, lane, list) {
    const marker = createDiv({ cls: "nk-drop-marker" });
    const indexAt = (y) => {
      const cards = [...cell.querySelectorAll(".nk-card:not(.is-dragging)")];
      for (let i = 0; i < cards.length; i++) {
        const r = cards[i].getBoundingClientRect();
        if (y < r.top + r.height / 2) return { i, before: cards[i] };
      }
      return { i: cards.length, before: cell.querySelector(".nk-add") };
    };
    cell.addEventListener("dragover", (ev) => {
      if (!this.dragPath) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "move";
      const { before } = indexAt(ev.clientY);
      if (marker.nextSibling !== before) cell.insertBefore(marker, before);
    });
    cell.addEventListener("dragleave", (ev) => {
      if (!cell.contains(ev.relatedTarget)) marker.remove();
    });
    cell.addEventListener("drop", async (ev) => {
      ev.preventDefault();
      marker.remove();
      const path = this.dragPath;
      this.dragPath = null;
      if (!path) return;
      const { i } = indexAt(ev.clientY);
      const others = list.filter((c) => c.file.path !== path);
      await this.moveCard(path, column, lane, others, i);
    });
  }

  async moveCard(path, column, lane, others, index) {
    const s = this.s;
    const file = this.app.vault.getFileByPath(path);
    if (!file) return;
    let newOrder = null;
    const renumber = [];
    if (s.orderKey) {
      const prev = others[index - 1];
      const next = others[index];
      const pv = prev ? prev.order : null;
      const nv = next ? next.order : null;
      if ((prev && pv === null) || (next && nv === null) || (pv !== null && nv !== null && nv - pv < 1e-6)) {
        // neighbours have no usable order: renumber the whole column
        const seq = [...others];
        seq.splice(index, 0, { file });
        seq.forEach((c, k) => renumber.push([c.file, (k + 1) * 1024]));
      } else if (pv !== null && nv !== null) newOrder = (pv + nv) / 2;
      else if (pv !== null) newOrder = pv + 1024;
      else if (nv !== null) newOrder = nv - 1024;
      else newOrder = 1024;
    }

    await this.app.fileManager.processFrontMatter(file, (fm) => {
      if (column !== NO_VALUE) {
        fm[s.columnKey] = Array.isArray(fm[s.columnKey]) ? [column] : column;
      } else delete fm[s.columnKey];
      if (s.laneKey && lane !== null) {
        if (lane === NO_VALUE) delete fm[s.laneKey];
        else fm[s.laneKey] = Array.isArray(fm[s.laneKey]) ? [lane] : lane;
      }
      if (newOrder !== null) fm[s.orderKey] = newOrder;
    });
    for (const [f, o] of renumber) {
      await this.app.fileManager.processFrontMatter(f, (fm) => { fm[s.orderKey] = o; });
    }
    this.renderSoon();
  }

  async toggleSubtask(file, isDone) {
    const s = this.s;
    const doneValue = [...s.doneValues].length ? (DEFAULT_DONE_VALUES.find((d) => s.doneValues.has(d.toLowerCase())) || [...s.doneValues][0]) : "Done";
    const target = isDone ? s.columnOrder[0] || "Not started" : doneValue;
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm[s.columnKey] = Array.isArray(fm[s.columnKey]) ? [target] : target;
    });
  }

  toggleLane(lane) {
    if (this.collapsedLanes.has(lane)) this.collapsedLanes.delete(lane);
    else this.collapsedLanes.add(lane);
    try { this.config.set("collapsedLanes", [...this.collapsedLanes]); } catch (e) {}
    this.render();
  }

  // ----- new card -----

  async createCard(column, lane) {
    const s = this.s;
    // Notion: + on a board column uses the database's default template
    const lib = this.plugin.templates;
    const baseFile = this.boardBaseFile();
    const db = lib && baseFile ? lib.dbForBase(baseFile) : null;
    const def = db ? lib.defaultTemplate(db) : null;
    if (def) {
      const props = {};
      if (column !== NO_VALUE) props[s.columnKey] = column;
      if (s.laneKey && lane && lane !== NO_VALUE) props[s.laneKey] = lane;
      if (s.orderKey) props[s.orderKey] = 0;
      return lib.guard(() => lib.create(db, def, { properties: props }));
    }
    const entries = ((this.data && this.data.data) || []).filter((e) => e && e.file instanceof obsidian.TFile);
    const sample = entries[0] ? entries[0].file : null;
    const folder = sample && sample.parent ? sample.parent.path : "";
    const sampleFm = sample ? this.fm(sample) : {};
    const file = await this.app.vault.create(uniqueNotePath(this.app, folder, "Untitled"), "");
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      // an empty title puts the Notion-style title header on the note; typing in it names the task
      fm[TITLE_KEY] = "";
      // keep the note inside this base's filter (the importer links notes to their base)
      if (sampleFm.base) fm.base = sampleFm.base;
      if (column !== NO_VALUE) fm[s.columnKey] = column;
      if (s.laneKey && lane && lane !== NO_VALUE) fm[s.laneKey] = lane;
      if (s.orderKey) fm[s.orderKey] = 0;
    });
    this.plugin.focusTitlePath = file.path;
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.openFile(file, { state: { mode: "source" } });
  }
}

// ---------- Notion-style table view (0.21.0) ----------
// A Bases view that draws rows like a Notion table: the page icon left of the title, select
// properties as colored chips, and linked pages with their icons, one per line. Grouping and
// sorting come from the base (groupBy / sort); groupOrder lists groups to show first.

const TABLE_VIEW_TYPE = "notion-table";

function tableViewOptions() {
  return [
    { type: "text", key: "defaultIcon", displayName: "Icon for pages without one", placeholder: "sticky-note" },
    { type: "multitext", key: "groupOrder", displayName: "Group order (others follow)", default: [] },
    { type: "toggle", key: "wrapCells", displayName: "Wrap cell text", default: true },
    { type: "text", key: "subItemsProperty", displayName: "Sub-items property (nest rows)", placeholder: "Sub-item" },
    { type: "text", key: "parentProperty", displayName: "Parent property (nest rows)", placeholder: "Parent item" },
  ];
}

class NotionTableView extends obsidian.BasesView {
  constructor(controller, containerEl, plugin) {
    super(controller);
    this.type = TABLE_VIEW_TYPE;
    this.plugin = plugin;
    this.containerEl = containerEl;
    this.rootEl = null;
    this.linked = new Set(); // linked notes shown in cells, redraw when they change
    this.collapsed = null;
    this.expanded = null; // rows whose sub-items are showing (per device, like Notion)
    this.renderSoon = obsidian.debounce(() => this.render(), 150, true);
  }

  onload() {
    this.rootEl = this.containerEl.createDiv({ cls: "nt-root" });
    this.initZoom();
    this.registerEvent(this.app.metadataCache.on("changed", (file) => { if (this.linked.has(file.path)) this.renderSoon(); }));
    this.registerEvent(this.app.workspace.on("nk:schema-changed", () => this.renderSoon()));
  }

  onunload() {
    this.stopZoom();
    if (this.rootEl) this.rootEl.remove();
    this.rootEl = null;
  }

  onDataUpdated() {
    if (this.resizing) return;
    this.render();
  }

  cfg(key, fallback) {
    try {
      const v = this.config.get(key);
      return v === undefined || v === null || v === "" ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  fm(file) {
    const c = this.app.metadataCache.getFileCache(file);
    return (c && c.frontmatter) || {};
  }

  isTitleColumn(id) {
    return id === "file.name" || id === "file.basename" || id === "note.title" || id === "title";
  }

  widths() {
    const w = this.cfg("columnSize", {});
    return w && typeof w === "object" && !Array.isArray(w) ? { ...w } : {};
  }

  widthOf(id, w) {
    const n = Number(w[id]);
    if (Number.isFinite(n) && n > 40) return n;
    return this.isTitleColumn(id) ? 320 : 180;
  }

  propType(key) {
    const tm = this.app.metadataTypeManager;
    if (!tm) return "";
    try {
      if (typeof tm.getAssignedWidget === "function") return tm.getAssignedWidget(key) || "";
    } catch (e) {}
    try {
      const info = tm.properties && tm.properties[String(key).toLowerCase()];
      return (info && (info.widget || info.type)) || "";
    } catch (e) {
      return "";
    }
  }

  groups() {
    const d = this.data || {};
    const all = (d.data || []).filter((e) => e && e.file instanceof obsidian.TFile);
    let groups = [];
    if (Array.isArray(d.groupedData) && d.groupedData.length && !(d.groupedData.length === 1 && !this.hasKey(d.groupedData[0]))) {
      groups = d.groupedData.map((g) => ({ label: this.groupLabel(g), grouped: true, entries: (g.entries || []).filter((e) => e && e.file instanceof obsidian.TFile) }));
    } else groups = [{ label: null, grouped: false, entries: all }];
    const order = asList(this.cfg("groupOrder", [])).map((x) => String(x).toLowerCase());
    if (order.length && groups.length > 1) {
      const rank = (g) => { const i = order.indexOf(String(g.label || "").toLowerCase()); return i < 0 ? order.length : i; };
      groups = groups.map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i).map((x) => x.g);
    }
    return groups.filter((g) => g.entries.length);
  }

  hasKey(g) {
    try { return typeof g.hasKey === "function" ? g.hasKey() : g.key !== undefined && g.key !== null; } catch (e) { return false; }
  }

  groupLabel(g) {
    if (!this.hasKey(g)) return "";
    try {
      const t = g.key && typeof g.key.toString === "function" ? g.key.toString() : String(g.key);
      return t === "null" || t === "undefined" ? "" : t;
    } catch (e) {
      return "";
    }
  }

  groupProperty() {
    try {
      const gb = this.config.groupBy || (typeof this.config.get === "function" ? this.config.get("groupBy") : null);
      const id = gb && (gb.property || gb);
      if (typeof id === "string") return propKey(id.includes(".") ? id : "note." + id);
    } catch (e) {}
    return "Status";
  }

  render() {
    if (!this.rootEl) return;
    const scope = this.plugin.schemas.scopeOf(this.boardBaseFile());
    this.scope = scope;
    this.linked = new Set();
    if (this.collapsed === null) this.collapsed = new Set(asList(this.cfg("collapsedGroups", [])).map(String));
    let order = [];
    try { order = this.config.getOrder() || []; } catch (e) { order = []; }
    if (!order.length) order = ["file.name"];
    const w = this.widths();
    const cols = order.map((id) => `${this.widthOf(id, w)}px`).join(" ");
    const root = this.rootEl;
    const scrollTop = root.scrollTop, scrollLeft = root.scrollLeft;
    root.empty();
    root.toggleClass("nt-wrap", this.cfg("wrapCells", true) !== false);
    const table = root.createDiv({ cls: "nt-table" });
    table.style.setProperty("--nt-cols", cols);

    // header
    const head = table.createDiv({ cls: "nt-row nt-head" });
    order.forEach((id) => {
      const h = head.createDiv({ cls: "nt-th" });
      const k = propKey(id);
      const icon = h.createSpan({ cls: "nt-th-icon" });
      const iconVal = k ? this.plugin.schemas.iconOf(k) : "";
      if (!(iconVal && renderIconValue(icon, iconVal))) setIconSafe(icon, [this.isTitleColumn(id) ? "type" : this.headIcon(k)]);
      let label = id;
      try { label = this.config.getDisplayName(id) || id; } catch (e) {}
      h.createSpan({ cls: "nt-th-label", text: label });
      const grip = h.createDiv({ cls: "nt-resize" });
      grip.onpointerdown = (ev) => this.startResize(ev, id, table, order);
    });

    const groupProp = this.groupProperty();
    const groups = this.groups();
    if (!groups.length) table.createDiv({ cls: "nt-empty", text: "No pages" });
    for (const g of groups) {
      const key = g.label === null ? "" : g.label;
      const closed = g.grouped && this.collapsed.has(key);
      if (g.grouped) {
        const gh = table.createDiv({ cls: "nt-group" + (closed ? " is-collapsed" : "") });
        const chev = gh.createSpan({ cls: "nt-group-chevron" });
        setIconSafe(chev, [closed ? "chevron-right" : "chevron-down"]);
        const name = key || "No " + (groupProp || "value");
        const color = (key && this.plugin.schemas.colorOf(groupProp, key, scope)) || "default";
        renderOptionPill(gh, name, key ? color : "default", "nt-group-pill");
        gh.createSpan({ cls: "nt-group-count", text: String(g.entries.length) });
        gh.onclick = () => {
          if (this.collapsed.has(key)) this.collapsed.delete(key);
          else this.collapsed.add(key);
          try { this.config.set("collapsedGroups", [...this.collapsed]); } catch (e) {}
          this.render();
        };
      }
      if (closed) continue;
      const body = table.createDiv({ cls: "nt-group-body" + (g.grouped ? " is-grouped" : "") });
      const tree = this.nest(g.entries);
      if (!tree) for (const e of g.entries) this.renderRow(body, e, order);
      else this.renderTree(body, tree.roots, tree.kids, order, 0, new Set());
    }
    this.applyZoom();
    root.scrollTop = scrollTop;
    root.scrollLeft = scrollLeft;
  }

  headIcon(k) {
    if (!k) return "sigma";
    if (this.plugin.schemas.isManaged(k, this.scope)) return "circle-chevron-down";
    const t = this.propType(k);
    if (t === "date" || t === "datetime") return "calendar";
    if (t === "checkbox") return "square-check";
    if (t === "number") return "hash";
    if (t === "multitext" || t === "tags") return "list";
    return "text";
  }

  // ---- sub-items (0.25.0) ----
  // Like Notion's "Sub-items" table display: a row whose parent is also in the view is drawn
  // under it, behind a toggle. The parent is read from the parent property (first link), or
  // from another row's sub-items list. Rows keep the view's sort order at every level.
  nestProps() {
    const sub = String(this.cfg("subItemsProperty", "") || "").trim();
    const par = String(this.cfg("parentProperty", "") || "").trim();
    return sub || par ? { sub, par } : null;
  }

  linkedFiles(fm, prop, from) {
    if (!prop) return [];
    const fk = this.plugin.schemas.fmKey(fm, prop);
    const out = [];
    for (const x of asList(fk ? fm[fk] : undefined)) {
      if (typeof x !== "string" || !x.trim()) continue;
      const t = this.app.metadataCache.getFirstLinkpathDest(parseLink(x).linkpath, from.path);
      if (t) out.push(t.path);
    }
    return out;
  }

  nest(entries) {
    const props = this.nestProps();
    if (!props) return null;
    const byPath = new Map(entries.map((e) => [e.file.path, e]));
    const parentOf = new Map();
    for (const e of entries) {
      const fm = this.fm(e.file);
      const p = this.linkedFiles(fm, props.par, e.file).find((x) => x !== e.file.path && byPath.has(x));
      if (p) parentOf.set(e.file.path, p);
    }
    for (const e of entries) {
      const fm = this.fm(e.file);
      for (const c of this.linkedFiles(fm, props.sub, e.file)) {
        if (c !== e.file.path && byPath.has(c) && !parentOf.has(c)) parentOf.set(c, e.file.path);
      }
    }
    // a loop (A under B under A) would hide both: put its rows back at the top
    for (const path of [...parentOf.keys()]) {
      const seen = new Set([path]);
      let p = parentOf.get(path);
      while (p && !seen.has(p)) { seen.add(p); p = parentOf.get(p); }
      if (p) parentOf.delete(path);
    }
    // A filtered view can match a sub-item but not its parent. Like Notion, show the parent
    // anyway, dimmed, so the sub-item keeps its place (only parents from the same database).
    const ctx = new Map();
    const db = this.scope || this.plugin.schemas.scopeOf(this.boardBaseFile());
    for (const e of entries) {
      if (parentOf.has(e.file.path)) continue;
      const p = this.linkedFiles(this.fm(e.file), props.par, e.file).find((x) => x !== e.file.path);
      if (!p || byPath.has(p)) continue;
      const f = this.app.vault.getAbstractFileByPath(p);
      if (!(f instanceof obsidian.TFile) || !sameText(this.plugin.schemas.scopeOf(f) || "", db || "")) continue;
      if (!ctx.has(p)) ctx.set(p, { file: f, ntContext: true, getValue: () => null });
      parentOf.set(e.file.path, p);
    }
    const kids = new Map();
    const roots = [];
    for (const e of entries) {
      const p = parentOf.get(e.file.path);
      if (!p) { roots.push(e); continue; }
      if (ctx.has(p) && !kids.has(p)) roots.push(ctx.get(p)); // in its first sub-item's place
      if (!kids.has(p)) kids.set(p, []);
      kids.get(p).push(e);
    }
    return { roots, kids };
  }

  expandKey() {
    const base = this.boardBaseFile();
    let name = "";
    try { name = (this.config && this.config.name) || ""; } catch (e) {}
    return "nt-expanded:" + (base ? base.path : "") + "::" + name;
  }

  loadExpanded() {
    if (this.expanded) return this.expanded;
    let list = [];
    try { list = this.app.loadLocalStorage(this.expandKey()) || []; } catch (e) {}
    this.expanded = new Set(Array.isArray(list) ? list.map(String) : []);
    return this.expanded;
  }

  toggleExpanded(path, ctx) {
    if (ctx) path = "!" + path;
    const ex = this.loadExpanded();
    if (ex.has(path)) ex.delete(path);
    else ex.add(path);
    try { this.app.saveLocalStorage(this.expandKey(), [...ex]); } catch (e) {}
    this.render();
  }

  renderTree(body, list, kids, order, depth, seen) {
    const ex = this.loadExpanded();
    for (const e of list) {
      const path = e.file.path;
      if (seen.has(path)) continue;
      seen.add(path);
      const children = kids.get(path) || [];
      // context parents start open (a "!" entry remembers that you closed one)
      const open = children.length > 0 && (e.ntContext ? !ex.has("!" + path) : ex.has(path));
      this.renderRow(body, e, order, { depth, hasKids: children.length > 0, open, ctx: !!e.ntContext });
      if (open) this.renderTree(body, children, kids, order, depth + 1, seen);
    }
  }

  renderRow(table, e, order, nest) {
    const file = e.file;
    const fm = this.fm(file);
    const row = table.createDiv({ cls: "nt-row" + (nest && nest.depth ? " is-sub-item" : "") + (nest && nest.ctx ? " is-context" : "") });
    row.oncontextmenu = (ev) => {
      ev.preventDefault();
      const menu = new obsidian.Menu();
      this.app.workspace.trigger("file-menu", menu, file, HOVER_SOURCE);
      menu.showAtMouseEvent(ev);
    };
    for (const id of order) {
      const cell = row.createDiv({ cls: "nt-td" });
      if (this.isTitleColumn(id)) this.renderTitle(cell, file, fm, nest);
      else this.renderCell(cell, e, file, fm, id);
    }
  }

  renderTitle(cell, file, fm, nest) {
    cell.addClass("nt-title-cell");
    if (nest) {
      if (nest.depth) cell.style.paddingLeft = `${8 + nest.depth * 24}px`;
      const tog = cell.createSpan({ cls: "nt-toggle" + (nest.hasKids ? "" : " is-empty") + (nest.open ? " is-open" : "") });
      setIconSafe(tog, ["chevron-right"]);
      if (nest.hasKids) {
        tog.setAttr("aria-label", nest.open ? "Hide sub-items" : "Show sub-items");
        tog.onclick = (ev) => { ev.stopPropagation(); this.toggleExpanded(file.path, nest.ctx); };
      }
    }
    const icon = cell.createSpan({ cls: "nt-title-icon" });
    const own = asString(fm.icon);
    if (!(own && renderIconValue(icon, own))) {
      const def = String(this.cfg("defaultIcon", "sticky-note"));
      if (!renderIconValue(icon, def)) setIconSafe(icon, ["sticky-note", "file-text"]);
      icon.addClass("is-default");
    }
    icon.onclick = (ev) => {
      ev.stopPropagation();
      this.plugin.openIconPicker(file, "icon", icon);
    };
    const t = cell.createSpan({ cls: "nt-title", text: displayTitle(file, this.app) });
    t.onclick = (ev) => this.app.workspace.getLeaf(obsidian.Keymap.isModEvent(ev) || false).openFile(file);
    t.onmouseover = (ev) => {
      this.app.workspace.trigger("hover-link", { event: ev, source: HOVER_SOURCE, hoverParent: this, targetEl: t, linktext: file.path, sourcePath: file.path });
    };
  }

  renderCell(cell, e, file, fm, id) {
    const k = propKey(id);
    if (!k) {
      let text = "";
      try { const v = e.getValue(id); text = v ? v.toString() : ""; } catch (err) { text = ""; }
      if (text && text !== "null") cell.createSpan({ cls: "nt-text", text });
      return;
    }
    const fk = this.plugin.schemas.fmKey(fm, k);
    const raw = fk ? fm[fk] : undefined;
    const vals = asList(raw);
    const schemas = this.plugin.schemas;
    if (schemas.isManaged(k, file)) {
      cell.addClass("nt-select-cell");
      const box = cell.createDiv({ cls: "nt-pills" });
      const p = schemas.find(k, file);
      const status = !!(p && p.style === "status");
      for (const v of vals.map(asString).filter(Boolean)) renderOptionPill(box, v, schemas.colorOf(k, v, file) || "default", status ? "nt-status" : "");
      cell.onclick = (ev) => { ev.stopPropagation(); this.plugin.openOptions(file, k, cell); };
      return;
    }
    const links = vals.filter((x) => typeof x === "string" && /^!?\[\[.*\]\]$|^\[[^\]]*\]\([^)]*\)$/.test(x.trim()));
    if (links.length) {
      const list = cell.createDiv({ cls: "nt-links" });
      for (const l of links) this.renderLink(list, l, file);
      const rest = vals.filter((x) => !links.includes(x)).map(asString).filter(Boolean);
      if (rest.length) list.createSpan({ cls: "nt-text", text: rest.join(", ") });
      return;
    }
    if (typeof raw === "boolean") {
      setIconSafe(cell.createSpan({ cls: "nt-check" + (raw ? " is-checked" : "") }), [raw ? "square-check" : "square"]);
      return;
    }
    const type = this.propType(k);
    const text = vals.map((v) => this.formatValue(v, type)).filter(Boolean).join(", ");
    if (text) this.renderText(cell.createSpan({ cls: "nt-text" }), text);
  }

  // plain text, with web addresses as links (Notion underlines them)
  renderText(el, text) {
    const re = /\bhttps?:\/\/[^\s<>"')\]]+/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) el.appendText(text.slice(last, m.index));
      const a = el.createEl("a", { cls: "nt-url external-link", text: m[0], href: m[0] });
      a.setAttr("target", "_blank");
      a.setAttr("rel", "noopener");
      a.onclick = (ev) => ev.stopPropagation();
      last = m.index + m[0].length;
    }
    if (last < text.length) el.appendText(text.slice(last));
  }

  formatValue(v, type) {
    const s = asString(v);
    if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/.test(s) && (type === "date" || type === "datetime")) {
      const m = obsidian.moment(s);
      const hasTime = /[T ]\d{2}:\d{2}/.test(s);
      if (m.isValid()) return type === "datetime" && hasTime ? m.format("MMMM D, YYYY h:mm A") : m.format("MMMM D, YYYY");
    }
    return s;
  }

  renderLink(parent, raw, from) {
    const { linkpath, alias } = parseLink(raw);
    const target = this.app.metadataCache.getFirstLinkpathDest(linkpath, from.path);
    const chip = parent.createDiv({ cls: "nt-link" + (target ? "" : " is-unresolved") });
    const ic = chip.createSpan({ cls: "nt-link-icon" });
    const iconVal = target ? asString(this.fm(target).icon) : "";
    if (!(iconVal && renderIconValue(ic, iconVal))) setIconSafe(ic, ["file-text", "file"]);
    chip.createSpan({ cls: "nt-link-name", text: target ? displayTitle(target, this.app) : alias || linkpath.split("/").pop() });
    if (target) this.linked.add(target.path);
    chip.onclick = (ev) => {
      ev.stopPropagation();
      this.app.workspace.openLinkText(target ? target.path : linkpath, from.path, obsidian.Keymap.isModEvent(ev));
    };
    chip.onmouseover = (ev) => {
      this.app.workspace.trigger("hover-link", { event: ev, source: HOVER_SOURCE, hoverParent: this, targetEl: chip, linktext: target ? target.path : linkpath, sourcePath: from.path });
    };
  }

  startResize(ev, id, table, order) {
    ev.preventDefault();
    ev.stopPropagation();
    const w = this.widths();
    const startX = ev.clientX;
    const start = this.widthOf(id, w);
    this.resizing = true;
    const move = (e) => {
      w[id] = Math.max(60, Math.round(start + (e.clientX - startX) / (this.zoom || 1)));
      table.style.setProperty("--nt-cols", order.map((x) => `${this.widthOf(x, w)}px`).join(" "));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      this.resizing = false;
      try { this.config.set("columnSize", w); } catch (e) {}
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
}
NotionTableView.prototype.boardBaseFile = function () {
  return NotionKanbanView.prototype.boardBaseFile.call(this);
};

// ---------- Set page icons by a property's value (0.21.0) ----------
// The Notion importer didn't bring page icons. In Notion, each Notes template gave its Topic an
// icon, so this sets the icon of every page with a given value (e.g. Topic = RM Standup) at once.
// Suggestions come from the database's templates, then from icons its pages already use.

class IconsByValueModal extends obsidian.Modal {
  constructor(plugin, dbName, prop) {
    super(plugin.app);
    this.plugin = plugin;
    this.dbName = dbName;
    this.prop = prop || "Topic";
    this.replace = false;
    this.rows = [];
  }

  databases() {
    const names = new Set();
    for (const f of this.app.vault.getFiles()) if (f.extension === "base") names.add(f.basename);
    return [...names].sort((a, b) => a.localeCompare(b));
  }

  pages() {
    const root = obsidian.normalizePath(this.plugin.settings.templatesFolder || TEMPLATES_ROOT) + "/";
    return this.app.vault.getMarkdownFiles().filter((f) => !f.path.startsWith(root) && sameText(this.plugin.schemas.scopeOf(f) || "", this.dbName));
  }

  fm(f) {
    return (this.app.metadataCache.getFileCache(f) || {}).frontmatter || {};
  }

  buildRows() {
    const schemas = this.plugin.schemas;
    const byValue = new Map();
    for (const f of this.pages()) {
      const fm = this.fm(f);
      const k = schemas.fmKey(fm, this.prop);
      const v = k ? asString(asList(fm[k])[0]).trim() : "";
      const key = v.toLowerCase();
      if (!byValue.has(key)) byValue.set(key, { value: v, files: [], missing: 0, used: new Map() });
      const r = byValue.get(key);
      r.files.push(f);
      const icon = asString(fm.icon).trim();
      if (!icon) r.missing++;
      else r.used.set(icon, (r.used.get(icon) || 0) + 1);
    }
    // icons from the database's templates
    const fromTemplates = new Map();
    const root = obsidian.normalizePath(`${this.plugin.settings.templatesFolder || TEMPLATES_ROOT}/${this.dbName}`) + "/";
    for (const t of this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(root))) {
      const fm = this.fm(t);
      const k = schemas.fmKey(fm, this.prop);
      const v = k ? asString(asList(fm[k])[0]).trim().toLowerCase() : "";
      const icon = asString(fm.icon).trim();
      if (v && icon && !fromTemplates.has(v)) fromTemplates.set(v, icon);
    }
    this.rows = [...byValue.entries()].map(([key, r]) => {
      const common = [...r.used.entries()].sort((a, b) => b[1] - a[1])[0];
      const icon = fromTemplates.get(key) || (common ? common[0] : "");
      return { ...r, icon, apply: !!icon && r.missing > 0 };
    }).sort((a, b) => (a.value ? 0 : 1) - (b.value ? 0 : 1) || b.files.length - a.files.length);
  }

  onOpen() {
    this.modalEl.addClass("nk-icons-modal");
    this.titleEl.setText("Set page icons by property value");
    this.draw();
  }

  draw() {
    const { contentEl } = this;
    contentEl.empty();
    this.buildRows();
    new obsidian.Setting(contentEl).setName("Database").addDropdown((d) => {
      for (const n of this.databases()) d.addOption(n, n);
      d.setValue(this.dbName).onChange((v) => { this.dbName = v; this.draw(); });
    });
    new obsidian.Setting(contentEl).setName("Property").setDesc("Pages with the same value get the same icon.").addText((t) => {
      t.setValue(this.prop);
      t.inputEl.onchange = () => { this.prop = t.getValue().trim() || "Topic"; this.draw(); };
    });
    new obsidian.Setting(contentEl).setName("Replace icons that are already set").addToggle((t) => t.setValue(this.replace).onChange((v) => { this.replace = v; this.drawList(); }));
    this.listEl = contentEl.createDiv({ cls: "nk-icons-list" });
    this.drawList();
    const btns = contentEl.createDiv({ cls: "modal-button-container" });
    this.applyBtn = btns.createEl("button", { cls: "mod-cta", text: "Apply" });
    this.applyBtn.onclick = () => this.apply();
    btns.createEl("button", { text: "Cancel" }).onclick = () => this.close();
    this.updateButton();
  }

  drawList() {
    const list = this.listEl;
    list.empty();
    if (!this.rows.length) list.createDiv({ cls: "nk-icons-empty", text: `No pages in ${this.dbName}.` });
    for (const r of this.rows) {
      const row = list.createDiv({ cls: "nk-icons-row" });
      const cb = row.createEl("input", { type: "checkbox" });
      cb.checked = r.apply;
      cb.onchange = () => { r.apply = cb.checked; this.updateButton(); };
      const ic = row.createDiv({ cls: "nk-icons-pick", attr: { "aria-label": "Choose icon" } });
      if (!(r.icon && renderIconValue(ic, r.icon))) { setIconSafe(ic, ["image-plus", "smile-plus"]); ic.addClass("is-empty"); }
      ic.onclick = () => {
        this.plugin.openIconPicker({
          current: r.icon,
          write: async (value) => { r.icon = value || ""; r.apply = !!r.icon; this.drawList(); this.updateButton(); },
        }, "icon", ic);
      };
      const label = row.createDiv({ cls: "nk-icons-label" });
      if (r.value) renderOptionPill(label, r.value, this.plugin.schemas.colorOf(this.prop, r.value, this.dbName) || "default");
      else label.createSpan({ cls: "nk-icons-none", text: `No ${this.prop}` });
      const n = this.replace ? r.files.length : r.missing;
      row.createDiv({ cls: "nk-icons-count", text: `${r.files.length} page${r.files.length === 1 ? "" : "s"}, ${r.missing} without an icon` + (r.apply && r.icon ? ` · ${n} will change` : "") });
    }
  }

  targets() {
    const out = [];
    for (const r of this.rows) {
      if (!r.apply || !r.icon) continue;
      for (const f of r.files) {
        const cur = asString(this.fm(f).icon).trim();
        if (cur === r.icon || (cur && !this.replace)) continue;
        out.push({ file: f, icon: r.icon });
      }
    }
    return out;
  }

  updateButton() {
    if (!this.applyBtn) return;
    const n = this.targets().length;
    this.applyBtn.setText(n ? `Set icons on ${n} page${n === 1 ? "" : "s"}` : "Apply");
    this.applyBtn.disabled = !n;
  }

  async apply() {
    const todo = this.targets();
    this.close();
    let n = 0;
    for (const t of todo) {
      try {
        await this.app.fileManager.processFrontMatter(t.file, (fm) => { fm.icon = t.icon; });
        n++;
      } catch (e) {
        console.error("[notion-style-kanban] couldn't set the icon on " + t.file.path, e);
      }
    }
    new obsidian.Notice(`Set the icon on ${n} page${n === 1 ? "" : "s"}.`);
  }

  onClose() {
    this.contentEl.empty();
  }
}

// ---------- plugin ----------

// the .base file a board belongs to (the leaf whose container holds this view)
NotionKanbanView.prototype.boardBaseFile = function () {
  for (const leaf of this.app.workspace.getLeavesOfType("bases")) {
    const v = leaf.view;
    if (v && v.containerEl && this.containerEl && v.containerEl.contains(this.containerEl) && v.file) return v.file;
  }
  // embedded or unknown: fall back to the base linked from the board's notes
  const e = ((this.data && this.data.data) || []).find((x) => x && x.file instanceof obsidian.TFile);
  if (!e) return null;
  const link = parseLink(asString(this.fm(e.file).base)).linkpath;
  return link ? this.app.metadataCache.getFirstLinkpathDest(link, e.file.path) : null;
};

// ---------- view zoom (per view, per device) ----------
// Obsidian's mobile apps have no page zoom, so wide boards need sideways scrolling on a
// tablet. Each board/table view gets its own zoom level: the − / % / + control in its
// bottom-right corner, a two-finger pinch on touch screens, or the zoom commands. The
// level is kept in this device's local storage (not data.json), so the iPad can show a
// view smaller while the desktop keeps it at 100%.
const ZOOM_STORE = "nk-view-zoom";
const ZOOM_MIN = 0.4, ZOOM_MAX = 1.6, ZOOM_STEP = 0.05;
const clampZoom = (z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));
function loadZoomMap(app) {
  try {
    const raw = typeof app.loadLocalStorage === "function" ? app.loadLocalStorage(ZOOM_STORE) : window.localStorage.getItem(ZOOM_STORE + ":" + app.vault.getName());
    const m = typeof raw === "string" ? JSON.parse(raw) : raw;
    return m && typeof m === "object" ? m : {};
  } catch (e) { return {}; }
}
function saveZoomMap(app, m) {
  const raw = JSON.stringify(m);
  try {
    if (typeof app.saveLocalStorage === "function") app.saveLocalStorage(ZOOM_STORE, raw);
    else window.localStorage.setItem(ZOOM_STORE + ":" + app.vault.getName(), raw);
  } catch (e) {}
}

const ViewZoom = {
  zoomKey() {
    const base = this.boardBaseFile();
    let name = "";
    try { name = (this.config && this.config.name) || ""; } catch (e) {}
    return (base ? base.path : "") + "::" + name;
  },
  getZoom() {
    const z = Number(loadZoomMap(this.app)[this.zoomKey()]);
    return Number.isFinite(z) && z > 0 ? clampZoom(z) : 1;
  },
  setZoom(z, save = true) {
    z = clampZoom(z);
    this.zoom = z;
    if (save) {
      const m = loadZoomMap(this.app);
      if (z === 1) delete m[this.zoomKey()];
      else m[this.zoomKey()] = z;
      saveZoomMap(this.app, m);
    }
    this.applyZoom();
  },
  applyZoom() {
    if (!this.rootEl) return;
    if (this.zoom == null || this.zoomFor !== this.zoomKey()) {
      this.zoomFor = this.zoomKey();
      this.zoom = this.getZoom();
    }
    this.rootEl.style.setProperty("--nk-zoom", String(this.zoom));
    if (this.zoomLabel) this.zoomLabel.setText(Math.round(this.zoom * 100) + "%");
    if (this.zoomEl) this.zoomEl.toggleClass("is-zoomed", this.zoom !== 1);
  },
  zoomBy(step) {
    this.setZoom((this.zoom || 1) + step);
  },
  initZoom() {
    if (!this.plugin.zoomViews) this.plugin.zoomViews = new Set();
    this.plugin.zoomViews.add(this);
    this.containerEl.addClass("nk-zoom-host");
    // keep clear of the desktop status bar (its height varies with font size)
    try {
      const sb = document.querySelector(".status-bar");
      const h = sb && sb.offsetParent !== null ? sb.getBoundingClientRect().height : 0;
      if (h) this.containerEl.style.setProperty("--nk-status-bar-h", Math.ceil(h + 4) + "px");
    } catch (e) {}
    const bar = (this.zoomEl = this.containerEl.createDiv({ cls: "nk-zoom" }));
    const btn = (icon, label, fn) => {
      const b = bar.createDiv({ cls: "nk-zoom-btn clickable-icon", attr: { "aria-label": label } });
      setIconSafe(b, [icon]);
      b.onclick = (ev) => { ev.stopPropagation(); fn(); };
      return b;
    };
    btn("minus", "Zoom out", () => this.zoomBy(-ZOOM_STEP));
    this.zoomLabel = bar.createDiv({ cls: "nk-zoom-label", attr: { "aria-label": "Reset zoom to 100%" } });
    this.zoomLabel.onclick = (ev) => { ev.stopPropagation(); this.setZoom(1); };
    btn("plus", "Zoom in", () => this.zoomBy(ZOOM_STEP));
    this.applyZoom();
    this.wirePinch();
  },
  stopZoom() {
    if (this.plugin.zoomViews) this.plugin.zoomViews.delete(this);
    if (this.zoomEl) this.zoomEl.remove();
    this.zoomEl = this.zoomLabel = null;
  },
  // two-finger pinch on the board; keeps the spot between the fingers in place
  wirePinch() {
    const root = this.rootEl;
    let p = null;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const mid = (t) => {
      const r = root.getBoundingClientRect();
      return { x: (t[0].clientX + t[1].clientX) / 2 - r.left, y: (t[0].clientY + t[1].clientY) / 2 - r.top };
    };
    root.addEventListener("touchstart", (ev) => {
      if (ev.touches.length !== 2) return;
      const m = mid(ev.touches);
      const z = this.zoom || 1;
      p = { d: dist(ev.touches), z, x: (root.scrollLeft + m.x) / z, y: (root.scrollTop + m.y) / z };
    }, { passive: true });
    root.addEventListener("touchmove", (ev) => {
      if (!p || ev.touches.length !== 2) return;
      ev.preventDefault();
      const z = clampZoom(p.z * (dist(ev.touches) / p.d));
      if (z !== this.zoom) this.setZoom(z, false);
      const m = mid(ev.touches);
      root.scrollLeft = p.x * this.zoom - m.x;
      root.scrollTop = p.y * this.zoom - m.y;
    }, { passive: false });
    const end = (ev) => {
      if (!p || ev.touches.length >= 2) return;
      p = null;
      this.setZoom(this.zoom || 1);
    };
    root.addEventListener("touchend", end);
    root.addEventListener("touchcancel", end);
  },
};
Object.assign(NotionKanbanView.prototype, ViewZoom);
Object.assign(NotionTableView.prototype, ViewZoom);

function viewOptions() {
  return [
    {
      type: "group",
      displayName: "Columns",
      items: [
        { type: "property", key: "columnProperty", displayName: "Column property", placeholder: "Status" },
        { type: "multitext", key: "columnOrder", displayName: "Column order", default: DEFAULT_COLUMN_ORDER },
        { type: "multitext", key: "columnColors", displayName: "Column colors (Value=color)", default: [] },
        { type: "multitext", key: "doneValues", displayName: "Values that count as done", default: DEFAULT_DONE_VALUES },
        { type: "toggle", key: "hideUnlistedColumns", displayName: "Only show listed columns", default: false },
        { type: "toggle", key: "hideEmptyColumns", displayName: "Hide empty columns", default: false },
      ],
    },
    {
      type: "group",
      displayName: "Swimlanes",
      items: [
        { type: "property", key: "laneProperty", displayName: "Swimlane property", placeholder: "Team" },
        { type: "multitext", key: "laneOrder", displayName: "Swimlane order (others follow A-Z)", default: [] },
        { type: "multitext", key: "laneColors", displayName: "Swimlane colors (Value=color)", default: [] },
        { type: "toggle", key: "hideEmptyLanes", displayName: "Hide empty swimlanes", default: false },
      ],
    },
    {
      type: "group",
      displayName: "Cards",
      items: [
        { type: "property", key: "subtaskProperty", displayName: "Sub-task property", placeholder: "Sub-task" },
        { type: "toggle", key: "showDoneSubtasks", displayName: "Show done sub-tasks", default: true },
        { type: "property", key: "tagProperty", displayName: "Tag property", placeholder: "Tag" },
        { type: "multitext", key: "tagColors", displayName: "Tag colors (Tag=color)", default: [] },
        { type: "property", key: "waitingProperty", displayName: "Waiting property", placeholder: "Waiting" },
        { type: "property", key: "blockedProperty", displayName: "Blocked-by property", placeholder: "Blocked by" },
        { type: "property", key: "iconProperty", displayName: "Icon property", placeholder: "icon" },
        { type: "dropdown", key: "defaultIcon", displayName: "Icon when none set", default: "circle", options: { circle: "Circle", none: "None" } },
        { type: "property", key: "orderProperty", displayName: "Manual order property", placeholder: "manual_order" },
        { type: "toggle", key: "showPropertyLabels", displayName: "Show property names on cards", default: false },
        { type: "dropdown", key: "cardWidth", displayName: "Column width", default: "medium", options: { small: "Small", medium: "Medium", large: "Large" } },
      ],
    },
  ];
}

// ---------- order chips in the Configure view panel ----------
// Obsidian draws "multitext" view options itself, with no suggestions and no reordering. For the
// options below we hide its control and draw our own chips in the same row: typing offers values
// already used on the board, and chips can be dragged into a new order (mouse, or long-press on touch).
const ORDER_CHIP_OPTIONS = {
  columnOrder: (view) => {
    const s = view.settings();
    const entries = ((view.data && view.data.data) || []).filter((e) => e && e.file instanceof obsidian.TFile);
    return { values: entries.map((e) => asString(asList(view.fm(e.file)[s.columnKey])[0]) || NO_VALUE), prop: s.columnKey };
  },
  laneOrder: (view) => {
    const s = view.settings();
    if (!s.laneId) return null;
    const entries = ((view.data && view.data.data) || []).filter((e) => e && e.file instanceof obsidian.TFile);
    return { values: entries.map((e) => view.laneValue(e, view.fm(e.file), s)), prop: s.laneKey };
  },
};

function orderOptionLabels() {
  const out = new Map();
  const walk = (items) => {
    for (const it of items) {
      if (it.type === "group") walk(it.items || []);
      else if (ORDER_CHIP_OPTIONS[it.key]) out.set(it.displayName, { key: it.key, def: it.default || [] });
    }
  };
  walk(viewOptions());
  return out;
}

class OrderChipSuggest extends obsidian.AbstractInputSuggest {
  constructor(app, inputEl, editor) {
    super(app, inputEl);
    this.editor = editor;
  }
  getSuggestions(query) {
    const q = String(query || "").trim().toLowerCase();
    return this.editor.suggestions().filter((v) => !q || v.toLowerCase().includes(q));
  }
  renderSuggestion(value, el) {
    el.setText(value);
  }
  selectSuggestion(value) {
    this.editor.add(value);
  }
}

class OrderChipsEditor {
  constructor(plugin, view, key, contentEl, def = []) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.view = view;
    this.key = key;
    // like Obsidian, show the option's default list until it has been set
    this.values = asList(view.cfg(key, def)).map(String);
    this.pills = [];
    this.drag = null;
    this.native = contentEl.querySelector(".multi-select-container:not(.nk-order-chips)");
    if (this.native) this.native.style.display = "none";
    const root = (this.rootEl = contentEl.createDiv({ cls: "multi-select-container nk-order-chips", attr: { tabIndex: -1 } }));
    const input = (this.inputEl = root.createDiv({ cls: "multi-select-input", attr: { contentEditable: "true", tabIndex: 0 } }));
    input.addEventListener("keydown", (ev) => {
      if (ev.isComposing) return;
      const text = input.innerText.trim();
      if (ev.key === "Enter") {
        if (this.suggestOpen()) return; // the suggestion list picks the highlighted value
        ev.preventDefault();
        if (text) this.add(text);
      } else if (ev.key === "Backspace" && !text && this.values.length) {
        ev.preventDefault();
        this.pills[this.pills.length - 1].focus();
      }
    });
    input.addEventListener("blur", () => {
      const text = input.innerText.trim();
      if (text) this.add(text, false);
    });
    root.addEventListener("click", (ev) => {
      if (ev.target === root) input.focus();
    });
    this.suggest = new OrderChipSuggest(this.app, input, this);
    this.renderPills();
  }

  suggestOpen() {
    const el = this.suggest && this.suggest.suggestEl;
    return !!(el && el.isConnected);
  }

  // values used on the board (A-Z, "No value" last), then any other defined select options
  suggestions() {
    let src;
    try {
      src = ORDER_CHIP_OPTIONS[this.key](this.view);
    } catch (e) {
      src = null;
    }
    if (!src || !src.values) return [];
    const taken = new Set(this.values.map((v) => v.toLowerCase()));
    const seen = new Set();
    const out = [];
    const push = (v) => {
      v = String(v == null ? "" : v).trim();
      const k = v.toLowerCase();
      if (!v || seen.has(k) || taken.has(k)) return;
      seen.add(k);
      out.push(v);
    };
    const used = [...src.values].sort((a, b) => (a === NO_VALUE ? 1 : b === NO_VALUE ? -1 : a.localeCompare(b)));
    used.forEach(push);
    if (src.prop && this.plugin.schemas) {
      let schema = null;
      try {
        schema = this.plugin.schemas.find(src.prop, this.view.boardBaseFile());
      } catch (e) {}
      if (schema && Array.isArray(schema.options)) schema.options.forEach((o) => push(o && o.name));
    }
    return out;
  }

  save() {
    this.view.config.set(this.key, this.values.slice());
  }

  add(value, refocus = true) {
    const v = String(value || "").trim();
    this.inputEl.innerText = "";
    if (!v) return;
    const dup = this.values.findIndex((x) => x.toLowerCase() === v.toLowerCase());
    if (dup >= 0) {
      const pill = this.pills[dup];
      pill.addClass("multi-select-duplicate");
      window.setTimeout(() => pill.removeClass("multi-select-duplicate"), 2000);
    } else {
      this.values.push(v);
      this.save();
      this.renderPills();
    }
    if (refocus) {
      this.inputEl.focus();
      // show the remaining suggestions straight away
      this.inputEl.dispatchEvent(new Event("input"));
    }
  }

  remove(i, focus) {
    if (i < 0 || i >= this.values.length) return;
    this.values.splice(i, 1);
    this.save();
    this.renderPills();
    if (focus) (this.pills[Math.max(0, i - 1)] || this.inputEl).focus();
  }

  move(i, to) {
    if (to < 0 || to >= this.values.length || to === i) return;
    const [v] = this.values.splice(i, 1);
    this.values.splice(to, 0, v);
    this.save();
    this.renderPills();
    this.pills[to].focus();
  }

  renderPills() {
    this.pills.forEach((p) => p.remove());
    this.pills = this.values.map((v, i) => {
      const pill = createDiv({ cls: "multi-select-pill nk-order-chip", attr: { tabIndex: 0, title: "Drag to reorder" } });
      pill.dataset.value = v;
      pill.createDiv({ cls: "multi-select-pill-content" }).createSpan({ text: v });
      const x = pill.createDiv({ cls: "multi-select-pill-remove-button" });
      obsidian.setIcon(x, "lucide-x");
      x.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.remove(i);
      });
      pill.addEventListener("keydown", (ev) => {
        if (ev.key === "Backspace" || ev.key === "Delete") {
          ev.preventDefault();
          this.remove(i, true);
        } else if ((ev.altKey || ev.metaKey) && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
          ev.preventDefault();
          this.move(i, i + (ev.key === "ArrowLeft" ? -1 : 1));
        } else if (ev.key === "ArrowLeft") {
          ev.preventDefault();
          (this.pills[i - 1] || pill).focus();
        } else if (ev.key === "ArrowRight") {
          ev.preventDefault();
          (this.pills[i + 1] || this.inputEl).focus();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          this.inputEl.focus();
        }
      });
      this.wireDrag(pill, x);
      this.rootEl.insertBefore(pill, this.inputEl);
      return pill;
    });
  }

  // ----- drag to reorder -----

  wireDrag(pill, removeEl) {
    // mouse / pen: drag after a few pixels of movement
    pill.addEventListener("pointerdown", (ev) => {
      if (ev.pointerType === "touch" || ev.button !== 0 || removeEl.contains(ev.target)) return;
      const sx = ev.clientX, sy = ev.clientY;
      const onMove = (e) => {
        if (!this.drag) {
          if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) < 5) return;
          this.startDrag(pill);
          try { pill.setPointerCapture(ev.pointerId); } catch (err) {}
        }
        e.preventDefault();
        this.dragTo(e.clientX, e.clientY);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (this.drag) this.endDrag();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    // touch: press and hold, then drag (a quick swipe still scrolls the panel)
    let timer = null, start = null;
    const cancelTimer = () => {
      if (timer) window.clearTimeout(timer);
      timer = null;
    };
    pill.addEventListener("touchstart", (ev) => {
      if (ev.touches.length !== 1 || removeEl.contains(ev.target)) return;
      const t = ev.touches[0];
      start = { x: t.clientX, y: t.clientY };
      cancelTimer();
      timer = window.setTimeout(() => {
        timer = null;
        this.startDrag(pill);
        if (navigator.vibrate) try { navigator.vibrate(10); } catch (e) {}
      }, 300);
    }, { passive: true });
    pill.addEventListener("touchmove", (ev) => {
      const t = ev.touches[0];
      if (this.drag && this.drag.el === pill) {
        ev.preventDefault();
        ev.stopPropagation();
        this.dragTo(t.clientX, t.clientY);
      } else if (timer && start && Math.abs(t.clientX - start.x) + Math.abs(t.clientY - start.y) > 8) {
        cancelTimer();
      }
    }, { passive: false });
    const onEnd = (ev) => {
      cancelTimer();
      if (this.drag && this.drag.el === pill) {
        ev.preventDefault();
        ev.stopPropagation();
        this.endDrag();
      }
    };
    pill.addEventListener("touchend", onEnd);
    pill.addEventListener("touchcancel", onEnd);
    pill.addEventListener("contextmenu", (ev) => ev.preventDefault());
    pill.addEventListener("click", (ev) => {
      if (this.justDragged) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }, true);
  }

  startDrag(pill) {
    this.drag = { el: pill, before: this.pills.map((p) => p.dataset.value).join("\n") };
    pill.addClass("nk-order-chip-dragging");
    this.rootEl.addClass("nk-order-chips-dragging");
  }

  dragTo(x, y) {
    const el = this.drag && this.drag.el;
    if (!el) return;
    for (const p of this.rootEl.querySelectorAll(".nk-order-chip")) {
      if (p === el) continue;
      const r = p.getBoundingClientRect();
      if (y < r.top - 2 || y > r.bottom + 2 || x < r.left || x > r.right) continue;
      const ref = x < r.left + r.width / 2 ? p : p.nextSibling;
      if (ref !== el) this.rootEl.insertBefore(el, ref);
      return;
    }
  }

  endDrag() {
    const el = this.drag.el;
    const before = this.drag.before;
    this.drag = null;
    el.removeClass("nk-order-chip-dragging");
    this.rootEl.removeClass("nk-order-chips-dragging");
    this.justDragged = true;
    window.setTimeout(() => (this.justDragged = false), 50);
    const order = [...this.rootEl.querySelectorAll(".nk-order-chip")].map((p) => p.dataset.value);
    if (order.join("\n") === before) return;
    this.values = order;
    this.save();
    this.renderPills();
  }
}

// Watches for the Configure view panel and swaps in OrderChipsEditor for a Notion Kanban view.
class OrderChipsPatcher {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.labels = orderOptionLabels();
    this.menus = document.getElementsByClassName("view-config-menu");
    this.queued = false;
    this.observer = new MutationObserver(() => {
      if (!this.menus.length || this.queued) return;
      this.queued = true;
      window.requestAnimationFrame(() => {
        this.queued = false;
        this.patch();
      });
    });
    this.observer.observe(document.body, { childList: true, subtree: true });
  }

  destroy() {
    this.observer.disconnect();
    for (const el of document.querySelectorAll(".nk-order-chips")) {
      const native = el.parentElement && el.parentElement.querySelector(".multi-select-container:not(.nk-order-chips)");
      if (native) native.style.display = "";
      el.remove();
    }
  }

  patch() {
    for (const menu of Array.from(this.menus)) {
      for (const row of menu.querySelectorAll(":scope .input-row")) {
        const label = row.querySelector(".input-row-label");
        const opt = label && this.labels.get(label.textContent);
        if (!opt) continue;
        const key = opt.key;
        const content = row.querySelector(".input-row-content");
        if (!content || content.querySelector(".nk-order-chips")) continue;
        const view = this.findView(content, key, opt.def);
        if (view) new OrderChipsEditor(this.plugin, view, key, content, opt.def);
      }
    }
  }

  // the Notion Kanban view this panel configures: the one shown in the active pane
  findView(content, key, def) {
    const views = [...this.plugin.kanbanViews].filter((v) => v.containerEl && v.containerEl.isConnected);
    if (views.length <= 1) return views[0] || null;
    const leaf = this.app.workspace.activeLeaf;
    const inLeaf = leaf ? views.filter((v) => leaf.containerEl.contains(v.containerEl)) : [];
    if (inLeaf.length === 1) return inLeaf[0];
    // several boards (e.g. embeds): match the values Obsidian is showing
    const shown = [...content.querySelectorAll(".multi-select-pill-content")].map((e) => e.textContent).join("\n");
    const pool = inLeaf.length ? inLeaf : views;
    const match = pool.filter((v) => asList(v.cfg(key, def)).map(String).join("\n") === shown);
    return match.length === 1 ? match[0] : pool.find((v) => v.containerEl.isShown && v.containerEl.isShown()) || null;
  }
}

// ---------- icon picker ----------

const PICKER_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];

// emoji + search words, grouped like Notion's picker
const EMOJI_GROUPS = [
  ["Smileys & people", "😀 grin smile happy|😃 smile happy|😄 laugh smile|😁 grin|😆 laugh|😅 sweat relief|😂 joy tears laugh|🙂 slight smile|😉 wink|😊 blush|😇 angel halo|🥰 love hearts|😍 heart eyes love|🤩 star struck|😘 kiss|😋 yum tasty|😎 cool sunglasses|🤓 nerd|🧐 monocle inspect|🤔 thinking question|🤨 raised eyebrow skeptical|😐 neutral|😑 expressionless|😶 silent|🙄 eye roll|😏 smirk|😬 grimace awkward|😮‍💨 exhale relief|😌 relieved|😴 sleep tired|🤒 sick|🤯 mind blown|🥳 party celebrate|😕 confused|😟 worried|😮 surprised wow|😳 flushed|🥺 pleading|😢 cry sad|😭 sob|😱 scream fear|😤 triumph huff|😡 angry rage|🤬 swear|💀 skull dead|👻 ghost|🤖 robot bot|👋 wave hello|👍 thumbs up yes approve|👎 thumbs down no|👌 ok|✌️ peace victory|🤞 fingers crossed luck|👏 clap applause|🙌 raised hands celebrate|🙏 pray please thanks|💪 muscle strong|🤝 handshake deal agreement|✋ hand stop|☝️ point up|👉 point right|👀 eyes look watch|🧠 brain think|👤 person user|👥 people users team|🧑‍💻 developer coder|🧑‍🔧 mechanic fix|🧑‍⚕️ doctor health|🧑‍🏫 teacher|🧑‍💼 office worker business"],
  ["Animals & nature", "🐶 dog|🐱 cat|🐭 mouse|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger|🦁 lion|🐮 cow|🐷 pig|🐸 frog|🐵 monkey|🐔 chicken|🐧 penguin|🐦 bird|🦉 owl|🦋 butterfly|🐝 bee|🐞 ladybug|🐢 turtle slow|🐍 snake|🐙 octopus|🐬 dolphin|🐳 whale|🦈 shark|🐌 snail slow|🐛 bug|🌱 seedling sprout grow|🌿 herb leaf|☘️ shamrock|🍀 clover luck|🌲 tree evergreen|🌳 tree|🌵 cactus|🌸 blossom flower|🌻 sunflower|🌹 rose|🍁 maple leaf fall|🍂 fallen leaves autumn|🌍 earth globe world|🌙 moon night|⭐ star|🌟 glowing star|✨ sparkles new|⚡ lightning zap fast|🔥 fire hot urgent|🌈 rainbow|☀️ sun|🌤️ sun cloud|☁️ cloud|🌧️ rain|❄️ snow cold|🌊 wave water|💧 droplet water"],
  ["Food & drink", "🍎 apple|🍊 orange|🍋 lemon|🍌 banana|🍉 watermelon|🍇 grapes|🍓 strawberry|🍒 cherries|🍑 peach|🥑 avocado|🥕 carrot|🌽 corn|🍞 bread|🧀 cheese|🍳 egg cooking|🥓 bacon|🍔 burger|🍟 fries|🍕 pizza|🌮 taco|🍣 sushi|🍜 noodles ramen|🍝 pasta spaghetti|🍰 cake|🎂 birthday cake|🍪 cookie|🍩 donut|🍫 chocolate|🍿 popcorn|☕ coffee|🍵 tea|🥤 drink soda|🍺 beer|🍷 wine|🥂 cheers toast|🍽️ dinner plate"],
  ["Activities", "⚽ soccer|🏀 basketball|🏈 football|⚾ baseball|🎾 tennis|🏐 volleyball|🎳 bowling|⛳ golf|🎣 fishing|🏃 run|🚴 bike cycling|🏋️ weights gym|🧘 yoga meditate|🏆 trophy win award|🥇 gold medal first|🎯 target goal|🎮 game controller|🕹️ joystick arcade|🎲 dice game|♟️ chess strategy|🧩 puzzle|🎨 art palette design|🎬 movie film|🎤 microphone sing|🎧 headphones music|🎵 music note|🎸 guitar|🎹 piano|🎉 party tada celebrate|🎊 confetti|🎁 gift present|🎈 balloon|🎟️ ticket"],
  ["Travel & places", "🚗 car|🚕 taxi|🚌 bus|🚑 ambulance|🚒 fire truck|🚚 truck delivery shipping|🚲 bicycle|🛵 scooter|✈️ airplane plane travel flight|🚀 rocket launch release ship|🛸 ufo|🚁 helicopter|⛵ sailboat|🚢 ship|🚦 traffic light|🚧 construction wip|⚓ anchor|🗺️ map|🧭 compass|🏔️ mountain|🏖️ beach vacation|🏕️ camping|🏠 house home|🏢 office building|🏥 hospital|🏦 bank|🏪 store shop|🏫 school|🏭 factory|🏛️ classical building|⛪ church|🗽 statue liberty|🌉 bridge|🌃 night city"],
  ["Objects", "⌚ watch|📱 phone mobile|💻 laptop computer|🖥️ desktop monitor|⌨️ keyboard|🖱️ mouse|🖨️ printer|💾 floppy save|💿 disc|📷 camera|📹 video camera|📺 tv|📻 radio|🔋 battery|🔌 plug power|💡 bulb idea|🔦 flashlight|🕯️ candle|💰 money bag|💵 dollar cash|💳 credit card payment|🧾 receipt invoice|💎 gem diamond|⚖️ scale balance legal|🔧 wrench fix tool|🔨 hammer build|🛠️ tools|⚙️ gear settings|🔩 bolt|🧰 toolbox|🧲 magnet|🔬 microscope science|🔭 telescope|📡 satellite antenna|💉 syringe vaccine|💊 pill medicine pharmacy|🩺 stethoscope health|🩹 bandage|🧪 test tube lab experiment|🧬 dna|🔑 key|🗝️ old key|🔒 lock secure|🔓 unlock|🛡️ shield security|🚪 door|🛒 cart shopping|📦 package box shipping|📫 mailbox|✉️ envelope email|📧 email|📨 incoming mail|📝 memo note write|✏️ pencil edit|🖊️ pen|📌 pushpin pin|📍 location pin|📎 paperclip attach|📏 ruler|✂️ scissors cut|🗂️ dividers folder|📁 folder|📂 open folder|🗃️ card box archive|🗄️ cabinet|🗑️ trash delete|📅 calendar date|📆 calendar|🗓️ spiral calendar schedule|📇 rolodex contacts|📈 chart up growth|📉 chart down|📊 bar chart stats|📋 clipboard checklist|📄 page document|📃 curled page|📑 bookmark tabs|📒 ledger|📓 notebook|📔 notebook|📕 closed book|📗 green book|📘 blue book|📙 orange book|📚 books library|📖 open book read|🔖 bookmark|🏷️ label tag|🔍 search magnify|🔗 link chain|⏰ alarm clock|⏳ hourglass wait|⌛ hourglass done|⏱️ stopwatch timer|🧯 extinguisher|🪣 bucket|🧹 broom clean"],
  ["Symbols", "❤️ red heart love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|🤍 white heart|💔 broken heart|❗ exclamation important|❓ question|‼️ double exclamation|⚠️ warning caution|🚫 prohibited no blocked|⛔ no entry stop|🛑 stop sign|✅ check done complete yes|☑️ checkbox checked|✔️ check mark|❌ cross x no fail|❎ cross button|➕ plus add|➖ minus|➗ divide|✖️ multiply|♻️ recycle|🔄 refresh sync repeat|🔁 repeat loop recurring|🔂 repeat once|▶️ play|⏸️ pause hold|⏹️ stop|⏭️ next skip|⏪ rewind|🔼 up|🔽 down|⬆️ up arrow|⬇️ down arrow|⬅️ left arrow|➡️ right arrow|↩️ return back|🔀 shuffle|🔃 clockwise|🆕 new|🆗 ok|🆙 up|🆒 cool|🆓 free|🔝 top|🔜 soon|💯 hundred perfect|🔴 red circle|🟠 orange circle|🟡 yellow circle|🟢 green circle|🔵 blue circle|🟣 purple circle|⚫ black circle|⚪ white circle|🟥 red square|🟧 orange square|🟨 yellow square|🟩 green square|🟦 blue square|🟪 purple square|⬛ black square|⬜ white square|🔶 orange diamond|🔷 blue diamond|💬 speech chat comment|💭 thought|🗨️ speech|🔔 bell notification|🔕 mute|📣 megaphone announce|📢 loudspeaker|💤 sleep zzz|♾️ infinity|#️⃣ number hash|ℹ️ info information"],
];

const isEmoji = (v) => /\p{Extended_Pictographic}/u.test(String(v || ""));
const RECENT_LIMIT = 20;

class IconPicker {
  constructor(plugin, file, iconKey, anchorEl, pos) {
    this.plugin = plugin;
    this.app = plugin.app;
    // `file` is a note, or a custom target { current, write(value) } (e.g. a view tab)
    this.target = file && typeof file.write === "function" ? file : null;
    this.file = this.target ? null : file;
    this.iconKey = iconKey || "icon";
    this.anchorEl = anchorEl;
    this.pos = pos;
    const fm = this.file ? (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {} : {};
    const cur = this.target ? asString(this.target.current) : asString(fm[this.iconKey]);
    const m = cur.match(/:([a-z]+)$/) || cur.match(/^icons\/.*_([a-z]+)$/);
    this.color = m && PICKER_COLORS.includes(m[1]) ? m[1] : (m && NOTION_ICON_COLORS[m[1]]) || "default";
    const s = plugin.settings;
    this.tab = s.pickerTab || (cur && isEmoji(cur) ? "emoji" : "icons");
    if (this.tab === "recent" && !s.recentIcons.length) this.tab = "icons";
    if (this.tab === "saved" && !s.savedIcons.length) this.tab = "icons";
    this.query = "";
  }

  open() {
    const el = (this.el = document.body.createDiv({ cls: "nk-picker" }));
    const head = el.createDiv({ cls: "nk-picker-tabs" });
    this.tabEls = {};
    for (const [id, label] of [["recent", "Recent"], ["saved", "Saved"], ["emoji", "Emoji"], ["icons", "Icons"]]) {
      const t = head.createDiv({ cls: "nk-picker-tab", text: label });
      t.onclick = () => {
        this.tab = id;
        this.plugin.settings.pickerTab = id;
        this.plugin.saveData(this.plugin.settings);
        this.refresh();
      };
      this.tabEls[id] = t;
    }
    const remove = head.createDiv({ cls: "nk-picker-remove", text: "Remove" });
    remove.onclick = () => this.save(null, false);

    const bar = el.createDiv({ cls: "nk-picker-bar" });
    const searchWrap = bar.createDiv({ cls: "nk-picker-search" });
    setIconSafe(searchWrap.createSpan({ cls: "nk-picker-search-icon" }), ["search"]);
    this.input = searchWrap.createEl("input", { attr: { type: "text", placeholder: "Filter…", spellcheck: "false" } });
    this.input.oninput = () => { this.query = this.input.value.trim().toLowerCase(); this.renderGrid(); };
    this.shuffleBtn = bar.createDiv({ cls: "nk-picker-btn", attr: { "aria-label": "Random" } });
    setIconSafe(this.shuffleBtn, ["shuffle"]);
    this.shuffleBtn.onclick = () => {
      const pool = this.tab === "emoji" ? this.allEmoji().map((e) => e.char) : this.allIcons();
      const pick = pool[Math.floor(Math.random() * pool.length)];
      this.save(this.tab === "emoji" ? pick : this.iconValue(pick), false); // random isn't a manual pick
    };
    this.colorBtn = bar.createDiv({ cls: "nk-picker-btn nk-picker-colorbtn", attr: { "aria-label": "Icon color" } });
    this.colorDot = this.colorBtn.createSpan({ cls: "nk-picker-dot" });
    this.colorBtn.onclick = (ev) => { ev.stopPropagation(); this.toggleColors(); };
    this.colorRow = el.createDiv({ cls: "nk-picker-colors" });
    this.colorRow.hide();

    this.body = el.createDiv({ cls: "nk-picker-body" });
    this.body.addEventListener("scroll", () => this.maybeRenderMore());
    this.footer = el.createDiv({ cls: "nk-picker-footer" });

    // Clicks inside Obsidian's context menus (Add to Saved…) must not close the picker
    this.onDocDown = (ev) => { if (!el.contains(ev.target) && !ev.target.closest(".menu")) this.close(); };
    this.onKey = (ev) => { if (ev.key === "Escape" && !document.querySelector("body > .menu")) { ev.stopPropagation(); this.close(); } };
    window.setTimeout(() => {
      document.addEventListener("mousedown", this.onDocDown, true);
      document.addEventListener("keydown", this.onKey, true);
    }, 0);

    this.position();
    this.refresh();
    this.input.focus();
  }

  position() {
    const el = this.el;
    const w = 420, h = 460, pad = 8;
    let x, y;
    const r = this.anchorEl && this.anchorEl.isConnected ? this.anchorEl.getBoundingClientRect() : null;
    if (r) { x = r.left; y = r.bottom + 6; }
    else if (this.pos) { x = this.pos.x; y = this.pos.y; }
    else { x = (window.innerWidth - w) / 2; y = (window.innerHeight - h) / 3; }
    x = Math.max(pad, Math.min(x, window.innerWidth - w - pad));
    if (y + h > window.innerHeight - pad) y = Math.max(pad, r ? r.top - h - 6 : window.innerHeight - h - pad);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  close() {
    document.removeEventListener("mousedown", this.onDocDown, true);
    document.removeEventListener("keydown", this.onKey, true);
    if (this.el) this.el.remove();
    this.el = null;
  }

  toggleColors() {
    const row = this.colorRow;
    if (row.isShown()) { row.hide(); return; }
    row.empty();
    for (const c of PICKER_COLORS) {
      const sw = row.createDiv({ cls: "nk-picker-swatch" + (c === this.color ? " is-active" : ""), attr: { "aria-label": c } });
      if (c === "default") sw.addClass("is-default");
      else sw.style.background = `rgb(${COLORS[c]})`;
      sw.onclick = () => { this.color = c; row.hide(); this.refresh(); };
    }
    row.show();
  }

  iconValue(name) {
    return this.color === "default" ? name : `${name}:${this.color}`;
  }

  allIcons() {
    if (!this.plugin._iconIds) {
      let ids = [];
      try { ids = obsidian.getIconIds(); } catch (e) { ids = []; }
      this.plugin._iconIds = [...new Set(ids.filter((i) => i.startsWith("lucide-")).map((i) => i.slice(7)))].sort();
    }
    return this.plugin._iconIds;
  }

  allEmoji() {
    if (!this.plugin._emoji) {
      const out = [];
      for (const [group, s] of EMOJI_GROUPS) {
        for (const item of s.split("|")) {
          const sp = item.indexOf(" ");
          out.push({ char: item.slice(0, sp), words: item.slice(sp + 1), group });
        }
      }
      this.plugin._emoji = out;
    }
    return this.plugin._emoji;
  }

  // words used to filter a saved/recent value
  wordsFor(value) {
    if (isEmoji(value)) {
      const e = this.allEmoji().find((x) => x.char === value);
      return e ? e.words : "";
    }
    return value.replace(/^icons\//, "").replace(/[:_]/g, " ");
  }

  refresh() {
    for (const [id, t] of Object.entries(this.tabEls)) t.toggleClass("is-active", id === this.tab);
    this.colorBtn.toggle(this.tab === "icons");
    this.shuffleBtn.toggle(this.tab === "icons" || this.tab === "emoji");
    if (this.tab !== "icons") this.colorRow.hide();
    this.colorDot.style.background = this.color === "default" ? "var(--text-muted)" : `rgb(${COLORS[this.color]})`;
    const hints = {
      recent: "Your last 20 picks.",
      saved: "Right-click any icon or emoji to save it here. Hover to remove.",
      emoji: "Right-click to add to Saved.",
      icons: "Pick a color with the dot first. Right-click to add to Saved.",
    };
    this.footer.setText(hints[this.tab]);
    this.renderGrid();
  }

  section(title) {
    if (title) this.body.createDiv({ cls: "nk-picker-heading", text: title });
    return this.body.createDiv({ cls: "nk-picker-grid" });
  }

  empty(text) {
    this.body.createDiv({ cls: "nk-picker-empty", text });
  }

  renderGrid() {
    const body = this.body;
    body.empty();
    body.scrollTop = 0;
    this.pending = null;
    const q = this.query;
    const s = this.plugin.settings;

    if (this.tab === "recent" || this.tab === "saved") {
      const all = this.tab === "recent" ? s.recentIcons.slice(0, RECENT_LIMIT) : s.savedIcons;
      const list = all.filter((v) => !q || this.wordsFor(v).toLowerCase().includes(q));
      if (!all.length) return this.empty(this.tab === "recent" ? "Icons you pick will show up here." : "No saved icons yet. Right-click any icon or emoji in the other tabs and choose “Add to Saved”.");
      if (!list.length) return this.empty("No results");
      const grid = this.section(null);
      for (const v of list) this.valueCell(grid, v, this.tab === "saved");
      return;
    }

    if (this.tab === "emoji") {
      const list = this.allEmoji().filter((e) => !q || e.words.includes(q) || e.group.toLowerCase().includes(q));
      if (!list.length) return this.empty("No results");
      let current = null, grid = null;
      for (const e of list) {
        const heading = q ? "Results" : e.group;
        if (heading !== current) { current = heading; grid = this.section(heading); }
        this.valueCell(grid, e.char, false, e.words);
      }
      return;
    }

    const list = this.allIcons().filter((n) => !q || n.includes(q.replace(/\s+/g, "-")));
    if (!list.length) return this.empty("No results");
    // ~1,500 icons: draw them in batches as you scroll
    this.pending = { list, grid: this.section(q ? "Results" : "Icons"), i: 0 };
    this.renderMore(300);
  }

  renderMore(n) {
    const p = this.pending;
    if (!p) return;
    const end = Math.min(p.i + n, p.list.length);
    for (; p.i < end; p.i++) this.valueCell(p.grid, this.iconValue(p.list[p.i]), false, p.list[p.i]);
    if (p.i >= p.list.length) this.pending = null;
  }

  maybeRenderMore() {
    const b = this.body;
    if (this.pending && b.scrollTop + b.clientHeight > b.scrollHeight - 300) this.renderMore(300);
  }

  /** One grid cell for a stored value: emoji, "name:color", or Notion "icons/name_color". */
  valueCell(grid, value, removable, label) {
    const cell = grid.createDiv({ cls: "nk-picker-cell", attr: { "aria-label": label || this.wordsFor(value) || value } });
    if (isEmoji(value)) { cell.addClass("nk-picker-emoji"); cell.setText(value); }
    else renderIconValue(cell, value);
    cell.onclick = () => this.save(value, true);
    cell.oncontextmenu = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const saved = this.plugin.settings.savedIcons.includes(value);
      const menu = new obsidian.Menu();
      menu.addItem((i) =>
        i.setTitle(saved ? "Remove from Saved" : "Add to Saved").setIcon(saved ? "bookmark-minus" : "bookmark-plus")
          .onClick(() => (saved ? this.unsave(value) : this.addSaved(value)))
      );
      menu.addItem((i) => i.setTitle("Use this icon").setIcon("check").onClick(() => this.save(value, true)));
      menu.showAtMouseEvent(ev);
    };
    if (removable) {
      const x = cell.createDiv({ cls: "nk-picker-x", attr: { "aria-label": "Remove from Saved" } });
      setIconSafe(x, ["x"]);
      x.onclick = (ev) => { ev.stopPropagation(); this.unsave(value); };
    } else if (this.plugin.settings.savedIcons.includes(value)) {
      cell.addClass("is-saved");
    }
  }

  async addSaved(value) {
    const s = this.plugin.settings;
    if (!s.savedIcons.includes(value)) s.savedIcons.push(value);
    await this.plugin.saveData(s);
    new obsidian.Notice("Added to Saved icons");
    if (this.el) this.renderGrid();
  }

  async unsave(value) {
    const s = this.plugin.settings;
    s.savedIcons = s.savedIcons.filter((v) => v !== value);
    await this.plugin.saveData(s);
    if (this.el) this.renderGrid();
  }

  async save(value, manual) {
    const key = this.iconKey;
    if (this.target) await this.target.write(value);
    else
      await this.app.fileManager.processFrontMatter(this.file, (fm) => {
        if (value === null) delete fm[key];
        else fm[key] = value;
      });
    if (value && manual) {
      const s = this.plugin.settings;
      s.recentIcons = [value, ...s.recentIcons.filter((v) => v !== value)].slice(0, RECENT_LIMIT);
      await this.plugin.saveData(s);
    }
    this.close();
  }
}

// ---------- big icon above the note title ----------

class NoteIconHeader {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.refreshSoon = obsidian.debounce(() => this.refreshAll(), 50, true);
  }

  load() {
    const p = this.plugin;
    p.registerEvent(this.app.workspace.on("layout-change", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("file-open", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("active-leaf-change", () => this.refreshSoon()));
    p.registerEvent(this.app.metadataCache.on("changed", () => this.refreshSoon()));
    // Reading view re-renders its header; re-attach when that happens
    this.observer = new MutationObserver(() => this.refreshSoon());
    this.app.workspace.onLayoutReady(() => this.refreshAll());
  }

  unload() {
    if (this.observer) this.observer.disconnect();
    document.querySelectorAll(".nk-note-icon-wrap, .nk-title-header").forEach((e) => e.remove());
    document.querySelectorAll(".nk-hidden-inline-title").forEach((e) => e.removeClass("nk-hidden-inline-title"));
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const t = leaf.tabHeaderInnerTitleEl;
      if (t && leaf.view && leaf.view.file) t.setText(leaf.view.file.basename);
      this.clearTabIcon(leaf);
    }
    document.querySelectorAll(".nk-vh-icon").forEach((e) => e.remove());
  }

  // ---------- page icon in the tab header (and the phone's view header) ----------

  leafFile(leaf) {
    if (leaf.view && leaf.view.file) return leaf.view.file;
    // tabs that haven't loaded yet (restored at startup) only know their path
    const st = leaf.getViewState ? leaf.getViewState() : null;
    const path = st && st.state && st.state.file;
    const f = path ? this.app.vault.getAbstractFileByPath(path) : null;
    return f instanceof obsidian.TFile ? f : null;
  }

  clearTabIcon(leaf) {
    const el = leaf.tabHeaderInnerIconEl;
    if (!el || !el.hasClass("nk-tab-has-icon")) return;
    el.removeClass("nk-tab-has-icon");
    delete el.dataset.nkIcon;
    el.empty();
    try { obsidian.setIcon(el, leaf.view && leaf.view.getIcon ? leaf.view.getIcon() : "lucide-file"); } catch (e) {}
  }

  renderTabIcon(leaf, file) {
    const el = leaf.tabHeaderInnerIconEl;
    const fm = file ? ((this.app.metadataCache.getFileCache(file) || {}).frontmatter || {}) : {};
    const value = asString(fm.icon).trim();
    if (el) {
      if (!value) this.clearTabIcon(leaf);
      // Obsidian redraws its own icon on some header updates, which removes our .nk-tab-icon
      else if (el.dataset.nkIcon !== value || !el.querySelector(":scope > .nk-tab-icon")) {
        el.empty();
        el.addClass("nk-tab-has-icon");
        el.dataset.nkIcon = value;
        const span = el.createSpan({ cls: "nk-tab-icon" });
        if (!renderIconValue(span, value)) this.clearTabIcon(leaf);
      }
    }
    // phones have no tab bar: show it before the title in the view header instead
    if (!obsidian.Platform.isPhone || !leaf.view || !leaf.view.containerEl) return;
    const titleEl = leaf.view.containerEl.querySelector(".view-header-title");
    if (!titleEl || !titleEl.parentElement) return;
    let slot = titleEl.parentElement.querySelector(":scope > .nk-vh-icon");
    if (!value) { if (slot) slot.remove(); return; }
    if (!slot) {
      slot = createSpan({ cls: "nk-vh-icon" });
      titleEl.parentElement.insertBefore(slot, titleEl);
    }
    if (slot.dataset.nkIcon === value && slot.childNodes.length) return;
    slot.empty();
    slot.className = "nk-vh-icon";
    slot.style.color = "";
    slot.dataset.nkIcon = value;
    if (!renderIconValue(slot, value)) slot.remove();
  }

  refreshAll() {
    if (this.observer) this.observer.disconnect();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      this.renderTabIcon(leaf, this.leafFile(leaf));
      if (!view || !view.file || !view.containerEl) continue;
      this.renderInView(view);
      // the tab shows the display title too (Obsidian resets it on rename; this runs again after)
      const tab = leaf.tabHeaderInnerTitleEl;
      const want = displayTitle(view.file, this.app);
      if (tab && tab.textContent !== want) tab.setText(want);
      // watch only the header level (not the note text) so typing doesn't trigger work
      if (this.observer) {
        view.containerEl.querySelectorAll(".markdown-preview-sizer, .cm-sizer").forEach((h) => this.observer.observe(h, { childList: true }));
      }
    }
  }

  renderInView(view) {
    const file = view.file;
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    const value = asString(fm.icon);
    // one slot per mode container (editing + reading)
    const hosts = view.containerEl.querySelectorAll(".markdown-source-view .cm-sizer, .markdown-preview-view .markdown-preview-sizer");
    hosts.forEach((host) => {
      let wrap = host.querySelector(":scope > .nk-note-icon-wrap, :scope > .mod-header > .nk-note-icon-wrap");
      const title = host.querySelector(":scope > .inline-title, :scope > .mod-header > .inline-title");
      const anchorParent = title ? title.parentElement : host;
      if (!wrap) wrap = createDiv({ cls: "nk-note-icon-wrap" });
      // keep the icon directly above the title. Switching Reading -> Editing makes Obsidian take the
      // inline title out and put it (and the properties) back, which can leave the icon below them.
      const inPlace = title ? wrap.nextElementSibling === title : wrap.parentElement === host && !wrap.previousElementSibling;
      if (!inPlace) anchorParent.insertBefore(wrap, title || anchorParent.firstChild);
      this.renderTitle(view, host, title, fm);
      if (wrap.dataset.value === value && wrap.dataset.path === file.path && wrap.childElementCount) return;
      wrap.dataset.value = value;
      wrap.dataset.path = file.path;
      wrap.empty();
      if (value) {
        const big = wrap.createDiv({ cls: "nk-note-icon", attr: { "aria-label": "Change icon" } });
        renderIconValue(big, value);
        big.onclick = (ev) => { ev.preventDefault(); this.plugin.openIconPicker(file, "icon", big); };
      } else {
        const add = wrap.createDiv({ cls: "nk-note-icon-add" });
        setIconSafe(add.createSpan(), ["smile-plus", "smile"]);
        add.createSpan({ text: "Add icon" });
        add.onclick = (ev) => { ev.preventDefault(); this.plugin.openIconPicker(file, "icon", add); };
      }
    });
  }

  // Notes with a `title` property get a Notion-style title in place of Obsidian's inline title
  // (which shows, and renames, the file). Editing it changes the title; the file follows when it can.
  renderTitle(view, host, native, fm) {
    let el = host.querySelector(":scope > .nk-title-header, :scope > .mod-header > .nk-title-header");
    const on = native && Object.prototype.hasOwnProperty.call(fm, TITLE_KEY);
    if (!on) {
      if (el) el.remove();
      if (native) native.removeClass("nk-hidden-inline-title");
      return;
    }
    native.addClass("nk-hidden-inline-title");
    if (!el || el.previousElementSibling !== native) {
      if (el) el.remove();
      el = createDiv({ cls: "nk-title-header", attr: { contenteditable: "plaintext-only", spellcheck: "false", "data-placeholder": "Untitled" } });
      native.insertAdjacentElement("afterend", el);
      this.wireTitle(view, el);
    }
    if (el.dataset.editing === "1") {
      // the tab moved to another note mid-edit (e.g. a mouse's Back button, which doesn't take
      // focus first): save the edit to the note it was typed in, then show this note's title
      if (el.nkFile === view.file) return;
      el.blur();
    }
    const text = titleOf(fm) || (fm[TITLE_KEY] === "" || fm[TITLE_KEY] === null ? "" : view.file.basename);
    if (el.textContent !== text) el.textContent = text;
    if (this.plugin.focusTitlePath === view.file.path && host.closest(".markdown-source-view") && host.isShown()) {
      this.plugin.focusTitlePath = null;
      window.setTimeout(() => {
        el.focus();
        const sel = window.getSelection();
        if (sel) { const r = document.createRange(); r.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(r); }
      }, 0);
    }
  }

  wireTitle(view, el) {
    let original = "";
    // remember which note is being edited: the same title element stays when the tab navigates
    el.addEventListener("focus", () => { el.dataset.editing = "1"; original = el.textContent; el.nkFile = view.file; });
    el.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === "Escape") {
        ev.preventDefault();
        if (ev.key === "Escape") el.textContent = original;
        el.blur();
        if (view.editor && view.getMode && view.getMode() === "source") view.editor.focus();
      }
    });
    el.addEventListener("paste", (ev) => {
      // keep it one line of plain text
      ev.preventDefault();
      const text = ((ev.clipboardData && ev.clipboardData.getData("text/plain")) || "").replace(/\s+/g, " ");
      document.execCommand("insertText", false, text);
    });
    el.addEventListener("blur", async () => {
      delete el.dataset.editing;
      const file = el.nkFile;
      el.nkFile = null;
      const text = el.textContent.replace(/\s+/g, " ").trim();
      if (file && text !== original.replace(/\s+/g, " ").trim() && this.app.vault.getAbstractFileByPath(file.path) === file) await this.plugin.setDisplayTitle(file, text);
      this.refreshSoon();
    });
  }
}

// ---------- Notion titles for imported notes ----------

// Previews, then applies, the real Notion page titles to imported notes whose file names differ
// (numbered duplicates, "/" turned into "-", dropped date mentions). The titles come from
// notion-titles.json in the plugin folder: { "<notion page id>": "<title>" }.
class NotionTitlesModal extends obsidian.Modal {
  constructor(plugin, plan) {
    super(plugin.app);
    this.plugin = plugin;
    this.plan = plan;
    this.fixLinks = true;
  }
  onOpen() {
    const { contentEl, plan } = this;
    this.modalEl.addClass("nk-titles-modal");
    this.titleEl.setText("Use Notion page titles");
    contentEl.createEl("p", {
      text: `${plan.notes.length} imported notes have a file name that differs from their Notion title. ` +
        "Each gets a title property with the Notion title, which the board, links, tabs and note header show. File names don't change.",
    });
    const list = contentEl.createDiv({ cls: "nk-titles-list" });
    for (const n of plan.notes) {
      const row = list.createDiv({ cls: "nk-titles-row" });
      row.createSpan({ cls: "nk-titles-old", text: n.file.path.replace(/\.md$/, "") });
      row.createSpan({ cls: "nk-titles-arrow", text: "→" });
      row.createSpan({ cls: "nk-titles-new", text: n.title });
    }
    new obsidian.Setting(contentEl)
      .setName("Also update link labels")
      .setDesc(`Relabel ${plan.links} links in ${plan.sources} notes (e.g. Sub-task and Parent task) that show the old file name.`)
      .addToggle((t) => t.setValue(true).onChange((v) => { this.fixLinks = v; }));
    const row = contentEl.createDiv({ cls: "modal-button-container" });
    const ok = row.createEl("button", { cls: "mod-cta", text: `Apply to ${plan.notes.length} notes` });
    ok.onclick = async () => {
      ok.disabled = true;
      this.close();
      await this.plugin.applyNotionTitles(plan, this.fixLinks);
    };
    row.createEl("button", { text: "Cancel" }).onclick = () => this.close();
  }
  onClose() { this.contentEl.empty(); }
}

// ---------- Notion-style property options (select / multi-select) ----------

const OPTION_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"];
const COLOR_LABELS = {
  default: "Default", gray: "Gray", brown: "Brown", orange: "Orange", yellow: "Yellow",
  green: "Green", blue: "Blue", purple: "Purple", pink: "Pink", red: "Red",
};

function sameText(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase();
}

// Option lists, colors and icons for properties, shared by every note and board in the vault.
// Stored in data.json as settings.properties = { Tag: { type: "multi", options: [{ name, color }] } }
// and settings.propertyIcons = { Tag: "tag:gray" }.
// Like Notion, a database can have its own option list for a property (Notes Database's Status
// is Needs work / Future / Closed, RM Tasks' is Not started / In progress / ...). Those live in
// settings.databaseProperties = { "Notes Database": { Status: { type, options } } } and win over
// the shared list for notes in that database. A "scope" is a database name, or a note / .base
// file to work it out from (the note's base property, or its Templates/<database>/ folder).
class PropertySchemas {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
  }

  get all() {
    const s = this.plugin.settings;
    if (!s.properties || typeof s.properties !== "object") s.properties = {};
    return s.properties;
  }

  get scoped() {
    const s = this.plugin.settings;
    if (!s.databaseProperties || typeof s.databaseProperties !== "object") s.databaseProperties = {};
    return s.databaseProperties;
  }

  get icons() {
    const s = this.plugin.settings;
    if (!s.propertyIcons || typeof s.propertyIcons !== "object") s.propertyIcons = {};
    return s.propertyIcons;
  }

  // database name for a note, a .base file or a name
  scopeOf(x) {
    if (!x) return null;
    if (typeof x === "string") return x;
    if (!(x instanceof obsidian.TFile)) return null;
    if (x.extension === "base") return x.basename;
    const fm = (this.app.metadataCache.getFileCache(x) || {}).frontmatter;
    const link = fm && fm.base ? parseLink(asString(fm.base)).linkpath : "";
    if (link) return link.split("/").pop().replace(/\.base$/i, "");
    const root = obsidian.normalizePath(this.plugin.settings.templatesFolder || TEMPLATES_ROOT);
    const parts = x.path.split("/");
    if (parts.length >= 3 && parts.slice(0, -2).join("/") === root) return parts[parts.length - 2];
    return null;
  }

  ownKey(table, name) {
    if (!table || !name) return null;
    if (table[name]) return name;
    return Object.keys(table).find((k) => sameText(k, name)) || null;
  }

  // the database's own option lists, if it has any
  tableFor(scope) {
    const db = this.scopeOf(scope);
    if (!db) return null;
    const k = this.ownKey(this.scoped, db);
    return k ? this.scoped[k] : null;
  }

  // true when this database has its own option list for prop
  hasOwn(prop, scope) {
    return !!this.ownKey(this.tableFor(scope), prop);
  }

  // [table, key] that holds prop's options for this scope (the database's own list, else the shared one)
  locate(name, scope) {
    if (!name) return [this.all, null];
    const t = this.tableFor(scope);
    const own = this.ownKey(t, name);
    if (own) return [t, own];
    return [this.all, this.ownKey(this.all, name)];
  }

  keyOf(name, scope) {
    return this.locate(name, scope)[1];
  }

  find(name, scope) {
    const [t, k] = this.locate(name, scope);
    return k ? t[k] : null;
  }

  isManaged(name, scope) {
    const p = this.find(name, scope);
    return !!(p && (p.type === "select" || p.type === "multi"));
  }

  option(prop, value, scope) {
    const p = this.find(prop, scope);
    return p && Array.isArray(p.options) ? p.options.find((o) => sameText(o.name, value)) || null : null;
  }

  colorOf(prop, value, scope) {
    const o = prop ? this.option(prop, value, scope) : null;
    return o ? o.color || "default" : null;
  }

  // Give a database its own option list for prop, starting from the shared list (or the values its notes use).
  async separate(prop, scope) {
    const db = this.scopeOf(scope);
    if (!db || this.hasOwn(prop, db)) return;
    const dbKey = this.ownKey(this.scoped, db) || db;
    if (!this.scoped[dbKey]) this.scoped[dbKey] = {};
    const shared = this.find(prop, null);
    const used = new Set();
    for (const n of this.notesIn(prop, db)) for (const v of n.values) used.add(v.toLowerCase());
    let options;
    if (shared) {
      options = (shared.options || []).filter((o) => used.has(o.name.toLowerCase())).map((o) => ({ ...o }));
      for (const v of this.valuesInVault(prop, db)) if (!options.some((o) => sameText(o.name, v))) options.push({ name: v, color: "default" });
    } else {
      options = this.valuesInVault(prop, db).map((v, i) => ({ name: v, color: OPTION_COLORS[(i % 9) + 1] }));
    }
    this.scoped[dbKey][this.ownKey(this.all, prop) || prop] = { type: shared ? shared.type : "select", options };
    await this.save();
  }

  // Go back to the shared option list for prop in this database.
  async rejoin(prop, scope) {
    const t = this.tableFor(scope);
    const k = this.ownKey(t, prop);
    if (!k) return;
    delete t[k];
    const db = this.ownKey(this.scoped, this.scopeOf(scope));
    if (db && !Object.keys(this.scoped[db]).length) delete this.scoped[db];
    await this.save();
  }

  get visibility() {
    const s = this.plugin.settings;
    if (!s.propertyVisibility || typeof s.propertyVisibility !== "object") s.propertyVisibility = {};
    return s.propertyVisibility;
  }

  // "always" (default), "hide_if_empty" or "hide"
  visibilityOf(prop) {
    if (!prop) return "always";
    const k = Object.keys(this.visibility).find((n) => sameText(n, prop));
    // the title shows in the note header, so its property row is hidden unless chosen otherwise
    return (k && this.visibility[k]) || (sameText(prop, TITLE_KEY) ? "hide" : "always");
  }

  async setVisibility(prop, mode) {
    const k = Object.keys(this.visibility).find((n) => sameText(n, prop)) || prop;
    if (!mode || mode === "always") delete this.visibility[k];
    else this.visibility[k] = mode;
    await this.save();
  }

  iconOf(prop) {
    if (!prop) return "";
    const k = Object.keys(this.icons).find((n) => sameText(n, prop));
    return k ? this.icons[k] : "";
  }

  async setIcon(prop, value) {
    const k = Object.keys(this.icons).find((n) => sameText(n, prop)) || prop;
    if (value) this.icons[k] = value;
    else delete this.icons[k];
    await this.save();
  }

  // Turn a property into a select / multi-select, seeding options from values already in the vault.
  async manage(prop, type, scope) {
    const [t, k0] = this.locate(prop, scope);
    const k = k0 || prop;
    const existing = t[k];
    if (existing) existing.type = type;
    else {
      const options = [];
      for (const v of this.valuesInVault(prop)) options.push({ name: v, color: OPTION_COLORS[(options.length % 9) + 1] });
      t[k] = { type, options };
    }
    await this.save();
  }

  async unmanage(prop, scope) {
    if (this.hasOwn(prop, scope)) return this.rejoin(prop, scope);
    const k = this.keyOf(prop);
    if (k) delete this.all[k];
    await this.save();
  }

  addOption(prop, name, color, scope) {
    const p = this.find(prop, scope);
    if (!p) return null;
    if (!Array.isArray(p.options)) p.options = [];
    let o = p.options.find((x) => sameText(x.name, name));
    if (!o) {
      o = { name: String(name), color: color || OPTION_COLORS[1 + Math.floor(Math.random() * 9)] };
      p.options.push(o);
    }
    return o;
  }

  async save() {
    await this.plugin.saveData(this.plugin.settings);
    this.plugin.schemaChanged();
  }

  // frontmatter key on a note that matches `prop` (property names are case-insensitive in Obsidian)
  fmKey(fm, prop) {
    if (!fm) return null;
    if (prop in fm) return prop;
    return Object.keys(fm).find((k) => sameText(k, prop)) || null;
  }

  // Notes that use prop's option list for this scope: the database's own notes when it has its
  // own list, otherwise every note except those in databases with their own list.
  *notesWith(prop, scope) {
    const own = this.hasOwn(prop, scope) ? this.scopeOf(scope) : null;
    for (const file of this.app.vault.getMarkdownFiles()) {
      const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
      const k = this.fmKey(fm, prop);
      if (!k) continue;
      if (own ? !sameText(this.scopeOf(file) || "", own) : this.hasOwn(prop, file)) continue;
      yield { file, key: k, values: asList(fm[k]).map(asString).filter(Boolean) };
    }
  }

  // notes in one database that have prop
  *notesIn(prop, db) {
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!sameText(this.scopeOf(file) || "", db)) continue;
      const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
      const k = this.fmKey(fm, prop);
      if (k) yield { file, key: k, values: asList(fm[k]).map(asString).filter(Boolean) };
    }
  }

  valuesInVault(prop, db) {
    const seen = new Map();
    for (const n of db ? this.notesIn(prop, db) : this.notesWith(prop)) for (const v of n.values) if (!seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }

  usage(prop, name, scope) {
    let n = 0;
    for (const x of this.notesWith(prop, scope)) if (x.values.some((v) => sameText(v, name))) n++;
    return n;
  }

  // Rename (newName) or remove (newName === null) a value on every note that has it.
  async rewriteValue(prop, oldName, newName, scope) {
    const targets = [...this.notesWith(prop, scope)].filter((x) => x.values.some((v) => sameText(v, oldName)));
    for (const t of targets) {
      await this.app.fileManager.processFrontMatter(t.file, (fm) => {
        const k = this.fmKey(fm, prop);
        if (!k) return;
        const cur = fm[k];
        if (Array.isArray(cur)) {
          const out = [];
          for (const v of cur) {
            if (sameText(asString(v), oldName)) {
              if (newName !== null && !out.some((x) => sameText(x, newName))) out.push(newName);
            } else out.push(v);
          }
          fm[k] = out;
        } else if (sameText(asString(cur), oldName)) {
          fm[k] = newName === null ? "" : newName;
        }
      });
    }
    return targets.length;
  }

  async renameOption(prop, oldName, newName, scope) {
    newName = String(newName).trim();
    const o = this.option(prop, oldName, scope);
    if (!o || !newName || newName === o.name) return 0;
    const dup = this.option(prop, newName, scope);
    const p = this.find(prop, scope);
    if (dup && dup !== o) p.options = p.options.filter((x) => x !== o); // merging into an existing option
    else o.name = newName;
    await this.save();
    return this.rewriteValue(prop, oldName, dup && dup !== o ? dup.name : newName, scope);
  }

  async deleteOption(prop, name, scope) {
    const p = this.find(prop, scope);
    if (!p) return 0;
    p.options = (p.options || []).filter((o) => !sameText(o.name, name));
    await this.save();
    return this.rewriteValue(prop, name, null, scope);
  }
}

class ConfirmModal extends obsidian.Modal {
  constructor(app, title, body, cta, onConfirm) {
    super(app);
    this.titleText = title;
    this.bodyText = body;
    this.cta = cta;
    this.onConfirm = onConfirm;
  }
  onOpen() {
    this.titleEl.setText(this.titleText);
    this.contentEl.createEl("p", { text: this.bodyText });
    const row = this.contentEl.createDiv({ cls: "modal-button-container" });
    const ok = row.createEl("button", { cls: "mod-warning", text: this.cta });
    ok.onclick = () => { this.close(); this.onConfirm(); };
    const cancel = row.createEl("button", { text: "Cancel" });
    cancel.onclick = () => this.close();
  }
  onClose() { this.contentEl.empty(); }
}

function renderOptionPill(parent, name, color, extraCls) {
  const pill = parent.createSpan({ cls: "nk-pill" + (extraCls ? " " + extraCls : ""), text: name });
  pill.style.setProperty("--nk-rgb", rgbFor(color || "default"));
  return pill;
}

// The dropdown you get when clicking a select / multi-select property, like Notion's.
class OptionsPopover {
  constructor(plugin, file, prop, anchorEl) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.schemas = plugin.schemas;
    this.file = file;
    this.prop = prop;
    this.anchorEl = anchorEl;
    this.query = "";
    this.active = 0;
    this.menu = null;
  }

  get schema() { return this.schemas.find(this.prop, this.file) || { type: "multi", options: [] }; }
  get multi() { return this.schema.type === "multi"; }

  readValues() {
    const fm = (this.app.metadataCache.getFileCache(this.file) || {}).frontmatter || {};
    const k = this.schemas.fmKey(fm, this.prop);
    return k ? asList(fm[k]).map(asString).filter(Boolean) : [];
  }

  async writeValues(values) {
    await this.app.fileManager.processFrontMatter(this.file, (fm) => {
      const k = this.schemas.fmKey(fm, this.prop) || this.prop;
      const wasList = Array.isArray(fm[k]);
      if (this.multi) fm[k] = values;
      else if (!values.length) fm[k] = wasList ? [] : "";
      else fm[k] = wasList ? [values[0]] : values[0];
    });
    this.values = values;
    this.render();
  }

  open() {
    this.values = this.readValues();
    const el = (this.el = document.body.createDiv({ cls: "nk-options" }));
    this.top = el.createDiv({ cls: "nk-options-top" });
    this.hint = el.createDiv({ cls: "nk-options-hint" });
    this.list = el.createDiv({ cls: "nk-options-list" });

    this.onDocDown = (ev) => {
      if (el.contains(ev.target) || (this.menu && this.menu.contains(ev.target)) || ev.target.closest(".modal-container, .menu")) return;
      this.close();
    };
    this.onKey = (ev) => this.handleKey(ev);
    window.setTimeout(() => {
      document.addEventListener("mousedown", this.onDocDown, true);
      document.addEventListener("keydown", this.onKey, true);
    }, 0);
    this.render();
    this.position();
    this.input.focus();
  }

  position() {
    const el = this.el;
    const pad = 8, w = 300;
    const h = Math.min(el.offsetHeight || 360, 420);
    const r = this.anchorEl && this.anchorEl.isConnected ? this.anchorEl.getBoundingClientRect() : null;
    let x = r ? r.left : (window.innerWidth - w) / 2;
    let y = r ? r.top : window.innerHeight / 3;
    x = Math.max(pad, Math.min(x, window.innerWidth - w - pad));
    if (y + h > window.innerHeight - pad) y = Math.max(pad, window.innerHeight - h - pad);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  close() {
    this.closeMenu();
    document.removeEventListener("mousedown", this.onDocDown, true);
    document.removeEventListener("keydown", this.onKey, true);
    if (this.el) this.el.remove();
    this.el = null;
    if (this.plugin.activeOptions === this) this.plugin.activeOptions = null;
    if (this.plugin.propertyPanel) this.plugin.propertyPanel.refreshSoon();
  }

  // rows the keyboard can move through: matching options, then "Create …"
  rows() {
    const q = this.query.trim();
    const opts = (this.schema.options || []).filter((o) => !q || o.name.toLowerCase().includes(q.toLowerCase()));
    const rows = opts.map((o) => ({ kind: "option", option: o }));
    if (q && !(this.schema.options || []).some((o) => sameText(o.name, q))) rows.push({ kind: "create", name: q });
    return rows;
  }

  render() {
    if (!this.el) return;
    const colorOf = (v) => this.schemas.colorOf(this.prop, v, this.file) || "default";

    // selected values + search box
    const hadFocus = this.input && document.activeElement === this.input;
    this.top.empty();
    for (const v of this.values) {
      const pill = renderOptionPill(this.top, v, colorOf(v), "is-removable");
      const x = pill.createSpan({ cls: "nk-pill-x", attr: { "aria-label": "Remove" } });
      setIconSafe(x, ["x"]);
      x.onclick = (ev) => { ev.stopPropagation(); this.writeValues(this.values.filter((y) => y !== v)); };
    }
    this.input = this.top.createEl("input", {
      cls: "nk-options-input",
      attr: { type: "text", placeholder: this.values.length ? "" : "Search for an option…", spellcheck: "false" },
    });
    this.input.value = this.query;
    this.input.oninput = () => { this.query = this.input.value; this.active = 0; this.renderList(); };
    this.top.onclick = () => this.input.focus();
    if (hadFocus) this.input.focus();

    this.hint.setText(this.multi ? "Select options or create one" : "Select an option or create one");
    this.renderList();
  }

  renderList() {
    this.list.empty();
    const rows = this.rows();
    if (this.active >= rows.length) this.active = Math.max(0, rows.length - 1);
    rows.forEach((row, i) => {
      const r = this.list.createDiv({ cls: "nk-options-row" + (i === this.active ? " is-active" : "") });
      r.onmouseenter = () => { this.active = i; this.list.querySelectorAll(".nk-options-row").forEach((e, j) => e.toggleClass("is-active", j === i)); };
      r.onclick = () => this.choose(row);
      if (row.kind === "create") {
        r.createSpan({ cls: "nk-options-create", text: "Create" });
        renderOptionPill(r, row.name, "default");
        return;
      }
      const o = row.option;
      const handle = r.createSpan({ cls: "nk-options-handle", attr: { draggable: "true", "aria-label": "Drag to reorder" } });
      setIconSafe(handle, ["grip-vertical"]);
      renderOptionPill(r, o.name, o.color);
      if (this.values.some((v) => sameText(v, o.name))) {
        const chk = r.createSpan({ cls: "nk-options-check" });
        setIconSafe(chk, ["check"]);
      }
      r.createSpan({ cls: "nk-options-spacer" });
      const more = r.createSpan({ cls: "nk-options-more", attr: { "aria-label": "Edit option" } });
      setIconSafe(more, ["more-horizontal", "ellipsis"]);
      more.onclick = (ev) => { ev.stopPropagation(); this.openMenu(o, more); };

      // drag to reorder (only meaningful when the list isn't filtered)
      handle.addEventListener("dragstart", (ev) => { this.dragName = o.name; ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", o.name); r.addClass("is-dragging"); });
      handle.addEventListener("dragend", () => { this.dragName = null; r.removeClass("is-dragging"); });
      r.addEventListener("dragover", (ev) => { if (this.dragName) { ev.preventDefault(); r.addClass("is-drop-target"); } });
      r.addEventListener("dragleave", () => r.removeClass("is-drop-target"));
      r.addEventListener("drop", async (ev) => {
        ev.preventDefault();
        r.removeClass("is-drop-target");
        const from = this.dragName;
        this.dragName = null;
        if (!from || sameText(from, o.name)) return;
        const opts = this.schema.options;
        const fi = opts.findIndex((x) => sameText(x.name, from));
        if (fi < 0) return;
        const [moved] = opts.splice(fi, 1);
        const ti = opts.findIndex((x) => sameText(x.name, o.name));
        const rect = r.getBoundingClientRect();
        opts.splice(ev.clientY > rect.top + rect.height / 2 ? ti + 1 : ti, 0, moved);
        await this.schemas.save();
        this.renderList();
      });
    });
    if (!rows.length) this.list.createDiv({ cls: "nk-options-empty", text: "No options yet. Type to create one." });
  }

  async choose(row) {
    let name;
    if (row.kind === "create") {
      const o = this.schemas.addOption(this.prop, row.name.trim(), undefined, this.file);
      await this.schemas.save();
      name = o.name;
    } else name = row.option.name;
    this.query = "";
    if (this.input) this.input.value = "";
    const has = this.values.some((v) => sameText(v, name));
    if (this.multi) await this.writeValues(has ? this.values.filter((v) => !sameText(v, name)) : [...this.values, name]);
    else {
      await this.writeValues(has ? [] : [name]);
      this.close();
    }
  }

  handleKey(ev) {
    if (!this.el) return;
    if (this.menu) {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); this.closeMenu(); }
      return;
    }
    if (document.activeElement !== this.input && ev.key !== "Escape") return;
    const rows = this.rows();
    if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); this.close(); }
    else if (ev.key === "ArrowDown") { ev.preventDefault(); this.active = Math.min(rows.length - 1, this.active + 1); this.renderList(); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); this.active = Math.max(0, this.active - 1); this.renderList(); }
    else if (ev.key === "Enter") { ev.preventDefault(); if (rows[this.active]) this.choose(rows[this.active]); }
    else if (ev.key === "Backspace" && !this.input.value && this.values.length) {
      ev.preventDefault();
      this.writeValues(this.values.slice(0, -1));
    }
  }

  // "…" menu on an option: rename, delete, color
  openMenu(option, anchor) {
    this.closeMenu();
    const m = (this.menu = document.body.createDiv({ cls: "nk-options-menu" }));
    const input = m.createEl("input", { cls: "nk-options-rename", attr: { type: "text", spellcheck: "false" } });
    input.value = option.name;
    const commitRename = async () => {
      const next = input.value.trim();
      if (!next || next === option.name) return;
      const old = option.name;
      const n = await this.schemas.renameOption(this.prop, old, next, this.file);
      this.values = this.values.map((v) => (sameText(v, old) ? next : v));
      if (n) new obsidian.Notice(`Renamed "${old}" to "${next}" on ${n} note${n === 1 ? "" : "s"}.`);
      this.render();
    };
    input.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); commitRename().then(() => this.closeMenu()); } };
    input.onblur = () => commitRename();

    const del = m.createDiv({ cls: "nk-options-menu-item" });
    setIconSafe(del.createSpan({ cls: "nk-options-menu-icon" }), ["trash-2", "trash"]);
    del.createSpan({ text: "Delete" });
    del.onclick = () => {
      const n = this.schemas.usage(this.prop, option.name, this.file);
      this.closeMenu();
      const run = async () => {
        const changed = await this.schemas.deleteOption(this.prop, option.name, this.file);
        this.values = this.values.filter((v) => !sameText(v, option.name));
        if (changed) new obsidian.Notice(`Removed "${option.name}" from ${changed} note${changed === 1 ? "" : "s"}.`);
        this.render();
      };
      if (!n) run();
      else new ConfirmModal(this.app, `Delete "${option.name}"?`, `This option will be removed from ${n} note${n === 1 ? "" : "s"}.`, "Delete", run).open();
    };

    m.createDiv({ cls: "nk-options-menu-heading", text: "Colors" });
    for (const c of OPTION_COLORS) {
      const row = m.createDiv({ cls: "nk-options-menu-item" });
      const sw = row.createSpan({ cls: "nk-options-swatch" });
      sw.style.setProperty("--nk-rgb", rgbFor(c));
      row.createSpan({ text: COLOR_LABELS[c] });
      if ((option.color || "default") === c) setIconSafe(row.createSpan({ cls: "nk-options-menu-check" }), ["check"]);
      row.onclick = async () => {
        option.color = c;
        await this.schemas.save();
        this.closeMenu();
        this.render();
      };
    }

    const r = anchor.getBoundingClientRect();
    const w = 220, pad = 8;
    let x = r.right + 6, y = r.top - 8;
    if (x + w > window.innerWidth - pad) x = Math.max(pad, r.left - w - 6);
    m.style.left = `${x}px`;
    m.style.top = `${y}px`;
    const h = m.offsetHeight;
    if (y + h > window.innerHeight - pad) m.style.top = `${Math.max(pad, window.innerHeight - h - pad)}px`;
    input.focus();
    input.select();
  }

  closeMenu() {
    if (this.menu) this.menu.remove();
    this.menu = null;
  }
}

// Decorates Obsidian's Properties panel: colored pills + Notion dropdown for select properties,
// and custom icons for any property.
class PropertyPanel {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.schemas = plugin.schemas;
    this.refreshSoon = obsidian.debounce(() => this.refreshAll(), 40, true);
    this.expanded = new Set(); // notes whose hidden properties are currently shown
  }

  load() {
    const p = this.plugin;
    p.registerEvent(this.app.workspace.on("layout-change", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("file-open", () => this.refreshSoon()));
    // a property being edited stays visible until you click away from it
    p.registerDomEvent(document, "focusout", () => window.setTimeout(() => this.refreshSoon(), 0));
    p.registerEvent(this.app.workspace.on("active-leaf-change", () => this.refreshSoon()));
    p.registerEvent(this.app.metadataCache.on("changed", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("nk:schema-changed", () => this.refreshSoon()));
    // The properties list re-renders when you edit it; re-apply then.
    this.observer = new MutationObserver(() => this.refreshSoon());
    // Right-click a property's icon to give it a custom icon.
    p.registerDomEvent(document, "contextmenu", (ev) => {
      const iconEl = ev.target.closest && ev.target.closest(".metadata-property-icon");
      if (!iconEl) return;
      const propEl = iconEl.closest(".metadata-property[data-property-key]");
      if (!propEl) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.propertyMenu(propEl.dataset.propertyKey, iconEl, ev, this.fileOfEl(propEl));
    }, true);
    this.app.workspace.onLayoutReady(() => this.refreshAll());
  }

  unload() {
    if (this.observer) this.observer.disconnect();
    document.querySelectorAll(".nk-select-value, .nk-prop-icon, .nk-hidden-toggle").forEach((e) => e.remove());
    document.querySelectorAll(".nk-prop-hidden").forEach((e) => e.removeClass("nk-prop-hidden"));
    document.querySelectorAll(".nk-show-hidden").forEach((e) => e.removeClass("nk-show-hidden"));
    document.querySelectorAll(".nk-managed, .nk-has-icon").forEach((e) => e.removeClass("nk-managed", "nk-has-icon"));
  }

  // the note whose properties panel holds el
  fileOfEl(el) {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const v = leaf.view;
      if (v && v.file && v.containerEl && v.containerEl.contains(el)) return v.file;
    }
    return null;
  }

  propertyMenu(prop, iconEl, ev, file) {
    const menu = new obsidian.Menu();
    menu.addItem((i) => i.setTitle("Change icon").setIcon("smile-plus").onClick(() => this.pickIcon(prop, iconEl)));
    if (this.schemas.iconOf(prop)) menu.addItem((i) => i.setTitle("Remove icon").setIcon("x").onClick(() => this.schemas.setIcon(prop, null)));
    menu.addSeparator();
    const vis = this.schemas.visibilityOf(prop);
    for (const [mode, title, icon] of [["always", "Always show", "eye"], ["hide_if_empty", "Hide when empty", "eye-off"], ["hide", "Always hide", "eye-off"]]) {
      menu.addItem((i) => i.setTitle(title).setIcon(icon).setChecked(vis === mode).onClick(() => this.schemas.setVisibility(prop, mode)));
    }
    menu.addSeparator();
    const cur = this.schemas.find(prop, file);
    const kind = cur ? cur.type : "";
    menu.addItem((i) => i.setTitle("Notion-style select").setChecked(kind === "select").onClick(() => this.schemas.manage(prop, "select", file)));
    menu.addItem((i) => i.setTitle("Notion-style multi-select").setChecked(kind === "multi").onClick(() => this.schemas.manage(prop, "multi", file)));
    const db = this.schemas.scopeOf(file);
    if (cur && db) {
      const own = this.schemas.hasOwn(prop, db);
      menu.addItem((i) => i.setTitle(`Separate options for ${db}`).setIcon("split").setChecked(own).onClick(() => (own ? this.schemas.rejoin(prop, db) : this.schemas.separate(prop, db))));
    }
    if (cur) menu.addItem((i) => i.setTitle("Plain Obsidian property").setChecked(false).onClick(() => this.schemas.unmanage(prop, file)));
    menu.showAtMouseEvent(ev);
  }

  pickIcon(prop, anchorEl) {
    this.plugin.openIconPicker({
      current: this.schemas.iconOf(prop),
      write: (value) => this.schemas.setIcon(prop, value),
    }, "icon", anchorEl);
  }

  refreshAll() {
    if (this.observer) this.observer.disconnect();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!view || !view.file || !view.containerEl) continue;
      view.containerEl.querySelectorAll(".metadata-container").forEach((box) => {
        box.querySelectorAll(".metadata-property[data-property-key]").forEach((el) => this.decorate(el, view.file));
        this.renderHiddenToggle(box, view.file);
      });
      if (this.observer) view.containerEl.querySelectorAll(".metadata-properties").forEach((h) => this.observer.observe(h, { childList: true, subtree: true }));
    }
  }

  isEmpty(v) {
    if (v === undefined || v === null) return true;
    if (Array.isArray(v)) return v.every((x) => this.isEmpty(x));
    return typeof v === "string" && v.trim() === "";
  }

  renderHiddenToggle(box, file) {
    const hidden = box.querySelectorAll(".metadata-property.nk-prop-hidden").length;
    const open = this.expanded.has(file.path);
    box.toggleClass("nk-show-hidden", open);
    const list = box.querySelector(".metadata-properties");
    let t = box.querySelector(".nk-hidden-toggle");
    if (!hidden || !list) { if (t) t.remove(); return; }
    const label = open ? `Hide ${hidden} propert${hidden === 1 ? "y" : "ies"}` : `${hidden} more propert${hidden === 1 ? "y" : "ies"}`;
    if (t && t.dataset.label === label && t.previousElementSibling === list) return;
    if (t) t.remove();
    t = createDiv({ cls: "nk-hidden-toggle" });
    list.insertAdjacentElement("afterend", t);
    t.dataset.label = label;
    setIconSafe(t.createSpan({ cls: "nk-hidden-toggle-icon" }), [open ? "chevron-up" : "chevron-down"]);
    t.createSpan({ text: label });
    t.onclick = (ev) => {
      ev.preventDefault();
      if (this.expanded.has(file.path)) this.expanded.delete(file.path);
      else this.expanded.add(file.path);
      this.refreshAll();
    };
  }

  decorate(propEl, file) {
    const prop = propEl.dataset.propertyKey;
    if (!prop) return;

    // visibility (Notion's "Always show" / "Hide when empty" / "Always hide")
    const mode = this.schemas.visibilityOf(prop);
    let hide = false;
    if (mode === "hide") hide = true;
    else if (mode === "hide_if_empty") {
      const fm0 = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
      const k0 = this.schemas.fmKey(fm0, prop);
      hide = this.isEmpty(k0 ? fm0[k0] : undefined);
    }
    if (hide && (propEl.contains(document.activeElement) || (this.plugin.activeOptions && this.plugin.activeOptions.prop === prop))) hide = false;
    if (propEl.hasClass("nk-prop-hidden") !== hide) propEl.toggleClass("nk-prop-hidden", hide);

    // icon
    const iconBox = propEl.querySelector(".metadata-property-icon");
    const iconVal = this.schemas.iconOf(prop);
    if (iconBox) {
      let mine = iconBox.querySelector(":scope > .nk-prop-icon");
      if (iconVal) {
        if (!mine || mine.dataset.value !== iconVal) {
          if (mine) mine.remove();
          mine = iconBox.createSpan({ cls: "nk-prop-icon" });
          mine.dataset.value = iconVal;
          renderIconValue(mine, iconVal);
        }
        if (!iconBox.hasClass("nk-has-icon")) iconBox.addClass("nk-has-icon");
      } else {
        if (mine) mine.remove();
        if (iconBox.hasClass("nk-has-icon")) iconBox.removeClass("nk-has-icon");
      }
    }

    // select / multi-select values
    const valueEl = propEl.querySelector(".metadata-property-value");
    if (!valueEl) return;
    let box = valueEl.querySelector(":scope > .nk-select-value");
    if (!this.schemas.isManaged(prop, file)) {
      if (box) box.remove();
      if (propEl.hasClass("nk-managed")) propEl.removeClass("nk-managed");
      return;
    }
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    const k = this.schemas.fmKey(fm, prop);
    const values = k ? asList(fm[k]).map(asString).filter(Boolean) : [];
    const sig = JSON.stringify([file.path, values, values.map((v) => this.schemas.colorOf(prop, v, file))]);
    if (!propEl.hasClass("nk-managed")) propEl.addClass("nk-managed");
    if (box && box.dataset.sig === sig) return;
    if (!box) {
      box = valueEl.createDiv({ cls: "nk-select-value" });
      box.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const f = this.app.vault.getFileByPath(box.dataset.path);
        if (f) this.plugin.openOptions(f, box.dataset.prop, box);
      };
    }
    box.dataset.sig = sig;
    box.dataset.path = file.path;
    box.dataset.prop = prop;
    box.empty();
    for (const v of values) renderOptionPill(box, v, this.schemas.colorOf(prop, v, file) || "default");
    if (!values.length) box.createSpan({ cls: "nk-select-empty", text: "Empty" });
  }
}

// ---------- Notion-style view tabs above every base ----------

const VIEW_TYPE_ICONS = { table: "table", cards: "layout-grid", list: "list", kanban: "square-kanban", "notion-kanban": "square-kanban", "notion-table": "table", map: "map" };

class ViewTabsBar {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.refreshSoon = obsidian.debounce(() => this.refreshAll(), 60, true);
    this.viewsCache = new Map(); // base path -> { mtime, views }
  }

  load() {
    const p = this.plugin;
    p.registerEvent(this.app.workspace.on("layout-change", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("active-leaf-change", () => this.refreshSoon()));
    p.registerEvent(this.app.vault.on("modify", (f) => { if (f.extension === "base") { this.viewsCache.delete(f.path); this.refreshSoon(); } }));
    p.registerEvent(this.app.vault.on("rename", () => this.refreshSoon()));
    // Bases redraws its content when the view changes; re-attach / re-highlight then
    this.observer = new MutationObserver(() => this.refreshSoon());
    this.app.workspace.onLayoutReady(() => this.refreshAll());
  }

  unload() {
    if (this.observer) this.observer.disconnect();
    document.querySelectorAll(".nk-view-tabs").forEach((e) => e.remove());
    for (const leaf of this.app.workspace.getLeavesOfType("bases")) {
      const t = leaf.tabHeaderInnerTitleEl;
      if (t && leaf.view && leaf.view.file) t.setText(leaf.view.file.basename);
    }
  }

  settings() {
    const s = this.plugin.settings;
    if (!s.viewTabs) s.viewTabs = {};
    return s.viewTabs;
  }

  key(path, name) { return `${path}::${name}`; }

  async getViews(file) {
    const c = this.viewsCache.get(file.path);
    if (c && c.mtime === file.stat.mtime) return c.views;
    let views = [];
    try {
      const data = obsidian.parseYaml(await this.app.vault.cachedRead(file)) || {};
      views = (Array.isArray(data.views) ? data.views : []).filter((v) => v && v.name).map((v) => ({ name: String(v.name), type: String(v.type || "") }));
    } catch (e) { views = []; }
    this.viewsCache.set(file.path, { mtime: file.stat.mtime, views });
    return views;
  }

  async refreshAll() {
    if (this.observer) this.observer.disconnect();
    for (const leaf of this.app.workspace.getLeavesOfType("bases")) {
      try { await this.renderInLeaf(leaf); } catch (e) { console.error("[notion-style-kanban] tabs", e); }
    }
  }

  async renderInLeaf(leaf) {
    const view = leaf.view;
    const content = view && view.containerEl && view.containerEl.querySelector(":scope > .view-content");
    const file = view && view.file;
    if (!content || !file) return;
    const views = await this.getViews(file);
    let state = {};
    try { state = (leaf.getViewState() || {}).state || {}; } catch (e) {}
    const current = state.viewName || (views[0] && views[0].name) || "";
    // tab title like Notion: "Base name | View name"
    const tabTitle = leaf.tabHeaderInnerTitleEl;
    const wantTitle = current ? `${file.basename} | ${current}` : file.basename;
    if (tabTitle && tabTitle.textContent !== wantTitle) tabTitle.setText(wantTitle);
    if (leaf.tabHeaderEl) leaf.tabHeaderEl.setAttr("aria-label", wantTitle);
    const conf = this.settings();
    const hidden = new Set((conf[file.path] && conf[file.path].hidden) || []);
    const db = this.plugin.templates ? this.plugin.templates.dbForBase(file) : null;
    const tpls = db ? this.plugin.templates.templates(db).map((t) => [t.name, t.isDefault, !!t.repeat]) : [];
    const sig = JSON.stringify([file.path, current, views, [...hidden], views.map((v) => conf[this.key(file.path, v.name)] || ""), tpls]);

    let bar = content.querySelector(":scope > .nk-view-tabs");
    if (!bar || content.firstElementChild !== bar) {
      if (bar) bar.remove();
      bar = createDiv({ cls: "nk-view-tabs" });
      content.prepend(bar);
      bar.dataset.sig = "";
    }
    if (this.observer) this.observer.observe(content, { childList: true });
    if (bar.dataset.sig === sig) return;
    bar.dataset.sig = sig;
    bar.empty();
    // the tab bar shows with two or more views; the New button always shows
    if (views.length < 2) bar.addClass("nk-view-tabs-only-new"); else bar.removeClass("nk-view-tabs-only-new");
    bar.show();
    this.renderNewButton(bar, db);

    const shown = views.length < 2 ? [] : views.filter((v) => !hidden.has(v.name) || v.name === current);
    for (const v of shown) {
      const tab = bar.createDiv({ cls: "nk-view-tab" + (v.name === current ? " is-active" : "") });
      const ic = tab.createSpan({ cls: "nk-view-tab-icon" });
      const iconVal = conf[this.key(file.path, v.name)];
      if (!(iconVal && renderIconValue(ic, iconVal))) setIconSafe(ic, [VIEW_TYPE_ICONS[v.type] || "layout-list"]);
      tab.createSpan({ cls: "nk-view-tab-name", text: v.name });
      tab.onclick = () => { if (v.name !== current) this.switchTo(leaf, file, v.name); };
      tab.oncontextmenu = (ev) => {
        ev.preventDefault();
        const menu = new obsidian.Menu();
        menu.addItem((i) => i.setTitle("Change icon").setIcon("smile-plus").onClick(() => this.pickIcon(file, v.name, ic)));
        if (v.name !== current)
          menu.addItem((i) => i.setTitle("Hide from tab bar").setIcon("eye-off").onClick(() => this.setHidden(file, v.name, true)));
        menu.showAtMouseEvent(ev);
      };
    }
    const hiddenViews = views.length < 2 ? [] : views.filter((v) => hidden.has(v.name) && v.name !== current);
    if (hiddenViews.length) {
      const more = bar.createDiv({ cls: "nk-view-tab nk-view-tab-more", text: `${hiddenViews.length} more…` });
      more.onclick = (ev) => {
        const menu = new obsidian.Menu();
        for (const v of hiddenViews) {
          menu.addItem((i) => i.setTitle(v.name).setIcon(VIEW_TYPE_ICONS[v.type] || "layout-list").onClick(() => this.switchTo(leaf, file, v.name)));
        }
        menu.addSeparator();
        for (const v of hiddenViews) {
          menu.addItem((i) => i.setTitle(`Show "${v.name}" tab`).setIcon("eye").onClick(() => this.setHidden(file, v.name, false)));
        }
        menu.showAtMouseEvent(ev);
      };
    }
  }

  // Notion's split "New ▾" button: New uses the default template, the arrow lists them all
  renderNewButton(bar, db) {
    if (!db) return;
    const lib = this.plugin.templates;
    const wrap = bar.createDiv({ cls: "nk-new-button" });
    const main = wrap.createEl("button", { cls: "nk-new-main mod-cta", text: "New" });
    const def = lib.defaultTemplate(db);
    main.setAttr("aria-label", def ? `New from "${def.name}"` : "New empty page");
    main.onclick = () => lib.guard(() => lib.newDefault(db));
    const arrow = wrap.createEl("button", { cls: "nk-new-arrow mod-cta", attr: { "aria-label": "Choose a template" } });
    setIconSafe(arrow, ["chevron-down"]);
    arrow.onclick = (ev) => { ev.preventDefault(); lib.showNewMenu(db, wrap); };
    wrap.oncontextmenu = (ev) => { ev.preventDefault(); lib.showNewMenu(db, ev); };
  }

  async switchTo(leaf, file, name) {
    const vs = leaf.getViewState();
    vs.state = Object.assign({}, vs.state || {}, { file: file.path, viewName: name });
    await leaf.setViewState(vs);
    this.refreshSoon();
  }

  async setHidden(file, name, hide) {
    const conf = this.settings();
    const entry = conf[file.path] || (conf[file.path] = { hidden: [] });
    entry.hidden = entry.hidden.filter((n) => n !== name);
    if (hide) entry.hidden.push(name);
    await this.plugin.saveData(this.plugin.settings);
    this.refreshAll();
  }

  pickIcon(file, name, anchorEl) {
    const conf = this.settings();
    const k = this.key(file.path, name);
    this.plugin.openIconPicker({
      current: conf[k] || "",
      write: async (value) => {
        if (value) conf[k] = value; else delete conf[k];
        await this.plugin.saveData(this.plugin.settings);
        this.refreshAll();
      },
    }, "icon", anchorEl);
  }
}

// ---------- Notion-style buttons in notes ----------
//
// A ```notion-button``` code block draws a button. Its body is YAML:
//   label: Add subtask
//   icon: plus
//   confirm: Are you sure?            (optional)
//   steps:                            (or a single top-level `action:`)
//     - action: add-subtask
//       name: Subtask
// "Insert button" (command, or right-click in the editor) picks a ready-made
// button or builds a new one step by step; the gear on a button edits it.
// See docs/notion-buttons.md.

const BUTTON_DEFAULTS = {
  parentProperty: "Parent task",
  subtaskProperty: "Sub-task",
  completedProperty: "Completed Tasks",
  statusProperty: "Status",
};
const BUTTON_KEYS = Object.keys(BUTTON_DEFAULTS);
const DEFAULT_SUBTASK_TEMPLATE = "Templates/RM Tasks/RM Sub-task.md";
const TEMPLATE_SKIP_KEYS = new Set(["base", "notion-id", "position", "manual_order", "Last edited time"]);
// template settings (template-default, template-repeat, …) stay on the template
const skipTemplateKey = (k) => TEMPLATE_SKIP_KEYS.has(k) || /^template-/i.test(k);

const STEP_TYPES = [
  { id: "add-subtask", name: "Add sub-task", icon: "list-plus", desc: "Create a note with Parent task = this page" },
  { id: "add-task", name: "Add task", icon: "file-plus", desc: "Create a note from a template, not linked to this page" },
  { id: "complete-subtask", name: "Move to Completed Tasks", icon: "check-square", desc: "On a sub-task: move it to the parent's Completed Tasks and set its status" },
  { id: "unparent-all", name: "Un-parent all sub-tasks", icon: "unlink", desc: "Clear this page's Sub-task list and each child's Parent task" },
  { id: "adopt-matching", name: "Make matching tasks sub-tasks", icon: "filter", desc: "Find tasks that match filters and set their Parent task to this page" },
  { id: "edit-matching", name: "Edit pages that match", icon: "list-filter", desc: "Change properties on the pages of a database that match filters" },
  { id: "edit-properties", name: "Edit this page's properties", icon: "pencil", desc: "Set, add to or remove from this page's properties" },
  { id: "rename", name: "Rename this page", icon: "text-cursor-input", desc: "Give this page a new name, with optional dates" },
  { id: "insert", name: "Insert text", icon: "text", desc: "Insert lines above or below the button" },
];
const STEP_TYPE = Object.fromEntries(STEP_TYPES.map((t) => [t.id, t]));

const FILTER_OPS = [
  ["contains", "contains"],
  ["not-contains", "does not contain"],
  ["is", "is"],
  ["is-not", "is not"],
  ["is-any", "is any of (comma separated)"],
  ["starts-with", "starts with"],
  ["not-starts-with", "does not start with"],
  ["is-empty", "is empty"],
  ["not-empty", "is not empty"],
];

const RP = "Templates/RM Tasks/RP - ";
const tagButtons = (tag, icon) => [
  { label: `Add "${tag}" tag`, icon: icon || "tag", steps: [{ action: "edit-properties", changes: [{ property: "Tag", mode: "add", value: tag }] }] },
  { label: `Remove "${tag}" tag`, icon: "x", steps: [{ action: "edit-properties", changes: [{ property: "Tag", mode: "remove", value: tag }] }] },
];
const holderButton = (tag) => ({
  label: `Create new "${tag}" holder task`,
  icon: "clock",
  confirm: "Are you sure you want to create a new task? Please confirm that an open task does not already exist.",
  steps: [{ action: "add-task", template: `Templates/RM Tasks/${tag}.md`, open: "tab" }],
});
const adoptButton = (tag) => ({
  label: `Add tasks with "${tag}" tag as sub-tasks`,
  icon: "filter",
  steps: [{
    action: "adopt-matching",
    where: [
      { property: "Tag", op: "contains", value: tag },
      { property: "Status", op: "is-any", value: "Not started, Up next, In progress" },
      { property: "Parent task", op: "is-empty" },
      // Notion: Name is not "<tag>". Obsidian numbers repeat names ("… 1"), so match the start.
      { property: "file.name", op: "not-starts-with", value: tag },
    ],
  }],
});
const SET_DONE = { label: "Set this item's status to Done", icon: "check", steps: [{ action: "edit-properties", changes: [{ property: "Status", mode: "set", value: "Done" }] }] };
// Not indented under the checklist item: an indented block shows an empty code line with a guide line above the button
const nestedBlock = (btn) => buttonBlock(normalizeButton(btn)).replace(/\n$/, "");

// The buttons on the RM Tasks templates in Notion (read 2026-11-27)
const BUILTIN_BUTTONS = [
  { label: "Add subtask", icon: "plus", steps: [{ action: "add-subtask", name: "Subtask", template: DEFAULT_SUBTASK_TEMPLATE }] },
  {
    label: "Move to Completed Tasks and set to Closed",
    icon: "check-square",
    steps: [{ action: "complete-subtask", status: "Closed" }],
  },
  SET_DONE,
  {
    label: "Create release planning subtasks",
    icon: "calendar-plus",
    confirm: "Are you sure you want to create sub-tasks?",
    steps: [
      { action: "add-subtask", name: "Create RM work item and SPR", template: RP + "Create RM work item and SPR.md", open: "none" },
      { action: "add-subtask", name: "Request documentation and approval", template: RP + "Request documentation and approval.md", open: "none" },
      { action: "add-subtask", name: "Get initial list of candidate sites", template: RP + "Get initial list of candidate sites.md", open: "none" },
      { action: "add-subtask", name: "Create release planning document", template: RP + "Create release planning document.md", open: "none" },
      { action: "add-subtask", name: "Schedule release planning meeting", template: RP + "Schedule release planning meeting.md", open: "none" },
      { action: "add-subtask", name: "Hold meeting and update document-SPR", template: RP + "Hold meeting and update document-SPR-Notion-Pilot board.md", open: "none" },
    ],
  },
  {
    label: "Create product development lifecycle meeting sub-tasks",
    icon: "calendar-plus",
    confirm: "Are you sure you want to create sub-tasks?",
    confirmText: "Yes",
    steps: [
      { action: "add-subtask", name: "Meeting preparation tasks", template: "Templates/RM Tasks/PDLC meeting - prep.md", open: "none" },
      { action: "add-subtask", name: "Meeting follow-up tasks", template: "Templates/RM Tasks/PDLC post-meeting follow-up.md", open: "none" },
    ],
  },
  holderButton("Waiting for CCB meeting"),
  holderButton("Waiting to update BCM"),
  adoptButton("Waiting for CCB meeting"),
  adoptButton("Waiting to update BCM"),
  { label: "Un-parent all sub-tasks", icon: "unlink", steps: [{ action: "unparent-all" }] },
  null, // "Add standard tasks", filled in below (it contains buttons)
  ...tagButtons("Waiting for CCB meeting"),
  ...tagButtons("Waiting for feedback"),
  ...tagButtons("Waiting on dev work"),
  ...tagButtons("Waiting on testing"),
  {
    label: "Add \"Waiting on testing\" tag and move to backlog",
    icon: "archive",
    steps: [{ action: "edit-properties", changes: [{ property: "Tag", mode: "add", value: "Waiting on testing" }, { property: "Team", mode: "set", value: "General Backlog" }] }],
  },
  {
    label: "Remove \"Waiting on testing\" tag and move out of backlog",
    icon: "archive-restore",
    steps: [{ action: "edit-properties", changes: [{ property: "Tag", mode: "remove", value: "Waiting on testing" }, { property: "Team", mode: "set", value: "Release Management" }] }],
  },
  // Notes Database templates (read 2026-11-27)
  {
    label: "Add \"Needs transcription\" tag and set status to \"Needs work\"",
    icon: "mic",
    steps: [{ action: "edit-properties", changes: [{ property: "Sub-topic", mode: "set", value: "Needs transcription" }, { property: "Status", mode: "set", value: "Needs work" }] }],
  },
  {
    label: "Add today's date to title",
    icon: "calendar",
    steps: [{ action: "rename", name: "{{title}} {{today:MM/DD/YYYY}}" }],
  },
  {
    // RM Standup is on Tuesdays and Thursdays: Tue/Wed -> Thursday, otherwise the next Tuesday
    label: "Set Future status and Date to next meeting",
    icon: "calendar-clock",
    steps: [
      { action: "edit-properties", changes: [{ property: "Status", mode: "set", value: "Future" }, { property: "Date", mode: "set", value: "{{after:tue,thu:YYYY-MM-DD}}" }] },
      { action: "rename", name: "RM Standup {{after:tue,thu:MM/DD/YYYY}}" },
    ],
  },
  {
    label: "Set Future tag and Date to next meeting (meeting is next Tuesday or today)",
    icon: "calendar-clock",
    steps: [
      { action: "edit-properties", changes: [{ property: "Status", mode: "set", value: "Future" }, { property: "Date", mode: "set", value: "{{next:tue:YYYY-MM-DD}}" }] },
      { action: "rename", name: "1-1 Meeting {{next:tue:MM/DD/YYYY}}" },
    ],
  },
  {
    label: "Set Future tag and Date to next meeting (meeting is next next Tuesday)",
    icon: "calendar-clock",
    steps: [
      { action: "edit-properties", changes: [{ property: "Status", mode: "set", value: "Future" }, { property: "Date", mode: "set", value: "{{next:tue+1:YYYY-MM-DD}}" }] },
      { action: "rename", name: "1-1 Meeting {{next:tue+1:MM/DD/YYYY}}" },
    ],
  },
  // Backup Tasks templates (read 2026-11-27)
  {
    label: "Mark as Done and update Last Backup Dates",
    icon: "check-circle",
    steps: [
      { action: "edit-properties", changes: [{ property: "Status", mode: "set", value: "Done" }, { property: "Date Completed", mode: "set", value: "{{now:YYYY-MM-DDTHH:mm}}" }] },
      { action: "edit-matching", base: "Backup Strategy.base", where: [{ property: "Details", op: "contains", value: "FreeFileSync" }, { property: "Backup Status", op: "is", value: "Done (Manual)" }], changes: [{ property: "Last Backup Date", mode: "set", value: "{{now:YYYY-MM-DDTHH:mm}}" }] },
    ],
  },
  {
    label: "Mark as Done and update Last Backup Date",
    icon: "check-circle",
    steps: [
      { action: "edit-properties", changes: [{ property: "Status", mode: "set", value: "Done" }, { property: "Date Completed", mode: "set", value: "{{now:YYYY-MM-DDTHH:mm}}" }] },
      { action: "edit-matching", base: "Backup Strategy.base", where: [{ property: "file.name", op: "contains", value: "SD Card" }, { property: "Parent item", op: "contains", value: "Steam Deck" }], changes: [{ property: "Last Backup Date", mode: "set", value: "{{now:YYYY-MM-DDTHH:mm}}" }] },
    ],
  },
  {
    label: "Two week reminder and move to General Backlog",
    icon: "alarm-clock",
    steps: [{ action: "edit-properties", changes: [{ property: "Reminder Date", mode: "set", value: "{{today+14:YYYY-MM-DD}}T09:00" }, { property: "Team", mode: "set", value: "General Backlog" }] }],
  },
];

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function safeFileName(name) {
  return String(name || "Untitled").replace(/[\\/:*?"<>|#^[\]]/g, "-").replace(/\s+/g, " ").trim() || "Untitled";
}

// {{today}}, {{today:YYYY-MM-DD}}, {{next:tuesday:MM-DD-YYYY}}, {{next:tue+1}} (one week later), {{title}}, {{now}}
// `now` (a moment) stands in for the current time, e.g. the scheduled time of a repeating template
function expandVars(text, file, now) {
  const m = () => (now ? obsidian.moment(now) : obsidian.moment());
  return String(text === undefined || text === null ? "" : text).replace(/\{\{\s*([^}]+?)\s*\}\}/g, (all, expr) => {
    const parts = expr.split(":");
    const kind = parts[0].trim().toLowerCase();
    if (kind === "title") return file ? displayTitle(file) : "";
    if (kind === "now") return m().format(parts.slice(1).join(":") || "YYYY-MM-DDTHH:mm:ss");
    if (kind === "time") return m().format(parts.slice(1).join(":") || "HH:mm");
    const rel = kind.match(/^(today|date)([+-]\d+)?$/);
    if (rel) return m().add(Number(rel[2] || 0), "days").format(parts.slice(1).join(":") || "YYYY-MM-DD");
    // {{next:tue}} the coming Tuesday, today included; {{after:tue,thu}} the first of those days after today
    if (kind === "next" || kind === "after") {
      const spec = (parts[1] || "").trim().toLowerCase();
      const mm = spec.match(/^([a-z, ]+?)(?:\+(\d+))?$/);
      const days = mm ? mm[1].split(/[ ,]+/).filter(Boolean).map((n) => WEEKDAYS.findIndex((d) => d.startsWith(n.slice(0, 3)))) : [];
      if (!days.length || days.some((d) => d < 0)) return all;
      const start = m().startOf("day");
      let best = Infinity;
      for (const day of days) {
        let add = day - start.day();
        if (add < 0 || (add === 0 && kind === "after")) add += 7; // "next": the same weekday counts (Notion's formula)
        best = Math.min(best, add);
      }
      return start.add(best + 7 * Number(mm[2] || 0), "days").format(parts.slice(2).join(":") || "YYYY-MM-DD");
    }
    return all;
  });
}

// Like expandVars, but leaves notion-button blocks alone, so a button inside a template
// still works out {{today}} (and friends) when it's clicked, not when the note was made.
function expandBody(text, file, now) {
  const parts = String(text || "").split(/((?:^|\n)[ \t]*(?:```|~~~)[ \t]*notion-button[\s\S]*?\n[ \t]*(?:```|~~~)[ \t]*(?=\n|$))/);
  return parts.map((p, i) => (i % 2 ? p : expandVars(p, file, now))).join("");
}

// .base text with templates excluded by its top-level filter; unchanged if already there or the filter is unusual
function hideFolderInBase(text, folder) {
  const cond = `file.inFolder(${JSON.stringify(folder)})`;
  if (text.includes(cond)) return text;
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const block = ["    - not:", `        - '${cond.replace(/'/g, "''")}'`];
  if (lines.some((l) => /^filters:\s*\S/.test(l))) return text; // one-line filter: leave it to the user
  const f = lines.findIndex((l) => /^filters:\s*$/.test(l));
  if (f < 0) {
    // no filters yet: add one before the first top-level key (after leading comments)
    let at = 0;
    while (at < lines.length && (/^\s*#/.test(lines[at]) || !lines[at].trim())) at++;
    lines.splice(at, 0, "filters:", "  and:", ...block);
    return lines.join(nl);
  }
  if (!/^  and:\s*$/.test(lines[f + 1] || "")) {
    // "filters: or" or a single expression: wrap what's there in an and-group with the new condition
    let end = f + 1;
    while (end < lines.length && (/^\s/.test(lines[end]) || !lines[end].trim())) end++;
    const old = lines.slice(f + 1, end).filter((l) => l.trim());
    if (!old.length) { lines.splice(f + 1, 0, "  and:", ...block); return lines.join(nl); }
    if (old.length === 1 && !/^\s*(and|or|not):/.test(old[0])) {
      lines.splice(f + 1, end - f - 1, "  and:", "    - " + old[0].trim().replace(/^-\s*/, ""), ...block);
      return lines.join(nl);
    }
    lines.splice(f + 1, end - f - 1, "  and:", "    - " + old[0].trim(), ...old.slice(1).map((l) => "    " + l), ...block);
    return lines.join(nl);
  }
  // after the last line of the existing and-list
  let end = f + 2;
  while (end < lines.length && /^ {4}/.test(lines[end])) end++;
  lines.splice(end, 0, ...block);
  return lines.join(nl);
}

// New notes start with a properties block, so a body that begins with a "---" divider isn't read as one
function withPropertiesBlock(body) {
  return `---\n${TITLE_KEY}: ""\n---\n` + body;
}

// Template values: strings (and lists of strings) get the same variables as names
function expandValue(v, file, now) {
  if (typeof v === "string") return expandVars(v, file, now);
  if (Array.isArray(v)) return v.map((x) => expandValue(x, file, now));
  return v;
}

function normalizeButton(raw) {
  const cfg = Object.assign({}, raw || {});
  let steps = Array.isArray(cfg.steps) ? cfg.steps.filter((s) => s && typeof s === "object") : null;
  if (!steps) {
    // older single-action form: action + options at the top level
    const step = { action: cfg.action || "add-subtask" };
    for (const k of ["name", "template", "tasks", "properties", "open", "folder", "status", "text", "position", "where", "changes"]) {
      if (cfg[k] !== undefined) step[k] = cfg[k];
    }
    if (step.action === "add-subtask" && step.template === undefined && !step.tasks) step.template = DEFAULT_SUBTASK_TEMPLATE;
    steps = [step];
  }
  cfg.steps = steps.map((s) => Object.assign({}, s, { action: String(s.action || "add-subtask").toLowerCase() }));
  for (const k of BUTTON_KEYS) if (cfg[k] === undefined) cfg[k] = BUTTON_DEFAULTS[k];
  return cfg;
}

// The YAML we write back for a button: only what the user set
function buttonToYaml(btn) {
  const out = {};
  out.label = btn.label || "Button";
  if (btn.icon) out.icon = btn.icon;
  if (btn.description) out.description = btn.description;
  if (btn.confirm) out.confirm = btn.confirm;
  if (btn.confirm && btn.confirmText && btn.confirmText !== "Continue") out.confirmText = btn.confirmText;
  for (const k of BUTTON_KEYS) if (btn[k] && btn[k] !== BUTTON_DEFAULTS[k]) out[k] = btn[k];
  out.steps = (btn.steps || []).map((s) => {
    const o = { action: s.action };
    for (const [k, v] of Object.entries(s)) {
      if (k === "action" || v === undefined || v === null || v === "") continue;
      if (Array.isArray(v) && !v.length) continue;
      if (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length) continue;
      o[k] = v;
    }
    return o;
  });
  return obsidian.stringifyYaml(out).replace(/\s+$/, "");
}

// A button nested under a list item is indented with a tab, and Obsidian hands
// the code block processor its lines with that tab still on them. YAML never
// allows tabs as indentation, so drop leading tabs, then any indent shared by
// every line, before parsing.
function dedentButtonSource(src) {
  const lines = String(src || "").split(/\r?\n/).map((l) => l.replace(/^\t+/, ""));
  const widths = lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length);
  const cut = widths.length ? Math.min(...widths) : 0;
  return cut ? lines.map((l) => l.slice(Math.min(cut, l.match(/^ */)[0].length))).join("\n") : lines.join("\n");
}

// a plain copy of a button without the picker's bookkeeping fields (_key, _edited)
function cleanButton(btn) {
  const out = JSON.parse(JSON.stringify(Object.assign({}, btn)));
  for (const k of Object.keys(out)) if (k.startsWith("_")) delete out[k];
  return out;
}

function buttonBlock(btn) {
  return "```notion-button\n" + buttonToYaml(btn) + "\n```\n";
}

function standardTasksButton() {
  const ccb = tagButtons("Waiting for CCB meeting");
  return {
    label: "Add standard tasks",
    icon: "list-checks",
    steps: [{
      action: "insert",
      position: "top",
      text: [
        "- [ ] Test in .local",
        "- [ ] Enter CCB",
        nestedBlock(ccb[0]),
        "- [ ] Confirm that CCB is approved",
        nestedBlock(ccb[1]),
        "- [ ] Deploy to 1x/2x",
        "- [ ] Update BCM",
        "- [ ] Close item on RM board",
        nestedBlock(Object.assign({}, SET_DONE, { label: "Set Status to Done" })),
      ].join("\n"),
    }],
  };
}

class NoteButtons {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.renamed = new Map(); // old path -> new path, for buttons drawn before a rename
    this.fresh = new Map(); // path of a page a button just made -> the title it was given
  }

  load() {
    const p = this.plugin;
    p.registerMarkdownCodeBlockProcessor("notion-button", (src, el, ctx) => this.render(src, el, ctx));
    p.registerEvent(this.app.vault.on("rename", (f, old) => {
      this.renamed.set(old, f.path);
      this.renamed.delete(f.path);
      // a new page named through Obsidian's own rename (file name) keeps that name as its title
      if (this.fresh.has(old)) {
        const t = this.fresh.get(old);
        this.fresh.delete(old);
        const sources = this.plugin.linkSourcesOf(old);
        if (f instanceof obsidian.TFile) this.guard(() => this.adoptFileName(f, t, old, sources));
      }
    }));
    p.addCommand({
      id: "insert-button",
      name: "Insert button",
      editorCallback: (editor) => this.openPicker(editor),
    });
    p.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor) => {
        menu.addItem((item) => item.setTitle("Insert button").setIcon("mouse-pointer-click").onClick(() => this.openPicker(editor)));
      })
    );
    p.addCommand({
      id: "add-subtask",
      name: "Add sub-task to current note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) this.guard(() => this.runButton(normalizeButton(this.builtin(0)), file));
        return true;
      },
    });
    p.addCommand({
      id: "complete-subtask",
      name: "Move current sub-task to Completed Tasks and set to Closed",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) this.guard(() => this.runButton(normalizeButton(this.builtin(1)), file));
        return true;
      },
    });
  }

  // ----- library -----

  // Edits to ready-made buttons are kept in data.json (buttonOverrides), keyed by the
  // button's original name, so "Reset to default" can bring back the built-in version.
  overrides() {
    const o = this.plugin.settings.buttonOverrides;
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  }

  builtin(i) {
    return this.library().builtin[i];
  }

  library() {
    const i = BUILTIN_BUTTONS.indexOf(null);
    if (i >= 0) BUILTIN_BUTTONS[i] = standardTasksButton();
    const over = this.overrides();
    const builtin = BUILTIN_BUTTONS.map((b) => {
      const o = over[b.label];
      return o && typeof o === "object" && o.label ? Object.assign({}, o, { _key: b.label, _edited: true }) : Object.assign({}, b, { _key: b.label });
    });
    const mine = asList(this.plugin.settings.buttonLibrary).filter((b) => b && typeof b === "object" && b.label);
    return { builtin, mine };
  }

  defaultBuiltin(key) {
    return BUILTIN_BUTTONS.find((b) => b && b.label === key) || null;
  }

  async saveOverride(key, btn) {
    const fresh = (await this.plugin.loadData()) || {};
    const over = Object.assign({}, fresh.buttonOverrides && typeof fresh.buttonOverrides === "object" ? fresh.buttonOverrides : {});
    const def = this.defaultBuiltin(key);
    // saving it unchanged is the same as the default, so don't mark it edited
    const same = btn && def && buttonBlock(normalizeButton(cleanButton(btn))) === buttonBlock(normalizeButton(cleanButton(def)));
    if (btn && !same) over[key] = cleanButton(btn);
    else delete over[key];
    this.plugin.settings.buttonOverrides = over;
    await this.plugin.saveData(Object.assign(fresh, { buttonOverrides: over }));
  }

  // replace a My button in place (keeps its spot in the list), even if it was renamed
  async updateInLibrary(oldLabel, btn) {
    const fresh = (await this.plugin.loadData()) || {};
    const clean = cleanButton(btn);
    const list = asList(fresh.buttonLibrary).filter((b) => b && (b.label === oldLabel || b.label !== clean.label));
    const at = list.findIndex((b) => b.label === oldLabel);
    if (at >= 0) list[at] = clean;
    else list.push(clean);
    this.plugin.settings.buttonLibrary = list;
    await this.plugin.saveData(Object.assign(fresh, { buttonLibrary: list }));
  }

  // edit a button in the Insert button list with the button editor, then reopen the list
  editSaved(it, editor) {
    const isBuiltin = it.kind === "builtin";
    const reopen = () => this.openPicker(editor);
    new ButtonBuilderModal(this, it.btn, async (made) => {
      if (isBuiltin) await this.saveOverride(it.btn._key, made);
      else await this.updateInLibrary(it.btn.label, made);
      new obsidian.Notice(`Saved changes to "${made.label}"`);
      reopen();
    }, {
      library: isBuiltin ? "builtin" : "mine",
      onReset: isBuiltin && it.btn._edited ? async () => {
        await this.saveOverride(it.btn._key, null);
        new obsidian.Notice(`"${it.btn._key}" is back to its default`);
        reopen();
      } : null,
      onCancel: reopen,
    }).open();
  }

  async saveToLibrary(btn) {
    const fresh = (await this.plugin.loadData()) || {};
    const list = asList(fresh.buttonLibrary).filter((b) => b && b.label !== btn.label);
    list.push(cleanButton(btn));
    this.plugin.settings.buttonLibrary = list;
    await this.plugin.saveData(Object.assign(fresh, { buttonLibrary: list }));
    new obsidian.Notice(`Saved "${btn.label}" to My buttons`);
  }

  async removeFromLibrary(label) {
    const fresh = (await this.plugin.loadData()) || {};
    const list = asList(fresh.buttonLibrary).filter((b) => b && b.label !== label);
    this.plugin.settings.buttonLibrary = list;
    await this.plugin.saveData(Object.assign(fresh, { buttonLibrary: list }));
  }

  openPicker(editor) {
    new ButtonPickerModal(this, editor, (btn) => {
      if (!btn) {
        new ButtonBuilderModal(this, null, (made) => this.insertBlock(editor, made)).open();
        return;
      }
      this.insertBlock(editor, btn);
    }).open();
  }

  insertBlock(editor, btn) {
    const cur = editor.getCursor();
    const line = editor.getLine(cur.line);
    const before = line.trim() ? "\n" : "";
    editor.replaceRange(before + buttonBlock(normalizeButton(cleanButton(btn))), { line: cur.line, ch: line.length });
  }

  // ----- rendering -----

  parse(src) {
    let raw;
    try { raw = obsidian.parseYaml(dedentButtonSource(src)); } catch (e) { return { error: e.message }; }
    if (raw === null || raw === undefined) raw = {};
    if (typeof raw !== "object" || Array.isArray(raw)) return { error: "the block should hold lines like  label: Add subtask" };
    return normalizeButton(raw);
  }

  render(src, el, ctx) {
    const cfg = this.parse(src);
    const wrap = el.createDiv({ cls: "nk-note-button-wrap" });
    if (cfg.error) {
      wrap.createDiv({ cls: "nk-note-button-error", text: "Button settings can't be read: " + cfg.error });
      return;
    }
    const btn = wrap.createEl("button", { cls: "nk-note-button" });
    if (cfg.icon) renderIconValue(btn.createSpan({ cls: "nk-note-button-icon" }), String(cfg.icon));
    btn.createSpan({ cls: "nk-note-button-label", text: String(cfg.label || "Button") });
    if (cfg.description) btn.setAttr("aria-label", String(cfg.description));
    btn.addEventListener("mousedown", (ev) => ev.stopPropagation());
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const file = this.fileFor(el, ctx);
      if (!file) return new obsidian.Notice("Couldn't find the note this button is in. Try reopening it.");
      const run = () => {
        btn.disabled = true;
        this.guard(() => this.runButton(cfg, file, el, ctx)).finally(() => { btn.disabled = false; });
      };
      if (cfg.confirm) new ConfirmModal(this.app, String(cfg.label || "Confirm"), String(cfg.confirm), String(cfg.confirmText || "Continue"), run).open();
      else run();
    });
    const gear = wrap.createDiv({ cls: "nk-note-button-gear clickable-icon", attr: { "aria-label": "Edit button" } });
    obsidian.setIcon(gear, "settings");
    gear.addEventListener("mousedown", (ev) => ev.stopPropagation());
    gear.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      new ButtonBuilderModal(this, cfg, (made) => this.guard(() => this.replaceBlock(ctx, el, src, made))).open();
    });
  }

  // The note a drawn button belongs to. Obsidian doesn't redraw a block when its note is renamed
  // (e.g. naming a new page), so ctx.sourcePath can be the old name: ask the open view instead,
  // then follow renames seen since.
  fileFor(el, ctx) {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const v = leaf.view;
      if (v && v.file && v.containerEl && v.containerEl.contains(el)) return v.file;
    }
    let path = ctx.sourcePath;
    for (let i = 0; i < 20 && this.renamed.has(path); i++) path = this.renamed.get(path);
    const f = this.app.vault.getAbstractFileByPath(path);
    return f instanceof obsidian.TFile ? f : null;
  }

  async replaceBlock(ctx, el, src, btn) {
    const file = this.fileFor(el, ctx);
    if (!(file instanceof obsidian.TFile)) return;
    const info = ctx.getSectionInfo(el);
    const block = buttonBlock(normalizeButton(btn)).replace(/\n$/, "");
    await this.app.vault.process(file, (data) => {
      const nl = data.includes("\r\n") ? "\r\n" : "\n";
      const lines = data.split(/\r?\n/);
      if (info && /^\s*(```|~~~)\s*notion-button/.test(lines[info.lineStart] || "")) {
        // Keep the block nested where it was (e.g. a tab under a checklist item)
        const indent = (lines[info.lineStart].match(/^\s*/) || [""])[0];
        lines.splice(info.lineStart, info.lineEnd - info.lineStart + 1, ...block.split("\n").map((l) => indent + l));
        return lines.join(nl);
      }
      const body = src.replace(/\s+$/, "");
      const re = new RegExp("```notion-button\\r?\\n" + body.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\n/g, "\\r?\\n") + "\\s*\\r?\\n```");
      if (re.test(data)) return data.replace(re, block.split("\n").join(nl));
      new obsidian.Notice("Couldn't find this button in the note to update it.");
      return data;
    });
  }

  async adoptFileName(file, defaultTitle, oldPath, sources) {
    if (fileFitsTitle(file.basename, defaultTitle)) return;
    // let Obsidian finish pointing links at the new name before relabeling them
    if (oldPath && sources) await this.plugin.settleRenamedLinks(file, oldPath, sources);
    let changed = false;
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      if (fm[TITLE_KEY] === defaultTitle) { fm[TITLE_KEY] = file.basename; changed = true; }
    });
    if (changed) await this.plugin.retitleLinks([{ file, title: file.basename, oldLabels: [defaultTitle] }]);
  }

  async guard(fn) {
    try { await fn(); } catch (e) {
      console.error("[notion-style-kanban] button failed", e);
      new obsidian.Notice("Button failed: " + (e && e.message ? e.message : e));
    }
  }

  // ----- running -----

  async runButton(cfg, file, el, ctx) {
    const state = { file, created: [] };
    for (const step of cfg.steps) {
      await this.runStep(cfg, step, state, el, ctx);
    }
    const toOpen = state.created.filter((c) => c.open !== "none");
    if (toOpen.length) {
      const c = toOpen[0];
      const leaf = c.open === "split" ? this.app.workspace.getLeaf("split") : this.app.workspace.getLeaf("tab");
      // Typing goes into the Notion-style title (the title property, which the file name follows).
      // Obsidian's own rename ("rename: all") changed only the file name, so the title stayed "Subtask".
      this.plugin.focusTitlePath = c.file.path;
      await leaf.openFile(c.file, { state: { mode: "source" } });
      if (this.plugin.noteIcons) this.plugin.noteIcons.refreshSoon();
    } else if (state.created.length) {
      const n = state.created.length;
      new obsidian.Notice(n === 1 ? `Added "${displayTitle(state.created[0].file)}"` : `Added ${n} tasks`);
    }
  }

  async runStep(cfg, step, state, el, ctx) {
    const file = state.file;
    switch (step.action) {
      case "add-subtask":
      case "add-subtasks": {
        let specs = asList(step.tasks).map((t) => (typeof t === "string" ? { name: t } : t || {}));
        if (!specs.length) specs = [step];
        for (const spec of specs) {
          const child = await this.createNote(cfg, Object.assign({}, step, spec), file, true);
          state.created.push({ file: child, open: this.openMode(step, specs.length) });
        }
        return;
      }
      case "add-task": {
        const note = await this.createNote(cfg, step, file, false);
        state.created.push({ file: note, open: this.openMode(step, 1) });
        return;
      }
      case "complete-subtask": return this.completeSubtask(cfg, step, file);
      case "unparent-all": return this.unparentAll(cfg, file);
      case "adopt-matching": return this.adoptMatching(cfg, step, file);
      case "edit-matching": return this.editMatching(step, file);
      case "edit-properties": return this.editProperties(step, file);
      case "rename": return this.renameNote(step, file);
      case "insert": return this.insertText(step, file, el, ctx);
      default: new obsidian.Notice(`Unknown button step "${step.action}"`);
    }
  }

  openMode(step, count) {
    const v = step.open === undefined ? (count === 1 ? "tab" : "none") : String(step.open).toLowerCase();
    return v === "false" || v === "no" ? "none" : v;
  }

  // ----- links -----

  fm(file) {
    const c = this.app.metadataCache.getFileCache(file);
    return (c && c.frontmatter) || {};
  }
  linkTo(file) {
    return `[[${file.path.replace(/\.md$/, "")}|${linkAlias(displayTitle(file))}]]`;
  }
  resolve(raw, from) {
    const { linkpath } = parseLink(raw);
    if (!linkpath) return null;
    return this.app.metadataCache.getFirstLinkpathDest(linkpath, from.path);
  }
  has(list, target, from) {
    return asList(list).some((x) => { const f = this.resolve(x, from); return f && f.path === target.path; });
  }
  withLink(list, target, from) {
    const l = asList(list);
    return this.has(l, target, from) ? l : [...l, this.linkTo(target)];
  }
  withoutLink(list, target, from) {
    return asList(list).filter((x) => { const f = this.resolve(x, from); return !(f && f.path === target.path); });
  }
  linkedFiles(list, from) {
    const out = [];
    for (const x of asList(list)) {
      const f = this.resolve(x, from);
      if (f instanceof obsidian.TFile && !out.some((o) => o.path === f.path)) out.push(f);
    }
    return out;
  }

  // ----- templates -----

  async readTemplate(path) {
    if (!path) return { fm: {}, body: "" };
    const norm = obsidian.normalizePath(String(path).endsWith(".md") ? String(path) : String(path) + ".md");
    let t = this.app.vault.getAbstractFileByPath(norm);
    if (!(t instanceof obsidian.TFile)) t = this.app.metadataCache.getFirstLinkpathDest(String(path).replace(/\.md$/, ""), "");
    if (!(t instanceof obsidian.TFile)) {
      new obsidian.Notice(`Template "${path}" not found; creating a blank note.`);
      return { fm: {}, body: "" };
    }
    const text = await this.app.vault.read(t);
    const c = this.app.metadataCache.getFileCache(t);
    // strip only the properties block: blank lines and "---" dividers right after it are content
    const body = text.replace(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/, "");
    const fm = JSON.parse(JSON.stringify((c && c.frontmatter) || {}));
    return { fm, body, path: t.path };
  }

  // ----- actions -----

  // Notion: "Add page to RM Tasks as <template>", with Parent task = This page for sub-tasks
  async createNote(cfg, step, from, asChild) {
    const fromFm = this.fm(from);
    const tplPath = step.template !== undefined ? step.template : (asChild ? DEFAULT_SUBTASK_TEMPLATE : "");
    const tpl = await this.readTemplate(tplPath);
    const folder = step.folder ? obsidian.normalizePath(String(step.folder)) : (from.parent ? from.parent.path : "");
    const tplName = tplPath ? String(tplPath).split("/").pop().replace(/\.md$/, "") : "";
    // Notion keeps the title as typed; the file gets a safe, unique name and the title goes in a property
    const title = expandVars(step.name || (asChild ? "Subtask" : titleOf(tpl.fm) || tplName || "Untitled"), from).replace(/\s+/g, " ").trim() || "Untitled";
    const note = await this.app.vault.create(uniqueNotePath(this.app, folder, safeFileName(title)), withPropertiesBlock(expandBody(tpl.body || "", from)));
    if (tpl.path) await this.plugin.folds.copyFromTemplate(tpl.path, note.path);
    this.fresh.set(note.path, title);
    window.setTimeout(() => this.fresh.delete(note.path), 10 * 60 * 1000);
    await this.app.fileManager.processFrontMatter(note, (fm) => {
      for (const [k, v] of Object.entries(tpl.fm)) if (!skipTemplateKey(k)) fm[k] = expandValue(v, from);
      fm[TITLE_KEY] = title;
      if (fromFm.base) fm.base = fromFm.base;
      if (asChild) fm[cfg.parentProperty] = [this.linkTo(from)];
      for (const [k, v] of Object.entries(step.properties || {})) fm[k] = typeof v === "string" ? expandVars(v, from) : v;
      if (cfg.statusProperty && (fm[cfg.statusProperty] === undefined || fm[cfg.statusProperty] === "")) fm[cfg.statusProperty] = "Not started";
    });
    if (asChild) {
      // the other side of the two-way relation (Obsidian doesn't keep it in sync on its own)
      await this.app.fileManager.processFrontMatter(from, (fm) => {
        fm[cfg.subtaskProperty] = this.withLink(fm[cfg.subtaskProperty], note, from);
      });
    }
    return note;
  }

  // Notion: Completed Tasks += parent, Parent task -= parent, Status = Closed
  async completeSubtask(cfg, step, child) {
    const parents = this.linkedFiles(this.fm(child)[cfg.parentProperty], child);
    const status = step.status === undefined ? "Closed" : step.status;
    await this.app.fileManager.processFrontMatter(child, (fm) => {
      let done = asList(fm[cfg.completedProperty]);
      for (const p of parents) done = this.withLink(done, p, child);
      if (cfg.completedProperty) fm[cfg.completedProperty] = done;
      let left = asList(fm[cfg.parentProperty]);
      for (const p of parents) left = this.withoutLink(left, p, child);
      fm[cfg.parentProperty] = left;
      if (cfg.statusProperty && status) fm[cfg.statusProperty] = Array.isArray(fm[cfg.statusProperty]) ? [status] : status;
    });
    for (const p of parents) {
      await this.app.fileManager.processFrontMatter(p, (fm) => {
        fm[cfg.subtaskProperty] = this.withoutLink(fm[cfg.subtaskProperty], child, p);
        if (cfg.completedProperty) fm[cfg.completedProperty] = this.withLink(fm[cfg.completedProperty], child, p);
      });
    }
    new obsidian.Notice(parents.length ? `Moved to Completed Tasks of "${parents.map((p) => displayTitle(p)).join('", "')}"` : `Set to ${status} (no parent task)`);
  }

  // Notion: Sub-task -= all (the two-way relation clears each child's Parent task)
  async unparentAll(cfg, parent) {
    const children = this.linkedFiles(this.fm(parent)[cfg.subtaskProperty], parent);
    await this.app.fileManager.processFrontMatter(parent, (fm) => { fm[cfg.subtaskProperty] = []; });
    for (const c of children) {
      await this.app.fileManager.processFrontMatter(c, (fm) => {
        fm[cfg.parentProperty] = this.withoutLink(fm[cfg.parentProperty], parent, c);
      });
    }
    new obsidian.Notice(`Un-parented ${children.length} sub-task${children.length === 1 ? "" : "s"}`);
  }

  matches(file, fm, rule) {
    const prop = String(rule.property || "");
    const raw = prop === "file.name" || prop.toLowerCase() === "name" ? displayTitle(file) : fm[prop];
    const vals = asList(raw).map((v) => {
      const s = asString(v);
      const l = parseLink(s);
      return (l.alias || (s.startsWith("[[") ? l.linkpath.split("/").pop() : s)).toLowerCase();
    });
    const want = String(rule.value === undefined || rule.value === null ? "" : rule.value).toLowerCase();
    const any = want.split(",").map((x) => x.trim()).filter(Boolean);
    switch (String(rule.op || "contains")) {
      case "contains": return vals.some((v) => v === want || (vals.length === 1 && v.includes(want)));
      case "not-contains": return !vals.some((v) => v === want || (vals.length === 1 && v.includes(want)));
      case "is": return vals.length === 1 ? vals[0] === want : vals.includes(want);
      case "is-not": return !(vals.length === 1 ? vals[0] === want : vals.includes(want));
      case "is-any": return vals.some((v) => any.includes(v));
      case "starts-with": return vals.some((v) => v.startsWith(want));
      case "not-starts-with": return !vals.some((v) => v.startsWith(want));
      case "is-empty": return vals.length === 0;
      case "not-empty": return vals.length > 0;
      default: return false;
    }
  }

  // Notion: "Edit tasks that match <filters> in RM Tasks: Parent task = This page"
  async adoptMatching(cfg, step, parent) {
    const parentFm = this.fm(parent);
    const sameBase = parentFm.base ? asString(parentFm.base) : null;
    const rules = asList(step.where);
    const hits = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (f.path === parent.path) continue;
      const fm = this.fm(f);
      if (sameBase ? asString(fm.base) !== sameBase : (f.parent && parent.parent && f.parent.path !== parent.parent.path)) continue;
      if (rules.every((r) => this.matches(f, fm, r))) hits.push(f);
    }
    for (const c of hits) {
      const oldParents = this.linkedFiles(this.fm(c)[cfg.parentProperty], c).filter((p) => p.path !== parent.path);
      await this.app.fileManager.processFrontMatter(c, (fm) => { fm[cfg.parentProperty] = [this.linkTo(parent)]; });
      for (const op of oldParents) {
        await this.app.fileManager.processFrontMatter(op, (fm) => { fm[cfg.subtaskProperty] = this.withoutLink(fm[cfg.subtaskProperty], c, op); });
      }
    }
    await this.app.fileManager.processFrontMatter(parent, (fm) => {
      let list = asList(fm[cfg.subtaskProperty]);
      for (const c of hits) list = this.withLink(list, c, parent);
      fm[cfg.subtaskProperty] = list;
    });
    new obsidian.Notice(`Added ${hits.length} matching task${hits.length === 1 ? "" : "s"} as sub-tasks`);
  }

  // Notion: "Edit pages in <database> that match <filters>: <property> = <value>"
  async editMatching(step, from) {
    const fromFm = this.fm(from);
    const base = step.base ? `[[${String(step.base).replace(/^\[\[|\]\]$/g, "").replace(/(\.base)?$/, ".base")}]]` : asString(fromFm.base);
    const want = parseLink(base).linkpath.split("/").pop();
    const rules = asList(step.where);
    const hits = this.app.vault.getMarkdownFiles().filter((f) => {
      if (f.path === from.path) return false;
      const fm = this.fm(f);
      if (!want || parseLink(asString(fm.base)).linkpath.split("/").pop() !== want) return false;
      return rules.every((r) => this.matches(f, fm, r));
    });
    for (const f of hits) await this.editProperties(step, f, from);
    new obsidian.Notice(`Updated ${hits.length} page${hits.length === 1 ? "" : "s"}`);
  }

  // Notion: "Edit This page: <property> set / add / remove <value>"
  async editProperties(step, file, varsFrom) {
    const changes = asList(step.changes);
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      for (const ch of changes) {
        const key = ch && ch.property;
        if (!key) continue;
        const mode = String(ch.mode || "set").toLowerCase();
        const value = typeof ch.value === "string" ? expandVars(ch.value, varsFrom || file) : ch.value;
        const values = asList(value).map((v) => (typeof v === "string" ? v : v));
        if (mode === "add") {
          const cur = asList(fm[key]);
          for (const v of values) if (!cur.some((c) => asString(c).toLowerCase() === asString(v).toLowerCase())) cur.push(v);
          fm[key] = cur;
        } else if (mode === "remove") {
          if (Array.isArray(fm[key])) fm[key] = fm[key].filter((c) => !values.some((v) => asString(c).toLowerCase() === asString(v).toLowerCase()));
          else if (values.some((v) => asString(fm[key]).toLowerCase() === asString(v).toLowerCase())) fm[key] = "";
        } else if (mode === "clear") {
          fm[key] = Array.isArray(fm[key]) ? [] : "";
        } else {
          fm[key] = Array.isArray(fm[key]) && !Array.isArray(value) ? asList(value) : value;
        }
      }
    });
  }

  async renameNote(step, file) {
    await this.plugin.setDisplayTitle(file, expandVars(step.name || displayTitle(file), file));
  }

  // Notion: "Insert blocks above/below button"
  async insertText(step, file, el, ctx) {
    const text = expandVars(step.text || "", file).replace(/\s+$/, "");
    if (!text) return;
    const info = ctx && el ? ctx.getSectionInfo(el) : null;
    const pos = String(step.position || "above").toLowerCase();
    const below = pos === "below";
    await this.app.vault.process(file, (data) => {
      const nl = data.includes("\r\n") ? "\r\n" : "\n";
      const lines = data.split(/\r?\n/);
      const add = text.split(/\r?\n/);
      if (pos === "top") {
        // Notion: "top of page" = right under the properties (and under the comments section)
        let at = 0;
        if (lines[0] === "---") { const end = lines.indexOf("---", 1); if (end > 0) at = end + 1; }
        let k = at;
        while (k < lines.length && !lines[k].trim()) k++;
        if ((lines[k] || "").includes("notion-comments:start")) {
          const end = lines.findIndex((l, j) => j > k && l.includes("notion-comments:end"));
          if (end > 0) at = end + 1;
        }
        lines.splice(at, 0, ...(at > 0 && lines[at - 1].trim() && lines[at - 1] !== "---" ? [""] : []), ...add, "");
        return lines.join(nl);
      }
      if (!info) return data.replace(/\s*$/, "") + nl + add.join(nl) + nl;
      const at = below ? info.lineEnd + 1 : info.lineStart;
      lines.splice(at, 0, ...add);
      return lines.join(nl);
    });
  }
}

// ----- "Insert button": pick a ready-made button or start a new one -----

class ButtonPickerModal extends obsidian.SuggestModal {
  constructor(buttons, editor, onPick) {
    super(buttons.app);
    this.buttons = buttons;
    this.editor = editor;
    this.onPick = onPick;
    this.setPlaceholder("Insert a button… (type to filter)");
    this.setInstructions([{ command: "↵", purpose: "insert" }, { command: "esc", purpose: "cancel" }]);
  }

  getSuggestions(query) {
    const q = query.trim().toLowerCase();
    const { builtin, mine } = this.buttons.library();
    const items = [{ kind: "new", label: "New button…", description: "Build a button step by step, like Notion" }];
    for (const b of mine) items.push({ kind: "mine", label: b.label, btn: b });
    for (const b of builtin) items.push({ kind: "builtin", label: b.label, btn: b });
    return items.filter((it) => !q || it.label.toLowerCase().includes(q) || it.kind === "new");
  }

  renderSuggestion(it, el) {
    el.addClass("nk-button-suggestion");
    const icon = el.createSpan({ cls: "nk-button-suggestion-icon" });
    if (it.kind === "new") obsidian.setIcon(icon, "plus");
    else if (it.btn.icon) renderIconValue(icon, String(it.btn.icon));
    else obsidian.setIcon(icon, "mouse-pointer-click");
    const text = el.createDiv({ cls: "nk-button-suggestion-text" });
    text.createDiv({ cls: "nk-button-suggestion-title", text: it.label });
    const desc = it.kind === "new" ? it.description : (it.btn.description || this.summary(it.btn));
    if (desc) text.createDiv({ cls: "nk-button-suggestion-desc", text: desc });
    if (it.kind === "mine") el.createSpan({ cls: "nk-button-suggestion-badge", text: "My button" });
    if (it.kind === "builtin" && it.btn._edited) el.createSpan({ cls: "nk-button-suggestion-badge", text: "Edited" });
    if (it.kind !== "new") {
      const edit = el.createSpan({ cls: "nk-button-suggestion-edit clickable-icon", attr: { "aria-label": "Edit button" } });
      obsidian.setIcon(edit, "pencil");
      const go = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.close();
        this.buttons.editSaved(it, this.editor);
      };
      edit.addEventListener("click", go);
    }
    if (it.kind === "mine") {
      const del = el.createSpan({ cls: "nk-button-suggestion-del clickable-icon", attr: { "aria-label": "Remove from My buttons" } });
      obsidian.setIcon(del, "trash-2");
      del.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        await this.buttons.removeFromLibrary(it.label);
        this.inputEl.dispatchEvent(new Event("input"));
      });
    }
  }

  summary(btn) {
    const steps = normalizeButton(btn).steps;
    return steps.map((s) => (STEP_TYPE[s.action] ? STEP_TYPE[s.action].name : s.action)).join(" → ");
  }

  onChooseSuggestion(it) {
    this.onPick(it.kind === "new" ? null : it.btn);
  }
}

// ----- the step builder (Notion's "When button is clicked / Do") -----

class ButtonBuilderModal extends obsidian.Modal {
  constructor(buttons, initial, onDone, opts) {
    super(buttons.app);
    this.buttons = buttons;
    this.onDone = onDone;
    this.opts = opts || {};
    this.finished = false;
    const start = initial ? normalizeButton(JSON.parse(JSON.stringify(initial))) : { label: "", steps: [] };
    this.btn = {
      label: start.label || "",
      icon: start.icon || "",
      description: start.description || "",
      confirm: start.confirm || "",
      confirmText: start.confirmText || "",
      steps: (start.steps || []).map((s) => Object.assign({}, s)),
    };
    for (const k of BUTTON_KEYS) if (start[k] && start[k] !== BUTTON_DEFAULTS[k]) this.btn[k] = start[k];
    this.editing = !!initial;
    this.saveToLibrary = false;
  }

  onOpen() {
    this.modalEl.addClass("nk-button-builder");
    const lib = this.opts.library;
    this.titleEl.setText(lib === "builtin" ? "Edit ready-made button" : lib === "mine" ? "Edit My button" : this.editing ? "Edit button" : "New button");
    this.draw();
  }

  onClose() {
    this.contentEl.empty();
    if (!this.finished && this.opts.onCancel) this.opts.onCancel();
  }

  templateFiles() {
    return this.app.vault.getMarkdownFiles().filter((f) => /(^|\/)templates?\//i.test(f.path)).map((f) => f.path).sort();
  }

  draw() {
    const c = this.contentEl;
    c.empty();
    const b = this.btn;

    new obsidian.Setting(c).setName("Button name").addText((t) => t.setPlaceholder("Add subtask").setValue(b.label).onChange((v) => { b.label = v; }));
    new obsidian.Setting(c)
      .setName("Icon")
      .setDesc("Optional. A Lucide icon name with an optional color (plus, check:green) or an emoji.")
      .addText((t) => t.setPlaceholder("plus").setValue(b.icon).onChange((v) => { b.icon = v.trim(); }));

    c.createDiv({ cls: "nk-bb-section", text: "When" });
    const when = c.createDiv({ cls: "nk-bb-card nk-bb-when" });
    obsidian.setIcon(when.createSpan({ cls: "nk-bb-card-icon" }), "mouse-pointer-click");
    when.createSpan({ text: "Button is clicked" });

    c.createDiv({ cls: "nk-bb-section", text: "Do" });
    const confirmCard = c.createDiv({ cls: "nk-bb-card" });
    new obsidian.Setting(confirmCard)
      .setName("Show confirmation")
      .addToggle((t) => t.setValue(!!b.confirm).onChange((v) => { b.confirm = v ? (b.confirm || "Are you sure?") : ""; this.draw(); }));
    if (b.confirm) {
      new obsidian.Setting(confirmCard).setName("Confirmation message").addText((t) => t.setValue(b.confirm).onChange((v) => { b.confirm = v || "Are you sure?"; }));
      new obsidian.Setting(confirmCard).setName("Continue button text").addText((t) => t.setPlaceholder("Continue").setValue(b.confirmText || "").onChange((v) => { b.confirmText = v.trim(); }));
    }

    b.steps.forEach((step, i) => this.drawStep(c, step, i));

    const addRow = c.createDiv({ cls: "nk-bb-add" });
    const add = addRow.createEl("button", { cls: "nk-bb-add-btn" });
    obsidian.setIcon(add.createSpan({ cls: "nk-bb-card-icon" }), "plus");
    add.createSpan({ text: "Add action" });
    add.onclick = (ev) => {
      const menu = new obsidian.Menu();
      for (const t of STEP_TYPES) {
        menu.addItem((item) => item.setTitle(t.name).setIcon(t.icon).onClick(() => {
          b.steps.push(this.newStep(t.id));
          this.draw();
        }));
      }
      menu.showAtMouseEvent(ev);
    };

    const foot = c.createDiv({ cls: "nk-bb-foot" });
    const lib = this.opts.library;
    if (lib) {
      foot.createDiv({
        cls: "nk-bb-note",
        text: lib === "builtin"
          ? "Changes apply to this button in the Insert button list. Buttons already on pages keep their own settings."
          : "Changes are saved to My buttons. Buttons already on pages keep their own settings.",
      });
    } else {
      new obsidian.Setting(foot)
        .setName("Save to My buttons")
        .setDesc("Adds it to the Insert button list so you can reuse it on other pages.")
        .addToggle((t) => t.setValue(this.saveToLibrary).onChange((v) => { this.saveToLibrary = v; }));
    }
    const row = foot.createDiv({ cls: "modal-button-container" });
    if (this.opts.onReset) {
      const reset = row.createEl("button", { cls: "nk-bb-reset", text: "Reset to default" });
      reset.onclick = async () => {
        this.finished = true;
        this.close();
        await this.opts.onReset();
      };
    }
    const done = row.createEl("button", { cls: "mod-cta", text: lib ? "Save" : this.editing ? "Done" : "Insert" });
    done.onclick = async () => {
      if (!b.label.trim()) { new obsidian.Notice("Give the button a name first."); return; }
      if (!b.steps.length) { new obsidian.Notice("Add at least one action."); return; }
      const out = Object.assign({}, b, { label: b.label.trim() });
      if (this.saveToLibrary) await this.buttons.saveToLibrary(out);
      this.finished = true;
      this.close();
      this.onDone(out);
    };
    const cancel = row.createEl("button", { text: "Cancel" });
    cancel.onclick = () => this.close();
  }

  newStep(id) {
    if (id === "add-subtask") return { action: id, name: "Subtask", template: DEFAULT_SUBTASK_TEMPLATE, open: "tab" };
    if (id === "add-task") return { action: id, name: "", template: "", open: "tab" };
    if (id === "complete-subtask") return { action: id, status: "Closed" };
    if (id === "adopt-matching") return { action: id, where: [{ property: "Tag", op: "contains", value: "" }] };
    if (id === "edit-properties") return { action: id, changes: [{ property: "Tag", mode: "add", value: "" }] };
    if (id === "edit-matching") return { action: id, base: "", where: [{ property: "file.name", op: "contains", value: "" }], changes: [{ property: "", mode: "set", value: "" }] };
    if (id === "rename") return { action: id, name: "{{title}}" };
    if (id === "insert") return { action: id, text: "- [ ] ", position: "above" };
    return { action: id };
  }

  drawStep(c, step, i) {
    const b = this.btn;
    const type = STEP_TYPE[step.action] || { name: step.action, icon: "help-circle", desc: "" };
    const card = c.createDiv({ cls: "nk-bb-card nk-bb-step" });
    const head = card.createDiv({ cls: "nk-bb-step-head" });
    obsidian.setIcon(head.createSpan({ cls: "nk-bb-card-icon" }), type.icon);
    head.createSpan({ cls: "nk-bb-step-title", text: type.name });
    const tools = head.createDiv({ cls: "nk-bb-step-tools" });
    const tool = (icon, label, fn, disabled) => {
      const t = tools.createDiv({ cls: "clickable-icon" + (disabled ? " is-disabled" : ""), attr: { "aria-label": label } });
      obsidian.setIcon(t, icon);
      if (!disabled) t.onclick = fn;
    };
    tool("arrow-up", "Move up", () => { [b.steps[i - 1], b.steps[i]] = [b.steps[i], b.steps[i - 1]]; this.draw(); }, i === 0);
    tool("arrow-down", "Move down", () => { [b.steps[i + 1], b.steps[i]] = [b.steps[i], b.steps[i + 1]]; this.draw(); }, i === b.steps.length - 1);
    tool("trash-2", "Delete action", () => { b.steps.splice(i, 1); this.draw(); });
    if (type.desc) card.createDiv({ cls: "nk-bb-step-desc", text: type.desc });

    const text = (name, key, placeholder, desc) =>
      new obsidian.Setting(card).setName(name).setDesc(desc || "").addText((t) => t.setPlaceholder(placeholder || "").setValue(step[key] === undefined ? "" : String(step[key])).onChange((v) => { step[key] = v; }));
    const templateField = () => {
      const s = new obsidian.Setting(card).setName("Template").setDesc("A note whose properties and content are copied into the new note.");
      s.addText((t) => {
        t.setPlaceholder("Templates/RM Tasks/RM Sub-task.md").setValue(step.template || "").onChange((v) => { step.template = v.trim(); });
        const listId = "nk-bb-templates-" + Math.random().toString(36).slice(2);
        const dl = card.createEl("datalist", { attr: { id: listId } });
        for (const p of this.templateFiles()) dl.createEl("option", { attr: { value: p } });
        t.inputEl.setAttr("list", listId);
        t.inputEl.addClass("nk-bb-wide");
      });
    };
    const openField = () =>
      new obsidian.Setting(card).setName("Then").addDropdown((d) => d
        .addOption("tab", "Open it in a new tab")
        .addOption("split", "Open it to the right")
        .addOption("none", "Don't open it")
        .setValue(step.open || "tab")
        .onChange((v) => { step.open = v; }));
    const propsField = () => {
      const s = new obsidian.Setting(card).setName("Also set").setDesc("One per line, like  Team: Personal");
      s.addTextArea((t) => {
        t.setPlaceholder("Team: Release Management").setValue(Object.entries(step.properties || {}).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`).join("\n"));
        t.onChange((v) => {
          const props = {};
          for (const line of v.split(/\r?\n/)) {
            const at = line.indexOf(":");
            if (at > 0) props[line.slice(0, at).trim()] = line.slice(at + 1).trim();
          }
          step.properties = props;
        });
      });
    };

    const whereUI = (label) => {
      step.where = asList(step.where);
      card.createDiv({ cls: "nk-bb-step-sub", text: label });
      step.where.forEach((rule, k) => {
        const s = new obsidian.Setting(card).setClass("nk-bb-rule");
        s.addText((t) => t.setPlaceholder("Property (or file.name)").setValue(rule.property || "").onChange((v) => { rule.property = v.trim(); }));
        s.addDropdown((d) => {
          for (const [id, label] of FILTER_OPS) d.addOption(id, label);
          d.setValue(rule.op || "contains").onChange((v) => { rule.op = v; this.draw(); });
        });
        if (!["is-empty", "not-empty"].includes(rule.op)) s.addText((t) => t.setPlaceholder("Value").setValue(rule.value === undefined ? "" : String(rule.value)).onChange((v) => { rule.value = v; }));
        s.addExtraButton((x) => x.setIcon("x").setTooltip("Remove filter").onClick(() => { step.where.splice(k, 1); this.draw(); }));
      });
      new obsidian.Setting(card).addButton((x) => x.setButtonText("Add filter").onClick(() => { step.where.push({ property: "", op: "contains", value: "" }); this.draw(); }));
    };
    const changesUI = () => {
      step.changes = asList(step.changes);
      step.changes.forEach((ch, k) => {
        const s = new obsidian.Setting(card).setClass("nk-bb-rule");
        s.addText((t) => t.setPlaceholder("Property").setValue(ch.property || "").onChange((v) => { ch.property = v.trim(); }));
        s.addDropdown((d) => d
          .addOption("set", "set to")
          .addOption("add", "add")
          .addOption("remove", "remove")
          .addOption("clear", "clear")
          .setValue(ch.mode || "set")
          .onChange((v) => { ch.mode = v; this.draw(); }));
        if (ch.mode !== "clear") s.addText((t) => t.setPlaceholder("Value").setValue(ch.value === undefined ? "" : asString(ch.value)).onChange((v) => { ch.value = v; }));
        s.addExtraButton((x) => x.setIcon("x").setTooltip("Remove").onClick(() => { step.changes.splice(k, 1); this.draw(); }));
      });
      new obsidian.Setting(card).addButton((x) => x.setButtonText("Edit another property").onClick(() => { step.changes.push({ property: "", mode: "set", value: "" }); this.draw(); }));
    };
    switch (step.action) {
      case "add-subtask":
        text("Name", "name", "Subtask", "Use {{title}} for this page's name, {{today:MM-DD-YYYY}} for a date.");
        templateField();
        propsField();
        openField();
        break;
      case "add-task":
        text("Name", "name", "Leave empty to use the template's name");
        templateField();
        propsField();
        openField();
        break;
      case "complete-subtask":
        text("Set status to", "status", "Closed");
        break;
      case "unparent-all":
        break;
      case "adopt-matching":
        whereUI("Tasks in the same database where every filter matches:");
        break;
      case "edit-properties":
        changesUI();
        break;
      case "edit-matching":
        text("Database", "base", "Leave empty for this page's database", "The .base file name, e.g. Backup Strategy.base");
        whereUI("Pages in that database where every filter matches:");
        card.createDiv({ cls: "nk-bb-step-sub", text: "Change on each of them:" });
        changesUI();
        break;
      case "rename":
        text("New name", "name", "1-1 Meeting {{next:tuesday:MM-DD-YYYY}}", "{{title}} = current name, {{today:FORMAT}}, {{next:tuesday:FORMAT}} = the coming Tuesday (today counts), {{next:tuesday+1:FORMAT}} = a week after that.");
        break;
      case "insert": {
        new obsidian.Setting(card).setName("Text").addTextArea((t) => {
          t.setValue(step.text || "").onChange((v) => { step.text = v; });
          t.inputEl.rows = 4;
          t.inputEl.addClass("nk-bb-wide");
        });
        new obsidian.Setting(card).setName("Where").addDropdown((d) => d
          .addOption("above", "Above the button")
          .addOption("below", "Below the button")
          .addOption("top", "Top of the page")
          .setValue(step.position || "above")
          .onChange((v) => { step.position = v; }));
        break;
      }
      default:
        card.createDiv({ cls: "nk-bb-step-sub", text: "This action can only be edited in the code block." });
    }
  }
}

// ---------- Notion-style database templates ----------
//
// Each base ("database") gets its templates from Templates/<base name>/, e.g.
// Templates/RM Tasks/ for RM Tasks.base. A template is an ordinary note: its
// properties and content are copied into the new note, which goes in the base's
// folder with base: [[<base>.base]]. Template settings live in the template's
// own frontmatter, so they sync to every device:
//   title: Update Pilot Tracking {{today:MM/DD/YYYY}}   the new note's title
//   template-default: true                             the New button / board + use it
//   template-repeat: weekly on wed at 08:00            make one on a schedule
//   template-repeat-last: 2026-11-25T08:00             last scheduled run made
//   template-repeat-catch-up: latest                   missed runs: all (default) or latest
// Repeats run while Obsidian is open; runs missed while every device was off are made
// the next time Obsidian starts or comes back to the foreground (after a short wait
// so sync can bring in notes another device already made). Each scheduled note gets
// template-run: <database>/<template>@<time>, and a run that already has a note is skipped.
// See docs/templates.md.

const TEMPLATES_ROOT = "Templates";
const RUN_KEY = "template-run";
const REPEAT_KEY = "template-repeat";
const REPEAT_LAST_KEY = "template-repeat-last";
const REPEAT_CATCHUP_KEY = "template-repeat-catch-up";
const DEFAULT_KEY = "template-default";
const ORDER_KEY = "template-order";
// notes the Notion importer made from database templates (2026-11-25 import); replaced by Templates/<database>/
const IMPORTED_TEMPLATE_COPIES = [
  "Notion/Backup Strategy/Backup Strategy GitHub.md",
  "Notion/Backup Strategy/Backup Strategy Google Drive.md",
  "Notion/Backup Strategy/Backup Strategy WD My Passport USB Drive.md",
  "Notion/Backup Tasks/Backup Tasks New Backup Configuration.md",
  "Notion/Backup Tasks/Backup Tasks New Non-Steam Game Save Data Backup (Steam Deck).md",
  "Notion/Backup Tasks/Backup Tasks Scheduled FreeFileSync Backup @Today.md",
  "Notion/Backup Tasks/Backup Tasks Scheduled Steam Deck Backup @Today.md",
  "Notion/Notes Database/Notes Database 1-1 Meeting.md",
  "Notion/Notes Database/Notes Database CCB Meeting.md",
  "Notion/Notes Database/Notes Database Card Processing Alignment.md",
  "Notion/Notes Database/Notes Database Default.md",
  "Notion/Notes Database/Notes Database MB Standup.md",
  "Notion/Notes Database/Notes Database Octopus Review.md",
  "Notion/Notes Database/Notes Database Product Development Lifecycle.md",
  "Notion/Notes Database/Notes Database Production Meeting.md",
  "Notion/Notes Database/Notes Database RM Grooming.md",
  "Notion/Notes Database/Notes Database RM Review (Monthly).md",
  "Notion/Notes Database/Notes Database RM Sprint Review.md",
  "Notion/Notes Database/Notes Database RM Standup.md",
  "Notion/Notes Database/Notes Database Regulatory Work Items.md",
  "Notion/Notes Database/Notes Database Release Planning.md",
  "Notion/Notes Database/Notes Database SPR Review & Approval.md",
  "Notion/RM Tasks/RM Tasks APCS Release Planning.md",
  "Notion/RM Tasks/RM Tasks Azul Zulu JRE New Version testing (deprecated).md",
  "Notion/RM Tasks/RM Tasks Azul Zulu JRE New Version testing.md",
  "Notion/RM Tasks/RM Tasks Backlog-Blocked Item Grooming @Today.md",
  "Notion/RM Tasks/RM Tasks Button Automation Library.md",
  "Notion/RM Tasks/RM Tasks Chef Testing - Expedited.md",
  "Notion/RM Tasks/RM Tasks Chef Testing - New Cookbook.md",
  "Notion/RM Tasks/RM Tasks Chef.Cookbook.md",
  "Notion/RM Tasks/RM Tasks Chef.Profile.Waivers Testing.md",
  "Notion/RM Tasks/RM Tasks Chef.Profile.~ Testing.md",
  "Notion/RM Tasks/RM Tasks Customer communication.md",
  "Notion/RM Tasks/RM Tasks Documentation and Learning.md",
  "Notion/RM Tasks/RM Tasks End of Sales-End of Support.md",
  "Notion/RM Tasks/RM Tasks Expedite.md",
  "Notion/RM Tasks/RM Tasks Eyecon Quarterly Update.md",
  "Notion/RM Tasks/RM Tasks FO Data Testing.md",
  "Notion/RM Tasks/RM Tasks General Testing.md",
  "Notion/RM Tasks/RM Tasks Merge Day Feature Flag Check -.md",
  "Notion/RM Tasks/RM Tasks New SPC Release (Tasks 1-4).md",
  "Notion/RM Tasks/RM Tasks New feature flag.md",
  "Notion/RM Tasks/RM Tasks New iOS release review-testing (deprecated 2).md",
  "Notion/RM Tasks/RM Tasks New iOS release review-testing.md",
  "Notion/RM Tasks/RM Tasks New iOS release test (Deprecated).md",
  "Notion/RM Tasks/RM Tasks PDLC meeting - prep.md",
  "Notion/RM Tasks/RM Tasks PDLC post-meeting follow-up.md",
  "Notion/RM Tasks/RM Tasks PMPClassic Release.md",
  "Notion/RM Tasks/RM Tasks Product Development Lifecycle meeting -.md",
  "Notion/RM Tasks/RM Tasks RM Install Request -.md",
  "Notion/RM Tasks/RM Tasks RM Review Slide-Script @Today.md",
  "Notion/RM Tasks/RM Tasks RM Sub-task.md",
  "Notion/RM Tasks/RM Tasks RP - Create RM work item and SPR.md",
  "Notion/RM Tasks/RM Tasks RP - Create release planning document.md",
  "Notion/RM Tasks/RM Tasks RP - Get initial list of candidate sites.md",
  "Notion/RM Tasks/RM Tasks RP - Hold meeting and update document-SPR-Notion-Pilot board.md",
  "Notion/RM Tasks/RM Tasks RP - Request documentation and approval.md",
  "Notion/RM Tasks/RM Tasks RP - Schedule release planning meeting.md",
  "Notion/RM Tasks/RM Tasks Regulatory Item Review @Today.md",
  "Notion/RM Tasks/RM Tasks Release Planning (deprecated).md",
  "Notion/RM Tasks/RM Tasks Release Planning.md",
  "Notion/RM Tasks/RM Tasks SPC Upgrades for Local Alpha (deprecated).md",
  "Notion/RM Tasks/RM Tasks SPC Upgrades for Local Alpha - CMH (deprecated) 1.md",
  "Notion/RM Tasks/RM Tasks SPC Upgrades for Local Alpha - CMH (deprecated).md",
  "Notion/RM Tasks/RM Tasks SPC Upgrades for Local Alpha - Generic.md",
  "Notion/RM Tasks/RM Tasks SPC Upgrades for Local Alpha - Spalitto’s.md",
  "Notion/RM Tasks/RM Tasks SPC Upgrades for Local Alpha - Swope.md",
  "Notion/RM Tasks/RM Tasks SPC WS Upgrade to Middleton.md",
  "Notion/RM Tasks/RM Tasks SPCentral WS Alpha-Beta Release.md",
  "Notion/RM Tasks/RM Tasks Task.md",
  "Notion/RM Tasks/RM Tasks Update Pilot Tracking Document-Slide @Today.md",
  "Notion/RM Tasks/RM Tasks Update Product Dev Priority Review Meeting slide @Today.md",
  "Notion/RM Tasks/RM Tasks Waiting for CCB meeting.md",
  "Notion/RM Tasks/RM Tasks Waiting to update BCM.md",
  "Notion/RM Tasks/RM Tasks iOS-Android Developer Update.md",
  "Notion/To-Do List/To-Do List New Task.md",
];
const SLOT_FORMAT = "YYYY-MM-DDTHH:mm";
const MAX_CATCH_UP = 60;
const DAY_ABBR = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_LABEL = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ORDINALS = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th" };
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ----- repeat rules -----
//   daily at 08:00                 every 2 days at 08:00 from 2026-11-27
//   weekdays at 08:00
//   weekly on mon, wed at 08:00    every 2 weeks on fri at 09:00 from 2026-11-27
//   monthly on day 1 at 06:00      every 3 months on day 1 at 06:00 from 2026-10-01
//   monthly on last day at 17:00
//   yearly on 01-15 at 09:00

function parseRepeat(raw) {
  if (raw === undefined || raw === null || raw === false) return null;
  let t = String(raw).trim().toLowerCase().replace(/\s+/g, " ");
  if (!t || t === "off" || t === "none" || t === "false") return null;
  const r = { freq: null, every: 1, days: [], monthDay: 1, month: 1, time: "09:00", from: null };
  let m = t.match(/\s+from (\d{4}-\d{2}-\d{2})$/);
  if (m) { r.from = m[1]; t = t.slice(0, m.index); }
  m = t.match(/\s+at (\d{1,2})(?::(\d{2}))? ?(am|pm)?$/);
  if (m) {
    let h = Number(m[1]);
    if (m[3] === "pm" && h < 12) h += 12;
    if (m[3] === "am" && h === 12) h = 0;
    r.time = `${String(Math.min(h, 23)).padStart(2, "0")}:${m[2] || "00"}`;
    t = t.slice(0, m.index);
  }
  m = t.match(/^every (\d+) (day|week|month|year)s?(?: (.*))?$/);
  let rest = "";
  if (m) { r.every = Math.max(1, Number(m[1])); r.freq = m[2]; rest = m[3] || ""; }
  else if ((m = t.match(/^(daily|weekdays|weekly|monthly|quarterly|yearly|annually)(?: (.*))?$/))) {
    r.freq = { daily: "day", weekdays: "weekdays", weekly: "week", monthly: "month", quarterly: "month", yearly: "year", annually: "year" }[m[1]];
    if (m[1] === "quarterly") r.every = 3;
    rest = m[2] || "";
  } else return null;
  if (r.freq === "week") {
    r.days = (rest.replace(/^on /, "").match(/[a-z]+/g) || []).map((d) => DAY_ABBR.indexOf(d.slice(0, 3))).filter((d) => d >= 0);
    if (!r.days.length) r.days = [r.from ? obsidian.moment(r.from).day() : 1];
    r.days = [...new Set(r.days)].sort();
  } else if (r.freq === "month") {
    const wk = rest.match(/(1st|2nd|3rd|4th|5th|first|second|third|fourth|fifth|last) (sun|mon|tue|wed|thu|fri|sat)[a-z]*/);
    if (wk) {
      const n = { "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4, "5th": 5, fifth: 5, last: "last" }[wk[1]];
      r.weekOfMonth = n;
      r.weekday = DAY_ABBR.indexOf(wk[2]);
    } else {
      const d = rest.match(/(last|\d{1,2})/);
      r.monthDay = d ? (d[1] === "last" ? "last" : Math.min(31, Math.max(1, Number(d[1])))) : 1;
    }
  } else if (r.freq === "year") {
    const d = rest.match(/(\d{1,2})-(\d{1,2})/);
    if (d) { r.month = Math.min(12, Number(d[1])); r.monthDay = Math.min(31, Number(d[2])); }
  }
  return r;
}

function repeatToString(r) {
  if (!r || !r.freq) return "";
  const at = ` at ${r.time || "09:00"}`;
  const n = Number(r.every) || 1;
  const from = n > 1 && r.from ? ` from ${r.from}` : "";
  const pad = (x) => String(x).padStart(2, "0");
  switch (r.freq) {
    case "day": return (n > 1 ? `every ${n} days` : "daily") + at + from;
    case "weekdays": return "weekdays" + at;
    case "week": return (n > 1 ? `every ${n} weeks` : "weekly") + ` on ${(r.days.length ? r.days : [1]).map((d) => DAY_ABBR[d]).join(", ")}` + at + from;
    case "month": return (n > 1 ? `every ${n} months` : "monthly") + ` on ${r.weekOfMonth ? `${r.weekOfMonth === "last" ? "last" : ORDINALS[r.weekOfMonth]} ${DAY_ABBR[r.weekday]}` : r.monthDay === "last" ? "last day" : "day " + r.monthDay}` + at + from;
    case "year": return (n > 1 ? `every ${n} years` : "yearly") + ` on ${pad(r.month)}-${pad(r.monthDay)}` + at + from;
  }
  return "";
}

function formatTime(time) {
  return obsidian.moment(time || "09:00", "HH:mm").format("h:mm A");
}

// "Every month on day 1 at 7:00 AM · next Tue Dec 1, 7:00 AM"
function repeatSummary(r) {
  const next = r ? nextRepeat(r, obsidian.moment()) : null;
  return `${describeRepeat(r)}${next ? ` · next ${next.format("ddd MMM D, h:mm A")}` : ""}`;
}

function describeRepeat(r) {
  if (!r) return "Doesn't repeat";
  const n = Number(r.every) || 1;
  const at = ` at ${formatTime(r.time)}`;
  const ord = (d) => obsidian.moment.localeData().ordinal(Number(d));
  switch (r.freq) {
    case "day": return (n > 1 ? `Every ${n} days` : "Every day") + at;
    case "weekdays": return "Every weekday" + at;
    case "week": return (n > 1 ? `Every ${n} weeks` : "Every week") + " on " + r.days.map((d) => DAY_LABEL[d]).join(", ") + at;
    case "month": {
      const on = r.weekOfMonth ? `the ${r.weekOfMonth === "last" ? "last" : ORDINALS[r.weekOfMonth]} ${DAY_LABEL[r.weekday]}` : r.monthDay === "last" ? "the last day" : "the " + ord(r.monthDay);
      return (n === 3 ? "Every quarter" : n > 1 ? `Every ${n} months` : "Every month") + ` on ${on}` + at;
    }
    case "year": return (n > 1 ? `Every ${n} years` : "Every year") + ` on ${MONTH_ABBR[r.month - 1]} ${r.monthDay}` + at;
  }
  return "Doesn't repeat";
}

function repeatMatchesDay(r, day) {
  const from = r.from ? obsidian.moment(r.from, "YYYY-MM-DD").startOf("day") : null;
  const n = Number(r.every) || 1;
  switch (r.freq) {
    case "day":
      return !from || n === 1 ? true : day.diff(from, "days") % n === 0 && !day.isBefore(from);
    case "weekdays":
      return day.day() >= 1 && day.day() <= 5;
    case "week": {
      if (!r.days.includes(day.day())) return false;
      if (n === 1 || !from) return true;
      const weeks = Math.round(day.clone().startOf("week").diff(from.clone().startOf("week"), "days") / 7);
      return weeks >= 0 && weeks % n === 0;
    }
    case "month": {
      const last = day.daysInMonth();
      if (r.weekOfMonth) {
        if (day.day() !== r.weekday) return false;
        if (r.weekOfMonth === "last" ? day.date() + 7 <= last : Math.ceil(day.date() / 7) !== r.weekOfMonth) return false;
      } else {
        const want = r.monthDay === "last" ? last : Math.min(Number(r.monthDay) || 1, last);
        if (day.date() !== want) return false;
      }
      if (n === 1 || !from) return true;
      const months = (day.year() - from.year()) * 12 + (day.month() - from.month());
      return months >= 0 && months % n === 0;
    }
    case "year": {
      if (day.month() + 1 !== r.month) return false;
      if (day.date() !== Math.min(r.monthDay, day.daysInMonth())) return false;
      return n === 1 || !from || ((day.year() - from.year()) >= 0 && (day.year() - from.year()) % n === 0);
    }
  }
  return false;
}

// the first scheduled time strictly after `after`
function nextRepeat(r, after) {
  if (!r) return null;
  const [h, mi] = String(r.time || "09:00").split(":").map(Number);
  let day = obsidian.moment(after).startOf("day");
  if (r.from && day.isBefore(obsidian.moment(r.from, "YYYY-MM-DD"))) day = obsidian.moment(r.from, "YYYY-MM-DD").startOf("day");
  for (let i = 0; i < 366 * Math.max(1, r.freq === "year" ? r.every : 1) + 400; i++) {
    if (repeatMatchesDay(r, day)) {
      const at = day.clone().hour(h || 0).minute(mi || 0).second(0).millisecond(0);
      if (at.isAfter(after)) return at;
    }
    day.add(1, "day");
  }
  return null;
}

// ----- the library -----

class TemplateLibrary {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.running = false;
    this.readyAt = 0;
  }

  get root() {
    return obsidian.normalizePath(this.plugin.settings.templatesFolder || TEMPLATES_ROOT);
  }
  get delaySeconds() {
    const v = Number(this.plugin.settings.repeatDelaySeconds);
    return Number.isFinite(v) && v >= 0 ? v : 15;
  }

  load() {
    const p = this.plugin;
    p.addCommand({ id: "new-from-template", name: "New note from template", callback: () => this.openPicker() });
    p.addCommand({ id: "manage-templates", name: "Manage templates", callback: () => this.openManager() });
    p.addCommand({ id: "run-repeating-templates", name: "Make any due repeating-template notes now", callback: () => this.runDue(true) });
    p.addRibbonIcon("copy-plus", "New note from template", () => this.openPicker());
    p.addCommand({ id: "trash-imported-template-copies", name: "Move the Notion importer's template copies to trash", callback: () => this.trashImportedCopies() });
    // repeats: after start-up (and after coming back to the foreground) wait for sync, then catch up
    this.app.workspace.onLayoutReady(() => this.scheduleCheck());
    p.registerDomEvent(document, "visibilitychange", () => { if (document.visibilityState === "visible") this.scheduleCheck(); });
    p.registerInterval(window.setInterval(() => { if (Date.now() >= this.readyAt) this.runDue(false); }, 60 * 1000));
    // "You're editing a template" banner on template notes
    const refresh = obsidian.debounce(() => this.refreshBanners(), 100, true);
    p.registerEvent(this.app.workspace.on("layout-change", refresh));
    p.registerEvent(this.app.workspace.on("file-open", refresh));
    p.registerEvent(this.app.metadataCache.on("changed", (f) => { if (f.path.startsWith(this.root + "/")) refresh(); }));
    p.registerEvent(this.app.vault.on("rename", refresh));
    this.app.workspace.onLayoutReady(refresh);
    // template notes never show in a database's views (Notion keeps templates out of the table too)
    this.app.workspace.onLayoutReady(() => window.setTimeout(() => this.hideTemplatesEverywhere(), 2000));
  }

  // ----- keep templates out of the bases -----

  async hideTemplatesEverywhere() {
    for (const db of this.databases()) await this.hideTemplatesIn(db.base);
  }

  // adds `not: file.inFolder("Templates")` to the base's top-level filters (all its views), once
  async hideTemplatesIn(baseFile) {
    if (!(baseFile instanceof obsidian.TFile)) return;
    try {
      await this.app.vault.process(baseFile, (text) => hideFolderInBase(text, this.root));
    } catch (e) {
      console.error("[notion-style-kanban] couldn't add the templates filter to " + baseFile.path, e);
    }
  }

  // ----- one-time clean-up -----

  // the Notion importer also saved each template as an ordinary note in its database folder
  trashImportedCopies() {
    const files = IMPORTED_TEMPLATE_COPIES.map((p) => this.app.vault.getAbstractFileByPath(p)).filter((f) => f instanceof obsidian.TFile);
    if (!files.length) { new obsidian.Notice("No imported template copies left."); return; }
    new ConfirmModal(this.app, "Remove imported template copies",
      `Move ${files.length} notes the Notion importer made from your templates (like "${files[0].basename}") to Obsidian's trash? Your templates in ${this.root}/ aren't touched, and the notes can be restored from the .trash folder.`,
      "Move to trash", async () => {
        let n = 0;
        for (const f of files) { try { await this.app.vault.trash(f, false); n++; } catch (e) { console.error("[notion-style-kanban] trash", f.path, e); } }
        new obsidian.Notice(`Moved ${n} imported template cop${n === 1 ? "y" : "ies"} to the trash.`);
      }).open();
  }

  // ----- template banner -----

  refreshBanners() {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!view || !view.containerEl || !view.contentEl) continue;
      const info = view.file ? this.templateInfo(view.file) : null;
      let banner = view.containerEl.querySelector(":scope > .nk-tpl-banner");
      if (!info) { if (banner) banner.remove(); continue; }
      const sig = [info.db.name, info.t.file.path, info.t.fm[REPEAT_KEY] || "", info.t.isDefault].join("|");
      if (banner && banner.dataset.sig === sig) continue;
      if (banner) banner.remove();
      banner = this.renderBanner(info);
      banner.dataset.sig = sig;
      view.containerEl.insertBefore(banner, view.contentEl);
    }
  }

  removeBanners() {
    document.querySelectorAll(".nk-tpl-banner").forEach((el) => el.remove());
  }

  renderBanner({ db, t }) {
    const el = createDiv({ cls: "nk-tpl-banner" });
    const inner = el.createDiv({ cls: "nk-tpl-banner-inner" });
    inner.createSpan({ text: "You’re editing a template in" });
    const link = inner.createEl("a", { cls: "nk-tpl-banner-db", href: "#" });
    setIconSafe(link.createSpan({ cls: "nk-tpl-banner-db-icon" }), ["table-2", "table"]);
    link.createSpan({ text: db.name });
    link.addEventListener("click", (e) => { e.preventDefault(); this.app.workspace.getLeaf(false).openFile(db.base); });
    const help = inner.createSpan({ cls: "nk-tpl-banner-help", attr: { "aria-label": "Changes here apply to new notes made from this template. Notes already made from it don't change." } });
    setIconSafe(help, ["help-circle", "circle-help"]);
    if (t.isDefault) inner.createSpan({ cls: "nk-tpl-banner-badge", text: "Default" });
    const btn = inner.createEl("button", { cls: "nk-tpl-banner-repeat" + (t.repeat ? " is-on" : "") });
    setIconSafe(btn.createSpan({ cls: "nk-tpl-banner-repeat-icon" }), ["repeat"]);
    btn.createSpan({ text: t.repeat ? `Duplicate ${describeRepeat(t.repeat).replace(/^Every/, "every")}` : "Repeat" });
    setIconSafe(btn.createSpan({ cls: "nk-tpl-banner-chevron" }), ["chevron-down"]);
    if (t.repeat) {
      const next = nextRepeat(t.repeat, obsidian.moment());
      if (next) btn.setAttr("aria-label", `Next: ${next.format("ddd MMM D, h:mm A")}`);
    }
    btn.addEventListener("click", () => {
      const fresh = this.templateInfo(t.file);
      new RepeatModal(this, fresh ? fresh.t : t, () => this.refreshBanners()).open();
    });
    return el;
  }

  scheduleCheck() {
    const ms = this.delaySeconds * 1000;
    this.readyAt = Date.now() + ms;
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; this.runDue(false); }, ms);
  }

  unload() {
    if (this.timer) window.clearTimeout(this.timer);
    this.removeBanners();
  }

  // ----- databases and their templates -----

  fm(file) {
    const c = this.app.metadataCache.getFileCache(file);
    return (c && c.frontmatter) || {};
  }

  databases() {
    const out = [];
    for (const f of this.app.vault.getFiles()) {
      if (f.extension !== "base") continue;
      const folder = this.app.vault.getAbstractFileByPath(obsidian.normalizePath(`${this.root}/${f.basename}`));
      if (!(folder instanceof obsidian.TFolder)) continue;
      out.push(this.dbFor(f, folder));
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  dbFor(baseFile, folder) {
    return {
      name: baseFile.basename,
      base: baseFile,
      folderPath: folder ? folder.path : obsidian.normalizePath(`${this.root}/${baseFile.basename}`),
      notesFolder: baseFile.parent ? baseFile.parent.path : "",
      baseLink: `[[${baseFile.name}]]`,
    };
  }

  dbForBase(baseFile) {
    if (!baseFile) return null;
    const folder = this.app.vault.getAbstractFileByPath(obsidian.normalizePath(`${this.root}/${baseFile.basename}`));
    return this.dbFor(baseFile, folder instanceof obsidian.TFolder ? folder : null);
  }

  templates(db) {
    const prefix = db.folderPath + "/";
    const list = this.app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(prefix));
    const name = (f) => f.path.slice(prefix.length).replace(/\.md$/, "");
    return list
      .map((f) => ({ file: f, name: name(f), fm: this.fm(f) }))
      .map((t) => Object.assign(t, {
        isDefault: t.fm[DEFAULT_KEY] === true || String(t.fm[DEFAULT_KEY]).toLowerCase() === "true",
        repeat: parseRepeat(t.fm[REPEAT_KEY]),
        order: Number.isFinite(Number(t.fm[ORDER_KEY])) && t.fm[ORDER_KEY] !== null && t.fm[ORDER_KEY] !== "" ? Number(t.fm[ORDER_KEY]) : Infinity,
      }))
      // the order set by dragging in Manage templates; templates never placed go last, default first
      .sort((a, b) => (a.order === b.order ? 0 : a.order < b.order ? -1 : 1) || (b.isDefault - a.isDefault) || a.name.localeCompare(b.name));
  }

  // Manage templates drag-and-drop: write 1..n to template-order (only where it changed)
  async setOrder(list) {
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.order === i + 1) continue;
      await this.app.fileManager.processFrontMatter(t.file, (fm) => { fm[ORDER_KEY] = i + 1; });
    }
  }

  // the database and template entry for a template note (null if the note isn't one)
  templateInfo(file) {
    if (!(file instanceof obsidian.TFile) || file.extension !== "md") return null;
    const root = this.root + "/";
    if (!file.path.startsWith(root)) return null;
    const dbName = file.path.slice(root.length).split("/")[0];
    const base = this.app.vault.getFiles().find((f) => f.extension === "base" && f.basename === dbName);
    if (!base) return null;
    const db = this.dbForBase(base);
    const t = this.templates(db).find((x) => x.file.path === file.path);
    return t ? { db, t } : null;
  }

  defaultTemplate(db) {
    return db ? this.templates(db).find((t) => t.isDefault) || null : null;
  }

  templateIcon(t) {
    return t.fm.icon ? String(t.fm.icon) : "";
  }

  // ----- making notes -----

  // opts: { now (moment), open: "tab" | "none", properties: {}, runId }
  async create(db, tpl, opts) {
    opts = opts || {};
    const now = opts.now || null;
    const read = tpl ? await this.plugin.noteButtons.readTemplate(tpl.file.path) : { fm: {}, body: "" };
    const rawTitle = opts.title !== undefined ? opts.title : read.fm[TITLE_KEY] !== undefined ? String(read.fm[TITLE_KEY] || "") : tpl ? tpl.file.basename : "";
    const title = expandVars(rawTitle, null, now).replace(/\s+/g, " ").trim();
    const folder = db.notesFolder;
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    const note = await this.app.vault.create(uniqueNotePath(this.app, folder, safeFileName(title || "Untitled")), withPropertiesBlock(expandBody(read.body || "", null, now)));
    if (read.path) await this.plugin.folds.copyFromTemplate(read.path, note.path);
    await this.app.fileManager.processFrontMatter(note, (fm) => {
      for (const [k, v] of Object.entries(read.fm)) if (!skipTemplateKey(k)) fm[k] = expandValue(v, null, now);
      fm[TITLE_KEY] = title;
      fm.base = db.baseLink;
      for (const [k, v] of Object.entries(opts.properties || {})) fm[k] = v;
      if (opts.runId) fm[RUN_KEY] = opts.runId;
    });
    if (opts.open !== "none") {
      // an empty title (or one ending in " - ", Notion's "finish typing the name") gets the cursor
      if (!title || / [-–:]$/.test(rawTitle.trimEnd())) this.plugin.focusTitlePath = note.path;
      const leaf = this.app.workspace.getLeaf("tab");
      await leaf.openFile(note, { state: { mode: "source" } });
    }
    return note;
  }

  async guard(fn) {
    try { return await fn(); } catch (e) {
      console.error("[notion-style-kanban] templates", e);
      new obsidian.Notice("Template failed: " + (e && e.message ? e.message : e));
    }
  }

  // ----- menus -----

  // the Notion "New ▾" menu for one database
  showNewMenu(db, ev, extra) {
    const menu = new obsidian.Menu();
    const list = this.templates(db);
    for (const t of list) {
      menu.addItem((i) => {
        i.setTitle(t.name + (t.isDefault ? "  (default)" : "") + (t.repeat ? "  ↻" : ""))
          .setIcon(t.repeat ? "repeat" : "file-text")
          .onClick(() => this.guard(() => this.create(db, t, extra)));
        const ic = this.templateIcon(t);
        if (ic && i.iconEl) { i.iconEl.empty(); if (!renderIconValue(i.iconEl, ic)) setIconSafe(i.iconEl, ["file-text"]); }
      });
    }
    if (list.length) menu.addSeparator();
    menu.addItem((i) => i.setTitle("Empty page").setIcon("file").onClick(() => this.guard(() => this.create(db, null, Object.assign({ title: "" }, extra || {})))));
    menu.addItem((i) => i.setTitle("New template").setIcon("plus").onClick(() => this.guard(() => this.newTemplate(db))));
    menu.addItem((i) => i.setTitle("Manage templates…").setIcon("settings").onClick(() => this.openManager(db)));
    if (ev instanceof MouseEvent) menu.showAtMouseEvent(ev);
    else if (ev && ev.getBoundingClientRect) { const r = ev.getBoundingClientRect(); menu.showAtPosition({ x: r.left, y: r.bottom + 4 }); }
    else menu.showAtPosition({ x: window.innerWidth / 2, y: 120 });
  }

  // the main "New" button: the default template, or an empty page
  async newDefault(db, extra) {
    const t = this.defaultTemplate(db);
    return this.create(db, t, Object.assign(t ? {} : { title: "" }, extra || {}));
  }

  openPicker() {
    const items = [];
    for (const db of this.databases()) {
      for (const t of this.templates(db)) items.push({ db, t });
      items.push({ db, t: null });
    }
    if (!items.length) {
      new obsidian.Notice(`No templates yet. Put templates in ${this.root}/<base name>/, or use "Manage templates".`);
      return;
    }
    new TemplatePickerModal(this, items).open();
  }

  openManager(db) {
    const dbs = this.databases();
    if (!db) {
      const active = this.app.workspace.getActiveFile();
      if (active && active.extension === "base") db = this.dbForBase(active);
      else if (active) {
        const base = parseLink(asString(this.fm(active).base)).linkpath;
        const bf = base ? this.app.metadataCache.getFirstLinkpathDest(base, active.path) : null;
        if (bf) db = this.dbForBase(bf);
      }
    }
    if (!db) db = dbs[0];
    if (!db) {
      const bases = this.app.vault.getFiles().filter((f) => f.extension === "base");
      if (!bases.length) return new obsidian.Notice("No bases in this vault yet.");
      db = this.dbForBase(bases[0]);
    }
    new TemplateManagerModal(this, db).open();
  }

  async newTemplate(db, name) {
    await this.ensureFolder(db.folderPath);
    await this.hideTemplatesIn(db.base);
    const path = uniqueNotePath(this.app, db.folderPath, safeFileName(name || "New template"));
    const file = await this.app.vault.create(path, "");
    await this.app.fileManager.processFrontMatter(file, (fm) => { fm[TITLE_KEY] = ""; });
    this.plugin.focusTitlePath = null;
    await this.app.workspace.getLeaf("tab").openFile(file, { state: { mode: "source" } });
    new obsidian.Notice("New template: rename the file to name the template. Its title property becomes the new note's title.");
    return file;
  }

  async ensureFolder(path) {
    const parts = path.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const p = parts.slice(0, i).join("/");
      if (!this.app.vault.getAbstractFileByPath(p)) await this.app.vault.createFolder(p);
    }
  }

  async setDefault(db, tpl) {
    for (const t of this.templates(db)) {
      const want = !!tpl && t.file.path === tpl.file.path && !t.isDefault;
      if (want === t.isDefault) continue;
      await this.app.fileManager.processFrontMatter(t.file, (fm) => { if (want) fm[DEFAULT_KEY] = true; else delete fm[DEFAULT_KEY]; });
    }
  }

  async duplicate(db, tpl) {
    const text = await this.app.vault.read(tpl.file);
    const folder = tpl.file.parent ? tpl.file.parent.path : db.folderPath;
    const file = await this.app.vault.create(uniqueNotePath(this.app, folder, tpl.file.basename + " copy"), text);
    this.plugin.folds.copyExact(tpl.file.path, file.path);
    await this.app.fileManager.processFrontMatter(file, (fm) => { delete fm[DEFAULT_KEY]; delete fm[REPEAT_KEY]; delete fm[REPEAT_LAST_KEY]; });
    return file;
  }

  async setRepeat(tpl, rule, catchUp) {
    const str = repeatToString(rule);
    await this.app.fileManager.processFrontMatter(tpl.file, (fm) => {
      const before = fm[REPEAT_KEY];
      if (!str) { delete fm[REPEAT_KEY]; delete fm[REPEAT_LAST_KEY]; delete fm[REPEAT_CATCHUP_KEY]; return; }
      fm[REPEAT_KEY] = str;
      // a new or changed schedule starts from now: no notes for times before it was set
      if (before !== str || !fm[REPEAT_LAST_KEY]) fm[REPEAT_LAST_KEY] = obsidian.moment().format(SLOT_FORMAT);
      if (catchUp === "latest") fm[REPEAT_CATCHUP_KEY] = "latest"; else delete fm[REPEAT_CATCHUP_KEY];
    });
  }

  // ----- repeats -----

  // the next scheduled runs of repeating templates that mention you, for the phone-push list:
  // the worker pushes them on time even if Obsidian is closed everywhere (the note is made when
  // Obsidian next opens). [{ runId, fireAt, title, text, db }]
  upcomingMentionRuns(until, perTemplate) {
    const rc = this.plugin.reminders;
    if (!rc || !rc.templateMentions.size) return [];
    const out = [];
    const now = obsidian.moment();
    for (const db of this.databases()) {
      for (const t of this.templates(db)) {
        const mention = t.repeat && rc.templateMentions.get(t.file.path);
        if (!mention) continue;
        const lastRaw = t.fm[REPEAT_LAST_KEY];
        const last = lastRaw ? obsidian.moment(String(lastRaw), [SLOT_FORMAT, "YYYY-MM-DDTHH:mm:ss", "YYYY-MM-DD HH:mm", "YYYY-MM-DD"]) : null;
        let s = nextRepeat(t.repeat, last && last.isValid() && last.isAfter(now) ? last : now);
        const rawTitle = t.fm[TITLE_KEY] !== undefined ? String(t.fm[TITLE_KEY] || "") : t.file.basename;
        for (let n = 0; s && n < (perTemplate || 10) && s.valueOf() < until; n++) {
          out.push({
            runId: `${db.name}/${t.name}@${s.format(SLOT_FORMAT)}`,
            fireAt: s.valueOf(),
            title: expandVars(rawTitle, null, s).replace(/\s+/g, " ").trim() || t.name,
            text: mention.text || "Mentioned you",
            db,
          });
          s = nextRepeat(t.repeat, s);
        }
      }
    }
    return out;
  }

  runIds() {
    const ids = new Set();
    for (const f of this.app.vault.getMarkdownFiles()) {
      const v = this.fm(f)[RUN_KEY];
      if (v) ids.add(String(v));
    }
    return ids;
  }

  async runDue(manual) {
    if (this.running) return;
    this.running = true;
    let made = 0;
    const createdRuns = [];
    try {
      const now = obsidian.moment();
      let ids = null;
      for (const db of this.databases()) {
        for (const t of this.templates(db)) {
          if (!t.repeat) continue;
          const lastRaw = t.fm[REPEAT_LAST_KEY];
          const last = lastRaw ? obsidian.moment(String(lastRaw), [SLOT_FORMAT, "YYYY-MM-DDTHH:mm:ss", "YYYY-MM-DD HH:mm", "YYYY-MM-DD"]) : null;
          if (!last || !last.isValid()) {
            // first time this device sees the schedule: start from now
            await this.app.fileManager.processFrontMatter(t.file, (fm) => { fm[REPEAT_LAST_KEY] = now.format(SLOT_FORMAT); });
            continue;
          }
          let due = [];
          let s = nextRepeat(t.repeat, last);
          while (s && !s.isAfter(now) && due.length < 1000) { due.push(s); s = nextRepeat(t.repeat, s); }
          if (!due.length) continue;
          const newest = due[due.length - 1];
          if (String(t.fm[REPEAT_CATCHUP_KEY] || "").toLowerCase() === "latest") due = [newest];
          else if (due.length > MAX_CATCH_UP) due = due.slice(-MAX_CATCH_UP);
          if (!ids) ids = this.runIds();
          for (const slot of due) {
            const runId = `${db.name}/${t.name}@${slot.format(SLOT_FORMAT)}`;
            if (ids.has(runId)) continue;
            const note = await this.create(db, t, { now: slot, open: "none", runId });
            createdRuns.push({ note, slot, runId });
            ids.add(runId);
            made++;
          }
          await this.app.fileManager.processFrontMatter(t.file, (fm) => { fm[REPEAT_LAST_KEY] = newest.format(SLOT_FORMAT); });
        }
      }
    } catch (e) {
      console.error("[notion-style-kanban] repeating templates", e);
      new obsidian.Notice("Repeating templates failed: " + (e && e.message ? e.message : e));
    } finally {
      this.running = false;
    }
    if (made) new obsidian.Notice(`Made ${made} note${made === 1 ? "" : "s"} from repeating templates`);
    if (createdRuns.length && this.plugin.reminders) {
      try { await this.plugin.reminders.addMentions(createdRuns); } catch (e) { console.error("[notion-style-kanban] mention notifications", e); }
    }
    else if (manual) new obsidian.Notice("No repeating templates are due.");
  }
}

class TemplatePickerModal extends obsidian.FuzzySuggestModal {
  constructor(lib, items) {
    super(lib.app);
    this.lib = lib;
    this.items = items;
    this.setPlaceholder("New note from template…");
  }
  getItems() { return this.items; }
  getItemText(it) { return `${it.db.name} › ${it.t ? it.t.name : "Empty page"}`; }
  renderSuggestion(match, el) {
    const it = match.item;
    el.addClass("nk-tpl-suggestion");
    const ic = el.createSpan({ cls: "nk-tpl-suggestion-icon" });
    if (!(it.t && it.t.fm.icon && renderIconValue(ic, String(it.t.fm.icon)))) setIconSafe(ic, [it.t ? (it.t.repeat ? "repeat" : "file-text") : "file"]);
    const body = el.createDiv({ cls: "nk-tpl-suggestion-body" });
    body.createDiv({ text: it.t ? it.t.name : "Empty page" });
    const sub = [it.db.name];
    if (it.t && it.t.isDefault) sub.push("default");
    if (it.t && it.t.repeat) sub.push(describeRepeat(it.t.repeat));
    body.createDiv({ cls: "nk-tpl-suggestion-sub", text: sub.join(" · ") });
  }
  onChooseItem(it) {
    this.lib.guard(() => this.lib.create(it.db, it.t, it.t ? {} : { title: "" }));
  }
}

class TemplateManagerModal extends obsidian.Modal {
  constructor(lib, db) {
    super(lib.app);
    this.lib = lib;
    this.db = db;
  }
  onOpen() {
    this.modalEl.addClass("nk-tpl-manager");
    this.draw();
    this.ref = this.app.metadataCache.on("changed", (f) => { if (f.path.startsWith(this.db.folderPath + "/")) this.drawSoon(); });
    this.drawSoon = obsidian.debounce(() => this.draw(), 150, true);
  }
  onClose() {
    if (this.ref) this.app.metadataCache.offref(this.ref);
    this.contentEl.empty();
  }
  draw() {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("Templates");
    const top = new obsidian.Setting(contentEl).setName("Database").setDesc(`Templates are the notes in ${this.db.folderPath}/`);
    const bases = this.app.vault.getFiles().filter((f) => f.extension === "base").sort((a, b) => a.basename.localeCompare(b.basename));
    top.addDropdown((d) => {
      for (const b of bases) d.addOption(b.path, b.basename);
      d.setValue(this.db.base.path).onChange((v) => {
        const bf = this.app.vault.getAbstractFileByPath(v);
        if (bf instanceof obsidian.TFile) { this.db = this.lib.dbForBase(bf); this.draw(); }
      });
    });
    top.addButton((b) => b.setButtonText("New template").setCta().onClick(async () => { this.close(); await this.lib.guard(() => this.lib.newTemplate(this.db)); }));

    const list = this.lib.templates(this.db);
    if (!list.length) contentEl.createDiv({ cls: "nk-tpl-empty", text: "No templates yet." });
    const rowsEl = contentEl.createDiv({ cls: "nk-tpl-rows" });
    for (const t of list) {
      const row = new obsidian.Setting(rowsEl);
      row.settingEl.addClass("nk-tpl-row");
      const grip = row.settingEl.createDiv({ cls: "nk-tpl-grip", attr: { "aria-label": "Drag to reorder" } });
      setIconSafe(grip, ["grip-vertical"]);
      row.settingEl.prepend(grip);
      this.makeDraggable(grip, row.settingEl, rowsEl, list, t);
      const nameEl = row.nameEl;
      nameEl.empty();
      const ic = nameEl.createSpan({ cls: "nk-tpl-row-icon" });
      if (!(t.fm.icon && renderIconValue(ic, String(t.fm.icon)))) setIconSafe(ic, ["file-text"]);
      nameEl.createSpan({ text: t.name });
      if (t.isDefault) nameEl.createSpan({ cls: "nk-tpl-badge", text: "Default" });
      row.descEl.empty();
      if (t.fm[TITLE_KEY]) row.descEl.createDiv({ text: `Title: ${t.fm[TITLE_KEY]}` });
      if (t.repeat) row.descEl.createDiv({ cls: "nk-tpl-repeat-line", text: `↻ ${repeatSummary(t.repeat)}` });
      row.addExtraButton((b) => b.setIcon("file-plus").setTooltip("New note from this template").onClick(() => { this.close(); this.lib.guard(() => this.lib.create(this.db, t)); }));
      row.addExtraButton((b) => b.setIcon("pencil").setTooltip("Edit template").onClick(() => { this.close(); this.app.workspace.getLeaf("tab").openFile(t.file, { state: { mode: "source" } }); }));
      row.addExtraButton((b) => {
        b.setIcon("repeat").setTooltip(t.repeat ? `Repeat: ${describeRepeat(t.repeat)}` : "Repeat…").onClick(() => new RepeatModal(this.lib, t, () => this.draw()).open());
        if (t.repeat) b.extraSettingsEl.addClass("nk-tpl-repeat-on");
      });
      row.addExtraButton((b) => b.setIcon(t.isDefault ? "star-off" : "star").setTooltip(t.isDefault ? "Stop using as default" : "Set as default").onClick(async () => { await this.lib.setDefault(this.db, t); window.setTimeout(() => this.draw(), 150); }));
      row.addExtraButton((b) => b.setIcon("copy").setTooltip("Duplicate").onClick(async () => { await this.lib.guard(() => this.lib.duplicate(this.db, t)); window.setTimeout(() => this.draw(), 150); }));
      row.addExtraButton((b) => b.setIcon("trash-2").setTooltip("Delete").onClick(() => {
        new ConfirmModal(this.app, "Delete template", `Delete the template "${t.name}"? Notes made from it are kept.`, "Delete", async () => {
          await this.app.vault.trash(t.file, true);
          window.setTimeout(() => this.draw(), 150);
        }).open();
      }));
    }
  }
  // pointer-based dragging (works with a mouse and on touch screens)
  makeDraggable(grip, rowEl, rowsEl, list, t) {
    grip.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const rows = Array.from(rowsEl.querySelectorAll(".nk-tpl-row"));
      const from = rows.indexOf(rowEl);
      let to = from;
      rowEl.addClass("nk-tpl-dragging");
      grip.setPointerCapture(ev.pointerId);
      const others = rows.filter((r) => r !== rowEl);
      // a line where the row will land: after the row above the new spot, or before the one below it
      const mark = () => {
        rows.forEach((r) => r.removeClass("nk-tpl-drop-before", "nk-tpl-drop-after"));
        if (to === from) return;
        if (to > 0) others[to - 1].addClass("nk-tpl-drop-after");
        else others[0].addClass("nk-tpl-drop-before");
      };
      const move = (e) => {
        // new position = how many of the other rows have their middle above the pointer
        let k = 0;
        for (const r of others) { const b = r.getBoundingClientRect(); if (e.clientY > b.top + b.height / 2) k++; }
        to = k;
        mark();
      };
      const up = async () => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", up);
        grip.removeEventListener("pointercancel", up);
        rowEl.removeClass("nk-tpl-dragging");
        rows.forEach((r) => r.removeClass("nk-tpl-drop-before", "nk-tpl-drop-after"));
        if (to === from) return;
        const next = list.slice();
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved);
        await this.lib.guard(() => this.lib.setOrder(next));
        window.setTimeout(() => this.draw(), 150);
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
      grip.addEventListener("pointercancel", up);
    });
  }
}

class RepeatModal extends obsidian.Modal {
  constructor(lib, tpl, onDone) {
    super(lib.app);
    this.lib = lib;
    this.tpl = tpl;
    this.onDone = onDone;
    const r = tpl.repeat;
    this.r = r ? Object.assign({}, r, { days: [...r.days] }) : { freq: null, every: 1, days: [obsidian.moment().day()], monthDay: obsidian.moment().date(), month: obsidian.moment().month() + 1, time: "09:00", from: null };
    this.catchUp = String(tpl.fm[REPEAT_CATCHUP_KEY] || "").toLowerCase() === "latest" ? "latest" : "all";
  }
  onOpen() {
    this.modalEl.addClass("nk-repeat-modal");
    this.titleEl.setText(`Repeat “${this.tpl.name}”`);
    this.draw();
  }
  onClose() { this.contentEl.empty(); }
  draw() {
    const { contentEl } = this;
    const r = this.r;
    contentEl.empty();
    new obsidian.Setting(contentEl).setName("Repeat").addDropdown((d) => {
      d.addOption("", "Off").addOption("day", "Daily").addOption("weekdays", "Every weekday").addOption("week", "Weekly").addOption("month", "Monthly").addOption("year", "Yearly");
      d.setValue(r.freq || "").onChange((v) => { r.freq = v || null; if (r.freq === "weekdays") r.every = 1; this.draw(); });
    });
    if (r.freq && r.freq !== "weekdays") {
      const unit = { day: "days", week: "weeks", month: "months", year: "years" }[r.freq];
      new obsidian.Setting(contentEl).setName("Every").setDesc(unit).addText((t) => {
        t.inputEl.type = "number";
        t.inputEl.min = "1";
        t.inputEl.style.width = "5em";
        t.setValue(String(r.every || 1)).onChange((v) => { r.every = Math.max(1, Number(v) || 1); this.preview(); });
      });
    }
    if (r.freq === "week") {
      const s = new obsidian.Setting(contentEl).setName("On");
      const box = s.controlEl.createDiv({ cls: "nk-repeat-days" });
      DAY_LABEL.forEach((label, i) => {
        const b = box.createEl("button", { text: label, cls: r.days.includes(i) ? "is-on mod-cta" : "" });
        b.onclick = () => {
          r.days = r.days.includes(i) ? r.days.filter((d) => d !== i) : [...r.days, i].sort();
          if (!r.days.length) r.days = [i];
          this.draw();
        };
      });
    }
    if (r.freq === "month") {
      new obsidian.Setting(contentEl).setName("On").addDropdown((d) => {
        d.addOption("date", "Day of the month").addOption("weekday", "Weekday of the month");
        d.setValue(r.weekOfMonth ? "weekday" : "date").onChange((v) => {
          if (v === "weekday") { r.weekOfMonth = Math.min(4, Math.ceil(obsidian.moment().date() / 7)); r.weekday = obsidian.moment().day(); }
          else r.weekOfMonth = null;
          this.draw();
        });
      });
      if (r.weekOfMonth) {
        new obsidian.Setting(contentEl).setName("Which").addDropdown((d) => {
          for (const k of [1, 2, 3, 4, 5]) d.addOption(String(k), ORDINALS[k]);
          d.addOption("last", "Last");
          d.setValue(String(r.weekOfMonth)).onChange((v) => { r.weekOfMonth = v === "last" ? "last" : Number(v); this.preview(); });
        }).addDropdown((d) => {
          DAY_LABEL.forEach((l, i) => d.addOption(String(i), l));
          d.setValue(String(r.weekday)).onChange((v) => { r.weekday = Number(v); this.preview(); });
        });
      } else {
        new obsidian.Setting(contentEl).setName("On day").addDropdown((d) => {
          for (let i = 1; i <= 31; i++) d.addOption(String(i), String(i));
          d.addOption("last", "Last day");
          d.setValue(String(r.monthDay)).onChange((v) => { r.monthDay = v === "last" ? "last" : Number(v); this.preview(); });
        });
      }
    }
    if (r.freq === "year") {
      new obsidian.Setting(contentEl).setName("On").addDropdown((d) => {
        MONTH_ABBR.forEach((m, i) => d.addOption(String(i + 1), m));
        d.setValue(String(r.month)).onChange((v) => { r.month = Number(v); this.preview(); });
      }).addDropdown((d) => {
        for (let i = 1; i <= 31; i++) d.addOption(String(i), String(i));
        d.setValue(String(r.monthDay)).onChange((v) => { r.monthDay = Number(v); this.preview(); });
      });
    }
    if (r.freq) {
      new obsidian.Setting(contentEl).setName("Time").addText((t) => {
        t.inputEl.type = "time";
        t.setValue(r.time || "09:00").onChange((v) => { if (/^\d{2}:\d{2}$/.test(v)) { r.time = v; this.preview(); } });
      });
      if (r.freq !== "weekdays" && (Number(r.every) || 1) > 1) {
        new obsidian.Setting(contentEl).setName("Starting").setDesc("Counts the weeks/months from this date").addText((t) => {
          t.inputEl.type = "date";
          t.setValue(r.from || obsidian.moment().format("YYYY-MM-DD")).onChange((v) => { r.from = v || null; this.preview(); });
          if (!r.from) r.from = obsidian.moment().format("YYYY-MM-DD");
        });
      }
      new obsidian.Setting(contentEl).setName("If Obsidian was closed").setDesc("When runs were missed because no device had Obsidian open").addDropdown((d) => {
        d.addOption("all", "Make a note for every missed run").addOption("latest", "Only make the latest one");
        d.setValue(this.catchUp).onChange((v) => { this.catchUp = v; });
      });
    }
    this.previewEl = contentEl.createDiv({ cls: "nk-repeat-preview" });
    this.preview();
    new obsidian.Setting(contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => b.setButtonText("Save").setCta().onClick(async () => {
        await this.lib.guard(() => this.lib.setRepeat(this.tpl, r.freq ? r : null, this.catchUp));
        this.close();
        if (this.onDone) window.setTimeout(this.onDone, 150);
      }));
  }
  preview() {
    if (!this.previewEl) return;
    this.previewEl.empty();
    const r = this.r;
    if (!r.freq) { this.previewEl.setText("This template doesn't repeat."); return; }
    const rule = parseRepeat(repeatToString(r));
    this.previewEl.createDiv({ text: describeRepeat(rule) });
    const ul = this.previewEl.createEl("ul");
    let at = obsidian.moment();
    for (let i = 0; i < 3; i++) {
      at = nextRepeat(rule, at);
      if (!at) break;
      ul.createEl("li", { text: at.format("dddd, MMM D, YYYY [at] h:mm A") });
    }
  }
}

// ---------- Notion-style comments under the properties ----------
//
// Comments live in the note body, right after the frontmatter, as callouts:
//   > [!comment|page] Comment                 (page comments, one thread)
//   > [!comment] On “highlighted text”         (an imported inline comment thread)
//   > **Name** · Dec 12, 2025, 1:43 PM
//   > comment text
//   >
//   > **Name** · ...
// The panel shows them Notion-style and hides the raw callouts; without the
// plugin they still read fine as ordinary callouts.

const COMMENT_TIME_FORMAT = "MMM D, YYYY, h:mm A";
const COMMENT_HEAD_RE = /^\*\*(.+?)\*\* · (.+)$/;
const CALLOUT_START_RE = /^>\s*\[!comment(?:\|([^\]]*))?\][+-]?\s*(.*)$/i;

function splitFrontmatter(text) {
  const m = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text);
  return m ? m[0].length : 0;
}

// Find the run of comment callouts at the top of the body.
// Returns { bodyStart, start, end, threads:[{ kind, title, lineStart, lineEnd, comments:[{author, time, text, lineStart, lineEnd}] }] }
// where line numbers index into `lines` (the whole file split on \n).
function parseComments(text) {
  const lines = text.split("\n");
  const fmLen = splitFrontmatter(text);
  let i = fmLen ? text.slice(0, fmLen).split("\n").length - 1 : 0;
  if (fmLen && !text.slice(0, fmLen).endsWith("\n")) i += 1;
  const bodyStart = i;
  const threads = [];
  let j = i;
  while (j < lines.length && lines[j].trim() === "") j++;
  const start = j;
  let end = start;
  while (j < lines.length) {
    const m = CALLOUT_START_RE.exec(lines[j].replace(/\r$/, ""));
    if (!m) break;
    const meta = (m[1] || "").trim().toLowerCase();
    const t = { kind: meta === "page" ? "page" : "inline", title: m[2].trim(), lineStart: j, comments: [] };
    j++;
    let cur = null;
    while (j < lines.length && /^>/.test(lines[j])) {
      const raw = lines[j].replace(/\r$/, "").replace(/^>\s?/, "");
      const h = COMMENT_HEAD_RE.exec(raw.trim());
      if (h) {
        cur = { author: h[1], time: h[2], body: [], lineStart: j, lineEnd: j + 1 };
        t.comments.push(cur);
      } else if (cur) {
        cur.body.push(raw);
        cur.lineEnd = j + 1;
      }
      j++;
    }
    t.lineEnd = j;
    for (const c of t.comments) {
      c.text = c.body.join("\n").trim();
      delete c.body;
    }
    threads.push(t);
    end = j;
    while (j < lines.length && lines[j].trim() === "") j++;
  }
  return { lines, bodyStart, start, end, threads };
}

function quoteLines(text) {
  return text.split(/\r?\n/).map((l) => (l ? "> " + l : ">"));
}

function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/);
  return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

// "[[" link suggestions for plain textareas (comment boxes), modeled on
// Obsidian's editor link suggester: type [[, pick a note, get [[link]].
class TextareaLinkSuggest {
  constructor(app, textarea, sourcePath) {
    this.app = app;
    this.el = textarea;
    this.sourcePath = sourcePath || "";
    this.popup = null;
    this.items = [];
    this.selected = 0;
    this.start = -1;
    const refresh = () => this.update();
    textarea.addEventListener("input", refresh);
    textarea.addEventListener("click", refresh);
    textarea.addEventListener("blur", () => window.setTimeout(() => this.close(), 150));
  }

  isOpen() { return !!this.popup; }

  // Call first from the textarea's keydown handler; returns true when the
  // key was used by the suggester (so the caller must not act on it).
  handleKey(e) {
    if (!this.popup) {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") window.setTimeout(() => this.update(), 0);
      return false;
    }
    if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) { this.move(1); e.preventDefault(); return true; }
    if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) { this.move(-1); e.preventDefault(); return true; }
    if ((e.key === "Enter" && !e.isComposing) || e.key === "Tab") {
      e.preventDefault();
      if (this.items.length) this.choose(this.items[this.selected]); else this.close();
      return true;
    }
    if (e.key === "Escape") { e.preventDefault(); this.close(); return true; }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") window.setTimeout(() => this.update(), 0);
    return false;
  }

  update() {
    const ta = this.el;
    if (ta.selectionStart !== ta.selectionEnd) return this.close();
    const caret = ta.selectionStart;
    const before = ta.value.slice(0, caret);
    const m = before.match(/\[\[([^\[\]\|#\n]*)$/);
    if (m) {
      this.mode = "link";
      this.start = caret - m[0].length;
      this.query = m[1];
      this.items = this.search(m[1]);
    } else {
      // Notion-style @ menu: dates, reminders and page links
      const at = before.match(/(?:^|[\s(\[>])@([^@\n{}\[\]]{0,60})$/);
      if (!at) return this.close();
      this.mode = "at";
      this.start = caret - at[1].length - 1;
      this.query = at[1];
      this.items = atMenuItems(this.app, at[1], this.sourcePath);
      if (!this.items.length) return this.close();
    }
    this.selected = 0;
    this.render();
  }

  search(query) {
    return searchNotes(this.app, query, this.sourcePath, { limit: 30, all: true }).map((r) => ({ kind: "file", file: r.file }));
  }

  render() {
    if (!this.el.isConnected) return this.close();
    if (!this.popup) {
      // The panel can be rebuilt under us; drop the popup if the box goes away.
      this.watch = window.setInterval(() => { if (!this.el.isConnected || document.activeElement !== this.el) this.close(); }, 300);
      this.popup = document.body.createDiv({ cls: "suggestion-container nk-link-suggest" });
      this.listEl = this.popup.createDiv({ cls: "suggestion" });
    }
    this.listEl.empty();
    if (!this.items.length) {
      this.listEl.createDiv({ cls: "suggestion-empty", text: "No match found" });
    }
    this.items.forEach((it, i) => {
      const row = this.listEl.createDiv({ cls: "suggestion-item mod-complex" + (i === this.selected ? " is-selected" : "") });
      renderAtItem(this.app, it, row);
      row.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); this.choose(it); });
      row.addEventListener("mousemove", () => { if (this.selected !== i) { this.selected = i; this.highlight(); } });
    });
    this.position();
  }

  highlight() {
    const rows = this.listEl.querySelectorAll(".suggestion-item");
    rows.forEach((r, i) => r.toggleClass("is-selected", i === this.selected));
    const cur = rows[this.selected];
    if (cur) cur.scrollIntoView({ block: "nearest" });
  }

  move(d) {
    if (!this.items.length) return;
    this.selected = (this.selected + d + this.items.length) % this.items.length;
    this.highlight();
  }

  position() {
    const r = this.el.getBoundingClientRect();
    const p = this.popup;
    p.style.position = "fixed";
    p.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 360)) + "px";
    p.style.width = Math.max(280, Math.min(r.width, 420)) + "px";
    const below = window.innerHeight - r.bottom;
    if (below < 240 && r.top > below) {
      p.style.top = "";
      p.style.bottom = (window.innerHeight - r.top + 4) + "px";
    } else {
      p.style.bottom = "";
      p.style.top = (r.bottom + 4) + "px";
    }
  }

  choose(it) {
    const ta = this.el;
    const caret = ta.selectionStart;
    let end = caret;
    if (this.mode !== "at" && ta.value.slice(caret, caret + 2) === "]]") end += 2;
    const text = this.mode === "at" ? atItemText(this.app, it, this.sourcePath) + " " : linkTextFor(this.app, it.file, this.sourcePath);
    ta.value = ta.value.slice(0, this.start) + text + ta.value.slice(end);
    const pos = this.start + text.length;
    ta.setSelectionRange(pos, pos);
    this.close();
    ta.focus();
    ta.dispatchEvent(new Event("input"));
  }

  close() {
    if (this.popup) { this.popup.remove(); this.popup = null; }
    if (this.watch) { window.clearInterval(this.watch); this.watch = null; }
    this.items = [];
  }
}

class CommentsPanel {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.refreshSoon = obsidian.debounce(() => this.refreshAll(), 80, true);
  }

  get author() {
    return (this.plugin.settings.commentAuthor || "").trim() || "Me";
  }

  load() {
    const p = this.plugin;
    p.registerEvent(this.app.workspace.on("layout-change", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("file-open", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("active-leaf-change", () => this.refreshSoon()));
    p.registerEvent(this.app.vault.on("modify", (f) => { if (f.extension === "md") this.refreshSoon(); }));
    this.observer = new MutationObserver(() => this.refreshSoon());
    this.app.workspace.onLayoutReady(() => this.refreshAll());
    document.body.classList.add("nk-comments-on");
  }

  unload() {
    if (this.observer) this.observer.disconnect();
    document.body.classList.remove("nk-comments-on");
    document.querySelectorAll(".nk-comments").forEach((e) => {
      if (e._nkComponent) e._nkComponent.unload();
      e.remove();
    });
  }

  refreshAll() {
    if (this.observer) this.observer.disconnect();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!view || !view.file || !view.containerEl) continue;
      this.renderInView(view);
      if (this.observer) {
        view.containerEl.querySelectorAll(".markdown-preview-sizer, .cm-sizer, .mod-header").forEach((h) => this.observer.observe(h, { childList: true }));
      }
    }
  }

  async renderInView(view) {
    const file = view.file;
    let text;
    try {
      text = await this.app.vault.cachedRead(file);
    } catch (e) {
      return;
    }
    const parsed = parseComments(text);
    const key = file.path + "\u0000" + this.author + "\u0000" + JSON.stringify(parsed.threads.map((t) => [t.kind, t.title, t.comments]));
    const hosts = view.containerEl.querySelectorAll(".markdown-source-view .cm-sizer, .markdown-preview-view .markdown-preview-sizer");
    hosts.forEach((host) => {
      const header = host.querySelector(":scope > .mod-header") || host;
      // below the properties, and below the Sub-task / Related Notes sections when a note has them
      const meta = header.querySelector(":scope > .nk-relations") || header.querySelector(":scope > .metadata-container");
      const before = meta ? meta.nextSibling : header.querySelector(":scope > .cm-contentContainer");
      let panel = header.querySelector(":scope > .nk-comments");
      if (!panel || (meta && panel.previousSibling !== meta)) {
        if (panel) panel.remove();
        panel = createDiv({ cls: "nk-comments" });
        // keep the editor from taking over clicks and drags, so comment text can be selected and copied
        for (const evt of ["mousedown", "pointerdown", "selectstart", "dragstart"]) {
          panel.addEventListener(evt, (e) => e.stopPropagation());
        }
        header.insertBefore(panel, before || null);
        panel.dataset.key = "";
      }
      if (panel.dataset.key === key) return;
      if (panel.querySelector(".nk-comment.is-editing")) return;
      // keep an unsent draft if the panel re-renders
      const draftEl = panel.querySelector(".nk-comment-add .nk-comment-input");
      const draft = draftEl && panel.dataset.path === file.path ? draftEl.value : "";
      panel.dataset.key = key;
      panel.dataset.path = file.path;
      this.renderPanel(panel, file, parsed, draft);
    });
  }

  renderPanel(panel, file, parsed, draft) {
    if (panel._nkComponent) panel._nkComponent.unload();
    const comp = new obsidian.Component();
    comp.load();
    panel._nkComponent = comp;
    panel.empty();
    const pageThreads = parsed.threads.filter((t) => t.kind === "page");
    const inline = parsed.threads.filter((t) => t.kind !== "page");

    const head = panel.createDiv({ cls: "nk-rel-head nk-comments-head" });
    setIconSafe(head.createSpan({ cls: "nk-rel-head-icon" }), ["message-square", "message-circle"]);
    head.createSpan({ text: "Comments" });
    const list = panel.createDiv({ cls: "nk-comments-list" });
    const renderComment = (parent, c, thread, idx) => {
      const row = parent.createDiv({ cls: "nk-comment" });
      row.createDiv({ cls: "nk-comment-avatar", text: initials(c.author) });
      const main = row.createDiv({ cls: "nk-comment-main" });
      const head = main.createDiv({ cls: "nk-comment-head" });
      head.createSpan({ cls: "nk-comment-author", text: c.author });
      head.createSpan({ cls: "nk-comment-time", text: c.time });
      const tools = head.createSpan({ cls: "nk-comment-tools" });
      const edit = tools.createSpan({ cls: "nk-comment-tool nk-comment-edit-btn", attr: { "aria-label": "Edit comment" } });
      setIconSafe(edit, ["pencil", "edit", "edit-3"]);
      const del = tools.createSpan({ cls: "nk-comment-tool nk-comment-delete", attr: { "aria-label": "Delete comment" } });
      setIconSafe(del, ["trash-2", "trash"]);
      del.onclick = (ev) => {
        ev.preventDefault();
        new ConfirmModal(this.app, "Delete comment", "Delete this comment from the note?", "Delete", () => this.deleteComment(file, thread, idx)).open();
      };
      const body = main.createDiv({ cls: "nk-comment-body markdown-rendered" });
      const showBody = () => {
        body.empty();
        obsidian.MarkdownRenderer.render(this.app, c.text, body, file.path, comp).then(() => {
          this.linkNotionMentions(body, file);
          if (this.plugin.linkIcons) this.plugin.linkIcons.postProcess(body, { sourcePath: file.path });
        });
      };
      showBody();
      edit.onclick = (ev) => {
        ev.preventDefault();
        if (row.hasClass("is-editing")) return;
        row.addClass("is-editing");
        body.empty();
        const box = body.createEl("textarea", { cls: "nk-comment-input nk-comment-edit" });
        box.value = c.text;
        const bar = body.createDiv({ cls: "nk-comment-edit-bar" });
        const cancel = bar.createEl("button", { text: "Cancel" });
        const save = bar.createEl("button", { cls: "mod-cta", text: "Save" });
        const grow = () => { box.style.height = "auto"; box.style.height = box.scrollHeight + "px"; };
        const close = () => { row.removeClass("is-editing"); showBody(); };
        const commit = async () => {
          const value = box.value.trim();
          if (!value) return;
          if (value === c.text) return close();
          row.removeClass("is-editing");
          await this.editComment(file, thread, idx, c, value);
        };
        const boxSuggest = new TextareaLinkSuggest(this.app, box, file.path);
        box.addEventListener("input", grow);
        box.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (boxSuggest.handleKey(e)) return;
          if (e.key === "Escape") { e.preventDefault(); close(); }
          else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); commit(); }
        });
        cancel.onclick = (e) => { e.preventDefault(); close(); };
        save.onclick = (e) => { e.preventDefault(); commit(); };
        window.setTimeout(() => { grow(); box.focus(); box.setSelectionRange(box.value.length, box.value.length); }, 0);
      };
    };
    for (const t of pageThreads) t.comments.forEach((c, i) => renderComment(list, c, t, i));
    for (const t of inline) {
      const box = list.createDiv({ cls: "nk-comment-thread" });
      const q = t.title.replace(/^On\s+/, "").replace(/^[“"]|[”"]$/g, "");
      if (q) box.createDiv({ cls: "nk-comment-quote", text: q });
      t.comments.forEach((c, i) => renderComment(box, c, t, i));
    }

    const add = panel.createDiv({ cls: "nk-comment nk-comment-add" });
    add.createDiv({ cls: "nk-comment-avatar", text: initials(this.author) });
    const input = add.createEl("textarea", { cls: "nk-comment-input", attr: { rows: "1", placeholder: "Add a comment..." } });
    input.value = draft || "";
    const send = add.createDiv({ cls: "nk-comment-send", attr: { "aria-label": "Send" } });
    setIconSafe(send, ["arrow-up-circle", "circle-arrow-up", "send"]);
    const grow = () => {
      input.style.height = "auto";
      input.style.height = input.scrollHeight + "px";
      add.toggleClass("has-text", !!input.value.trim());
    };
    const submit = async () => {
      const value = input.value.trim();
      if (!value) return;
      input.value = "";
      grow();
      await this.addComment(file, value);
    };
    const inputSuggest = new TextareaLinkSuggest(this.app, input, file.path);
    input.addEventListener("input", grow);
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (inputSuggest.handleKey(ev)) return;
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        submit();
      }
    });
    send.onclick = (ev) => { ev.preventDefault(); submit(); };
    window.setTimeout(grow, 0);
  }

  async addComment(file, value) {
    const head = `> **${this.author}** · ${window.moment().format(COMMENT_TIME_FORMAT)}`;
    const newLines = [head, ...quoteLines(value)];
    await this.app.vault.process(file, (text) => {
      const p = parseComments(text);
      const lines = p.lines;
      const page = p.threads.filter((t) => t.kind === "page").pop();
      if (page) {
        lines.splice(page.lineEnd, 0, ">", ...newLines);
      } else {
        const block = ["> [!comment|page] Comment", ...newLines, ""];
        const at = p.threads.length ? p.start : p.bodyStart;
        // one blank line between the comments and the page content
        if (at < lines.length && lines[at].trim() === "") block.pop();
        lines.splice(at, 0, ...block);
      }
      return lines.join("\n");
    });
  }

  async editComment(file, thread, idx, before, value) {
    await this.app.vault.process(file, (text) => {
      const p = parseComments(text);
      const t = p.threads.find((x) => x.lineStart === thread.lineStart && x.title === thread.title) || p.threads.find((x) => x.title === thread.title);
      let c = t && t.comments[idx];
      if (!c || c.author !== before.author || c.time !== before.time) {
        c = t && t.comments.find((x) => x.author === before.author && x.time === before.time && x.text === before.text);
      }
      if (!c) {
        new obsidian.Notice("That comment changed in the note, so it wasn't saved. Try again.");
        return text;
      }
      p.lines.splice(c.lineStart + 1, c.lineEnd - c.lineStart - 1, ...quoteLines(value));
      return p.lines.join("\n");
    });
  }

  // notion page id (no dashes, lower case) -> vault note
  notionIndex() {
    if (this._notionIndex) return this._notionIndex;
    const map = new Map();
    for (const f of this.app.vault.getMarkdownFiles()) {
      const fm = (this.app.metadataCache.getFileCache(f) || {}).frontmatter;
      const id = fm && fm["notion-id"];
      if (id) map.set(String(id).replace(/-/g, "").toLowerCase(), f);
    }
    this._notionIndex = map;
    if (!this._notionIndexHooked) {
      this._notionIndexHooked = true;
      const reset = () => { this._notionIndex = null; };
      this.plugin.registerEvent(this.app.metadataCache.on("changed", reset));
      this.plugin.registerEvent(this.app.vault.on("rename", reset));
      this.plugin.registerEvent(this.app.vault.on("delete", reset));
    }
    return map;
  }

  // Imported mentions of Notion pages are links to notion.so. When that page is
  // a note in this vault, open the note instead.
  linkNotionMentions(el, file) {
    // Wiki links rendered inside the comment: open the note on click, like
    // links in reading view (MarkdownRenderer output isn't wired up itself).
    el.querySelectorAll("a.internal-link").forEach((a) => {
      const dest = a.getAttribute("data-href") || a.getAttribute("href") || "";
      if (!dest) return;
      a.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.app.workspace.openLinkText(dest, file.path, obsidian.Keymap.isModEvent(ev));
      }, true);
      a.addEventListener("mouseover", (ev) => {
        this.app.workspace.trigger("hover-link", { event: ev, source: "preview", hoverParent: el, targetEl: a, linktext: dest, sourcePath: file.path });
      });
    });
    el.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href") || "";
      const m = /notion\.(?:so|com)\/(?:[^?#]*?)([0-9a-f]{32})(?:[?#]|$)/i.exec(href.replace(/-/g, ""));
      if (!m) return;
      const target = this.notionIndex().get(m[1].toLowerCase());
      if (!target) return;
      a.removeClass("external-link");
      a.addClass("internal-link");
      a.setAttr("data-href", target.path);
      a.setAttr("href", target.path);
      a.removeAttribute("target");
      a.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.app.workspace.openLinkText(target.path, file.path, obsidian.Keymap.isModEvent(ev));
      }, true);
    });
  }

  async deleteComment(file, thread, idx) {
    await this.app.vault.process(file, (text) => {
      const p = parseComments(text);
      const t = p.threads.find((x) => x.lineStart === thread.lineStart && x.title === thread.title);
      if (!t || !t.comments[idx]) return text;
      const lines = p.lines;
      if (t.comments.length === 1) {
        let endLine = t.lineEnd;
        while (endLine < lines.length && lines[endLine].trim() === "") endLine++;
        lines.splice(t.lineStart, endLine - t.lineStart);
      } else {
        const c = t.comments[idx];
        let s = c.lineStart;
        // drop the blank ">" separator before this comment (or after, for the first one)
        if (idx > 0 && /^>\s*$/.test(lines[s - 1])) s--;
        let e = c.lineEnd;
        if (idx === 0 && /^>\s*$/.test(lines[e] || "")) e++;
        lines.splice(s, e - s);
      }
      return lines.join("\n");
    });
  }
}

// Live Preview: hide the raw comment callouts entirely (even when the cursor is
// on them), so opening a note never flashes the unformatted text.
function commentHiderExtension() {
  let cmState, cmView;
  try {
    cmState = require("@codemirror/state");
    cmView = require("@codemirror/view");
  } catch (e) {
    return [];
  }
  const { StateField } = cmState;
  const { Decoration, EditorView } = cmView;
  const isLive = (state) => {
    try {
      return obsidian.editorLivePreviewField ? !!state.field(obsidian.editorLivePreviewField, false) : true;
    } catch (e) {
      return true;
    }
  };
  const build = (state) => {
    if (!isLive(state)) return Decoration.none;
    const doc = state.doc;
    // only the top of the note matters; cap the text we parse
    const head = doc.sliceString(0, Math.min(doc.length, 200000));
    const p = parseComments(head);
    if (!p.threads.length) return Decoration.none;
    let last = p.end; // exclusive line index (0-based)
    while (last < p.lines.length - 1 && p.lines[last].trim() === "") last++;
    // last is now the first content line (or a trailing line); hide through the line before it
    const fromLine = doc.line(p.start + 1);
    const toLine = doc.line(Math.min(Math.max(last, p.start + 1), doc.lines));
    if (toLine.to <= fromLine.from) return Decoration.none;
    return Decoration.set([Decoration.replace({ block: true }).range(fromLine.from, toLine.to)]);
  };
  const field = StateField.define({
    create: (state) => ({ live: isLive(state), deco: build(state) }),
    update(value, tr) {
      const live = isLive(tr.state);
      if (!tr.docChanged && live === value.live) return value;
      return { live, deco: build(tr.state) };
    },
    provide: (f) => [
      EditorView.decorations.from(f, (v) => v.deco),
      EditorView.atomicRanges.of((view) => view.state.field(f).deco),
    ],
  });
  return [field];
}

// ===================== Indented headings (Tab / Shift+Tab) =====================
//
// Tab on a heading line indents the heading and everything under it; Shift+Tab undoes it.
// The indent is stored as tabs right after the # marks:
//   ### Title        not indented
//   ### \t\tTitle    indented two levels
// Markdown ignores that whitespace, so the line stays a real heading everywhere (folding,
// the outline, [[Note#Title]] links, other apps). The plugin draws the indent: the heading
// and its section (down to the next heading of the same or a higher level) move right
// together, and a heading inside an indented section adds its own indent on top.

const HEADING_INDENT_MAX = 8;
const HEADING_LINE_RE = /^( {0,3})(#{1,6})([ \t]+|$)/;
const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const LIST_LINE_RE = /^([-*+]|\d+[.)])(\s|$)/;
// A line's own indent is kept in a hidden comment at its end: " %%indent:+1%%" moves just that
// line one level right; " %%indent:-1%%" takes the line (and the lines after it) out of the
// indented heading it sits under. Leading tabs can't be used: they'd turn text into a code block.
const LINE_INDENT_RE = /[ \t]*%%indent:([+-]?\d+)%%[ \t]*$/;

// Parse a heading line. own = indent levels stored on it; runFrom/runTo = the whitespace
// after the # marks (the first character there is Markdown's separator, the rest is ours).
function parseHeadingLine(text) {
  const m = HEADING_LINE_RE.exec(text);
  if (!m) return null;
  const runFrom = m[1].length + m[2].length;
  const run = m[3];
  const own = run.length > 1 ? (run.slice(1).match(/\t/g) || []).length : 0;
  return { level: m[2].length, own, runFrom, runTo: runFrom + run.length, run };
}

function parseLineIndent(text) {
  const m = LINE_INDENT_RE.exec(text);
  if (!m) return null;
  return { v: parseInt(m[1], 10) || 0, from: m.index, to: text.length };
}

// Indent level for every line of a note (array of line strings), or null when nothing is indented.
function headingIndentMap(lines) {
  const r = scanHeadings(lines);
  if (!r.any) return null;
  r.indent.heads = r.heads;
  r.indent.kind = r.kind;
  return r.indent;
}

// Walk a note once. For each line: its indent, whether it's a real heading, its kind
// ("x" frontmatter/code, "h" heading, "b" blank, "l" list item, "q" quote/table, "p" text),
// the section indent it sits in (base) and how many indent levels it could still leave (avail).
function scanHeadings(lines) {
  const n = lines.length;
  const out = new Array(n).fill(0);
  const heads = new Array(n).fill(false);
  const kind = new Array(n).fill("x");
  const cut = {}; // heading line -> the line whose Shift+Tab took the rest of its section out
  const base = new Array(n).fill(0);
  const avail = new Array(n).fill(0);
  let any = false;
  let i = 0;
  if (n && /^---\s*$/.test(lines[0])) {
    for (i = 1; i < n; i++) if (/^(---|\.\.\.)\s*$/.test(lines[i])) { i++; break; }
  }
  const stack = []; // { level, eff }
  const top = () => (stack.length ? stack[stack.length - 1].eff : 0);
  const levels = () => { let c = 0, last = 0; for (const s of stack) if (s.eff > last) { c++; last = s.eff; } return c; };
  let fence = null;
  for (; i < n; i++) {
    const text = lines[i];
    if (fence) {
      out[i] = top();
      const f = FENCE_RE.exec(text);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && text.trim() === f[1]) fence = null;
      continue;
    }
    const f = FENCE_RE.exec(text);
    if (f) { fence = f[1]; out[i] = top(); continue; }
    const h = parseHeadingLine(text);
    if (h) {
      while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
      const eff = top() + h.own;
      stack.push({ level: h.level, eff, line: i });
      out[i] = eff;
      heads[i] = true;
      kind[i] = "h";
      if (eff) any = true;
      continue;
    }
    base[i] = top();
    avail[i] = levels();
    const stripped = text.replace(/^\s+/, "");
    if (!stripped) { kind[i] = "b"; out[i] = top(); continue; }
    kind[i] = LIST_LINE_RE.test(stripped) ? "l" : /^[>|]/.test(stripped) ? "q" : "p";
    const mk = parseLineIndent(text);
    const v = mk ? mk.v : 0;
    if (mk) any = true;
    for (let k = 0; k < -v; k++) {
      const e = top();
      if (!e) break;
      while (stack.length && stack[stack.length - 1].eff >= e) cut[stack.pop().line] = i;
    }
    out[i] = top() + Math.max(v, 0);
    if (out[i]) any = true;
  }
  return { indent: out, heads, kind, base, avail, any, cut };
}

function headingIndentSignature(map) {
  return map ? map.join(",") : "";
}

// The changes Tab (dir 1) or Shift+Tab (dir -1) should make for the selection, or null to let
// Obsidian handle the key as usual.
// - Heading lines: indent/outdent the heading, which carries its whole section with it.
// - Other lines inside an indented heading's section: text moves right/left as normal text;
//   Shift+Tab at the section's edge takes the line out of the section. List items keep
//   Obsidian's own nesting, except for leaving or rejoining the section.
function headingIndentChanges(state, dir) {
  const doc = state.doc;
  const lines = doc.toString().split("\n");
  let scan = scanHeadings(lines);
  const nums = [];
  const seen = new Set();
  for (const r of state.selection.ranges) {
    const first = doc.lineAt(r.from).number;
    let last = doc.lineAt(r.to).number;
    // a selection that ends at the very start of a line doesn't include that line
    if (last > first && doc.line(last).from === r.to) last--;
    for (let n = first; n <= last; n++) if (!seen.has(n)) { seen.add(n); nums.push(n); }
  }
  const changes = [];
  const headLines = nums.filter((n) => scan.heads[n - 1]);
  if (headLines.length) {
    for (const n of headLines) {
      const line = doc.line(n);
      const h = parseHeadingLine(line.text);
      if (!h) continue;
      if (dir > 0) {
        if (h.own >= HEADING_INDENT_MAX) continue;
        changes.push(h.run.length ? { from: line.from + h.runTo, insert: "\t" } : { from: line.from + h.runTo, insert: " \t" });
      } else {
        if (!h.own) continue;
        const idx = h.run.lastIndexOf("\t");
        if (idx < 1) continue;
        changes.push({ from: line.from + h.runFrom + idx, to: line.from + h.runFrom + idx + 1 });
      }
    }
    return changes;
  }
  let ours = 0;
  // the first line decides whether the key is ours; later lines are judged after the earlier
  // ones changed (taking line 1 out of a section already takes the lines after it out too)
  for (const n of nums) {
    const i = n - 1;
    const k = scan.kind[i];
    if (k === "b") continue;
    let pk = "";
    for (let j = i - 1; j >= 0; j--) if (scan.kind[j] !== "b") { pk = scan.kind[j]; break; }
    // indented text right under a list item belongs to that item: leave it to Obsidian
    if (k === "p" && pk === "l" && /^\s/.test(lines[i])) { if (!ours) return null; continue; }
    const r = lineIndentChange(doc.line(n), lines[i], k, scan.base[i], scan.avail[i], dir);
    if (!r) { if (!ours) return null; continue; }
    ours++;
    changes.push(...r.changes);
    lines[i] = r.text;
    scan = scanHeadings(lines);
  }
  return ours ? changes : null;
}

// Tab/Shift+Tab on one non-heading line: { changes, text } or null when it isn't ours.
function lineIndentChange(line, text, k, base, avail, dir) {
  {
    if (k !== "p" && k !== "l") return null;
    const changes = [];
    const mk = parseLineIndent(text);
    const v = mk ? mk.v : 0;
    const ws = /^\s*/.exec(text)[0];
    let next;
    let stripWs = false;
    if (k === "l") {
      // nested list items (leading whitespace) and ordinary list nesting stay Obsidian's
      if (dir > 0 && v < 0) next = v + 1;
      else if (dir < 0 && !ws.length && v <= 0 && -v < avail) next = v - 1;
      else return null;
    } else {
      const tabs = ws.replace(/ {4}/g, "\t").replace(/ /g, "").length;
      const cur = v + tabs;
      if (!base && !mk && !tabs) return null; // plain text outside any indented heading
      if (dir > 0) next = Math.min(cur + 1, HEADING_INDENT_MAX);
      else if (cur > 0) next = cur - 1;
      else if (-cur < avail) next = cur - 1;
      else return null;
      stripWs = ws.length > 0;
    }
    const tail = next ? " %%indent:" + (next > 0 ? "+" : "") + next + "%%" : "";
    if (stripWs) changes.push({ from: line.from, to: line.from + ws.length });
    let out = mk ? text.slice(0, mk.from) + tail : text + tail;
    if (mk) changes.push({ from: line.from + mk.from, to: line.from + mk.to, insert: tail });
    else if (tail) changes.push({ from: line.to, insert: tail });
    if (stripWs) out = out.slice(ws.length);
    return { changes, text: out };
  }
}

class HeadingIndent {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.signatures = new Map(); // file path -> indent signature last drawn in Reading view
  }

  load() {
    const p = this.plugin;
    p.registerEditorExtension(this.editorExtension());
    p.registerMarkdownPostProcessor((el, ctx) => this.postProcess(el, ctx));
    // Reading view only re-renders the sections that changed, so when an indent changes,
    // redraw the whole note there so the content under the heading follows.
    p.registerEvent(this.app.metadataCache.on("changed", (file, data) => this.onFileChanged(file, data)));
    p.addCommand({
      id: "indent-heading",
      name: "Indent heading and its content",
      editorCheckCallback: (checking, editor) => this.runCommand(checking, editor, 1),
    });
    p.addCommand({
      id: "outdent-heading",
      name: "Outdent heading and its content",
      editorCheckCallback: (checking, editor) => this.runCommand(checking, editor, -1),
    });
    this.patchListCommands();
  }

  // Obsidian's own Indent/Unindent list commands (the buttons on the phone and iPad toolbar,
  // where there may be no Tab key) also work on headings.
  patchListCommands() {
    const cmds = this.app.commands && this.app.commands.commands;
    if (!cmds) return;
    for (const [id, dir] of [["editor:indent-list", 1], ["editor:unindent-list", -1]]) {
      const cmd = cmds[id];
      if (!cmd) continue;
      for (const key of ["editorCallback", "editorCheckCallback", "callback", "checkCallback"]) {
        const orig = cmd[key];
        if (typeof orig !== "function") continue;
        const self = this;
        const wrapped = function (...args) {
          try {
            const view = self.activeCmView();
            const checking = key.indexOf("Check") >= 0 ? !!args[0] : false;
            if (view && headingIndentChanges(view.state, dir)) {
              if (!checking) self.apply(view, dir);
              return true;
            }
          } catch (e) { /* fall back to Obsidian's own */ }
          return orig.apply(this, args);
        };
        cmd[key] = wrapped;
        this.plugin.register(() => { if (cmd[key] === wrapped) cmd[key] = orig; });
        break;
      }
    }
  }

  activeCmView() {
    const mv = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
    return (mv && mv.editor && mv.editor.cm) || null;
  }

  runCommand(checking, editor, dir) {
    const view = editor && editor.cm;
    if (!view || !headingIndentChanges(view.state, dir)) return false;
    if (!checking) this.apply(view, dir);
    return true;
  }

  apply(view, dir) {
    const changes = headingIndentChanges(view.state, dir);
    if (changes === null) return false;
    if (changes.length) view.dispatch({ changes, userEvent: dir > 0 ? "input.indent" : "delete.dedent", scrollIntoView: true });
    return true;
  }

  suggestOpen() {
    const mgr = this.app.workspace.editorSuggest;
    return !!(mgr && mgr.currentSuggest);
  }

  editorExtension() {
    let cmView, cmState;
    try {
      cmView = require("@codemirror/view");
      cmState = require("@codemirror/state");
    } catch (e) {
      return [];
    }
    const { ViewPlugin, Decoration, EditorView, keymap } = cmView;
    const { Prec, RangeSetBuilder } = cmState;
    const self = this;
    const isLive = (state) => {
      try { return obsidian.editorLivePreviewField ? !!state.field(obsidian.editorLivePreviewField, false) : true; } catch (e) { return true; }
    };
    const lineDecos = new Map();
    const lineDeco = (n) => {
      if (!lineDecos.has(n)) lineDecos.set(n, Decoration.line({ attributes: { class: "nk-hi-line", style: "--nk-hi:" + n } }));
      return lineDecos.get(n);
    };
    const hide = Decoration.replace({});
    const linesOf = (doc) => {
      const lines = [];
      for (const it = doc.iterLines(); !it.next().done;) lines.push(it.value);
      return lines;
    };

    const plugin = ViewPlugin.fromClass(class {
      constructor(view) {
        this.live = isLive(view.state);
        this.map = headingIndentMap(linesOf(view.state.doc));
        this.build(view);
        this.marked = new Set();
        this.syncBlocks(view);
      }
      update(u) {
        const live = isLive(u.state);
        const changed = u.docChanged || live !== this.live;
        if (u.docChanged) this.map = headingIndentMap(linesOf(u.state.doc));
        this.live = live;
        if (changed) this.build(u.view);
        if (changed || u.viewportChanged || u.geometryChanged) this.syncBlocks(u.view);
      }
      build(view) {
        const state = view.state;
        if (!this.live || !this.map) {
          this.decorations = Decoration.none;
          this.hidden = Decoration.none;
          return;
        }
        const doc = state.doc;
        const b = new RangeSetBuilder();
        const hb = new RangeSetBuilder();
        for (let i = 0; i < this.map.length && i < doc.lines; i++) {
          const n = this.map[i];
          const line = doc.line(i + 1);
          const h = this.map.heads[i] ? parseHeadingLine(line.text) : null;
          if (n) b.add(line.from, line.from, lineDeco(n));
          // hide the stored tabs after the # marks (the margin shows the indent instead)
          if (!h) {
            const k = this.map.kind[i];
            const mk = (k === "p" || k === "l") && line.text.indexOf("%%indent:") >= 0 ? parseLineIndent(line.text) : null;
            if (mk) {
              b.add(line.from + mk.from, line.from + mk.to, hide);
              hb.add(line.from + mk.from, line.from + mk.to, hide);
            }
          }
          if (h && h.own && h.runTo - h.runFrom > 1) {
            const from = line.from + h.runFrom + 1;
            const to = line.from + h.runTo;
            b.add(from, to, hide);
            hb.add(from, to, hide);
          }
        }
        this.decorations = b.finish();
        this.hidden = hb.finish();
      }
      // Rendered blocks (buttons, callouts, tables, embeds) aren't text lines, so move them by hand.
      syncBlocks(view) {
        view.requestMeasure({
          key: this,
          read: () => {
            const out = [];
            const map = this.live ? this.map : null;
            for (const el of Array.from(view.contentDOM.children)) {
              if (el.classList.contains("cm-line")) continue;
              let n = 0;
              if (map) {
                try {
                  const pos = view.posAtDOM(el, 0);
                  const ln = view.state.doc.lineAt(Math.min(pos, view.state.doc.length)).number;
                  n = map[ln - 1] || 0;
                } catch (e) { n = 0; }
              }
              if (n || this.marked.has(el)) out.push([el, n]);
            }
            return out;
          },
          write: (out) => {
            for (const [el, n] of out) {
              if (n) {
                el.style.setProperty("--nk-hi", String(n));
                el.classList.add("nk-hi-block");
                this.marked.add(el);
              } else {
                el.style.removeProperty("--nk-hi");
                el.classList.remove("nk-hi-block");
                this.marked.delete(el);
              }
            }
            for (const el of Array.from(this.marked)) if (!el.isConnected) this.marked.delete(el);
          },
        });
      }
    }, {
      decorations: (v) => v.decorations,
      provide: (pl) => EditorView.atomicRanges.of((view) => {
        const v = view.plugin(pl);
        return (v && v.hidden) || Decoration.none;
      }),
    });

    const run = (dir) => (view) => {
      if (self.suggestOpen()) return false;
      return self.apply(view, dir);
    };
    // Folding a heading stops at the first line taken out of it with Shift+Tab
    // (Obsidian would otherwise fold down to the next heading of the same level).
    const extra = [];
    try {
      const { foldService } = require("@codemirror/language");
      const scans = new WeakMap();
      const scanOf = (doc) => {
        let r = scans.get(doc);
        if (!r) { const text = doc.toString();
          r = text.indexOf("%%indent:-") >= 0 ? scanHeadings(text.split("\n")) : { heads: [], cut: {} }; scans.set(doc, r); }
        return r;
      };
      extra.push(Prec.high(foldService.of((state, from) => {
        const doc = state.doc;
        const line = doc.lineAt(from);
        const i = line.number - 1;
        if (!HEADING_LINE_RE.test(line.text)) return null;
        const r = scanOf(doc);
        if (!r.heads[i] || r.cut[i] === undefined) return null;
        let end = r.cut[i] - 1;
        while (end > i && !/\S/.test(doc.line(end + 1).text)) end--;
        if (end <= i) return null;
        return { from: line.to, to: doc.line(end + 1).to };
      })));
    } catch (e) { /* folding stays Obsidian's */ }
    const keys = Prec.high(keymap.of([
      { key: "Tab", run: run(1), shift: run(-1) },
    ]));
    return [plugin, keys, ...extra];
  }

  postProcess(el, ctx) {
    let info = null;
    try { info = ctx.getSectionInfo(el); } catch (e) { info = null; }
    if (!info || !info.text) return;
    const lines = info.text.split("\n");
    const map = headingIndentMap(lines);
    if (ctx.sourcePath) this.signatures.set(ctx.sourcePath, headingIndentSignature(map));
    const n = map ? map[info.lineStart] || 0 : 0;
    if (n) {
      el.classList.add("nk-hi-block");
      el.style.setProperty("--nk-hi", String(n));
    }
    // a heading's stored tabs would show as a gap before the title text
    if (map) {
      for (const h of el.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
        const first = h.firstChild;
        if (first && first.nodeType === 3) first.nodeValue = first.nodeValue.replace(/^[ \t]+/, "");
      }
    }
  }

  async onFileChanged(file, data) {
    if (!file || file.extension !== "md") return;
    const views = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      const v = leaf.view;
      if (v instanceof obsidian.MarkdownView && v.file === file && typeof v.getMode === "function" && v.getMode() === "preview") views.push(v);
    });
    const known = this.signatures.get(file.path);
    let sig;
    try { sig = headingIndentSignature(headingIndentMap((data != null ? data : await this.app.vault.cachedRead(file)).split("\n"))); } catch (e) { return; }
    if (known === undefined) { this.signatures.set(file.path, sig); return; }
    if (sig === known) return;
    this.signatures.set(file.path, sig);
    for (const v of views) {
      try { v.previewMode.rerender(true); } catch (e) { /* ignore */ }
    }
  }
}

// ===================== Dates, reminders, the @ menu and smarter link search =====================
//
// Date mentions are stored in the note as plain text so they read fine anywhere:
//   @{2026-12-03}              a date
//   @{2026-12-03 09:00}        a date and time
//   @{2026-12-03 09:00 ⏰}      ...with a reminder at that time (date only: 9:00 AM that day)
//   @{2026-12-03 09:00 ⏰ 1h}   ...with a reminder 1 hour before (m, h, d, w)
// The plugin shows them as Notion-style chips and fires the reminders.

const DATE_MENTION_SRC = "@\\{(\\d{4}-\\d{2}-\\d{2})(?:[ T](\\d{1,2}:\\d{2}))?(?:\\s*(⏰)\\s*(\\d+[mhdw])?)?\\}";
const dateMentionRe = () => new RegExp(DATE_MENTION_SRC, "g");
const DAY_REMINDER_TIME = "09:00";
const REMIND_TIME_OPTIONS = [
  ["", "At time of event"], ["5m", "5 minutes before"], ["10m", "10 minutes before"], ["15m", "15 minutes before"],
  ["30m", "30 minutes before"], ["1h", "1 hour before"], ["2h", "2 hours before"], ["1d", "1 day before"], ["2d", "2 days before"],
];
const REMIND_DAY_OPTIONS = [
  ["", "On day of event (9:00 AM)"], ["1d", "1 day before (9:00 AM)"], ["2d", "2 days before (9:00 AM)"], ["1w", "1 week before (9:00 AM)"],
];
const INBOX_VIEW = "nk-inbox";
const INBOX_LIMIT = 500;
const DEFAULT_REMINDER_PROPERTIES = ["Reminder Date"];
const NOTE_DATE_KEYS = ["Date", "Created", "Created time", "Created Date", "Due date", "Due Date", "Last edited time"];

const pad2 = (n) => String(n).padStart(2, "0");
const normTime = (t) => { if (!t) return null; const [h, m] = t.split(":"); return pad2(Number(h)) + ":" + pad2(Number(m)); };

function mentionFromMatch(m) {
  return { date: m[1], time: normTime(m[2]), remind: m[3] ? (m[4] || "") : null };
}

function parseMentionText(raw) {
  const m = new RegExp("^" + DATE_MENTION_SRC + "$").exec(String(raw || "").trim());
  return m ? mentionFromMatch(m) : null;
}

function formatMention(m) {
  let s = "@{" + m.date;
  if (m.time) s += " " + m.time;
  if (m.remind !== null && m.remind !== undefined) s += " ⏰" + (m.remind ? " " + m.remind : "");
  return s + "}";
}

function mentionMoment(m) {
  return obsidian.moment(m.date + " " + (m.time || "00:00"), "YYYY-MM-DD HH:mm");
}

// When the reminder fires (ms), or null when there is no reminder.
function reminderTime(m) {
  if (m.remind === null || m.remind === undefined) return null;
  const base = obsidian.moment(m.date + " " + (m.time || DAY_REMINDER_TIME), "YYYY-MM-DD HH:mm");
  if (!base.isValid()) return null;
  const off = /^(\d+)([mhdw])$/.exec(m.remind || "");
  if (off) base.subtract(Number(off[1]), { m: "minutes", h: "hours", d: "days", w: "weeks" }[off[2]]);
  return base.valueOf();
}

function remindLabel(m) {
  const opts = m.time ? REMIND_TIME_OPTIONS : REMIND_DAY_OPTIONS;
  const o = opts.find((x) => x[0] === (m.remind || ""));
  return o ? o[1] : (m.remind ? m.remind + " before" : "At time of event");
}

function dayWord(d, now) {
  const diff = d.clone().startOf("day").diff(obsidian.moment(now).startOf("day"), "days");
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  // Like Notion: days in last, this or next week (weeks start on Sunday) by name
  const weekStart = obsidian.moment(now).startOf("day").subtract(obsidian.moment(now).day(), "days");
  const weeks = Math.floor(d.clone().startOf("day").diff(weekStart, "days") / 7);
  const name = WEEKDAY_FULL[d.day()];
  const cap = name[0].toUpperCase() + name.slice(1);
  // by week, not by distance: last week "Last Thursday", this week "Thursday" (even if passed), next week "Next Thursday"
  if (weeks === -1) return "Last " + cap;
  if (weeks === 0) return cap;
  if (weeks === 1) return "Next " + cap;
  return d.format("MMMM D, YYYY");
}

// "Today 9:00 AM", "December 3, 2026"
function mentionLabel(m, now) {
  const d = mentionMoment(m);
  if (!d.isValid()) return m.date;
  let s = dayWord(d, now || Date.now());
  if (m.time) s += " " + d.format("h:mm A");
  return s;
}

// ---------- natural-language dates: "tomorrow 9am", "next wednesday", "4 weeks", "11/12/2027" ----------

const WEEKDAY_FULL = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTH_FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NUM_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

function weekdayIndex(w) {
  if (!w || w.length < 2) return -1;
  return WEEKDAY_FULL.findIndex((d) => d.startsWith(w));
}

function monthIndex(w) {
  if (!w || w.length < 3) return -1;
  return MONTH_FULL.findIndex((m) => m.startsWith(w.replace(/\.$/, "")));
}

function extractTime(s) {
  let m = s.match(/(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)(?=\s|$)/);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2] || 0);
    if (h < 1 || h > 12 || min > 59) return null;
    if (m[3][0] === "p" && h !== 12) h += 12;
    if (m[3][0] === "a" && h === 12) h = 0;
    return { time: pad2(h) + ":" + pad2(min), rest: (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).trim() };
  }
  m = s.match(/(?:^|\s)(?:at\s+)?(\d{1,2}):(\d{2})(?=\s|$)/);
  if (m) {
    const h = Number(m[1]), min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return { time: pad2(h) + ":" + pad2(min), rest: (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).trim() };
  }
  m = s.match(/(?:^|\s)(?:at\s+)?(noon|midnight)(?=\s|$)/);
  if (m) return { time: m[1] === "noon" ? "12:00" : "00:00", rest: (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).trim() };
  m = s.match(/(?:^|\s)at\s+(\d{1,2})(?=\s|$)/);
  if (m) {
    const h = Number(m[1]);
    if (h > 23) return null;
    return { time: pad2(h) + ":00", rest: (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length)).trim() };
  }
  return { time: null, rest: s };
}

// Returns { d: moment (day), time: "HH:mm" | null } or null.
function parseNaturalDate(input, now) {
  const moment = obsidian.moment;
  let s = String(input || "").toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  const n = moment(now || Date.now());
  if (s === "now" || s === "right now") return { d: n.clone(), time: n.format("HH:mm") };
  const t = extractTime(s);
  if (!t) return null;
  let time = t.time;
  s = t.rest.replace(/^on\s+/, "").trim();
  const today = n.clone().startOf("day");
  let d = null;
  let m;
  let yearless = false;
  if (!s) d = time ? today.clone() : null;
  else if (/^(today|tod|tdy|tonight)$/.test(s)) { d = today.clone(); if (s === "tonight" && !time) time = "18:00"; }
  else if (/^(tomorrow|tmr|tmrw|tom|tomorow|tommorow)$/.test(s)) d = today.clone().add(1, "day");
  else if (/^(yesterday|yday)$/.test(s)) d = today.clone().subtract(1, "day");
  else if ((m = s.match(/^(?:in\s+)?(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mos?|years?|yrs?|y)(\s+from now|\s+later)?$/))
    || (m = s.match(/^(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mos?|years?|yrs?|y)\s+(ago)$/))) {
    const qty = NUM_WORDS[m[1]] || Number(m[1]);
    const u = m[2][0] === "m" && !/^mo/.test(m[2]) ? "minutes" : m[2][0] === "h" ? "hours" : m[2][0] === "d" ? "days" : m[2][0] === "w" ? "weeks" : /^mo/.test(m[2]) ? "months" : "years";
    const sign = m[3] && m[3].trim() === "ago" ? -1 : 1;
    if (u === "minutes" || u === "hours") {
      const at = n.clone().add(sign * qty, u);
      return { d: at.clone().startOf("day"), time: at.format("HH:mm") };
    }
    d = today.clone().add(sign * qty, u);
  } else if ((m = s.match(/^(next|this|last|coming)?\s*([a-z]+)$/)) && weekdayIndex(m[2]) >= 0 && (m[2].length >= 3 || m[1])) {
    // Like Notion, weeks start on Sunday: "tuesday" is this week's Tuesday even if it has passed,
    // "next tuesday" is next week's and "last tuesday" last week's.
    const wd = weekdayIndex(m[2]);
    const weekStart = today.clone().subtract(today.day(), "days");
    const shift = m[1] === "next" ? 7 : m[1] === "last" ? -7 : 0;
    d = weekStart.clone().add(wd + shift, "days");
  } else if ((m = s.match(/^(next|last|this)\s+(week|month|year)$/))) {
    const sign = m[1] === "last" ? -1 : m[1] === "this" ? 0 : 1;
    d = today.clone().add(sign, m[2] + "s");
  } else if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    d = moment({ year: +m[1], month: +m[2] - 1, day: +m[3] });
  } else if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?$/))) {
    let y = m[3] ? Number(m[3]) : today.year();
    if (m[3] && m[3].length === 2) y += 2000;
    yearless = !m[3];
    d = moment({ year: y, month: +m[1] - 1, day: +m[2] });
  } else if ((m = s.match(/^([a-z]+\.?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s+(\d{4}))?$/)) && monthIndex(m[1]) >= 0) {
    yearless = !m[3];
    d = moment({ year: m[3] ? +m[3] : today.year(), month: monthIndex(m[1]), day: +m[2] });
  } else if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+\.?)(?:\s+(\d{4}))?$/)) && monthIndex(m[2]) >= 0) {
    yearless = !m[3];
    d = moment({ year: m[3] ? +m[3] : today.year(), month: monthIndex(m[2]), day: +m[1] });
  } else if ((m = s.match(/^([a-z]+\.?)(?:\s+(\d{4}))?$/)) && monthIndex(m[1]) >= 0 && m[1].length >= 3) {
    d = moment({ year: m[2] ? +m[2] : today.year(), month: monthIndex(m[1]), day: 1 });
  }
  if (!d || !d.isValid()) return null;
  // "1/5" or "Jan 5" with no year: the next one, if this year's is well past
  if (yearless && d.isBefore(today.clone().subtract(30, "days"))) d.add(1, "year");
  return { d, time };
}

const DATE_KEYWORDS = ["today", "tomorrow", "yesterday", "now", "next week", "next month",
  ...WEEKDAY_FULL, ...WEEKDAY_FULL.map((w) => "next " + w), "in 1 week", "in 2 weeks", "in 4 weeks"];

// Date / reminder rows for the @ menu.
function dateSuggestions(query, now) {
  let q = String(query || "").toLowerCase().replace(/\s+/g, " ").trimStart();
  let remindMode = false;
  const r = q.match(/^rem(?:i(?:n(?:d)?)?)?(?:\s+me)?(?:\s+(?:on|at|in))?(?:\s+|$)/);
  if (r && (r[0].trim().length >= 3)) { remindMode = true; q = q.slice(r[0].length); }
  q = q.trim();
  const out = [];
  const seen = new Set();
  const push = (p, remind) => {
    const m = { date: p.d.format("YYYY-MM-DD"), time: p.time, remind: remind ? "" : null };
    const key = formatMention(m);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind: "date", m });
  };
  const exact = q ? parseNaturalDate(q, now) : null;
  if (exact) {
    push(exact, remindMode);
    if (!remindMode) push(exact.time ? exact : { d: exact.d, time: DAY_REMINDER_TIME }, true);
  } else if (!q) {
    const n = obsidian.moment(now || Date.now());
    if (remindMode) push({ d: n.clone().add(1, "day").startOf("day"), time: DAY_REMINDER_TIME }, true);
    else {
      push({ d: n.clone().startOf("day"), time: null }, false);
      push({ d: n.clone().add(1, "day").startOf("day"), time: null }, false);
      push({ d: n.clone().add(1, "day").startOf("day"), time: DAY_REMINDER_TIME }, true);
    }
  } else {
    // partly typed: "tom", "next we"
    for (const k of DATE_KEYWORDS) {
      if (out.length >= 3) break;
      if (k.startsWith(q) && k !== q) {
        const p = parseNaturalDate(k, now);
        if (p) push(p, remindMode);
      }
    }
  }
  return { items: out, exact: !!exact || (remindMode && !q) };
}

// ---------- smarter note search: any word order, relevance then newest first ----------

function normText(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function noteDate(app, f) {
  const fm = ((app.metadataCache.getFileCache(f) || {}).frontmatter) || {};
  for (const k of NOTE_DATE_KEYS) {
    const v = fm[k];
    if (!v) continue;
    const t = Date.parse(String(Array.isArray(v) ? v[0] : v));
    if (!isNaN(t)) return t;
  }
  return (f.stat && (f.stat.ctime || f.stat.mtime)) || 0;
}

function relevance(title, name, qn, words) {
  let best = -1;
  for (const s of [title, name]) {
    if (!s) continue;
    let tier = -1;
    if (s === qn) tier = 6;
    else if (s.startsWith(qn)) tier = 5;
    else if ((" " + s).includes(" " + qn)) tier = 4;
    else {
      const sw = s.split(" ");
      if (words.every((w) => sw.some((x) => x.startsWith(w)))) tier = 3;
      else if (words.every((w) => s.includes(w))) tier = 2;
    }
    if (tier > best) best = tier;
  }
  return best;
}

// Returns [{ file, tier }], best first. opts: { limit, all (include attachments) }
function searchNotes(app, query, sourcePath, opts) {
  const o = Object.assign({ limit: 30, all: false }, opts || {});
  const files = app.vault.getFiles().filter((f) => f.path !== sourcePath && (o.all || f.extension === "md" || f.extension === "base" || f.extension === "canvas"));
  const qn = normText(query);
  const inTemplates = (f) => f.path.startsWith(TEMPLATES_ROOT + "/");
  if (!qn) {
    const recent = app.workspace.getLastOpenFiles ? app.workspace.getLastOpenFiles() : [];
    const byPath = new Map(files.map((f) => [f.path, f]));
    const out = [];
    const seen = new Set();
    for (const p of recent) { const f = byPath.get(p); if (f && !seen.has(p)) { seen.add(p); out.push(f); } }
    const rest = files.filter((f) => !seen.has(f.path) && !inTemplates(f)).sort((a, b) => b.stat.mtime - a.stat.mtime);
    return out.concat(rest).slice(0, o.limit).map((file) => ({ file, tier: 0 }));
  }
  const words = qn.split(" ").filter(Boolean);
  const scored = [];
  for (const f of files) {
    const isNote = f.extension === "md";
    const title = normText(isNote ? displayTitle(f, app) : f.name);
    const name = normText(isNote ? f.basename : f.name);
    let tier = relevance(title, name, qn, words);
    if (tier < 0) {
      // folder words count too ("rm tasks defender"), at the lowest tier
      const path = normText(f.path);
      if (words.every((w) => path.includes(w))) tier = 1;
    }
    if (tier < 0) continue;
    if (!isNote) tier -= 0.5;
    if (inTemplates(f)) tier -= 0.25;
    scored.push({ file: f, tier, date: noteDate(app, f) });
  }
  if (!scored.length) {
    // nothing matched word for word: fall back to fuzzy (typos)
    const fuzzy = obsidian.prepareFuzzySearch(query.trim());
    for (const f of files) {
      const r = fuzzy(f.extension === "md" ? displayTitle(f, app) : f.name) || fuzzy(f.path);
      if (r) scored.push({ file: f, tier: r.score / 100, date: noteDate(app, f), fuzzy: r.score });
    }
    scored.sort((a, b) => b.fuzzy - a.fuzzy || b.date - a.date);
    return scored.slice(0, o.limit);
  }
  scored.sort((a, b) => b.tier - a.tier || b.date - a.date || a.file.path.length - b.file.path.length);
  return scored.slice(0, o.limit);
}

// Items for the @ menu: dates first when the query reads as a date, pages first otherwise.
function atMenuItems(app, query, sourcePath) {
  const q = String(query || "");
  if (/^\s/.test(q) || /\s\s$/.test(q)) return [];
  const dates = dateSuggestions(q, Date.now());
  const pages = searchNotes(app, q, sourcePath, { limit: q.trim() ? 12 : 6 }).map((r) => ({ kind: "file", file: r.file }));
  if (dates.items.length) dates.items[0].header = "Date";
  if (pages.length) pages[0].header = q.trim() ? "Link to page" : "Recent pages";
  return dates.exact ? dates.items.concat(pages) : pages.concat(dates.items);
}

function linkTextFor(app, file, sourcePath) {
  const link = app.metadataCache.fileToLinktext(file, sourcePath || "", file.extension === "md");
  const title = file.extension === "md" ? displayTitle(file, app) : "";
  const last = link.split("/").pop();
  return title && title !== last && title !== file.basename ? `[[${link}|${linkAlias(title)}]]` : `[[${link}]]`;
}

function atItemText(app, item, sourcePath) {
  return item.kind === "date" ? formatMention(item.m) : linkTextFor(app, item.file, sourcePath);
}

function renderAtItem(app, item, el) {
  el.addClass("mod-complex", "nk-at-item");
  if (item.header) el.createDiv({ cls: "nk-at-header", text: item.header });
  const row = el.createDiv({ cls: "nk-at-row" });
  const icon = row.createSpan({ cls: "nk-at-icon" });
  const content = row.createDiv({ cls: "suggestion-content" });
  if (item.kind === "date") {
    const rem = item.m.remind !== null;
    setIconSafe(icon, rem ? ["alarm-clock", "bell"] : ["calendar"]);
    content.createDiv({ cls: "suggestion-title", text: (rem ? "Remind " : "") + mentionLabel(item.m) });
    if (rem) content.createDiv({ cls: "suggestion-note", text: "Reminder" });
    return;
  }
  const f = item.file;
  const fm = f.extension === "md" ? ((app.metadataCache.getFileCache(f) || {}).frontmatter || {}) : {};
  if (!(fm.icon && renderIconValue(icon, fm.icon))) setIconSafe(icon, f.extension === "base" ? ["table", "database"] : ["file-text", "file"]);
  const title = f.extension === "md" ? displayTitle(f, app) : f.name;
  content.createDiv({ cls: "suggestion-title", text: title });
  const folder = f.parent && f.parent.path !== "/" ? f.parent.path : "";
  if (folder) content.createDiv({ cls: "suggestion-note", text: folder });
}

// ---------- editor suggesters ----------

class AtMenuSuggest extends obsidian.EditorSuggest {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.limit = 40;
  }

  onTrigger(cursor, editor, file) {
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const m = before.match(/(?:^|[\s(\[>])@([^@\n{}\[\]]{0,60})$/);
    if (!m) return null;
    if (/^\s/.test(m[1])) return null;
    return { start: { line: cursor.line, ch: cursor.ch - m[1].length - 1 }, end: cursor, query: m[1] };
  }

  getSuggestions(ctx) {
    return atMenuItems(this.app, ctx.query, ctx.file ? ctx.file.path : "");
  }

  renderSuggestion(item, el) { renderAtItem(this.app, item, el); }

  selectSuggestion(item) {
    const ctx = this.context;
    if (!ctx) return;
    const text = atItemText(this.app, item, ctx.file ? ctx.file.path : "") + " ";
    ctx.editor.replaceRange(text, ctx.start, ctx.end);
    ctx.editor.setCursor({ line: ctx.start.line, ch: ctx.start.ch + text.length });
    this.close();
  }
}

// [[ suggestions with the same matching. Steps aside for headings (#), blocks (^), aliases (|) and embeds.
class SmartLinkSuggest extends obsidian.EditorSuggest {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.limit = 40;
  }

  onTrigger(cursor, editor) {
    if (this.plugin.settings.smartLinks === false) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const m = before.match(/(!?)\[\[([^\[\]\|#\^\n]*)$/);
    if (!m || m[1]) return null;
    return { start: { line: cursor.line, ch: cursor.ch - m[2].length - 2 }, end: cursor, query: m[2] };
  }

  getSuggestions(ctx) {
    return searchNotes(this.app, ctx.query, ctx.file ? ctx.file.path : "", { limit: 40, all: true }).map((r) => ({ kind: "file", file: r.file }));
  }

  renderSuggestion(item, el) { renderAtItem(this.app, item, el); }

  selectSuggestion(item) {
    const ctx = this.context;
    if (!ctx) return;
    const ed = ctx.editor;
    const after = ed.getLine(ctx.end.line).slice(ctx.end.ch);
    const end = after.startsWith("]]") ? { line: ctx.end.line, ch: ctx.end.ch + 2 } : ctx.end;
    const text = linkTextFor(this.app, item.file, ctx.file ? ctx.file.path : "");
    ed.replaceRange(text, ctx.start, end);
    ed.setCursor({ line: ctx.start.line, ch: ctx.start.ch + text.length });
    this.close();
  }
}

// ---------- date chips ----------

function createDateChip(m) {
  const chip = createSpan({ cls: "nk-date-chip" });
  const rem = m.remind !== null && m.remind !== undefined;
  if (rem) {
    chip.addClass("has-reminder");
    const fire = reminderTime(m);
    if (fire !== null && fire <= Date.now()) chip.addClass("is-past");
  }
  chip.createSpan({ cls: "nk-date-at", text: "@" });
  chip.createSpan({ cls: "nk-date-text", text: mentionLabel(m) });
  if (rem) {
    const i = chip.createSpan({ cls: "nk-date-bell" });
    setIconSafe(i, ["alarm-clock", "bell"]);
    chip.setAttr("aria-label", "Reminder: " + remindLabel(m));
  }
  return chip;
}

function dateChipExtension(plugin) {
  let cmView;
  try { cmView = require("@codemirror/view"); } catch (e) { return []; }
  const { ViewPlugin, Decoration, WidgetType } = cmView;
  const isLive = (state) => {
    try { return obsidian.editorLivePreviewField ? !!state.field(obsidian.editorLivePreviewField, false) : true; } catch (e) { return true; }
  };
  class ChipWidget extends WidgetType {
    constructor(raw, m) { super(); this.raw = raw; this.m = m; }
    eq(o) { return o.raw === this.raw; }
    toDOM(view) {
      const el = createDateChip(this.m);
      el.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
      el.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        let pos;
        try { pos = view.posAtDOM(el); } catch (err) { return; }
        plugin.dates.editInView(view, pos, this.raw, el);
      });
      return el;
    }
    ignoreEvent() { return true; }
  }
  const build = (view) => {
    if (!isLive(view.state)) return Decoration.none;
    const sel = view.state.selection.ranges;
    const decos = [];
    for (const { from, to } of view.visibleRanges) {
      const text = view.state.doc.sliceString(from, to);
      const re = dateMentionRe();
      let m;
      while ((m = re.exec(text))) {
        const a = from + m.index, b = a + m[0].length;
        if (sel.some((r) => r.from <= b && r.to >= a)) continue;
        decos.push(Decoration.replace({ widget: new ChipWidget(m[0], mentionFromMatch(m)) }).range(a, b));
      }
    }
    return Decoration.set(decos, true);
  };
  return [ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = build(view); }
    update(u) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || isLive(u.startState) !== isLive(u.state)) this.decorations = build(u.view);
    }
  }, { decorations: (v) => v.decorations })];
}

// Notion-style date editor: calendar, time, reminder, remove.
class DatePopover {
  constructor(plugin, m, anchor, onChange) {
    this.plugin = plugin;
    this.m = Object.assign({}, m);
    this.anchor = anchor;
    this.onChange = onChange;
    this.month = mentionMoment(this.m).startOf("month");
    if (!this.month.isValid()) this.month = obsidian.moment().startOf("month");
  }

  open() {
    this.el = document.body.createDiv({ cls: "nk-date-pop" });
    this.el.addEventListener("mousedown", (e) => e.stopPropagation());
    this.render();
    this.position();
    this.outside = (e) => { if (!this.el.contains(e.target)) this.close(); };
    this.keys = (e) => { if (e.key === "Escape") { e.preventDefault(); this.close(); } };
    window.setTimeout(() => { document.addEventListener("mousedown", this.outside, true); document.addEventListener("keydown", this.keys, true); }, 0);
  }

  close() {
    if (!this.el) return;
    this.el.remove();
    this.el = null;
    document.removeEventListener("mousedown", this.outside, true);
    document.removeEventListener("keydown", this.keys, true);
  }

  position() {
    const r = this.anchor && this.anchor.isConnected ? this.anchor.getBoundingClientRect() : { left: window.innerWidth / 2 - 130, bottom: window.innerHeight / 3, top: window.innerHeight / 3 };
    const w = 320, h = this.el.offsetHeight || 380;
    this.el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + "px";
    const below = window.innerHeight - r.bottom;
    this.el.style.top = (below < h + 8 && r.top > h + 8 ? r.top - h - 4 : r.bottom + 4) + "px";
  }

  set(changes) {
    Object.assign(this.m, changes);
    if (this.m.remind !== null && this.m.remind !== undefined) {
      const opts = this.m.time ? REMIND_TIME_OPTIONS : REMIND_DAY_OPTIONS;
      if (!opts.some((o) => o[0] === this.m.remind)) this.m.remind = "";
    }
    this.onChange(Object.assign({}, this.m));
    this.render();
  }

  render() {
    const el = this.el;
    el.empty();
    const d = mentionMoment(this.m);
    const top = el.createDiv({ cls: "nk-date-inputs" });
    const di = top.createEl("input", { type: "text", cls: "nk-date-input", value: d.format("MMM D, YYYY") });
    const commitDate = () => {
      const p = parseNaturalDate(di.value, Date.now());
      if (p) { this.month = p.d.clone().startOf("month"); this.set({ date: p.d.format("YYYY-MM-DD"), time: p.time || this.m.time }); }
      else di.value = d.format("MMM D, YYYY");
    };
    di.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commitDate(); } });
    di.addEventListener("change", commitDate);
    if (this.m.time) {
      const ti = top.createEl("input", { type: "text", cls: "nk-time-input", value: d.format("h:mm A") });
      const commitTime = () => {
        const t = extractTime(ti.value.toLowerCase().trim()) || {};
        const raw = ti.value.trim().match(/^(\d{1,2})$/) ? pad2(Number(ti.value.trim())) + ":00" : t.time;
        if (raw && !(t.rest || "").length) this.set({ time: raw }); else ti.value = d.format("h:mm A");
      };
      ti.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commitTime(); } });
      ti.addEventListener("change", commitTime);
    }

    const nav = el.createDiv({ cls: "nk-cal-nav" });
    nav.createSpan({ cls: "nk-cal-month", text: this.month.format("MMMM YYYY") });
    const btns = nav.createDiv({ cls: "nk-cal-btns" });
    const todayBtn = btns.createSpan({ cls: "nk-cal-today", text: "Today" });
    todayBtn.onclick = () => { this.month = obsidian.moment().startOf("month"); this.set({ date: obsidian.moment().format("YYYY-MM-DD") }); };
    const prev = btns.createSpan({ cls: "nk-cal-btn" }); setIconSafe(prev, ["chevron-left"]);
    const next = btns.createSpan({ cls: "nk-cal-btn" }); setIconSafe(next, ["chevron-right"]);
    prev.onclick = () => { this.month.subtract(1, "month"); this.render(); };
    next.onclick = () => { this.month.add(1, "month"); this.render(); };

    const grid = el.createDiv({ cls: "nk-cal-grid" });
    for (const w of ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]) grid.createSpan({ cls: "nk-cal-wd", text: w });
    const start = this.month.clone().startOf("week");
    const todayKey = obsidian.moment().format("YYYY-MM-DD");
    for (let i = 0; i < 42; i++) {
      const day = start.clone().add(i, "days");
      const key = day.format("YYYY-MM-DD");
      const cell = grid.createSpan({ cls: "nk-cal-day", text: String(day.date()) });
      if (day.month() !== this.month.month()) cell.addClass("is-other");
      if (key === todayKey) cell.addClass("is-today");
      if (key === this.m.date) cell.addClass("is-selected");
      cell.onclick = () => this.set({ date: key });
    }

    const opts = el.createDiv({ cls: "nk-date-opts" });
    const timeRow = opts.createDiv({ cls: "nk-date-opt" });
    timeRow.createSpan({ text: "Include time" });
    const tog = timeRow.createDiv({ cls: "checkbox-container" + (this.m.time ? " is-enabled" : "") });
    tog.onclick = () => this.set({ time: this.m.time ? null : (this.m.remind !== null ? DAY_REMINDER_TIME : obsidian.moment().add(1, "hour").startOf("hour").format("HH:mm")) });

    const remRow = opts.createDiv({ cls: "nk-date-opt" });
    remRow.createSpan({ text: "Remind" });
    const sel = remRow.createEl("select", { cls: "dropdown" });
    sel.createEl("option", { value: "none", text: "None" });
    for (const [v, label] of (this.m.time ? REMIND_TIME_OPTIONS : REMIND_DAY_OPTIONS)) sel.createEl("option", { value: "r:" + v, text: label });
    sel.value = this.m.remind === null || this.m.remind === undefined ? "none" : "r:" + this.m.remind;
    sel.onchange = () => this.set({ remind: sel.value === "none" ? null : sel.value.slice(2) });

    const foot = el.createDiv({ cls: "nk-date-foot" });
    const del = foot.createDiv({ cls: "nk-date-remove" });
    setIconSafe(del.createSpan(), ["trash-2"]);
    del.createSpan({ text: "Remove" });
    del.onclick = () => { this.onChange(null); this.close(); };
  }
}

// Editing chips: works on the live editor view or straight on the file (reading view, comments).
class DateMentions {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
  }

  load() {
    const p = this.plugin;
    p.registerEditorExtension(dateChipExtension(p));
    p.registerMarkdownPostProcessor((el, ctx) => this.postProcess(el, ctx));
    this.at = new AtMenuSuggest(p);
    p.registerEditorSuggest(this.at);
    this.links = new SmartLinkSuggest(p);
    p.registerEditorSuggest(this.links);
    // ours first, so [[ uses the smarter search before Obsidian's own
    const mgr = this.app.workspace.editorSuggest;
    if (mgr && Array.isArray(mgr.suggests)) {
      for (const s of [this.at, this.links]) {
        const i = mgr.suggests.indexOf(s);
        if (i > 0) { mgr.suggests.splice(i, 1); mgr.suggests.unshift(s); }
      }
    }
    p.addCommand({ id: "convert-imported-dates", name: "Convert imported Notion dates to @ dates", callback: () => this.convertImported() });
    p.addCommand({
      id: "insert-date-mention",
      name: "Insert date or reminder (@)",
      editorCallback: (editor) => {
        const cur = editor.getCursor();
        const before = editor.getLine(cur.line).slice(0, cur.ch);
        editor.replaceRange(before && !/\s$/.test(before) ? " @" : "@", cur);
        editor.setCursor({ line: cur.line, ch: cur.ch + (before && !/\s$/.test(before) ? 2 : 1) });
        if (this.at.trigger) try { this.at.trigger(editor, this.app.workspace.getActiveFile(), true); } catch (e) { /* types only */ }
      },
    });
  }

  async convertImported() {
    const plan = [];
    let total = 0;
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (file.path.startsWith(TEMPLATES_ROOT + "/")) continue;
      const r = convertImportedDates(await this.app.vault.cachedRead(file));
      if (r.count) { plan.push(file); total += r.count; }
    }
    if (!total) return new obsidian.Notice("No imported Notion dates left to convert.");
    new ConfirmModal(this.app, "Convert imported dates",
      `Turn ${total} imported Notion dates in ${plan.length} notes into @ dates? They'll show as date chips you can click to change or add a reminder to. Dates in properties are left alone.`,
      "Convert", async () => {
        const notice = new obsidian.Notice("Converting dates…", 0);
        for (const file of plan) await this.app.vault.process(file, (d) => convertImportedDates(d).text);
        notice.hide();
        new obsidian.Notice(`Converted ${total} dates in ${plan.length} notes.`);
      }).open();
  }

  postProcess(el, ctx) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (n.nodeValue.includes("@{") && !(n.parentElement && n.parentElement.closest("code, pre, .nk-date-chip"))) nodes.push(n);
    }
    let local = 0;
    for (const n of nodes) {
      const text = n.nodeValue;
      const re = dateMentionRe();
      let m, last = 0;
      const frag = document.createDocumentFragment();
      let any = false;
      while ((m = re.exec(text))) {
        any = true;
        frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const raw = m[0];
        const chip = createDateChip(mentionFromMatch(m));
        const idx = local++;
        chip.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const info = ctx.getSectionInfo ? ctx.getSectionInfo(el) : null;
          this.editInFile(ctx.sourcePath, raw, info ? info.lineStart : null, idx, chip);
        });
        frag.appendChild(chip);
        last = m.index + raw.length;
      }
      if (!any) continue;
      frag.appendChild(document.createTextNode(text.slice(last)));
      n.parentNode.replaceChild(frag, n);
    }
  }

  editInView(view, pos, raw, anchor) {
    const doc = view.state.doc;
    let at = pos;
    if (doc.sliceString(at, at + raw.length) !== raw) {
      const line = doc.lineAt(Math.min(pos, doc.length));
      const i = line.text.indexOf(raw);
      if (i < 0) return;
      at = line.from + i;
    }
    let cur = raw;
    const m = parseMentionText(raw);
    if (!m) return;
    new DatePopover(this.plugin, m, anchor, (nm) => {
      const next = nm ? formatMention(nm) : "";
      if (view.state.doc.sliceString(at, at + cur.length) !== cur) return;
      let to = at + cur.length;
      if (!nm && view.state.doc.sliceString(to, to + 1) === " ") to++;
      view.dispatch({ changes: { from: at, to, insert: next } });
      cur = next;
    }).open();
  }

  async editInFile(path, raw, lineStart, localIdx, anchor) {
    const file = this.app.vault.getFileByPath(path);
    if (!file) return;
    const m = parseMentionText(raw);
    if (!m) return;
    const text = await this.app.vault.read(file);
    // where this chip's text sits in the file
    let from = 0;
    if (lineStart !== null && lineStart !== undefined) {
      const lines = text.split("\n");
      for (let i = 0; i < lineStart && i < lines.length; i++) from += lines[i].length + 1;
    }
    const occ = [];
    for (let i = text.indexOf(raw); i >= 0; i = text.indexOf(raw, i + 1)) occ.push(i);
    if (!occ.length) return;
    let offset = occ.find((i) => i >= from);
    if (lineStart === null || lineStart === undefined) offset = occ.length === 1 ? occ[0] : occ[Math.min(localIdx, occ.length - 1)];
    if (offset === undefined) offset = occ[0];
    let cur = raw;
    new DatePopover(this.plugin, m, anchor, (nm) => {
      const next = nm ? formatMention(nm) : "";
      const prevLen = cur.length;
      const expect = cur;
      cur = next;
      this.app.vault.process(file, (data) => {
        if (data.slice(offset, offset + prevLen) !== expect) return data;
        let end = offset + prevLen;
        if (!nm && data[end] === " ") end++;
        return data.slice(0, offset) + next + data.slice(end);
      });
    }).open();
  }
}


// The Notion importer wrote date mentions as space-padded ISO text ("approved  2025-11-20T12:00:00.000-06:00  ").
const IMPORTED_DATE_RE = /(\s) (\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?(?= |$)/gm;

function convertImportedDates(text) {
  const cut = splitFrontmatter(text);
  const head = text.slice(0, cut);
  let n = 0;
  let inCode = false;
  const body = text.slice(cut).split("\n").map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { inCode = !inCode; return line; }
    if (inCode) return line;
    return line.replace(IMPORTED_DATE_RE, (all, ws, date, time, zone) => {
      let m = { date, time: null, remind: null };
      if (time) {
        const t = zone ? obsidian.moment(`${date}T${time}:00${zone === "Z" ? "Z" : zone}`) : obsidian.moment(`${date} ${time}`, "YYYY-MM-DD HH:mm");
        if (!t.isValid()) return all;
        m = { date: t.format("YYYY-MM-DD"), time: t.format("HH:mm"), remind: null };
      }
      n++;
      return ws + formatMention(m);
    });
  }).join("\n");
  return { text: head + body, count: n };
}

// ---------- page icons before links (like Notion page mentions) ----------

function createLinkIcon(value) {
  const el = createSpan({ cls: "nk-link-icon" });
  if (!renderIconValue(el, value)) return null;
  el.setAttr("aria-hidden", "true");
  return el;
}

const WIKI_LINK_RE = () => /(!?)\[\[([^\[\]|\n]*?)(?:\|[^\[\]\n]*)?\]\]/g;
const MD_LINK_RE = () => /(!?)\[([^\[\]\n]*)\]\((<[^>\n]+>|[^()\s]+)\)/g;

class LinkIcons {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
  }

  enabled() { return this.plugin.settings.linkIcons !== false; }

  load() {
    const p = this.plugin;
    p.registerMarkdownPostProcessor((el, ctx) => this.postProcess(el, ctx));
    p.registerEditorExtension(this.editorExtension());
    // an icon changed: redraw links in open editors
    p.registerEvent(this.app.metadataCache.on("changed", (file, data, cache) => {
      const icon = asString(cache && cache.frontmatter && cache.frontmatter.icon).trim();
      const key = file.path;
      const old = this.known.get(key);
      if (old === undefined || old === icon) return;
      this.known.set(key, icon);
      this.refreshEditors();
    }));
    p.registerEvent(this.app.vault.on("rename", () => this.refreshEditors()));
  }

  get known() { return this._known || (this._known = new Map()); }

  iconFor(linkpath, sourcePath) {
    const path = String(linkpath || "").split("|")[0].split("#")[0].trim();
    if (!path) return "";
    const f = this.app.metadataCache.getFirstLinkpathDest(path, sourcePath || "");
    if (!(f instanceof obsidian.TFile)) return "";
    const fm = (this.app.metadataCache.getFileCache(f) || {}).frontmatter;
    const icon = fm ? asString(fm.icon).trim() : "";
    this.known.set(f.path, icon);
    return icon;
  }

  refreshEditors() {
    if (!this.refreshEffect) return;
    this.app.workspace.iterateAllLeaves((leaf) => {
      const cm = leaf.view && leaf.view.editor && leaf.view.editor.cm;
      if (cm && cm.dispatch) try { cm.dispatch({ effects: this.refreshEffect.of(null) }); } catch (e) { /* closed */ }
    });
  }

  // Reading view (and anything rendered as markdown): the icon goes inside the link, first.
  postProcess(el, ctx) {
    if (!this.enabled()) return;
    el.querySelectorAll("a.internal-link").forEach((a) => {
      if (a.querySelector(".nk-link-icon") || a.closest(".nk-no-link-icon")) return;
      const dest = a.getAttribute("data-href") || a.getAttribute("href") || "";
      const icon = this.iconFor(safeDecode(dest), ctx && ctx.sourcePath);
      if (!icon) return;
      const ic = createLinkIcon(icon);
      if (ic) { a.prepend(ic); a.addClass("nk-has-link-icon"); }
    });
  }

  // Live Preview: a small widget right before each link whose note has an icon.
  editorExtension() {
    let cmView, cmState, cmLang;
    try {
      cmView = require("@codemirror/view");
      cmState = require("@codemirror/state");
    } catch (e) { return []; }
    try { cmLang = require("@codemirror/language"); } catch (e) { cmLang = null; }
    const { ViewPlugin, Decoration, WidgetType } = cmView;
    const self = this;
    this.refreshEffect = cmState.StateEffect.define();
    const refresh = this.refreshEffect;
    const isLive = (state) => {
      try { return obsidian.editorLivePreviewField ? !!state.field(obsidian.editorLivePreviewField, false) : true; } catch (e) { return true; }
    };
    const sourceOf = (state) => {
      try {
        const info = obsidian.editorInfoField ? state.field(obsidian.editorInfoField, false) : null;
        return (info && info.file && info.file.path) || "";
      } catch (e) { return ""; }
    };
    class IconWidget extends WidgetType {
      constructor(icon, linkpath, sourcePath) { super(); this.icon = icon; this.linkpath = linkpath; this.sourcePath = sourcePath; }
      eq(o) { return o.icon === this.icon && o.linkpath === this.linkpath; }
      toDOM() {
        const el = createLinkIcon(this.icon) || createSpan({ cls: "nk-link-icon" });
        el.addClass("nk-link-icon-lp");
        el.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
        el.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          self.app.workspace.openLinkText(this.linkpath, this.sourcePath, obsidian.Keymap.isModEvent(e));
        });
        return el;
      }
      ignoreEvent() { return true; }
    }
    // is the link at pos real markdown (not inside code, math or a comment)?
    const parsedAsLink = (state, pos) => {
      if (!cmLang || !cmLang.syntaxTree) return true;
      try {
        const node = cmLang.syntaxTree(state).resolveInner(pos + 1, 1);
        const name = node ? String(node.name || node.type && node.type.name || "") : "";
        if (/code|frontmatter|math|comment/i.test(name)) return false;
        return /link/i.test(name);
      } catch (e) { return true; }
    };
    const boldMark = Decoration.mark({ class: "nk-link-bold" });
    const build = (view) => {
      if (!self.enabled() || !isLive(view.state)) return Decoration.none;
      const state = view.state;
      const src = sourceOf(state);
      const sel = state.selection.ranges;
      const decos = [];
      const add = (a, b, linkpath) => {
        if (sel.some((r) => r.from <= b && r.to >= a)) return; // showing the raw source
        if (!parsedAsLink(state, a)) return;
        const icon = self.iconFor(linkpath, src);
        if (!icon) return;
        decos.push(Decoration.widget({ widget: new IconWidget(icon, linkpath, src), side: -1 }).range(a));
        decos.push(boldMark.range(a, b));
      };
      for (const { from, to } of view.visibleRanges) {
        const text = state.doc.sliceString(from, to);
        let m, re = WIKI_LINK_RE();
        while ((m = re.exec(text))) {
          if (m[1]) continue; // ![[embed]]
          const a = from + m.index;
          add(a, a + m[0].length, m[2]);
        }
        re = MD_LINK_RE();
        while ((m = re.exec(text))) {
          if (m[1]) continue;
          const url = m[3].replace(/^<|>$/g, "");
          if (/^[a-z][a-z0-9+.-]*:/i.test(url)) continue; // https:, mailto:, obsidian: …
          const a = from + m.index;
          add(a, a + m[0].length, safeDecode(url));
        }
      }
      return Decoration.set(decos, true);
    };
    return [ViewPlugin.fromClass(class {
      constructor(view) { this.decorations = build(view); }
      update(u) {
        if (u.docChanged || u.viewportChanged || u.selectionSet || isLive(u.startState) !== isLive(u.state)
          || u.transactions.some((t) => t.effects.some((e) => e.is(refresh)))) this.decorations = build(u.view);
      }
    }, { decorations: (v) => v.decorations })];
  }
}

// ---------- reminders: index, firing, inbox ----------

function plainContext(line, raw) {
  return String(line || "")
    .replace(raw, "")
    .replace(/^\s*>+\s*/, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[.\]\s+)?/, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, (s, a) => a.split("/").pop())
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(dateMentionRe(), (s) => { const m = parseMentionText(s); return m ? "@" + mentionLabel(m) : s; })
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function propReminderTime(v) {
  const s = String(Array.isArray(v) ? v[0] : v || "").trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}:\d{2}))?/);
  if (!m) return null;
  const t = obsidian.moment(m[1] + " " + (normTime(m[2]) || DAY_REMINDER_TIME), "YYYY-MM-DD HH:mm");
  return t.isValid() ? t.valueOf() : null;
}

// ----- mentions of you (Notion's "@Zach" in a repeating template pings Zach) -----
// Names (or email addresses) in Settings → "Your name for mentions". A mention is an imported
// person link [Name](mailto:…) or plain @Name text.

function myMentionNames(settings) {
  return String((settings && settings.mentionNames) || "").split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
}

function escapeRe(x) { return String(x).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function safeDecode(x) { try { return decodeURIComponent(x); } catch (e) { return x; } }

// the first line (outside frontmatter and code blocks) that mentions you: { line, text } or null
function findMyMention(text, names) {
  if (!text || !names || !names.length) return null;
  const want = new Set(names.map((n) => n.toLowerCase()));
  const linkRe = /\[([^\]]+)\]\(mailto:([^)\s]+)\)/gi;
  const atRe = new RegExp("@(?:" + names.map(escapeRe).join("|") + ")(?![\\w])", "gi");
  const lines = String(text).split("\n");
  let i = 0;
  if (/^---\s*$/.test(lines[0] || "")) { i = 1; while (i < lines.length && !/^---\s*$/.test(lines[i])) i++; i++; }
  let fence = null;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const f = line.match(/^\s*(?:>\s*)*(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
    if (fence) continue;
    let hit = false;
    let rest = line.replace(linkRe, (all, label, addr) => {
      if (want.has(label.trim().toLowerCase()) || want.has(safeDecode(addr).trim().toLowerCase())) { hit = true; return ""; }
      return all;
    });
    rest = rest.replace(atRe, () => { hit = true; return ""; });
    if (hit) return { line: i, text: plainContext(rest, "") };
  }
  return null;
}

function entryIsRead(e) { return (e.readAt || 0) > (e.unreadAt || 0); }

function mergeInbox(a, b) {
  const map = new Map();
  for (const e of [...(a || []), ...(b || [])]) {
    const old = map.get(e.id);
    if (!old) { map.set(e.id, Object.assign({}, e)); continue; }
    old.readAt = Math.max(old.readAt || 0, e.readAt || 0) || undefined;
    old.unreadAt = Math.max(old.unreadAt || 0, e.unreadAt || 0) || undefined;
    old.firedAt = Math.min(old.firedAt || Infinity, e.firedAt || Infinity);
  }
  return [...map.values()].sort((x, y) => y.fireAt - x.fireAt).slice(0, INBOX_LIMIT);
}

class ReminderCenter {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.byFile = new Map(); // path -> [reminder]
    this.templateMentions = new Map(); // template path -> { line, text } where it mentions you
    this.ready = false;
    this.pending = new Set();
  }

  get settings() { return this.plugin.settings; }

  load() {
    const p = this.plugin;
    if (!Array.isArray(this.settings.inbox)) this.settings.inbox = [];
    if (!this.settings.remindersSince) {
      // reminders that were already due before the plugin first ran are not news
      this.settings.remindersSince = Date.now();
      p.saveData(p.settings);
    }
    p.registerView(INBOX_VIEW, (leaf) => new InboxView(leaf, p));
    this.ribbon = p.addRibbonIcon("inbox", "Inbox", () => this.openInbox());
    this.ribbon.addClass("nk-inbox-ribbon");
    p.addCommand({ id: "open-inbox", name: "Open inbox", callback: () => this.openInbox() });
    p.addCommand({ id: "mark-inbox-read", name: "Mark all inbox notifications as read", callback: () => this.markAllRead() });
    p.addCommand({ id: "check-reminders", name: "Check reminders now", callback: async () => { await this.scanAll(); this.ready = true; this.check(true); } });

    const queue = (f) => this.queueScan(f);
    p.registerEvent(this.app.vault.on("modify", queue));
    p.registerEvent(this.app.vault.on("create", queue));
    p.registerEvent(this.app.metadataCache.on("changed", queue));
    p.registerEvent(this.app.vault.on("delete", (f) => { const a = this.byFile.delete(f.path), b = this.templateMentions.delete(f.path); if (a || b) this.changed(); }));
    p.registerEvent(this.app.vault.on("rename", (f, old) => { this.byFile.delete(old); this.templateMentions.delete(old); this.queueScan(f); }));
    p.registerInterval(window.setInterval(() => this.check(), 20000));
    p.registerDomEvent(document, "visibilitychange", () => { if (document.visibilityState === "visible") window.setTimeout(() => this.check(), 1500); });

    this.app.workspace.onLayoutReady(async () => {
      await this.scanAll();
      const v = Number(this.settings.repeatDelaySeconds);
      const delay = (isNaN(v) ? 15 : Math.max(0, v)) * 1000;
      this.startTimer = window.setTimeout(() => { this.ready = true; this.check(); if (this.plugin.push) this.plugin.push.soon(); }, delay);
      this.updateBadge();
    });
  }

  unload() {
    if (this.startTimer) window.clearTimeout(this.startTimer);
    if (this.scanTimer) window.clearTimeout(this.scanTimer);
  }

  queueScan(f) {
    if (!(f instanceof obsidian.TFile) || f.extension !== "md") return;
    this.pending.add(f.path);
    if (this.scanTimer) window.clearTimeout(this.scanTimer);
    this.scanTimer = window.setTimeout(async () => {
      const paths = [...this.pending];
      this.pending.clear();
      for (const path of paths) {
        const file = this.app.vault.getFileByPath(path);
        if (file) await this.scanFile(file);
      }
      this.changed();
    }, 800);
  }

  async scanAll() {
    const files = this.app.vault.getMarkdownFiles();
    for (let i = 0; i < files.length; i++) {
      await this.scanFile(files[i]);
      if (i % 100 === 99) await new Promise((r) => window.setTimeout(r, 0));
    }
    this.changed();
  }

  async scanFile(file) {
    const out = [];
    const cache = this.app.metadataCache.getFileCache(file) || {};
    const fm = cache.frontmatter || {};
    let text = null;
    try { text = await this.app.vault.cachedRead(file); } catch (e) { text = null; }
    if (text && text.includes("⏰")) {
      const lines = text.split("\n");
      lines.forEach((line, i) => {
        if (!line.includes("⏰")) return;
        const re = dateMentionRe();
        let m;
        while ((m = re.exec(line))) {
          const mm = mentionFromMatch(m);
          const fireAt = reminderTime(mm);
          if (fireAt === null) continue;
          const context = plainContext(line, m[0]);
          out.push({ id: `at|${fireAt}|${m[0]}|${context.slice(0, 60)}|${fm["notion-id"] || file.basename}`, kind: "inline", path: file.path, line: i, raw: m[0], m: mm, fireAt, text: context });
        }
      });
    }
    for (const key of (this.settings.reminderProperties || DEFAULT_REMINDER_PROPERTIES)) {
      if (!key || fm[key] === undefined || fm[key] === null || fm[key] === "") continue;
      const fireAt = propReminderTime(fm[key]);
      if (fireAt === null) continue;
      out.push({ id: `prop|${key}|${fireAt}|${fm["notion-id"] || file.path}`, kind: "property", path: file.path, line: 0, prop: key, fireAt, text: key });
    }
    if (out.length) this.byFile.set(file.path, out); else this.byFile.delete(file.path);
    // templates that mention you: their scheduled runs go to the phone-push list
    const lib = this.plugin.templates;
    const mention = lib && file.path.startsWith(lib.root + "/") ? findMyMention(text, myMentionNames(this.settings)) : null;
    if (mention) this.templateMentions.set(file.path, mention); else this.templateMentions.delete(file.path);
  }

  all() {
    const out = [];
    for (const list of this.byFile.values()) out.push(...list);
    return out;
  }

  upcoming() {
    const now = Date.now();
    return this.all().filter((r) => r.fireAt > now).sort((a, b) => a.fireAt - b.fireAt);
  }

  changed() {
    this.refreshViews();
    if (this.plugin.push) this.plugin.push.soon();
  }

  check(manual) {
    if (!this.ready) return;
    const now = Date.now();
    const since = this.settings.remindersSince || now;
    const inbox = this.settings.inbox || (this.settings.inbox = []);
    const have = new Set(inbox.map((e) => e.id));
    const fresh = [];
    for (const r of this.all()) {
      if (r.fireAt > now || r.fireAt < since || have.has(r.id)) continue;
      const file = this.app.vault.getFileByPath(r.path);
      fresh.push({ id: r.id, path: r.path, line: r.line, title: file ? displayTitle(file, this.app) : r.path, text: r.text, fireAt: r.fireAt, firedAt: now });
      have.add(r.id);
    }
    if (!fresh.length) { if (manual) new obsidian.Notice("No reminders are due."); return; }
    this.settings.inbox = mergeInbox(inbox, fresh);
    this.plugin.saveData(this.plugin.settings);
    const recent = fresh.filter((e) => now - e.fireAt < 10 * 60 * 1000);
    const missed = fresh.length - recent.length;
    for (const e of recent.slice(0, 3)) this.notify(e);
    if (recent.length > 3 || missed) {
      const n = new obsidian.Notice(`${missed ? missed + " reminder" + (missed === 1 ? "" : "s") + " came due while Obsidian was closed" : fresh.length + " reminders"}. Open the inbox to see them.`, 10000);
      if (n.noticeEl) n.noticeEl.onclick = () => this.openInbox();
    }
    this.refreshViews();
  }

  // notes a repeating template just made that mention you: [{ note, slot (moment), runId }]
  async addMentions(made) {
    const names = myMentionNames(this.settings);
    if (!names.length || !made.length) return;
    const now = Date.now();
    const fresh = [];
    for (const { note, slot, runId } of made) {
      let text = "";
      try { text = await this.app.vault.read(note); } catch (e) { continue; }
      const m = findMyMention(text, names);
      if (!m) continue;
      fresh.push({ id: "mention|" + runId, kind: "mention", path: note.path, line: m.line, title: displayTitle(note, this.app), text: m.text || "Mentioned you", fireAt: slot.valueOf(), firedAt: now });
    }
    if (!fresh.length) return;
    this.settings.inbox = mergeInbox(this.settings.inbox || [], fresh);
    await this.plugin.saveData(this.plugin.settings);
    const recent = fresh.filter((e) => now - e.fireAt < 10 * 60 * 1000);
    for (const e of recent.slice(0, 3)) this.notify(e);
    const rest = fresh.length - Math.min(recent.length, 3);
    if (rest > 0) {
      const n = new obsidian.Notice(`You were mentioned in ${rest}${recent.length ? " more" : ""} new note${rest === 1 ? "" : "s"} from repeating templates. Open the inbox to see them.`, 10000);
      if (n.noticeEl) n.noticeEl.onclick = () => this.openInbox();
    }
    this.refreshViews();
  }

  notify(e) {
    const mention = e.kind === "mention";
    const label = e.text && e.text !== e.title ? e.text : "";
    const n = new obsidian.Notice("", 15000);
    if (n.noticeEl) {
      n.noticeEl.empty();
      n.noticeEl.addClass("nk-reminder-notice");
      const head = n.noticeEl.createDiv({ cls: "nk-reminder-notice-head" });
      setIconSafe(head.createSpan(), mention ? ["at-sign", "bell"] : ["alarm-clock", "bell"]);
      head.createSpan({ text: (mention ? "Mentioned you · " : "Reminder · ") + obsidian.moment(e.fireAt).format("h:mm A") });
      n.noticeEl.createDiv({ cls: "nk-reminder-notice-title", text: e.title });
      if (label) n.noticeEl.createDiv({ cls: "nk-reminder-notice-text", text: label });
      n.noticeEl.onclick = () => this.openEntry(e);
    }
    if (this.settings.desktopNotifications !== false && obsidian.Platform.isDesktopApp && typeof Notification !== "undefined") {
      try {
        const show = () => {
          const dn = new Notification(e.title, { body: label || (mention ? "Mentioned you" : "Reminder"), silent: false });
          dn.onclick = () => { try { window.focus(); } catch (x) { /* ignore */ } this.openEntry(e); };
        };
        if (Notification.permission === "granted") show();
        else if (Notification.permission !== "denied") Notification.requestPermission().then((p) => { if (p === "granted") show(); });
      } catch (err) { /* notifications unavailable */ }
    }
  }

  async openEntry(e, markRead = true) {
    const file = this.app.vault.getFileByPath(e.path);
    if (markRead && e.id) this.setRead(e.id, true);
    if (!file) return new obsidian.Notice("That note no longer exists.");
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { eState: { line: e.line || 0 } });
  }

  setRead(id, read) {
    const e = (this.settings.inbox || []).find((x) => x.id === id);
    if (!e || entryIsRead(e) === read) return;
    if (read) e.readAt = Date.now(); else e.unreadAt = Date.now();
    this.plugin.saveData(this.plugin.settings);
    this.refreshViews();
  }

  markAllRead() {
    const now = Date.now();
    let n = 0;
    for (const e of this.settings.inbox || []) if (!entryIsRead(e)) { e.readAt = now; n++; }
    if (n) this.plugin.saveData(this.plugin.settings);
    this.refreshViews();
  }

  unreadCount() { return (this.settings.inbox || []).filter((e) => !entryIsRead(e)).length; }

  updateBadge() {
    if (!this.ribbon) return;
    const n = this.unreadCount();
    this.ribbon.setAttr("data-count", n > 99 ? "99+" : String(n));
    this.ribbon.toggleClass("has-unread", n > 0);
  }

  refreshViews() {
    this.updateBadge();
    if (this.plugin.sidebarNav) this.plugin.sidebarNav.refreshSoon(); // its Inbox row shows the unread count
    for (const leaf of this.app.workspace.getLeavesOfType(INBOX_VIEW)) if (leaf.view && leaf.view.render) leaf.view.render();
  }

  async openInbox() {
    let leaf = this.app.workspace.getLeavesOfType(INBOX_VIEW)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false) || this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: INBOX_VIEW, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
  }
}


// ---------- phone pushes through a Cloudflare worker + ntfy (cloudflare/reminder-push/worker.js) ----------

function randomToken(n) {
  const chars = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(n);
  (window.crypto || crypto).getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

function hashString(str) {
  // FNV-1a, twice with different seeds -> 16 hex chars; keeps note text out of the ids we send
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x01000193 + 2) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

class ReminderPush {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.lastResult = "";
  }

  get s() { return this.plugin.settings; }
  enabled() { return !!(this.s.pushUrl && this.s.pushKey); }
  base() { return String(this.s.pushUrl || "").trim().replace(/\/+$/, ""); }

  load() {
    // re-send now and then in case the worker lost its copy
    this.plugin.registerInterval(window.setInterval(() => this.sync(true), 6 * 60 * 60 * 1000));
  }

  unload() { if (this.timer) window.clearTimeout(this.timer); }

  soon() {
    if (!this.enabled() || !this.plugin.reminders || !this.plugin.reminders.ready) return;
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.sync(false), 5000);
  }

  payload() {
    const now = Date.now();
    const horizon = now + 400 * 864e5;
    const vault = encodeURIComponent(this.app.vault.getName());
    const titles = this.s.pushTitles !== false;
    const runs = this.plugin.templates ? this.plugin.templates.upcomingMentionRuns(horizon, 10) : [];
    const mentions = runs.map((r) => ({
      id: hashString("mention|" + r.runId),
      fireAt: r.fireAt,
      title: titles ? r.title : "Mentioned you",
      text: titles ? r.text : "Open Obsidian to see it.",
      click: titles ? `obsidian://open?vault=${vault}&file=${encodeURIComponent(r.db.base.path)}` : `obsidian://open?vault=${vault}`,
    }));
    return this.plugin.reminders.all()
      .filter((r) => r.fireAt > now - 5 * 60 * 1000 && r.fireAt < horizon)
      .sort((a, b) => a.fireAt - b.fireAt)
      .slice(0, 1000)
      .map((r) => {
        const id = hashString(r.id);
        if (!titles) return { id, fireAt: r.fireAt, title: "Reminder", text: "Open Obsidian to see it.", click: `obsidian://open?vault=${vault}` };
        const file = this.app.vault.getFileByPath(r.path);
        return {
          id,
          fireAt: r.fireAt,
          title: file ? displayTitle(file, this.app) : "Reminder",
          text: r.kind === "property" ? r.prop : (r.text || "Reminder"),
          click: `obsidian://open?vault=${vault}&file=${encodeURIComponent(r.path)}`,
        };
      })
      .concat(mentions)
      .sort((a, b) => a.fireAt - b.fireAt)
      .slice(0, 1000);
  }

  async call(path, body) {
    const res = await obsidian.requestUrl({
      url: this.base() + path,
      method: "POST",
      headers: { Authorization: "Bearer " + String(this.s.pushKey || "").trim(), "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
      throw: false,
    });
    let data = {};
    try { data = res.json || JSON.parse(res.text); } catch (e) { data = { error: res.text }; }
    if (res.status !== 200 || !data.ok) throw new Error((data && data.error) || "HTTP " + res.status);
    return data;
  }

  async sync(force) {
    if (!this.enabled()) return null;
    if (!force && !(this.plugin.reminders && this.plugin.reminders.ready)) return null;
    const reminders = this.payload();
    const body = JSON.stringify(reminders);
    const key = "nk-push-hash";
    const hash = hashString(this.base() + body);
    let last = null;
    try { last = window.localStorage.getItem(key); } catch (e) { /* no storage */ }
    if (!force && last === hash) return null;
    try {
      const r = await this.call("/sync", { reminders });
      try { window.localStorage.setItem(key, hash); } catch (e) { /* no storage */ }
      this.lastResult = `Sent ${r.upcoming} upcoming reminder${r.upcoming === 1 ? "" : "s"} · ${obsidian.moment().format("h:mm A")}`;
      return r;
    } catch (e) {
      this.lastResult = "Couldn't reach the worker: " + e.message;
      console.warn("Notion-style Kanban: reminder push sync failed", e);
      if (force) throw e;
      return null;
    }
  }

  async test() {
    await this.call("/test", {});
  }
}

class InboxView extends obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.tab = "inbox";
    this.filter = plugin.settings.inboxFilter || "all";
  }

  getViewType() { return INBOX_VIEW; }
  getDisplayText() { return "Inbox"; }
  getIcon() { return "inbox"; }
  async onOpen() { this.render(); this.registerInterval(window.setInterval(() => this.render(), 60000)); }

  render() {
    const root = this.contentEl;
    root.empty();
    root.addClass("nk-inbox");
    const rc = this.plugin.reminders;
    const head = root.createDiv({ cls: "nk-inbox-head" });
    const tabs = head.createDiv({ cls: "nk-inbox-tabs" });
    const unread = rc.unreadCount();
    for (const [id, label] of [["inbox", "Inbox" + (unread ? ` (${unread})` : "")], ["upcoming", "Upcoming"]]) {
      const t = tabs.createSpan({ cls: "nk-inbox-tab" + (this.tab === id ? " is-active" : ""), text: label });
      t.onclick = () => { this.tab = id; this.render(); };
    }
    if (this.tab === "inbox") {
      const tools = head.createDiv({ cls: "nk-inbox-tools" });
      const sel = tools.createEl("select", { cls: "dropdown" });
      for (const [v, l] of [["all", "Unread & read"], ["unread", "Unread"], ["read", "Read"]]) sel.createEl("option", { value: v, text: l });
      sel.value = this.filter;
      sel.onchange = () => { this.filter = sel.value; this.plugin.settings.inboxFilter = sel.value; this.plugin.saveData(this.plugin.settings); this.render(); };
      const all = tools.createSpan({ cls: "nk-inbox-tool", attr: { "aria-label": "Mark all as read" } });
      setIconSafe(all, ["check-check", "check"]);
      all.onclick = () => rc.markAllRead();
      this.renderInbox(root.createDiv({ cls: "nk-inbox-list" }));
    } else this.renderUpcoming(root.createDiv({ cls: "nk-inbox-list" }));
  }

  renderInbox(list) {
    const rc = this.plugin.reminders;
    let items = (this.plugin.settings.inbox || []).slice().sort((a, b) => b.fireAt - a.fireAt);
    if (this.filter === "unread") items = items.filter((e) => !entryIsRead(e));
    if (this.filter === "read") items = items.filter(entryIsRead);
    if (!items.length) {
      list.createDiv({ cls: "nk-inbox-empty", text: this.filter === "unread" ? "You're all caught up." : "No notifications yet. Reminders you set with @ show up here when they're due." });
      return;
    }
    for (const e of items) {
      const read = entryIsRead(e);
      const row = list.createDiv({ cls: "nk-inbox-item" + (read ? " is-read" : "") });
      const icon = row.createSpan({ cls: "nk-inbox-icon" });
      setIconSafe(icon, e.kind === "mention" ? ["at-sign", "bell"] : ["alarm-clock", "bell"]);
      const main = row.createDiv({ cls: "nk-inbox-main" });
      const top = main.createDiv({ cls: "nk-inbox-top" });
      top.createSpan({ cls: "nk-inbox-kind", text: e.kind === "mention" ? "Mentioned you" : "Reminder" });
      top.createSpan({ cls: "nk-inbox-time", text: obsidian.moment(e.fireAt).calendar(null, { sameElse: "MMM D, YYYY [at] h:mm A" }) });
      const file = this.app.vault.getFileByPath(e.path);
      main.createDiv({ cls: "nk-inbox-title", text: file ? displayTitle(file, this.app) : e.title });
      if (e.text && e.text !== e.title) main.createDiv({ cls: "nk-inbox-text", text: e.text });
      const dot = row.createSpan({ cls: "nk-inbox-dot", attr: { "aria-label": read ? "Mark as unread" : "Mark as read" } });
      dot.onclick = (ev) => { ev.stopPropagation(); rc.setRead(e.id, !read); };
      row.onclick = () => rc.openEntry(e);
    }
  }

  renderUpcoming(list) {
    const rc = this.plugin.reminders;
    const items = rc.upcoming();
    if (!items.length) {
      list.createDiv({ cls: "nk-inbox-empty", text: "No upcoming reminders. Type @ in a note, then something like “remind tomorrow 9am”." });
      return;
    }
    let lastDay = "";
    for (const r of items) {
      const day = dayWord(obsidian.moment(r.fireAt), Date.now());
      if (day !== lastDay) { list.createDiv({ cls: "nk-inbox-day", text: day }); lastDay = day; }
      const row = list.createDiv({ cls: "nk-inbox-item is-upcoming" });
      const icon = row.createSpan({ cls: "nk-inbox-icon" });
      setIconSafe(icon, ["alarm-clock", "bell"]);
      const main = row.createDiv({ cls: "nk-inbox-main" });
      const top = main.createDiv({ cls: "nk-inbox-top" });
      top.createSpan({ cls: "nk-inbox-time", text: obsidian.moment(r.fireAt).format("h:mm A") });
      const file = this.app.vault.getFileByPath(r.path);
      main.createDiv({ cls: "nk-inbox-title", text: file ? displayTitle(file, this.app) : r.path });
      if (r.text) main.createDiv({ cls: "nk-inbox-text", text: r.kind === "property" ? r.prop : r.text });
      row.onclick = () => rc.openEntry(r, false);
    }
  }
}

// ---------- Notion-style relation sections (Sub-task, Related Notes) ----------
//
// Notion can show a relation property as its own section under the page's properties, one page
// per line, with "Link existing" and "Add new". Each section here reads and writes a list
// property of links, and keeps the other side of the two-way relation in step (Sub-task <->
// Parent task, Related Notes <-> Task Board Item), since Obsidian doesn't do that on its own.

const DEFAULT_RELATION_SECTIONS = [
  {
    property: "Sub-task", label: "Sub-task", icon: "corner-down-right", style: "tasks",
    reverse: "Parent task", reverseSingle: true, base: "RM Tasks", onBase: "RM Tasks",
    newMode: "inline", template: DEFAULT_SUBTASK_TEMPLATE,
    // a second tab on the same section; the "Move to Completed Tasks" button links both ways
    tabs: [{ property: "Completed Tasks", label: "Completed Tasks", reverse: "Completed Tasks", reverseSingle: false, newMode: "none" }],
  },
  {
    property: "Related Notes", label: "Related Notes", icon: "database", style: "notes",
    reverse: "Task Board Item", base: "Notes Database", onBase: "RM Tasks",
    newMode: "menu",
  },
];

function baseNameOf(fm) {
  const l = parseLink(asString(asList(fm && fm.base)[0] || "")).linkpath;
  return l ? l.split("/").pop().replace(/\.base$/, "") : "";
}

class RelationSections {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.refreshSoon = obsidian.debounce(() => this.refreshAll(), 60, true);
    this.adding = null; // { path, prop } while the inline "Add new" box is open
    this.activeTab = new Map(); // "<note path>\u0000<section property>" -> property of the tab shown
    this.dragging = false; // a row is being dragged: don't re-render under it
  }

  // the section as currently shown: its own property, or the tab picked in its header
  current(file, sec) {
    const want = this.activeTab.get(file.path + "\u0000" + sec.property);
    const tab = want && asList(sec.tabs).find((t) => t && t.property === want);
    return tab ? Object.assign({}, sec, { reverse: undefined, reverseSingle: false }, tab, { tabs: undefined, root: sec }) : Object.assign({}, sec, { root: sec });
  }

  get enabled() {
    return this.plugin.settings.relationSectionsOn !== false;
  }

  get sections() {
    const custom = this.plugin.settings.relationSections;
    return Array.isArray(custom) && custom.length ? custom : DEFAULT_RELATION_SECTIONS;
  }

  load() {
    const p = this.plugin;
    p.registerEvent(this.app.workspace.on("layout-change", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("file-open", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("active-leaf-change", () => this.refreshSoon()));
    // a sub-task's status, tags, icon or title changing shows up here too
    p.registerEvent(this.app.metadataCache.on("changed", () => this.refreshSoon()));
    p.registerEvent(this.app.vault.on("rename", () => this.refreshSoon()));
    p.registerEvent(this.app.workspace.on("nk:schema-changed", () => this.refreshSoon()));
    // Notion drops a deleted page from every relation; Obsidian leaves the link behind, which showed
    // as a grayed-out sub-task that opened (and re-created) an empty note
    p.registerEvent(this.app.vault.on("delete", (f) => {
      if (f instanceof obsidian.TFile && f.extension === "md") window.setTimeout(() => this.dropLinksTo(f.path), 300);
    }));
    p.addCommand({
      id: "remove-missing-relation-links",
      name: "Remove deleted pages from Sub-task and other relations",
      callback: async () => {
        const n = await this.dropMissingLinks(null);
        new obsidian.Notice(n ? `Removed ${n} link${n === 1 ? "" : "s"} to deleted pages` : "No relation links to deleted pages found");
      },
    });
    this.loadTwoWay();
    this.observer = new MutationObserver(() => this.refreshSoon());
    this.app.workspace.onLayoutReady(() => this.refreshAll());
    // the sections replace these properties in the list, like Notion (right-click the icon to show them again)
    const vis = this.plugin.settings.propertyVisibility || (this.plugin.settings.propertyVisibility = {});
    if (this.enabled) {
      for (const sec of this.sections) {
        for (const prop of [sec.property, ...asList(sec.tabs).map((t) => t && t.property)]) if (prop && !vis[prop]) vis[prop] = "hide";
      }
    }
  }

  unload() {
    if (this.observer) this.observer.disconnect();
    document.querySelectorAll(".nk-relations").forEach((e) => e.remove());
    document.querySelectorAll(".nk-link-list").forEach((e) => e.removeClass("nk-link-list"));
  }

  fm(file) {
    const c = this.app.metadataCache.getFileCache(file);
    return (c && c.frontmatter) || {};
  }

  // sections that apply to this note: it has the property, or it belongs to the section's base
  sectionsFor(file) {
    const fm = this.fm(file);
    const base = baseNameOf(fm);
    return this.sections.filter((s) => s && s.property && (Object.prototype.hasOwnProperty.call(fm, s.property) || (s.onBase && base === s.onBase)));
  }

  refreshAll() {
    if (this.observer) this.observer.disconnect();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!view || !view.file || !view.containerEl) continue;
      if (!this.dragging) this.renderInView(view);
      this.markLinkLists(view);
      if (this.observer) {
        view.containerEl.querySelectorAll(".markdown-preview-sizer, .cm-sizer, .mod-header, .metadata-properties").forEach((h) => this.observer.observe(h, { childList: true }));
      }
    }
  }

  // relation properties (lists of links) show one page per line, like Notion
  markLinkLists(view) {
    const fm = this.fm(view.file);
    view.containerEl.querySelectorAll(".metadata-property[data-property-key]").forEach((el) => {
      const k = Object.keys(fm).find((x) => sameText(x, el.dataset.propertyKey));
      const v = k ? fm[k] : undefined;
      const isLinks = Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && /^\[\[.*\]\]$/.test(x.trim()));
      if (el.hasClass("nk-link-list") !== isLinks) el.toggleClass("nk-link-list", isLinks);
    });
  }

  renderInView(view) {
    const file = view.file;
    const secs = this.enabled && file.extension === "md" ? this.sectionsFor(file) : [];
    const hosts = view.containerEl.querySelectorAll(".markdown-source-view .cm-sizer, .markdown-preview-view .markdown-preview-sizer");
    hosts.forEach((host) => {
      const header = host.querySelector(":scope > .mod-header") || host;
      let box = header.querySelector(":scope > .nk-relations");
      if (!secs.length) { if (box) box.remove(); return; }
      const meta = header.querySelector(":scope > .metadata-container");
      if (!box) {
        box = createDiv({ cls: "nk-relations" });
        // keep the editor from taking clicks meant for the sections
        for (const evt of ["mousedown", "pointerdown", "dragstart"]) box.addEventListener(evt, (e) => e.stopPropagation());
        box.dataset.key = "";
      }
      // right under the properties, above the comments
      if (meta) { if (box.previousSibling !== meta) meta.insertAdjacentElement("afterend", box); }
      else if (!box.parentElement) header.insertBefore(box, header.querySelector(":scope > .cm-contentContainer") || header.querySelector(":scope > .nk-comments") || null);
      if (box.querySelector(".nk-rel-new input") && box.contains(document.activeElement)) return;
      const model = secs.map((s) => this.model(file, this.current(file, s)));
      const key = JSON.stringify([file.path, this.adding, model.map((m) => m.sec.property), model.map((m) => m.rows.map((r) => [r.path, r.name, r.icon, r.state, r.status, r.tags, r.colors]))]);
      if (box.dataset.key === key) return;
      box.dataset.key = key;
      this.renderBox(box, file, model);
    });
  }

  model(file, sec) {
    const fm = this.fm(file);
    const schemas = this.plugin.schemas;
    const rows = [];
    for (const raw of asList(fm[sec.property])) {
      if (typeof raw !== "string") continue;
      const { linkpath, alias } = parseLink(raw);
      if (!linkpath) continue;
      const f = this.app.metadataCache.getFirstLinkpathDest(linkpath, file.path);
      const cfm = f ? this.fm(f) : {};
      const row = {
        raw, file: f, path: f ? f.path : linkpath,
        name: f ? displayTitle(f, this.app) : alias || linkpath.split("/").pop(),
        icon: f ? asString(cfm.icon) : "",
      };
      if (sec.style === "tasks") {
        const statusKey = sec.statusProperty || "Status";
        const tagKey = sec.tagProperty || "Tag";
        row.status = asString(asList(cfm[statusKey])[0]);
        row.tags = asList(cfm[tagKey]).map(asString).filter(Boolean);
        row.state = DEFAULT_DONE_VALUES.some((d) => d.toLowerCase() === row.status.toLowerCase()) ? "done" : "open";
        row.colors = [
          schemas.colorOf(statusKey, row.status, f) || "",
          ...row.tags.map((t) => schemas.colorOf(tagKey, t, f) || DEFAULT_TAG_COLORS.map((x) => x.split("=")).filter((x) => x[0].toLowerCase() === t.toLowerCase()).map((x) => x[1])[0] || hashColor(t.toLowerCase())),
        ];
      }
      rows.push(row);
    }
    return { sec, rows };
  }

  renderBox(box, file, model) {
    box.empty();
    for (const { sec, rows } of model) {
      const el = box.createDiv({ cls: `nk-rel nk-rel-${sec.style === "tasks" ? "tasks" : "notes"}` });
      const head = el.createDiv({ cls: "nk-rel-head" });
      const root = sec.root || sec;
      const tabs = [root, ...asList(root.tabs).filter((t) => t && t.property)];
      if (tabs.length > 1) head.addClass("has-tabs");
      for (const t of tabs) {
        const tab = head.createSpan({ cls: "nk-rel-tab" + (t.property === sec.property ? " is-active" : "") });
        setIconSafe(tab.createSpan({ cls: "nk-rel-head-icon" }), [t.icon || (t === root ? root.icon : "square-check") || "arrow-up-right", "link"]);
        tab.createSpan({ text: t.label || t.property });
        if (tabs.length > 1) {
          tab.onclick = (ev) => {
            ev.preventDefault();
            this.activeTab.set(file.path + "\u0000" + root.property, t.property);
            this.adding = null;
            this.refreshAll();
          };
        }
      }
      const list = el.createDiv({ cls: "nk-rel-list" });
      for (const r of rows) this.renderRow(list, file, sec, r);

      if (this.adding && this.adding.path === file.path && this.adding.prop === sec.property) this.renderNewInput(el, file, sec);

      const foot = el.createDiv({ cls: "nk-rel-foot" });
      const link = foot.createSpan({ cls: "nk-rel-action" });
      setIconSafe(link.createSpan({ cls: "nk-rel-action-icon" }), ["arrow-up-right"]);
      link.createSpan({ text: "Link existing" });
      link.onclick = (ev) => { ev.preventDefault(); this.openLinkPicker(file, sec); };
      if (sec.newMode === "none") continue;
      const add = foot.createSpan({ cls: "nk-rel-action" });
      setIconSafe(add.createSpan({ cls: "nk-rel-action-icon" }), ["plus"]);
      add.createSpan({ text: "Add new" });
      add.onclick = (ev) => { ev.preventDefault(); this.addNew(file, sec, add); };
    }
  }

  renderRow(list, file, sec, r) {
    const row = list.createDiv({ cls: "nk-rel-row" + (r.state === "done" ? " is-done" : "") });
    row.nkRaw = r.raw;
    // drag handle (Notion's six dots): drag to change the order, with a mouse or a finger
    const grip = row.createSpan({ cls: "nk-rel-grip", attr: { "aria-label": "Drag to reorder" } });
    setIconSafe(grip, ["grip-vertical", "more-vertical"]);
    this.makeDraggable(grip, row, list, file, sec);
    const ic = row.createSpan({ cls: "nk-rel-icon" });
    if (sec.style === "tasks") {
      // the sub-task's own icon (e.g. the yellow "blocked" one from Notion), or a checkbox
      if (r.state === "done") setIconSafe(ic, ["square-check", "check-square"]);
      else if (!(r.icon && renderIconValue(ic, r.icon))) setIconSafe(ic, ["square"]);
      ic.addClass("is-toggle");
      ic.setAttr("aria-label", r.state === "done" ? "Mark not done" : "Mark done");
      ic.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); if (r.file) this.toggleDone(r.file, sec, r.state === "done"); };
    } else if (!(r.icon && renderIconValue(ic, r.icon))) {
      setIconSafe(ic, ["file-text", "file"]);
    }
    const body = row.createDiv({ cls: "nk-rel-body" });
    const name = body.createSpan({ cls: "nk-rel-name" + (r.file ? "" : " is-unresolved"), text: r.name });
    name.onclick = (ev) => {
      ev.preventDefault();
      // opening a link to a deleted page would make a new, empty note with that name
      if (!r.file) {
        new ConfirmModal(this.app, "Page not found", `"${r.name}" was deleted or moved out of the vault. Remove it from ${sec.label || sec.property}?`, "Remove", () => this.unlink(file, sec, r)).open();
        return;
      }
      this.app.workspace.openLinkText(r.file.path, file.path, obsidian.Keymap.isModEvent(ev));
    };
    name.onmouseover = (ev) => {
      this.app.workspace.trigger("hover-link", {
        event: ev, source: HOVER_SOURCE, hoverParent: this, targetEl: name, linktext: r.file ? r.file.path : r.path, sourcePath: file.path,
      });
    };
    if (sec.style === "tasks") {
      if (r.status) renderOptionPill(body, r.status, r.colors[0] || "default", "nk-rel-status");
      r.tags.forEach((t, i) => renderOptionPill(body, t, r.colors[i + 1] || "default", "nk-rel-tag"));
    }
    const more = row.createSpan({ cls: "nk-rel-more", attr: { "aria-label": "More" } });
    setIconSafe(more, ["ellipsis", "more-horizontal"]);
    const menu = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const m = new obsidian.Menu();
      if (r.file) m.addItem((i) => i.setTitle("Open in new tab").setIcon("file-plus").onClick(() => this.app.workspace.openLinkText(r.file.path, file.path, "tab")));
      if (r.file && sec.root && asList(sec.root.tabs).some((t) => t && t.property === (BUTTON_DEFAULTS.completedProperty)) && sec.property === sec.root.property && sec.reverse === BUTTON_DEFAULTS.parentProperty) {
        // the "Move to Completed Tasks" button, for this one sub-task
        m.addItem((i) => i.setTitle("Move to Completed Tasks").setIcon("square-check").onClick(() => this.plugin.noteButtons.completeSubtask(Object.assign({}, BUTTON_DEFAULTS), {}, r.file)));
      }
      const rows = this.rowsOf(list);
      const at = rows.indexOf(row);
      if (at > 0) m.addItem((i) => i.setTitle("Move up").setIcon("arrow-up").onClick(() => this.moveRow(file, sec, list, row, at - 1)));
      if (at >= 0 && at < rows.length - 1) m.addItem((i) => i.setTitle("Move down").setIcon("arrow-down").onClick(() => this.moveRow(file, sec, list, row, at + 1)));
      m.addItem((i) => i.setTitle(`Remove from ${sec.label || sec.property}`).setIcon("x").onClick(() => this.unlink(file, sec, r)));
      if (r.file) {
        m.addSeparator();
        this.app.workspace.trigger("file-menu", m, r.file, HOVER_SOURCE);
      }
      if (ev instanceof MouseEvent && ev.clientX) m.showAtMouseEvent(ev);
      else { const b = more.getBoundingClientRect(); m.showAtPosition({ x: b.left, y: b.bottom + 4 }); }
    };
    more.onclick = menu;
    row.oncontextmenu = menu;
  }

  // ----- reordering -----

  rowsOf(list) {
    return Array.from(list.children).filter((x) => x.classList.contains("nk-rel-row"));
  }

  makeDraggable(grip, row, list, file, sec) {
    // the page's scrolling and Obsidian's swipe gestures must not take the finger
    for (const evt of ["touchstart", "touchmove"]) grip.addEventListener(evt, (e) => e.stopPropagation(), { passive: true });
    grip.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });
    grip.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || this.dragging) return;
      ev.preventDefault();
      ev.stopPropagation();
      const before = this.rowsOf(list).map((x) => x.nkRaw);
      const startY = ev.clientY;
      let moved = false;
      this.dragging = true;
      // listen on the window: moving the row in the page drops pointer capture on the handle
      const scroller = list.closest(".cm-scroller, .markdown-preview-view");
      const move = (e) => {
        if (e.pointerId !== ev.pointerId) return;
        e.preventDefault();
        if (!moved) {
          if (Math.abs(e.clientY - startY) < 4) return;
          moved = true;
          row.classList.add("is-dragging");
          list.classList.add("is-sorting");
          document.body.classList.add("nk-rel-sorting");
        }
        // the row goes before the first other row whose middle is below the pointer; the other
        // rows move around it, so the dragged row never leaves the page (iPad/iPhone would drop the touch)
        const all = this.rowsOf(list);
        const others = all.filter((x) => x !== row);
        let k = others.length;
        for (let i = 0; i < others.length; i++) {
          const b = others[i].getBoundingClientRect();
          if (e.clientY < b.top + b.height / 2) { k = i; break; }
        }
        if (all.indexOf(row) !== k) {
          others.slice(0, k).forEach((o) => list.insertBefore(o, row));
          others.slice(k).forEach((o) => list.appendChild(o));
        }
        // scroll the note when dragging near its top or bottom edge
        if (scroller) {
          const sb = scroller.getBoundingClientRect();
          if (e.clientY < sb.top + 40) scroller.scrollTop -= 12;
          else if (e.clientY > sb.bottom - 40) scroller.scrollTop += 12;
        }
      };
      const end = (e) => {
        if (e.pointerId !== ev.pointerId) return;
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", end, true);
        window.removeEventListener("pointercancel", end, true);
        row.classList.remove("is-dragging");
        list.classList.remove("is-sorting");
        document.body.classList.remove("nk-rel-sorting");
        const after = this.rowsOf(list).map((x) => x.nkRaw);
        this.dragging = false;
        if (moved && after.join("\u0000") !== before.join("\u0000")) this.saveOrder(file, sec, after);
        else this.refreshAll();
      };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", end, true);
      window.addEventListener("pointercancel", end, true);
    });
  }

  moveRow(file, sec, list, row, to) {
    const order = this.rowsOf(list).filter((x) => x !== row).map((x) => x.nkRaw);
    order.splice(to, 0, row.nkRaw);
    this.saveOrder(file, sec, order);
  }

  // the order is the order of the links in the note's property, which kanban cards read too
  async saveOrder(file, sec, order) {
    try {
      await this.app.fileManager.processFrontMatter(file, (fm) => {
        const pool = asList(fm[sec.property]).slice();
        const next = [];
        for (const raw of order) {
          const i = pool.indexOf(raw);
          if (i >= 0) next.push(pool.splice(i, 1)[0]);
        }
        // anything that wasn't shown as a row keeps its place at the end
        fm[sec.property] = next.concat(pool);
      });
    } catch (e) {
      console.error("[notion-style-kanban] reorder", e);
      new obsidian.Notice("Couldn't save the new order: " + (e && e.message ? e.message : e));
    }
    this.refreshAll();
  }

  renderNewInput(el, file, sec) {
    const wrap = el.createDiv({ cls: "nk-rel-row nk-rel-new" });
    setIconSafe(wrap.createSpan({ cls: "nk-rel-icon" }), sec.style === "tasks" ? ["square"] : ["file-text"]);
    const input = wrap.createEl("input", { type: "text", attr: { placeholder: "Type a name, then Enter" } });
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const title = input.value.replace(/\s+/g, " ").trim();
      this.adding = null;
      if (save && title) await this.createLinked(file, sec, title, null);
      this.refreshAll();
    };
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); finish(true); }
      else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", () => window.setTimeout(() => finish(true), 0));
    window.setTimeout(() => input.focus(), 0);
  }

  // ----- writing -----

  linkTo(file) {
    return `[[${file.path.replace(/\.md$/, "")}|${linkAlias(displayTitle(file, this.app))}]]`;
  }

  async addLink(file, sec, target) {
    const nb = this.plugin.noteButtons;
    if (target.path === file.path) return;
    await this.app.fileManager.processFrontMatter(file, (fm) => { fm[sec.property] = nb.withLink(fm[sec.property], target, file); });
    if (!sec.reverse) return;
    // a sub-task has one parent: moving it here takes it off the old parent's list
    const old = sec.reverseSingle ? nb.linkedFiles(this.fm(target)[sec.reverse], target).filter((p) => p.path !== file.path) : [];
    await this.app.fileManager.processFrontMatter(target, (fm) => {
      fm[sec.reverse] = sec.reverseSingle ? [this.linkTo(file)] : nb.withLink(fm[sec.reverse], file, target);
    });
    for (const op of old) {
      await this.app.fileManager.processFrontMatter(op, (fm) => { fm[sec.property] = nb.withoutLink(fm[sec.property], target, op); });
    }
  }

  async unlink(file, sec, r) {
    const nb = this.plugin.noteButtons;
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm[sec.property] = r.file ? nb.withoutLink(fm[sec.property], r.file, file) : asList(fm[sec.property]).filter((x) => x !== r.raw);
    });
    if (r.file && sec.reverse) {
      await this.app.fileManager.processFrontMatter(r.file, (fm) => { fm[sec.reverse] = nb.withoutLink(fm[sec.reverse], file, r.file); });
    }
  }

  // ----- two-way relations edited in the properties list -----
  //
  // The sections keep both sides in step, but a link typed straight into a property (e.g. "Task
  // Board Item" on a Notes Database page) used to change only that page. Like a Notion two-way
  // relation, adding or removing a page on either side now adds or removes the link on the other.
  // Pairs with a different name on each side: Related Notes <-> Task Board Item, and Sub-task <->
  // Parent task. A page has one parent, so linking it from a new parent's Sub-task replaces its
  // Parent task and takes it off the old parent's Sub-task list.

  twoWayPairs() {
    const out = new Map(); // property -> property on the other side
    for (const s of this.sections) {
      if (!s || !s.property || !s.reverse || sameText(s.reverse, s.property)) continue;
      out.set(s.property, s.reverse);
      out.set(s.reverse, s.property);
    }
    return out;
  }

  // properties that hold one page (Parent task)
  singleProps() {
    const out = new Set();
    for (const s of this.sections) if (s && s.reverse && s.reverseSingle) out.add(s.reverse);
    return out;
  }

  // the property's name as the note spells it (Obsidian property names ignore case)
  keyIn(fm, prop) {
    return Object.keys(fm || {}).find((x) => sameText(x, prop)) || prop;
  }

  // the pages each two-way property links to, as sets of paths
  twoWayState(file) {
    const fm = this.fm(file);
    const nb = this.plugin.noteButtons;
    const st = {};
    for (const prop of this.twoWayPairs().keys()) {
      const k = Object.keys(fm).find((x) => sameText(x, prop));
      st[prop] = new Set(k && nb ? nb.linkedFiles(fm[k], file).map((f) => f.path) : []);
    }
    return st;
  }

  rememberTwoWay(file) {
    const st = this.twoWayState(file);
    if (Object.values(st).some((x) => x.size)) this.twoWay.set(file.path, st);
    else this.twoWay.delete(file.path);
    return st;
  }

  loadTwoWay() {
    const p = this.plugin;
    this.twoWay = new Map(); // path -> the links we last saw (and acted on)
    this.twoWayTimers = new Map();
    this.twoWayReady = false;
    const snapshot = () => {
      this.twoWay.clear();
      for (const f of this.app.vault.getMarkdownFiles()) this.rememberTwoWay(f);
      this.twoWayReady = true;
    };
    this.app.workspace.onLayoutReady(() => {
      if (this.app.metadataCache.resolvedLinks && this.app.metadataCache.resolved !== false) { snapshot(); return; }
      const ref = this.app.metadataCache.on("resolved", () => { this.app.metadataCache.offref(ref); if (!this.twoWayReady) snapshot(); });
      p.registerEvent(ref);
    });
    p.registerEvent(this.app.metadataCache.on("changed", (file) => {
      if (!this.twoWayReady || !(file instanceof obsidian.TFile) || file.extension !== "md") return;
      // let the property editor settle (it saves as links are picked) before acting
      window.clearTimeout(this.twoWayTimers.get(file.path));
      this.twoWayTimers.set(file.path, window.setTimeout(() => {
        this.twoWayTimers.delete(file.path);
        this.syncTwoWay(file).catch((e) => console.error("[notion-style-kanban] two-way relation", e));
      }, 700));
    }));
    p.register(() => { for (const t of this.twoWayTimers.values()) window.clearTimeout(t); });
    this.justRenamed = new Map(); // new path -> when it was renamed
    p.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      this.justRenamed.set(file.path, Date.now());
      window.setTimeout(() => { const t = this.justRenamed.get(file.path); if (t && Date.now() - t >= 15000) this.justRenamed.delete(file.path); }, 15100);
      const st = this.twoWay.get(oldPath);
      if (st) { this.twoWay.delete(oldPath); this.twoWay.set(file.path, st); }
      for (const s of this.twoWay.values()) {
        for (const set of Object.values(s)) if (set.delete(oldPath)) set.add(file.path);
      }
    }));
    p.registerEvent(this.app.vault.on("delete", (file) => this.twoWay.delete(file.path)));
    p.addCommand({
      id: "repair-two-way-relations",
      name: "Fill in missing two-way relation links (Sub-task / Parent task, Related Notes / Task Board Item)",
      callback: async () => {
        const n = await this.repairTwoWay();
        new obsidian.Notice(n ? `Added ${n} missing link${n === 1 ? "" : "s"}` : "Every two-way relation link already has its other side");
      },
    });
  }

  // Was this change made on this device? A page open in an editor is, and so is anything changed
  // while a base is the active tab. A page nobody has open that changes came from Obsidian Sync: the
  // device that made the change already updated the other side, which arrives through Sync too.
  editedHere(file) {
    const ws = this.app.workspace;
    if (ws.getLeavesOfType("markdown").some((l) => l.view && l.view.file && l.view.file.path === file.path)) return true;
    const leaf = ws.getMostRecentLeaf ? ws.getMostRecentLeaf() : ws.activeLeaf;
    try { return !!(leaf && leaf.view && leaf.view.getViewType() === "bases"); } catch (e) { return false; }
  }

  async syncTwoWay(file) {
    if (!(this.app.vault.getAbstractFileByPath(file.path) instanceof obsidian.TFile)) return;
    const nb = this.plugin.noteButtons;
    if (!nb) return;
    const before = this.twoWay.get(file.path) || {};
    const now = this.rememberTwoWay(file);
    if (!this.editedHere(file)) return;
    const single = this.singleProps();
    for (const [prop, other] of this.twoWayPairs()) {
      const was = before[prop] || new Set();
      const is = now[prop] || new Set();
      for (const path of is) {
        if (was.has(path) || path === file.path) continue;
        const t = this.app.vault.getAbstractFileByPath(path);
        if (!(t instanceof obsidian.TFile) || t.extension !== "md") continue;
        const tfm = this.fm(t);
        if (nb.has(tfm[this.keyIn(tfm, other)], file, t)) continue;
        if (single.has(other)) {
          // e.g. a page added to this Sub-task list: it moves here from its old parent
          const old = nb.linkedFiles(tfm[this.keyIn(tfm, other)], t).filter((o) => o.path !== file.path);
          await this.app.fileManager.processFrontMatter(t, (fm) => { fm[this.keyIn(fm, other)] = [this.linkTo(file)]; });
          for (const o of old) {
            const ofm = this.fm(o);
            if (!nb.has(ofm[this.keyIn(ofm, prop)], t, o)) continue;
            await this.app.fileManager.processFrontMatter(o, (fm) => { const k = this.keyIn(fm, prop); fm[k] = nb.withoutLink(fm[k], t, o); });
            const st = this.twoWay.get(o.path);
            if (st && st[prop]) st[prop].delete(t.path);
          }
          continue;
        }
        await this.app.fileManager.processFrontMatter(t, (fm) => { const k = this.keyIn(fm, other); fm[k] = nb.withLink(fm[k], file, t); });
      }
      const fmNow = this.fm(file);
      const dangling = asList(fmNow[this.keyIn(fmNow, prop)]).some((x) => typeof x === "string" && parseLink(x).linkpath && !nb.resolve(x, file));
      for (const path of was) {
        if (is.has(path)) continue;
        const t = this.app.vault.getAbstractFileByPath(path);
        if (!(t instanceof obsidian.TFile)) continue;
        // a page renamed a moment ago whose link here hasn't caught up yet (it still names the old
        // file) wasn't removed: keep both sides, and remember it as still linked
        if (dangling && Date.now() - (this.justRenamed.get(path) || 0) < 15000) {
          const st = this.twoWay.get(file.path) || {};
          (st[prop] || (st[prop] = new Set())).add(path);
          this.twoWay.set(file.path, st);
          continue;
        }
        const tfm = this.fm(t);
        if (!nb.has(tfm[this.keyIn(tfm, other)], file, t)) continue;
        await this.app.fileManager.processFrontMatter(t, (fm) => { const k = this.keyIn(fm, other); fm[k] = nb.withoutLink(fm[k], file, t); });
      }
    }
  }

  // one-sided links from before this existed: add the missing side (never removes anything)
  async repairTwoWay() {
    const nb = this.plugin.noteButtons;
    const pairs = this.twoWayPairs();
    const single = this.singleProps();
    let added = 0;
    for (const f of this.app.vault.getMarkdownFiles()) {
      const fm = this.fm(f);
      for (const [prop, other] of pairs) {
        const k = Object.keys(fm).find((x) => sameText(x, prop));
        if (!k) continue;
        for (const t of nb.linkedFiles(fm[k], f)) {
          if (t.path === f.path || t.extension !== "md") continue;
          const tfm = this.fm(t);
          if (nb.has(tfm[this.keyIn(tfm, other)], f, t)) continue;
          // a page that already has a different parent keeps it
          if (single.has(other) && nb.linkedFiles(tfm[this.keyIn(tfm, other)], t).length) continue;
          await this.app.fileManager.processFrontMatter(t, (data) => { const kk = this.keyIn(data, other); data[kk] = nb.withLink(data[kk], f, t); });
          added++;
        }
      }
    }
    return added;
  }

  // ----- links to deleted pages -----

  // every list-of-links property the sections keep two-way (Sub-task, Parent task, Completed Tasks, ...)
  relationProps() {
    const out = new Set();
    for (const s of this.sections) {
      if (!s) continue;
      for (const x of [s, ...asList(s.tabs)]) {
        if (!x) continue;
        if (x.property) out.add(x.property);
        if (x.reverse) out.add(x.reverse);
      }
    }
    return [...out];
  }

  // a link that no longer leads anywhere; with gonePath, only one that pointed at that deleted note
  isGone(raw, from, gonePath) {
    if (typeof raw !== "string") return false;
    const { linkpath } = parseLink(raw);
    if (!linkpath) return false;
    if (this.app.metadataCache.getFirstLinkpathDest(linkpath, from.path)) return false;
    if (!gonePath) return true;
    const lp = linkpath.replace(/\.md$/, "");
    const gone = gonePath.replace(/\.md$/, "");
    return lp === gone || lp === gone.split("/").pop() || gone.endsWith("/" + lp);
  }

  async dropMissingLinks(gonePath) {
    const props = this.relationProps();
    let removed = 0;
    for (const f of this.app.vault.getMarkdownFiles()) {
      const fm = this.fm(f);
      if (!props.some((k) => asList(fm[k]).some((x) => this.isGone(x, f, gonePath)))) continue;
      await this.app.fileManager.processFrontMatter(f, (data) => {
        for (const k of props) {
          if (!Array.isArray(data[k]) && typeof data[k] !== "string") continue;
          const list = asList(data[k]);
          const kept = list.filter((x) => !this.isGone(x, f, gonePath));
          if (kept.length !== list.length) { removed += list.length - kept.length; data[k] = kept; }
        }
      });
    }
    return removed;
  }

  async dropLinksTo(path) {
    try { await this.dropMissingLinks(path); } catch (e) { console.error("[notion-style-kanban] relation cleanup", e); }
    this.refreshSoon();
  }

  async toggleDone(file, sec, isDone) {
    const key = sec.statusProperty || "Status";
    const target = isDone ? (sec.undoneValue || "Not started") : (sec.doneValue || "Done");
    await this.app.fileManager.processFrontMatter(file, (fm) => { fm[key] = Array.isArray(fm[key]) ? [target] : target; });
  }

  baseFile(name) {
    if (!name) return null;
    return this.app.vault.getFiles().find((f) => f.extension === "base" && f.basename === name) || null;
  }

  // new note in the section's database, linked both ways; tpl is a template entry or null
  async createLinked(file, sec, title, tpl, open) {
    try {
      let note;
      if (sec.style === "tasks" && sec.reverse) {
        const cfg = Object.assign({}, BUTTON_DEFAULTS, { parentProperty: sec.reverse, subtaskProperty: sec.property });
        note = await this.plugin.noteButtons.createNote(cfg, { name: title, template: sec.template !== undefined ? sec.template : DEFAULT_SUBTASK_TEMPLATE }, file, true);
      } else {
        const lib = this.plugin.templates;
        const base = this.baseFile(sec.base);
        const db = base ? lib.dbForBase(base) : { notesFolder: file.parent ? file.parent.path : "", baseLink: asString(this.fm(file).base) || "" };
        const opts = { open: open ? "tab" : "none" };
        if (title !== null && title !== undefined) opts.title = title;
        if (sec.reverse) opts.properties = { [sec.reverse]: [this.linkTo(file)] };
        note = await lib.create(db, tpl, opts);
        if (!db.baseLink) await this.app.fileManager.processFrontMatter(note, (fm) => { if (!fm.base) delete fm.base; });
        await this.app.fileManager.processFrontMatter(file, (fm) => { fm[sec.property] = this.plugin.noteButtons.withLink(fm[sec.property], note, file); });
      }
      return note;
    } catch (e) {
      console.error("[notion-style-kanban] relation add", e);
      new obsidian.Notice("Couldn't add the page: " + (e && e.message ? e.message : e));
      return null;
    }
  }

  addNew(file, sec, anchor) {
    const lib = this.plugin.templates;
    const base = this.baseFile(sec.base);
    const db = base ? lib.dbForBase(base) : null;
    const tpls = sec.newMode === "menu" && db ? lib.templates(db) : [];
    if (!tpls.length) {
      this.adding = { path: file.path, prop: sec.property };
      this.refreshAll();
      return;
    }
    // Notion: "Add new" in a relation to a database with templates offers them
    const m = new obsidian.Menu();
    for (const t of tpls) {
      m.addItem((i) => {
        i.setTitle(t.name + (t.isDefault ? "  (default)" : "")).setIcon("file-text").onClick(() => this.createLinked(file, sec, undefined, t, true));
        const ic = lib.templateIcon(t);
        if (ic && i.iconEl) { i.iconEl.empty(); if (!renderIconValue(i.iconEl, ic)) setIconSafe(i.iconEl, ["file-text"]); }
      });
    }
    m.addSeparator();
    m.addItem((i) => i.setTitle("Empty page").setIcon("file").onClick(() => {
      this.adding = { path: file.path, prop: sec.property };
      this.refreshAll();
    }));
    const r = anchor.getBoundingClientRect();
    m.showAtPosition({ x: r.left, y: r.bottom + 4 });
  }

  openLinkPicker(file, sec) {
    const already = new Set(this.plugin.noteButtons.linkedFiles(this.fm(file)[sec.property], file).map((f) => f.path));
    const files = this.app.vault.getMarkdownFiles().filter((f) => {
      if (f.path === file.path || already.has(f.path)) return false;
      if (f.path.startsWith(this.plugin.templates.root + "/")) return false;
      return !sec.base || baseNameOf(this.fm(f)) === sec.base;
    });
    new RelationLinkModal(this.app, files, sec, (target) => this.addLink(file, sec, target)).open();
  }
}

// "Link existing": every word you type has to appear in the title, in any order; best matches
// first, then the most recently changed.
class RelationLinkModal extends obsidian.SuggestModal {
  constructor(app, files, sec, onPick) {
    super(app);
    this.items = files.map((f) => ({ file: f, title: displayTitle(f, app), lower: displayTitle(f, app).toLowerCase() }));
    this.onPick = onPick;
    this.limit = 60;
    this.setPlaceholder(`Link a page to ${sec.label || sec.property}…`);
  }

  getSuggestions(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const out = [];
    for (const it of this.items) {
      let score = 0;
      let ok = true;
      for (const w of words) {
        const i = it.lower.indexOf(w);
        if (i < 0) { ok = false; break; }
        // whole-word and early matches rank higher
        score += (i === 0 || /[\s\-_/(]/.test(it.lower[i - 1]) ? 2 : 1) + (i < 20 ? 1 : 0);
      }
      if (ok) out.push({ it, score });
    }
    out.sort((a, b) => b.score - a.score || b.it.file.stat.mtime - a.it.file.stat.mtime);
    return out.slice(0, this.limit).map((x) => x.it);
  }

  renderSuggestion(it, el) {
    el.addClass("nk-rel-suggest");
    el.createDiv({ text: it.title });
    el.createDiv({ cls: "nk-rel-suggest-path", text: it.file.parent ? it.file.parent.path : "" });
  }

  onChooseSuggestion(it) {
    this.onPick(it.file);
  }
}

class CommentSettingTab extends obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  // Notion sidebar → Upcoming events: how many, and the calendars' links
  calendarSettings(containerEl) {
    const nav = this.plugin.sidebarNav;
    if (!nav || !nav.cal) return;
    const feeds = nav.cal;
    const conf = nav.conf();
    const save = async () => {
      await this.plugin.saveData(this.plugin.settings);
      nav.refreshViews();
    };
    new obsidian.Setting(containerEl)
      .setName("Upcoming events to show")
      .setDesc(`How many upcoming calendar events the sidebar lists under Recents (up to ${CAL_MAX}). 0 hides the section.`)
      .addText((t) => {
        t.inputEl.type = "number";
        t.inputEl.min = "0";
        t.inputEl.max = String(CAL_MAX);
        t.setPlaceholder(String(CAL_DEFAULT)).setValue(conf.eventCount !== undefined ? String(conf.eventCount) : "").onChange(async (v) => {
          if (v.trim() === "") delete conf.eventCount;
          else conf.eventCount = Math.min(CAL_MAX, Math.max(0, Math.floor(Number(v) || 0)));
          await save();
        });
      });

    // iCloud sign-in: private, nothing made public
    const icloud = new DocumentFragment();
    icloud.appendText("Show your iCloud calendars without making them public. Sign in with your Apple ID and an app-specific password (make one at account.apple.com → Sign-In and Security → App-Specific Passwords; it only works for calendars, contacts and mail, not for signing in to your Apple account). ");
    icloud.createEl("br");
    icloud.appendText("Your Apple ID is saved in data.json, which Sync copies to your devices. The password is never put in data.json: it is saved only on this device, in Obsidian's keychain, so enter it once on each device.");
    new obsidian.Setting(containerEl).setName("iCloud calendars").setDesc(icloud);
    let idDraft = feeds.appleId();
    let pwDraft = "";
    const hasPw = !!feeds.password();
    new obsidian.Setting(containerEl).setName("Apple ID").addText((t) => {
      t.inputEl.autocapitalize = "off";
      t.inputEl.spellcheck = false;
      t.setPlaceholder("name@icloud.com").setValue(idDraft).onChange((v) => { idDraft = v.trim(); });
    });
    const pwSetting = new obsidian.Setting(containerEl)
      .setName("App-specific password")
      .setDesc(hasPw ? "Saved on this device." : "Not saved on this device yet.")
      .addText((t) => {
        t.inputEl.type = "password";
        t.inputEl.autocomplete = "off";
        t.setPlaceholder(hasPw ? "•••• (saved)" : "xxxx-xxxx-xxxx-xxxx").onChange((v) => { pwDraft = v.trim(); });
      });
    if (hasPw) {
      pwSetting.addExtraButton((b) => b.setIcon("log-out").setTooltip("Forget the password on this device").onClick(() => {
        feeds.setPassword("");
        nav.refreshViews();
        this.display();
      }));
    }
    pwSetting.addButton((b) => b.setButtonText(feeds.appleId() && hasPw ? "Reconnect" : "Connect").setCta().onClick(async () => {
      const id = idDraft || feeds.appleId();
      const pw = (pwDraft || feeds.password()).replace(/\s+/g, "");
      if (!id || !pw) return new obsidian.Notice("Enter your Apple ID and an app-specific password.");
      b.setDisabled(true).setButtonText("Connecting…");
      try {
        const n = await feeds.connect(id, pw);
        feeds.setPassword(pw);
        if (conf.closedSections) conf.closedSections = conf.closedSections.filter((s) => s !== "events");
        await this.plugin.saveData(this.plugin.settings);
        await feeds.refresh(true);
        new obsidian.Notice(`Connected to iCloud: ${n} calendar${n === 1 ? "" : "s"}.`);
      } catch (e) {
        new obsidian.Notice(`Could not connect to iCloud: ${(e && e.message) || e}`, 10000);
      }
      nav.refreshViews();
      this.display();
    }));

    const cals = feeds.calendars();
    cals.forEach((cal) => {
      const e = feeds.entry(cal);
      const isIcloud = cal.kind === "icloud";
      let host = "";
      try { host = isIcloud ? "iCloud" : new URL(calHttpUrl(cal.url)).host; } catch (err) { host = "link"; }
      const desc = e && e.error ? `⚠ ${e.error}` : e ? `${host} · ${(e.events || []).length} events in the next ${CAL_HORIZON_DAYS} days` : `${host} · not loaded yet`;
      const s = new obsidian.Setting(containerEl)
        .setName(feeds.name(cal))
        .setDesc(desc)
        .addText((t) => t.setPlaceholder(cal.appleName || (e && e.name) || "Name").setValue(cal.name || "").onChange(async (v) => {
          cal.name = v.trim();
          if (!cal.name) delete cal.name;
          await save();
        }))
        .addColorPicker((cp) => cp.setValue(feeds.color(cal)).onChange(async (v) => {
          cal.color = v;
          await save();
        }))
        .addToggle((t) => t.setTooltip("Show this calendar").setValue(!cal.off).onChange(async (v) => {
          if (v) delete cal.off;
          else cal.off = true;
          await save();
        }))
        .addExtraButton((b) => b.setIcon("rotate-ccw").setTooltip("Use the calendar's own color").onClick(async () => {
          delete cal.color;
          await save();
          this.display();
        }));
      // iCloud calendars come back on the next Connect, so they are hidden with the toggle instead
      if (!isIcloud) {
        s.addExtraButton((b) => b.setIcon("trash").setTooltip("Remove calendar").onClick(async () => {
          conf.calendars = conf.calendars.filter((x) => x !== cal);
          await save();
          feeds.saveCache();
          this.display();
        }));
      }
    });

    const how = new DocumentFragment();
    how.appendText("Or add a calendar by its public link (webcal://…). Anyone who has a public link can view that calendar. On a Mac: Calendar → right-click the calendar → Sharing Settings… → Public Calendar. On an iPhone or iPad: Calendar → Calendars → ⓘ → Public Calendar → Share Link.");
    let pending = "";
    new obsidian.Setting(containerEl)
      .setName("Add a public calendar link")
      .setDesc(how)
      .addText((t) => {
        t.inputEl.addClass("nk-cal-url-input");
        t.setPlaceholder("webcal://p…-caldav.icloud.com/published/2/…").onChange((v) => { pending = v.trim(); });
      })
      .addButton((b) => b.setButtonText("Add").setCta().onClick(async () => {
        const url = pending;
        if (!/^(webcals?|https?):\/\//i.test(url)) return new obsidian.Notice("Paste the calendar's link: it starts with webcal:// or https://");
        if (cals.some((c) => calHttpUrl(c.url) === calHttpUrl(url))) return new obsidian.Notice("That calendar is already added.");
        if (!Array.isArray(conf.calendars)) conf.calendars = [];
        const cal = { url };
        conf.calendars.push(cal);
        if (conf.closedSections) conf.closedSections = conf.closedSections.filter((s) => s !== "events");
        await this.plugin.saveData(this.plugin.settings);
        b.setDisabled(true).setButtonText("Loading…");
        await feeds.refresh(true);
        const e = feeds.entry(cal);
        if (e && e.error) new obsidian.Notice(`Added, but it could not be read yet: ${e.error}`, 8000);
        else new obsidian.Notice(`Added "${feeds.name(cal)}".`);
        nav.refreshViews();
        this.display();
      }));
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new obsidian.Setting(containerEl)
      .setName("Comment author name")
      .setDesc("Shown above comments you add with “Add a comment...”.")
      .addText((t) =>
        t.setPlaceholder("Your name").setValue(this.plugin.settings.commentAuthor || "").onChange(async (v) => {
          this.plugin.settings.commentAuthor = v;
          await this.plugin.saveData(this.plugin.settings);
          this.plugin.comments.refreshSoon();
        })
      );

    new obsidian.Setting(containerEl).setName("Notion sidebar").setHeading();
    new obsidian.Setting(containerEl)
      .setName("Recent pages to show")
      .setDesc(`How many recently viewed pages the sidebar lists under Recents, newest first (up to ${RECENT_KEEP}). 0 hides the section. Each device keeps its own recents.`)
      .addText((t) => {
        t.inputEl.type = "number";
        t.inputEl.min = "0";
        t.inputEl.max = String(RECENT_KEEP);
        const nav = this.plugin.sidebarNav;
        t.setPlaceholder(String(RECENT_DEFAULT)).setValue(nav && nav.conf().recentCount !== undefined ? String(nav.conf().recentCount) : "").onChange(async (v) => {
          if (!nav) return;
          const c = nav.conf();
          if (v.trim() === "") delete c.recentCount;
          else c.recentCount = Math.min(RECENT_KEEP, Math.max(0, Math.floor(Number(v) || 0)));
          await this.plugin.saveData(this.plugin.settings);
          nav.refreshViews();
        });
      });

    this.calendarSettings(containerEl);

    new obsidian.Setting(containerEl).setName("Relation sections").setHeading();
    new obsidian.Setting(containerEl)
      .setName("Show Sub-task and Related Notes as sections")
      .setDesc("Under the properties of RM Tasks notes, one page per line, with Link existing and Add new, like Notion.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.relationSectionsOn !== false).onChange(async (v) => {
          this.plugin.settings.relationSectionsOn = v;
          await this.plugin.saveData(this.plugin.settings);
          this.plugin.relations.refreshAll();
        })
      );

    new obsidian.Setting(containerEl).setName("Templates").setHeading();
    new obsidian.Setting(containerEl)
      .setName("Templates folder")
      .setDesc("Each base's templates are the notes in <this folder>/<base name>/, e.g. Templates/RM Tasks/.")
      .addText((t) =>
        t.setPlaceholder(TEMPLATES_ROOT).setValue(this.plugin.settings.templatesFolder || "").onChange(async (v) => {
          this.plugin.settings.templatesFolder = v.trim();
          await this.plugin.saveData(this.plugin.settings);
          this.plugin.viewTabs.refreshAll();
        })
      );
    new obsidian.Setting(containerEl)
      .setName("Wait for sync before repeating (seconds)")
      .setDesc("After Obsidian starts or comes back to the foreground, wait this long before making repeating-template notes, so sync can bring in ones another device already made.")
      .addText((t) => {
        t.inputEl.type = "number";
        t.setPlaceholder("15").setValue(this.plugin.settings.repeatDelaySeconds === undefined ? "" : String(this.plugin.settings.repeatDelaySeconds)).onChange(async (v) => {
          if (v.trim() === "") delete this.plugin.settings.repeatDelaySeconds;
          else this.plugin.settings.repeatDelaySeconds = Math.max(0, Number(v) || 0);
          await this.plugin.saveData(this.plugin.settings);
        });
      });
    new obsidian.Setting(containerEl)
      .setName("Manage templates")
      .addButton((b) => b.setButtonText("Open").onClick(() => this.plugin.templates.openManager()));

    const st = this.plugin.settings;
    const save = () => this.plugin.saveData(st);
    new obsidian.Setting(containerEl).setName("Dates, reminders and links").setHeading();
    new obsidian.Setting(containerEl)
      .setName("Smarter [[ link suggestions")
      .setDesc("Match words in any order, and list the best matches first, newest first among equals. Turn off to use Obsidian's own suggestions.")
      .addToggle((t) => t.setValue(st.smartLinks !== false).onChange((v) => { st.smartLinks = v; save(); }));
    new obsidian.Setting(containerEl)
      .setName("Page icons before links")
      .setDesc("Show the linked note's icon to the left of the link text, like a Notion page mention.")
      .addToggle((t) => t.setValue(st.linkIcons !== false).onChange((v) => {
        st.linkIcons = v;
        save();
        this.plugin.linkIcons.refreshEditors();
        this.app.workspace.iterateAllLeaves((leaf) => { if (leaf.view && leaf.view.previewMode) leaf.view.previewMode.rerender(true); });
      }));
    new obsidian.Setting(containerEl)
      .setName("Desktop notifications")
      .setDesc("Show a system notification when a reminder is due, as well as a notice inside Obsidian.")
      .addToggle((t) => t.setValue(st.desktopNotifications !== false).onChange((v) => { st.desktopNotifications = v; save(); }));
    new obsidian.Setting(containerEl)
      .setName("Your name for mentions")
      .setDesc("When a repeating template makes a note that mentions you (an imported person link like [Zach](mailto:…), or @Zach), you get a notification, like Notion's @ mention. Separate several names or email addresses with commas.")
      .addText((t) => {
        t.setPlaceholder("Your name").setValue(st.mentionNames || "").onChange(obsidian.debounce((v) => {
          st.mentionNames = v.trim();
          save();
          this.plugin.reminders.scanAll();
        }, 600, true));
        t.inputEl.style.width = "220px";
      });
    new obsidian.Setting(containerEl)
      .setName("Reminder properties")
      .setDesc("Date properties that act as reminders, one per line. A date without a time reminds you at 9:00 AM.")
      .addTextArea((t) => {
        t.setValue((st.reminderProperties || DEFAULT_REMINDER_PROPERTIES).join("\n")).onChange((v) => {
          st.reminderProperties = v.split("\n").map((x) => x.trim()).filter(Boolean);
          save();
          this.plugin.reminders.scanAll();
        });
        t.inputEl.rows = 3;
      });

    new obsidian.Setting(containerEl).setName("Phone notifications").setHeading();
    containerEl.createEl("p", { cls: "setting-item-description", text: "Reminders reach your phone through a small Cloudflare worker and the ntfy app, even when Obsidian is closed. Setup steps: docs/reminder-push-setup.md in the plugin repo." });
    const push = this.plugin.push;
    const textWithGenerate = (name, desc, key, len, prefix) => {
      new obsidian.Setting(containerEl).setName(name).setDesc(desc)
        .addText((t) => {
          t.setValue(st[key] || "").onChange((v) => { st[key] = v.trim(); save(); });
          t.inputEl.style.width = "220px";
        })
        .addExtraButton((b) => b.setIcon("copy").setTooltip("Copy").onClick(() => { navigator.clipboard.writeText(st[key] || ""); new obsidian.Notice("Copied."); }))
        .addExtraButton((b) => b.setIcon("refresh-cw").setTooltip("Make a new one").onClick(async () => { st[key] = prefix + randomToken(len); await save(); this.display(); }));
    };
    textWithGenerate("ntfy topic", "Subscribe to this topic in the ntfy app, and use the same text for the worker's NTFY_TOPIC variable. Anyone who knows it can read your pushes, so keep it long and random.", "pushTopic", 22, "obsidian-");
    textWithGenerate("Push key", "Use the same text for the worker's TOKEN secret, so only your vault can change your reminders.", "pushKey", 32, "");
    new obsidian.Setting(containerEl).setName("Worker URL").setDesc("Your worker's address, e.g. https://obsidian-reminders.yourname.workers.dev")
      .addText((t) => { t.setPlaceholder("https://…workers.dev").setValue(st.pushUrl || "").onChange((v) => { st.pushUrl = v.trim(); save(); }); t.inputEl.style.width = "260px"; });
    new obsidian.Setting(containerEl).setName("Show note titles in pushes")
      .setDesc("Off: pushes just say “Reminder”, so nothing about your notes passes through Cloudflare or ntfy.")
      .addToggle((t) => t.setValue(st.pushTitles !== false).onChange((v) => { st.pushTitles = v; save(); }));
    const status = new obsidian.Setting(containerEl).setName("Check the connection").setDesc(push.lastResult || (push.enabled() ? "Not sent yet." : "Fill in the push key and worker URL first."));
    status.addButton((b) => b.setButtonText("Send test push").onClick(async () => {
      try { await push.test(); new obsidian.Notice("Test sent. It should show up on your phone in a few seconds."); status.setDesc("Test push sent."); }
      catch (e) { new obsidian.Notice("Test failed: " + e.message); status.setDesc("Test failed: " + e.message); }
    }));
    status.addButton((b) => b.setButtonText("Send reminders now").setCta().onClick(async () => {
      try { const r = await push.sync(true); status.setDesc(push.lastResult); new obsidian.Notice(`Worker has ${r ? r.upcoming : 0} upcoming reminders.`); }
      catch (e) { status.setDesc(push.lastResult); new obsidian.Notice(push.lastResult); }
    }));
  }
}

// ---------- Notion-style sidebar navigation ----------
//
// A side panel that lists the vault the way Notion's sidebar lists a workspace:
// Favorites, then the pages and databases under the root folder (default "Notion").
// The importer's layout decides what each folder is:
//   folder with <name>.base (or any .base)  -> database: opens the base, expands to its views
//   folder with <name>.md                   -> page with sub-pages: opens the note, expands to the rest
//   other folder                            -> plain folder
//   .md file                                -> page;  .base file -> database
// A database's own notes are not listed (RM Tasks has ~1,900 of them); open the base for those.
// Order, expanded rows, favorites and icons live in data.json `sidebar`. Plain DOM, no Node APIs,
// so it runs on iOS too. See docs/sidebar.md.

const SIDEBAR_VIEW = "nk-sidebar";
const RECENT_STORE = "nk-sidebar-recent"; // per-device local storage, not data.json
const RECENT_KEEP = 50;
const RECENT_DEFAULT = 5;
// Notion's Private section, in its order and with its icons (seeded once into data.json)
const SIDEBAR_SEED = [
  ["RM Tasks", "🎏"], ["Notes Database", "icons/database_purple"], ["Release Management", "icons/location_green"],
  ["Reference Library", "icons/categories_pink"], ["To-Do List", "✔️"], ["Scratch Pad", "icons/clipping_orange"],
  ["Personal", "icons/torii_red"], ["Backup Strategy", "icons/database_blue"], ["Backup Tasks", "icons/checklist_blue"],
  ["Timesheet", "icons/clock_blue"], ["Archive", "icons/archive_gray"],
];

class SidebarNav {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.refreshSoon = obsidian.debounce(() => this.refreshViews(), 250, true);
    this.saveSoon = obsidian.debounce(() => this.plugin.saveData(this.plugin.settings), 400, true);
  }

  load() {
    const p = this.plugin;
    this.conf(); // make sure data.json has the block (and the Notion seed) before the first render
    p.registerView(SIDEBAR_VIEW, (leaf) => new SidebarView(leaf, this));
    this.cal = new CalendarFeeds(this);
    this.cal.load();
    p.addRibbonIcon("panel-left", "Notion sidebar", () => this.reveal());
    p.addCommand({ id: "open-notion-sidebar", name: "Open Notion sidebar", callback: () => this.reveal() });
    p.addCommand({ id: "notion-sidebar-root", name: "Choose the Notion sidebar's top folder", callback: () => this.chooseRoot() });
    p.registerEvent(this.app.vault.on("create", () => this.refreshSoon()));
    p.registerEvent(this.app.vault.on("delete", (f) => { this.forget(f.path); this.forgetRecent(f.path); this.refreshSoon(); }));
    p.registerEvent(this.app.vault.on("rename", (f, old) => { this.moveKeys(old, f.path); this.moveRecent(old, f.path); this.refreshSoon(); }));
    p.registerEvent(this.app.vault.on("modify", (f) => { if (f.extension === "base") this.refreshSoon(); }));
    p.registerEvent(this.app.metadataCache.on("changed", () => this.refreshSoon())); // titles and icons
    p.registerEvent(this.app.workspace.on("active-leaf-change", () => this.eachView((v) => v.markActive())));
    p.registerEvent(this.app.workspace.on("file-open", (f) => this.noteRecent(f)));
    p.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      if (!this.listable(file)) return;
      const fav = this.isFavorite(file.path);
      menu.addItem((i) => i.setTitle(fav ? "Remove from Favorites" : "Add to Favorites").setIcon(fav ? "star-off" : "star")
        .onClick(() => this.toggleFavorite(file.path)));
    }));
    // first run on each device: put the panel in the left sidebar, next to the file explorer.
    // The layout is per device (workspace.json / workspace-mobile.json are not shared by Sync),
    // so "already placed" is remembered on this device, not in the synced data.json.
    this.app.workspace.onLayoutReady(() => {
      if (this.app.workspace.getLeavesOfType(SIDEBAR_VIEW).length) { this.setPlacedHere(); return; }
      if (this.placedHere()) return;
      this.setPlacedHere();
      this.reveal();
    });
  }

  placedHere() {
    try {
      const a = this.app;
      if (typeof a.loadLocalStorage === "function") return !!a.loadLocalStorage("nk-sidebar-placed");
      return !!window.localStorage.getItem("nk-sidebar-placed:" + a.vault.getName());
    } catch (e) { return false; }
  }

  setPlacedHere() {
    try {
      const a = this.app;
      if (typeof a.saveLocalStorage === "function") a.saveLocalStorage("nk-sidebar-placed", "1");
      else window.localStorage.setItem("nk-sidebar-placed:" + a.vault.getName(), "1");
    } catch (e) {}
  }

  // ----- recently viewed pages -----
  // Kept per device, like Obsidian's own recent files: what you looked at on the phone is not
  // pushed into data.json (it would change on every click and fight with other devices over Sync).
  // Newest first, at most RECENT_KEEP paths, so raising the setting shows older ones right away.

  recentCount() {
    const n = Number(this.conf().recentCount);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : RECENT_DEFAULT;
  }

  loadRecent() {
    if (this.recent) return this.recent;
    let list = null;
    try {
      const a = this.app;
      const raw = typeof a.loadLocalStorage === "function" ? a.loadLocalStorage(RECENT_STORE) : window.localStorage.getItem(RECENT_STORE + ":" + a.vault.getName());
      const v = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (Array.isArray(v)) list = v.filter((x) => typeof x === "string");
    } catch (e) {}
    // first run on this device: start from Obsidian's own recent files
    if (!list) {
      try { list = (this.app.workspace.getLastOpenFiles() || []).slice(); } catch (e) { list = []; }
    }
    this.recent = list.slice(0, RECENT_KEEP);
    return this.recent;
  }

  saveRecent() {
    try {
      const a = this.app;
      const raw = JSON.stringify(this.recent || []);
      if (typeof a.saveLocalStorage === "function") a.saveLocalStorage(RECENT_STORE, raw);
      else window.localStorage.setItem(RECENT_STORE + ":" + a.vault.getName(), raw);
    } catch (e) {}
  }

  noteRecent(f) {
    if (!(f instanceof obsidian.TFile) || !this.listable(f)) return;
    const list = this.loadRecent();
    if (list[0] === f.path) return;
    this.recent = [f.path, ...list.filter((p) => p !== f.path)].slice(0, RECENT_KEEP);
    this.saveRecent();
    if (this.recentCount() > 0) this.refreshSoon();
  }

  forgetRecent(path) {
    const list = this.loadRecent();
    const next = list.filter((p) => p !== path && !p.startsWith(path + "/"));
    if (next.length === list.length) return;
    this.recent = next;
    this.saveRecent();
  }

  moveRecent(oldPath, newPath) {
    const list = this.loadRecent();
    let changed = false;
    this.recent = list.map((p) => {
      const q = p === oldPath ? newPath : p.startsWith(oldPath + "/") ? newPath + p.slice(oldPath.length) : p;
      if (q !== p) changed = true;
      return q;
    });
    if (changed) this.saveRecent();
  }

  // rows for the Recents section: a folder's own note or base shows as that page or database
  recentNodes() {
    const out = [];
    const seen = new Set();
    const max = this.recentCount();
    for (const p of this.loadRecent()) {
      if (out.length >= max) break;
      const f = this.app.vault.getAbstractFileByPath(p);
      if (!(f instanceof obsidian.TFile) || !this.listable(f)) continue;
      if (f.path.split("/").some((part) => part.startsWith("."))) continue;
      const key = this.favKey(f.path);
      if (seen.has(key)) continue;
      seen.add(key);
      const target = key === f.path ? f : this.app.vault.getAbstractFileByPath(key);
      if (target) out.push(this.node(target));
    }
    return out;
  }

  unload() {
    // leaves are left in place: Obsidian restores the panel when the plugin loads again
  }

  conf() {
    const s = this.plugin.settings;
    if (!s.sidebar) s.sidebar = {};
    const c = s.sidebar;
    for (const k of ["order", "icons"]) if (!c[k] || typeof c[k] !== "object") c[k] = {};
    for (const k of ["expanded", "favorites", "closedSections"]) if (!Array.isArray(c[k])) c[k] = [];
    // The top folder defaults to "Notion", the importer's output. It used to be decided while the
    // plugin loaded, which on a freshly synced device could run before the Notion folder arrived and
    // save "" (the whole vault): an unchosen "" now means "Notion" again. rootFolder() falls back to
    // the whole vault when the folder isn't there. "Choose the Notion sidebar's top folder" sets rootChosen.
    if (c.root === undefined || (c.root === "" && !c.rootChosen)) c.root = "Notion";
    if (!c.seeded) {
      c.seeded = true;
      const root = c.root ? c.root + "/" : "";
      if (!c.order[c.root]) c.order[c.root] = SIDEBAR_SEED.map(([n]) => [root + n, root + n + ".md"]).flat();
      for (const [n, ic] of SIDEBAR_SEED) for (const k of [root + n, root + n + ".md"]) if (!c.icons[k]) c.icons[k] = ic;
    }
    return c;
  }

  eachView(fn) {
    for (const leaf of this.app.workspace.getLeavesOfType(SIDEBAR_VIEW)) if (leaf.view instanceof SidebarView) fn(leaf.view);
  }

  refreshViews() { this.eachView((v) => v.render()); }

  async reveal() {
    let leaf = this.app.workspace.getLeavesOfType(SIDEBAR_VIEW)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeftLeaf(false);
      if (!leaf) return;
      await leaf.setViewState({ type: SIDEBAR_VIEW, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
  }

  // ----- the tree -----

  rootFolder() {
    const c = this.conf();
    const f = c.root ? this.app.vault.getAbstractFileByPath(c.root) : this.app.vault.getRoot();
    return f instanceof obsidian.TFolder ? f : this.app.vault.getRoot();
  }

  // pick the folder whose contents are the sidebar's top level (or the whole vault)
  chooseRoot() {
    const nav = this;
    const folders = this.app.vault.getAllLoadedFiles()
      .filter((f) => f instanceof obsidian.TFolder && !f.isRoot() && !f.path.split("/").some((p) => p.startsWith(".")))
      .sort((a, b) => a.path.localeCompare(b.path));
    const items = [{ path: "", label: "Whole vault" }, ...folders.map((f) => ({ path: f.path, label: f.path }))];
    class RootModal extends obsidian.FuzzySuggestModal {
      getItems() { return items; }
      getItemText(i) { return i.label; }
      async onChooseItem(i) {
        const c = nav.conf();
        c.root = i.path;
        c.rootChosen = true;
        await nav.plugin.saveData(nav.plugin.settings);
        nav.refreshViews();
      }
    }
    const m = new RootModal(this.app);
    m.setPlaceholder("Folder whose pages show at the top level of the Notion sidebar");
    m.open();
  }

  listable(f) {
    if (f instanceof obsidian.TFile) return f.extension === "md" || f.extension === "base";
    return f instanceof obsidian.TFolder && !f.isRoot() && !f.name.startsWith(".");
  }

  // a folder is worth showing when it holds a note or base somewhere below
  hasContent(folder, depth) {
    if ((depth || 0) > 8) return true;
    for (const ch of folder.children) {
      if (ch instanceof obsidian.TFile ? this.listable(ch) : this.listable(ch) && this.hasContent(ch, (depth || 0) + 1)) return true;
    }
    return false;
  }

  // what a file or folder is in Notion terms: { key, kind: page|db|folder|view, file?, folder?, base?, view? }
  node(f) {
    if (f instanceof obsidian.TFolder) {
      const own = (ext) => this.app.vault.getAbstractFileByPath(obsidian.normalizePath(`${f.path}/${f.name}.${ext}`));
      let base = own("base");
      if (!(base instanceof obsidian.TFile)) base = f.children.find((c) => c instanceof obsidian.TFile && c.extension === "base") || null;
      if (base) return { key: f.path, kind: "db", folder: f, file: base };
      const note = own("md");
      if (note instanceof obsidian.TFile) return { key: f.path, kind: "page", folder: f, file: note };
      return { key: f.path, kind: "folder", folder: f };
    }
    if (f.extension === "base") return { key: f.path, kind: "db", file: f };
    return { key: f.path, kind: "page", file: f };
  }

  title(n) {
    if (n.kind === "view") return n.view.name;
    if (n.kind === "page") return displayTitle(n.file, this.app);
    if (n.kind === "db") return n.folder ? n.folder.name : n.file.basename;
    return n.folder.name;
  }

  async children(n) {
    if (n.kind === "db") {
      const views = await this.plugin.viewTabs.getViews(n.file);
      return views.map((v) => ({ key: `${n.file.path}::${v.name}`, kind: "view", file: n.file, view: v, parent: n }));
    }
    if (!n.folder) return [];
    const kids = [];
    for (const ch of n.folder.children) {
      if (!this.listable(ch)) continue;
      if (n.file && ch.path === n.file.path) continue; // the page's own note
      if (ch instanceof obsidian.TFolder && !this.hasContent(ch)) continue; // attachments and the like
      kids.push(this.node(ch));
    }
    return this.sorted(n.key, kids);
  }

  expandable(n) {
    if (n.kind === "db") return true;
    if (!n.folder) return false;
    return n.folder.children.some((ch) => this.listable(ch) && !(n.file && ch.path === n.file.path));
  }

  // the saved order first, then the rest by title
  sorted(parentKey, kids) {
    const order = this.conf().order[parentKey] || [];
    const pos = (k) => { const i = order.indexOf(k); return i < 0 ? Infinity : i; };
    return kids.sort((a, b) => {
      const pa = pos(a.key), pb = pos(b.key);
      if (pa !== pb) return pa < pb ? -1 : 1;
      return this.title(a).localeCompare(this.title(b), undefined, { numeric: true, sensitivity: "base" });
    });
  }

  async move(parentKey, siblings, key, toIndex) {
    const keys = siblings.map((s) => s.key).filter((k) => k !== key);
    keys.splice(Math.max(0, Math.min(toIndex, keys.length)), 0, key);
    this.conf().order[parentKey] = keys;
    await this.plugin.saveData(this.plugin.settings);
    this.refreshViews();
  }

  // ----- icons -----

  iconValue(n) {
    const c = this.conf();
    if (n.kind === "view") return this.plugin.viewTabs.settings()[this.plugin.viewTabs.key(n.file.path, n.view.name)] || "";
    if (n.kind === "page") {
      const fm = (this.app.metadataCache.getFileCache(n.file) || {}).frontmatter || {};
      if (fm.icon) return asString(fm.icon);
    }
    return c.icons[n.key] || "";
  }

  drawIcon(el, n) {
    el.empty();
    el.removeClass("nk-emoji");
    el.style.color = "";
    const v = this.iconValue(n);
    if (v && renderIconValue(el, v)) return;
    const fallback = n.kind === "view" ? VIEW_TYPE_ICONS[n.view.type] || "layout-list"
      : n.kind === "db" ? "table-2" : n.kind === "folder" ? "folder" : "file-text";
    setIconSafe(el, [fallback, "file"]);
  }

  pickIcon(n, anchorEl) {
    // pages keep their icon in the note (shared with cards and the note header); the rest in data.json
    if (n.kind === "page") {
      this.plugin.openIconPicker(n.file, "icon", anchorEl);
      return;
    }
    if (n.kind === "view") {
      this.plugin.viewTabs.pickIcon(n.file, n.view.name, anchorEl);
      return;
    }
    const c = this.conf();
    this.plugin.openIconPicker({
      current: c.icons[n.key] || "",
      write: async (value) => {
        if (value) c.icons[n.key] = value; else delete c.icons[n.key];
        await this.plugin.saveData(this.plugin.settings);
        this.refreshViews();
      },
    }, "icon", anchorEl);
  }

  // ----- state -----

  isExpanded(key) { return this.conf().expanded.includes(key); }

  setExpanded(key, on) {
    const c = this.conf();
    c.expanded = c.expanded.filter((k) => k !== key);
    if (on) c.expanded.push(key);
    this.saveSoon();
  }

  // a page's note (X/X.md) or a database's base (X/X.base) is favorited as its folder, the row the tree shows
  favKey(path) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof obsidian.TFile && f.parent && !f.parent.isRoot()) {
      const n = this.node(f.parent);
      if (n.file && n.file.path === f.path) return f.parent.path;
    }
    return path;
  }

  isFavorite(path) { return this.conf().favorites.includes(this.favKey(path)); }

  async toggleFavorite(path) {
    path = this.favKey(path);
    const c = this.conf();
    if (c.favorites.includes(path)) c.favorites = c.favorites.filter((p) => p !== path);
    else c.favorites.push(path);
    await this.plugin.saveData(this.plugin.settings);
    this.refreshViews();
  }

  // keep order, favorites, icons and open rows when files move or get renamed
  moveKeys(oldPath, newPath) {
    const c = this.conf();
    const fixPath = (k) => (k === oldPath ? newPath : k.startsWith(oldPath + "/") || k.startsWith(oldPath + "::") ? newPath + k.slice(oldPath.length) : k);
    // open rows are saved as "<section>|<path>"
    const fix = (k) => { const i = k.indexOf("|"); return i < 0 ? fixPath(k) : k.slice(0, i + 1) + fixPath(k.slice(i + 1)); };
    let changed = false;
    const fixList = (list) => list.map((k) => { const n = fix(k); if (n !== k) changed = true; return n; });
    c.favorites = fixList(c.favorites);
    c.expanded = fixList(c.expanded);
    const order = {};
    for (const [k, list] of Object.entries(c.order)) { const nk = fix(k); if (nk !== k) changed = true; order[nk] = fixList(list); }
    c.order = order;
    const icons = {};
    for (const [k, v] of Object.entries(c.icons)) { const nk = fix(k); if (nk !== k) changed = true; icons[nk] = v; }
    c.icons = icons;
    if (c.root && fix(c.root) !== c.root) { c.root = fix(c.root); changed = true; }
    if (changed) this.saveSoon();
  }

  forget(path) {
    const c = this.conf();
    if (!c.favorites.includes(path)) return;
    c.favorites = c.favorites.filter((p) => p !== path);
    this.saveSoon();
  }

  // ----- opening and making pages -----

  async open(n, newTab) {
    const ws = this.app.workspace;
    if (n.kind === "folder") return;
    const leaf = ws.getLeaf(newTab ? "tab" : false);
    if (n.kind === "view") {
      await leaf.setViewState({ type: "bases", active: true, state: { file: n.file.path, viewName: n.view.name } });
      this.plugin.viewTabs.refreshSoon();
    } else {
      await leaf.openFile(n.file, { active: true });
    }
    // on phones the sidebar is a drawer: get it out of the way once something opened
    if (obsidian.Platform.isMobile && ws.leftSplit && ws.leftSplit.collapse) ws.leftSplit.collapse();
  }

  // "+" on a row: a new page inside it (a new database entry for a database)
  async addInside(n, anchorEl) {
    if (n.kind === "db" || n.kind === "view") {
      const lib = this.plugin.templates;
      const db = lib && lib.dbForBase(n.file);
      if (db) lib.showNewMenu(db, anchorEl);
      return;
    }
    let folder = n.folder;
    if (!folder) {
      // a page without sub-pages becomes a folder with its note inside, like the importer lays them out
      const parent = n.file.parent ? n.file.parent.path : "";
      const dir = obsidian.normalizePath(`${parent ? parent + "/" : ""}${n.file.basename}`);
      if (this.app.vault.getAbstractFileByPath(dir)) return new obsidian.Notice(`"${dir}" already exists.`);
      await this.app.vault.createFolder(dir);
      await this.app.fileManager.renameFile(n.file, `${dir}/${n.file.name}`);
      folder = this.app.vault.getAbstractFileByPath(dir);
    }
    this.setExpanded(folder.path, true);
    await this.newPage(folder);
  }

  async newPage(folder) {
    const dir = folder && !folder.isRoot() ? folder.path : "";
    const note = await this.app.vault.create(uniqueNotePath(this.app, dir, "Untitled"), "");
    await this.app.fileManager.processFrontMatter(note, (fm) => { fm[TITLE_KEY] = ""; });
    this.plugin.focusTitlePath = note.path;
    await this.app.workspace.getLeaf(false).openFile(note, { active: true, state: { mode: "source" } });
    return note;
  }
}

// ---------- Upcoming events: calendars read from ICS links (iCloud public calendars) ----------
// Obsidian has no access to Apple's Calendar database (EventKit) on any platform, so each calendar
// is read from its published link (iCloud: Calendar → share → Public Calendar). requestUrl is used
// because it works on desktop and iOS and is not blocked by CORS. Feeds are fetched every 15
// minutes and the next CAL_HORIZON_DAYS of events are cached per device in local storage, so the
// list shows right away (and offline). The links themselves live in data.json, so every synced
// device gets them. See docs/sidebar.md.

const CAL_CACHE = "nk-sidebar-calendar"; // per-device local storage, not data.json
const CAL_DEFAULT = 5;
const CAL_MAX = 30;
const CAL_REFRESH_MS = 15 * 60 * 1000;
const CAL_HORIZON_DAYS = 60;
const CAL_ALL_DAYS = 30; // how far "View all" looks ahead
const CAL_DAY = 86400000;
// used when a feed has no color of its own (Apple Calendar's palette)
const CAL_COLORS = ["#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#1badf8", "#cc73e1", "#a2845e"];
const CAL_WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
// time zone names Outlook/Exchange put in invites, mapped to IANA names
const CAL_WIN_TZ = {
  "Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver", "US Mountain Standard Time": "America/Phoenix",
  "Pacific Standard Time": "America/Los_Angeles", "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu", "Atlantic Standard Time": "America/Halifax",
  "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin", "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest", "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev",
  "India Standard Time": "Asia/Kolkata", "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo", "Korea Standard Time": "Asia/Seoul",
  "AUS Eastern Standard Time": "Australia/Sydney", "UTC": "UTC", "Coordinated Universal Time": "UTC",
};

const calFormatters = new Map();
function calFormatter(tz) {
  if (calFormatters.has(tz)) return calFormatters.get(tz);
  let f = null;
  try {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  } catch (e) {}
  calFormatters.set(tz, f);
  return f;
}

// a TZID as written in the feed → an IANA name Intl knows, or null (then the time is read as local)
function calZone(tzid) {
  if (!tzid) return null;
  const name = String(tzid).replace(/^"|"$/g, "").trim();
  if (calFormatter(name)) return name;
  if (CAL_WIN_TZ[name] && calFormatter(CAL_WIN_TZ[name])) return CAL_WIN_TZ[name];
  const m = name.match(/([A-Za-z_]+\/[A-Za-z_+\-]+(?:\/[A-Za-z_+\-]+)?)$/); // "/mozilla.org/…/America/New_York"
  if (m && calFormatter(m[1])) return m[1];
  return null;
}

// how far `tz` is ahead of UTC at instant t, in ms
function calOffset(t, tz) {
  const f = calFormatter(tz);
  if (!f) return 0;
  const p = {};
  for (const x of f.formatToParts(new Date(t))) p[x.type] = x.value;
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(t / 1000) * 1000;
}

// A "civil" time is a wall-clock time stored as if it were UTC (Date.UTC of its fields), so date
// arithmetic for recurrences never trips over daylight saving. zone: "utc", an IANA name, or null
// (floating: the device's own time zone). This turns it into a real instant.
function calInstant(civil, zone) {
  if (zone === "utc") return civil;
  if (!zone) {
    const d = new Date(civil);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
  }
  let t = civil - calOffset(civil, zone);
  const o2 = calOffset(t, zone);
  if (civil - o2 !== t) t = civil - o2;
  return t;
}

// the reverse: a real instant → its wall-clock time in zone, as a civil time
function calCivil(t, zone) {
  if (zone === "utc") return t;
  if (!zone) return t - new Date(t).getTimezoneOffset() * 60000;
  return t + calOffset(t, zone);
}

function calUnescape(s) {
  return String(s || "").replace(/\\([nN,;\\])/g, (m, c) => (c === "n" || c === "N" ? "\n" : c));
}

// one property line → { name, params, value }
function calLine(line) {
  let i = 0;
  let q = false;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') q = !q;
    else if (ch === ":" && !q) break;
  }
  const head = line.slice(0, i);
  const value = line.slice(i + 1);
  const parts = head.match(/(?:[^;"]|"[^"]*")+/g) || [head];
  const params = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: (parts[0] || "").toUpperCase(), params, value };
}

// "20261130T093000Z" / "20261130T093000" (+TZID) / "20261130" → { civil, zone, allDay }
function calDate(value, params, defZone) {
  const m = String(value || "").trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const civil = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  if (!m[4] || (params && params.VALUE === "DATE")) return { civil: Date.UTC(+m[1], +m[2] - 1, +m[3]), zone: null, allDay: true };
  if (m[7]) return { civil, zone: "utc", allDay: false };
  const zone = params && params.TZID ? calZone(params.TZID) : defZone;
  return { civil, zone: zone || null, allDay: false };
}

// "P1D", "PT1H30M", "-PT15M", "P2W" → ms
function calDuration(v) {
  const m = String(v || "").match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const ms = ((+(m[2] || 0) * 7 + +(m[3] || 0)) * 24 * 3600 + +(m[4] || 0) * 3600 + +(m[5] || 0) * 60 + +(m[6] || 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}

function calRule(v) {
  const r = {};
  for (const part of String(v || "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) r[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
  }
  if (!r.FREQ) return null;
  const nums = (s) => (s ? s.split(",").map(Number).filter((n) => Number.isFinite(n) && n !== 0) : null);
  return {
    freq: r.FREQ.toUpperCase(),
    interval: Math.max(1, parseInt(r.INTERVAL, 10) || 1),
    count: r.COUNT ? parseInt(r.COUNT, 10) : null,
    until: r.UNTIL || null,
    byday: r.BYDAY ? r.BYDAY.split(",").map((s) => {
      const mm = s.trim().toUpperCase().match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
      return mm ? { n: mm[1] ? parseInt(mm[1], 10) : 0, wd: CAL_WD[mm[2]] } : null;
    }).filter(Boolean) : null,
    bymonthday: nums(r.BYMONTHDAY),
    bymonth: nums(r.BYMONTH),
    bysetpos: nums(r.BYSETPOS),
    wkst: CAL_WD[(r.WKST || "MO").toUpperCase()] ?? 1,
  };
}

// Parse an .ics file → { name, color, events: [...] }. Only what the sidebar needs is kept.
function parseIcs(text) {
  const lines = String(text || "").replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const cal = { name: "", color: "", zone: null, events: [] };
  const stack = [];
  let ev = null;
  for (const raw of lines) {
    if (!raw) continue;
    const l = calLine(raw);
    if (l.name === "BEGIN") {
      stack.push(l.value.toUpperCase());
      if (l.value.toUpperCase() === "VEVENT") ev = { props: [] };
      continue;
    }
    if (l.name === "END") {
      const what = stack.pop();
      if (what === "VEVENT" && ev) { cal.events.push(ev); ev = null; }
      continue;
    }
    const where = stack[stack.length - 1];
    if (where === "VCALENDAR") {
      if (l.name === "X-WR-CALNAME") cal.name = calUnescape(l.value).trim();
      else if (l.name === "X-APPLE-CALENDAR-COLOR" || l.name === "COLOR") cal.color = cal.color || l.value.trim();
      else if (l.name === "X-WR-TIMEZONE") cal.zone = calZone(l.value);
    } else if (where === "VEVENT" && ev) ev.props.push(l);
  }
  cal.color = calColor(cal.color);
  cal.events = cal.events.map((e) => calEvent(e.props, cal.zone)).filter(Boolean);
  return cal;
}

// "#FF2968FF" → "#ff2968"; anything else that isn't a hex color → ""
function calColor(c) {
  const m = String(c || "").trim().match(/^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i);
  return m ? "#" + m[1].toLowerCase() : "";
}

function calEvent(props, defZone) {
  const one = (n) => props.find((p) => p.name === n);
  const st = one("DTSTART");
  if (!st) return null;
  const start = calDate(st.value, st.params, defZone);
  if (!start) return null;
  const status = (one("STATUS") || {}).value || "";
  const e = {
    uid: ((one("UID") || {}).value || "").trim(),
    title: calUnescape((one("SUMMARY") || {}).value).trim(),
    location: calUnescape((one("LOCATION") || {}).value).trim(),
    notes: calUnescape((one("DESCRIPTION") || {}).value).trim(),
    link: ((one("URL") || {}).value || "").trim(),
    cancelled: /CANCELLED/i.test(status),
    start,
    rrule: null,
    exdates: new Set(),
    rdates: [],
    rid: null,
  };
  const en = one("DTEND");
  const du = one("DURATION");
  const end = en ? calDate(en.value, en.params, defZone) : null;
  if (start.allDay) {
    e.days = end ? Math.max(1, Math.round((end.civil - start.civil) / CAL_DAY)) : du ? Math.max(1, Math.round(calDuration(du.value) / CAL_DAY)) : 1;
  } else {
    e.dur = end ? calInstant(end.civil, end.zone) - calInstant(start.civil, start.zone) : du ? calDuration(du.value) || 0 : 0;
    if (!(e.dur >= 0)) e.dur = 0;
  }
  const rr = one("RRULE");
  if (rr) e.rrule = calRule(rr.value);
  for (const p of props) {
    if (p.name !== "EXDATE" && p.name !== "RDATE") continue;
    for (const v of p.value.split(",")) {
      const d = calDate(v, p.params, defZone);
      if (!d) continue;
      if (p.name === "EXDATE") e.exdates.add(d.allDay ? d.civil : calInstant(d.civil, d.zone));
      else e.rdates.push(d.allDay ? d.civil : calCivil(calInstant(d.civil, d.zone), start.zone));
    }
  }
  const rid = one("RECURRENCE-ID");
  if (rid) {
    const d = calDate(rid.value, rid.params, defZone);
    if (d) e.rid = d.allDay ? d.civil : calInstant(d.civil, d.zone);
  }
  return e;
}

function calDaysIn(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }

// the days of month m (0-based) of year y that a MONTHLY/YEARLY rule picks
function calMonthDays(y, m, r, defDay) {
  const dim = calDaysIn(y, m);
  let days = null;
  if (r.bymonthday) days = r.bymonthday.map((n) => (n > 0 ? n : dim + 1 + n)).filter((n) => n >= 1 && n <= dim);
  if (r.byday) {
    const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
    const picked = [];
    for (const { n, wd } of r.byday) {
      const all = [];
      for (let d = 1 + ((wd - first + 7) % 7); d <= dim; d += 7) all.push(d);
      if (!n) picked.push(...all);
      else {
        const d = n > 0 ? all[n - 1] : all[all.length + n];
        if (d) picked.push(d);
      }
    }
    days = days ? days.filter((d) => picked.includes(d)) : picked;
  }
  if (!days) days = defDay <= dim ? [defDay] : [];
  return [...new Set(days)].sort((a, b) => a - b);
}

function calSetPos(list, pos) {
  if (!pos) return list;
  const out = [];
  for (const p of pos) {
    const v = p > 0 ? list[p - 1] : list[list.length + p];
    if (v !== undefined) out.push(v);
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

// Every start (as a civil time) of a recurring event, in order, until emit returns false.
function calRecur(r, dt, emit) {
  const d0 = new Date(dt);
  const y0 = d0.getUTCFullYear(), m0 = d0.getUTCMonth(), day0 = d0.getUTCDate(), wd0 = d0.getUTCDay();
  const tod = dt - Date.UTC(y0, m0, day0);
  const inMonth = (t) => !r.bymonth || r.bymonth.includes(new Date(t).getUTCMonth() + 1);
  const LIMIT = 20000; // periods; a daily event from 1970 is ~20k days
  const plainDays = r.byday ? r.byday.map((b) => b.wd) : null;
  for (let k = 0; k < LIMIT; k++) {
    let starts = [];
    if (r.freq === "DAILY") {
      const t = Date.UTC(y0, m0, day0 + k * r.interval);
      const dd = new Date(t);
      if (inMonth(t) && (!plainDays || plainDays.includes(dd.getUTCDay())) && (!r.bymonthday || r.bymonthday.some((n) => (n > 0 ? n : calDaysIn(dd.getUTCFullYear(), dd.getUTCMonth()) + 1 + n) === dd.getUTCDate()))) starts.push(t);
    } else if (r.freq === "WEEKLY") {
      const ws = Date.UTC(y0, m0, day0 - ((wd0 - r.wkst + 7) % 7) + k * r.interval * 7);
      const wds = plainDays || [wd0];
      for (const wd of wds) starts.push(ws + ((wd - r.wkst + 7) % 7) * CAL_DAY);
      starts = starts.filter(inMonth).sort((a, b) => a - b);
      starts = calSetPos(starts, r.bysetpos);
    } else if (r.freq === "MONTHLY") {
      const mi = m0 + k * r.interval;
      const y = y0 + Math.floor(mi / 12), m = ((mi % 12) + 12) % 12;
      if (!r.bymonth || r.bymonth.includes(m + 1)) {
        starts = calSetPos(calMonthDays(y, m, r, day0), r.bysetpos).map((d) => Date.UTC(y, m, d));
      }
    } else if (r.freq === "YEARLY") {
      const y = y0 + k * r.interval;
      const months = r.bymonth ? r.bymonth.map((n) => n - 1).sort((a, b) => a - b) : [m0];
      for (const m of months) for (const d of calMonthDays(y, m, r, day0)) starts.push(Date.UTC(y, m, d));
      starts = calSetPos(starts, r.bysetpos);
    } else {
      return; // HOURLY and finer: only the first occurrence is shown
    }
    for (const s of starts) if (emit(s + tod) === false) return;
  }
}

// The occurrences of one parsed event that overlap [from, to) (real instants), as
// { start, end, allDay } with all-day ones at local midnight.
function calOccurrences(e, from, to, overridden) {
  const out = [];
  const zone = e.start.zone;
  const add = (civil) => {
    let start, end;
    if (e.start.allDay) {
      if (e.exdates.has(civil) || (overridden && overridden.has(civil))) return;
      start = calInstant(civil, null);
      end = calInstant(civil + e.days * CAL_DAY, null);
    } else {
      start = calInstant(civil, zone);
      if (e.exdates.has(start) || (overridden && overridden.has(start))) return;
      end = start + e.dur;
    }
    if (start < to && (end > from || (end === start && start >= from))) out.push({ start, end, allDay: e.start.allDay });
  };
  const dt = e.start.civil;
  if (!e.rrule) {
    add(dt);
  } else {
    const r = e.rrule;
    let until = null;
    if (r.until) {
      const u = calDate(r.until, null, zone);
      if (u) until = u.allDay ? calInstant(u.civil + CAL_DAY - 1000, e.start.allDay ? null : zone) : calInstant(u.civil, u.zone);
    }
    let n = 0;
    const instOf = (c) => (e.start.allDay ? calInstant(c, null) : calInstant(c, zone));
    add(dt);
    n++;
    if (!(r.count && n >= r.count)) {
      calRecur(r, dt, (c) => {
        if (c <= dt) return true;
        const inst = instOf(c);
        if ((until !== null && inst > until) || inst >= to) return false;
        add(c);
        n++;
        return !(r.count && n >= r.count);
      });
    }
  }
  for (const rd of e.rdates) add(typeof rd === "number" ? rd : rd.civil);
  return out;
}

// all occurrences in a parsed calendar overlapping [from, to), with moved/edited single
// occurrences (RECURRENCE-ID) replacing the ones they override
function calExpand(cal, from, to) {
  const overrides = new Map(); // uid → Set of overridden starts
  for (const e of cal.events) {
    if (e.rid === null || !e.uid) continue;
    if (!overrides.has(e.uid)) overrides.set(e.uid, new Set());
    overrides.get(e.uid).add(e.rid);
  }
  const out = [];
  for (const e of cal.events) {
    if (e.cancelled) continue;
    const occ = calOccurrences(e, from, to, e.rid === null ? overrides.get(e.uid) : null);
    for (const o of occ) out.push({ title: e.title || "Untitled", start: o.start, end: o.end, allDay: o.allDay, location: e.location, notes: e.notes, link: e.link });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

// an expanded event, in the short form kept in the local cache
function calCompact(e) {
  const o = { t: e.title, s: e.start, e: e.end };
  if (e.allDay) o.a = 1;
  if (e.location) o.l = e.location.slice(0, 300);
  if (e.notes) o.n = e.notes.slice(0, 1500);
  if (e.link) o.u = e.link.slice(0, 500);
  return o;
}

function calHttpUrl(url) { return String(url || "").trim().replace(/^webcals?:\/\//i, "https://"); }
function calDayStart(t) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
function calTime(t) { return new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
function calDayLabel(day) {
  const today = calDayStart(Date.now());
  if (day === today) return "Today";
  if (day === calDayStart(today + CAL_DAY * 1.5)) return "Tomorrow";
  return new Date(day).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}
function calRange(ev) {
  const sameDay = calDayStart(ev.start) === calDayStart(ev.end - 1);
  const date = (t, long) => new Date(t).toLocaleDateString([], long ? { weekday: "long", month: "long", day: "numeric" } : { weekday: "short", month: "short", day: "numeric" });
  if (ev.allDay) return sameDay ? `${date(ev.start, true)} · All day` : `${date(ev.start)} – ${date(ev.end - 1)} · All day`;
  if (ev.end <= ev.start) return `${date(ev.start, true)} · ${calTime(ev.start)}`;
  if (sameDay) return `${date(ev.start, true)} · ${calTime(ev.start)} – ${calTime(ev.end)}`;
  return `${date(ev.start)} ${calTime(ev.start)} – ${date(ev.end)} ${calTime(ev.end)}`;
}

// ----- private iCloud calendars over CalDAV (Apple ID + app-specific password) -----
// No calendar has to be made public. The Apple ID (an email) is in data.json so every device knows
// the account; the app-specific password is never written to data.json: it goes in Obsidian's
// keychain on each device (app.secretStorage, Obsidian 1.11.4+), or this device's local storage on
// older versions, so it is not synced and has to be entered once per device.
const CAL_SECRET = "nk-icloud-app-password";
const CAL_ICLOUD = "https://caldav.icloud.com/";
const DAV = "DAV:";
const CALDAV_NS = "urn:ietf:params:xml:ns:caldav";
const APPLE_NS = "http://apple.com/ns/ical/";

function calBasic(user, pass) {
  const s = `${user}:${pass}`;
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return "Basic " + btoa(bin);
}

function calUtcStamp(t) { return new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); }

function davText(el, ns, name) {
  const x = el.getElementsByTagNameNS(ns, name)[0];
  return x ? (x.textContent || "").trim() : "";
}

// one PROPFIND/REPORT → the <response> elements with their href and the props of the 200 propstat
async function davRequest(method, url, auth, depth, body) {
  const res = await obsidian.requestUrl({
    url, method, body, throw: false,
    contentType: "application/xml; charset=utf-8",
    headers: { Authorization: auth, Depth: String(depth) },
  });
  if (res.status === 401 || res.status === 403) throw new Error("Apple did not accept the Apple ID and app-specific password. Check both, or make a new app-specific password.");
  if (res.status >= 400) throw new Error(`iCloud answered ${res.status} to ${method}.`);
  const doc = new DOMParser().parseFromString(res.text || "", "application/xml");
  const out = [];
  for (const r of Array.from(doc.getElementsByTagNameNS(DAV, "response"))) {
    const hrefEl = r.getElementsByTagNameNS(DAV, "href")[0];
    if (!hrefEl) continue;
    const ok = Array.from(r.getElementsByTagNameNS(DAV, "propstat")).filter((ps) => /\s200\s/.test(davText(ps, DAV, "status") + " ") || !davText(ps, DAV, "status"));
    const prop = ok.length ? ok[0].getElementsByTagNameNS(DAV, "prop")[0] : r;
    out.push({ href: new URL(hrefEl.textContent.trim(), url).toString(), prop: prop || r });
  }
  return out;
}

// the account's calendars that hold events: [{ url, name, color }]
async function icloudCalendars(appleId, password) {
  const auth = calBasic(appleId, password);
  const p1 = await davRequest("PROPFIND", CAL_ICLOUD, auth, 0,
    `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`);
  const pEl = p1.length && p1[0].prop.getElementsByTagNameNS(DAV, "current-user-principal")[0];
  const principalHref = pEl && davText(pEl, DAV, "href");
  if (!principalHref) throw new Error("iCloud did not return your account. Check the Apple ID.");
  const principal = new URL(principalHref, CAL_ICLOUD).toString();
  const p2 = await davRequest("PROPFIND", principal, auth, 0,
    `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`);
  const hEl = p2.length && p2[0].prop.getElementsByTagNameNS(CALDAV_NS, "calendar-home-set")[0];
  const homeHref = hEl && davText(hEl, DAV, "href");
  if (!homeHref) throw new Error("iCloud did not return your calendars.");
  const home = new URL(homeHref, principal).toString();
  const p3 = await davRequest("PROPFIND", home, auth, 1,
    `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:displayname/><d:resourcetype/><a:calendar-color/><a:calendar-order/><c:supported-calendar-component-set/></d:prop></d:propfind>`);
  const cals = [];
  for (const r of p3) {
    const rt = r.prop.getElementsByTagNameNS(DAV, "resourcetype")[0];
    if (!rt || !rt.getElementsByTagNameNS(CALDAV_NS, "calendar").length) continue;
    const comps = Array.from(r.prop.getElementsByTagNameNS(CALDAV_NS, "comp")).map((c) => (c.getAttribute("name") || "").toUpperCase());
    if (comps.length && !comps.includes("VEVENT")) continue; // Reminders lists
    cals.push({ url: r.href, name: davText(r.prop, DAV, "displayname") || "Calendar", color: calColor(davText(r.prop, APPLE_NS, "calendar-color")), order: Number(davText(r.prop, APPLE_NS, "calendar-order")) || 0 });
  }
  cals.sort((a, b) => a.order - b.order);
  return cals;
}

// the events of one CalDAV calendar overlapping [from, to), already expanded
async function caldavEvents(url, appleId, password, from, to) {
  const body = `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${calUtcStamp(from)}" end="${calUtcStamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  const rows = await davRequest("REPORT", url, calBasic(appleId, password), 1, body);
  const merged = { events: [] };
  for (const r of rows) {
    const data = davText(r.prop, CALDAV_NS, "calendar-data");
    if (data) merged.events.push(...parseIcs(data).events);
  }
  return calExpand(merged, from, to);
}

class CalendarFeeds {
  constructor(nav) {
    this.nav = nav;
    this.app = nav.app;
    this.plugin = nav.plugin;
    this.cache = null;
    this.busy = null;
  }

  load() {
    // once a minute: fetch feeds that are older than CAL_REFRESH_MS, and redraw the lists so
    // events that ended drop off and "Today" moves on at midnight
    this.plugin.registerInterval(window.setInterval(() => {
      if (this.count() <= 0 || !this.calendars().length) return;
      this.refresh(false);
      this.nav.eachView((v) => v.fillEvents && v.fillEvents());
    }, 60 * 1000));
  }

  count() {
    const n = Number(this.nav.conf().eventCount);
    return Number.isFinite(n) && n >= 0 ? Math.min(CAL_MAX, Math.floor(n)) : CAL_DEFAULT;
  }

  calendars() {
    const c = this.nav.conf();
    if (!Array.isArray(c.calendars)) c.calendars = [];
    return c.calendars.filter((x) => x && typeof x.url === "string" && x.url.trim());
  }

  loadCache() {
    if (this.cache) return this.cache;
    let v = null;
    try {
      const a = this.app;
      const raw = typeof a.loadLocalStorage === "function" ? a.loadLocalStorage(CAL_CACHE) : window.localStorage.getItem(CAL_CACHE + ":" + a.vault.getName());
      v = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch (e) {}
    this.cache = v && typeof v === "object" && !Array.isArray(v) ? v : {};
    return this.cache;
  }

  saveCache() {
    const keep = new Set(this.calendars().map((x) => calHttpUrl(x.url)));
    for (const k of Object.keys(this.cache || {})) if (!keep.has(k)) delete this.cache[k];
    try {
      const a = this.app;
      const raw = JSON.stringify(this.cache || {});
      if (typeof a.saveLocalStorage === "function") a.saveLocalStorage(CAL_CACHE, raw);
      else window.localStorage.setItem(CAL_CACHE + ":" + a.vault.getName(), raw);
    } catch (e) {}
  }

  entry(cal) { return this.loadCache()[calHttpUrl(cal.url)] || null; }

  // what a calendar is called and its color: your own choice in settings, else the feed's
  name(cal) { const e = this.entry(cal); return (cal.name || "").trim() || cal.appleName || (e && e.name) || "Calendar"; }
  color(cal) {
    const e = this.entry(cal);
    const i = Math.max(0, this.calendars().indexOf(cal));
    return calColor(cal.color) || calColor(cal.appleColor) || (e && e.color) || CAL_COLORS[i % CAL_COLORS.length];
  }

  // ----- iCloud account -----
  appleId() { const a = this.nav.conf().icloud; return (a && a.appleId) || ""; }

  password() {
    const a = this.app;
    try { if (a.secretStorage && typeof a.secretStorage.getSecret === "function") return a.secretStorage.getSecret(CAL_SECRET) || ""; } catch (e) {}
    try { return (typeof a.loadLocalStorage === "function" ? a.loadLocalStorage(CAL_SECRET) : "") || ""; } catch (e) { return ""; }
  }

  setPassword(v) {
    const a = this.app;
    v = String(v || "").replace(/\s+/g, "");
    try {
      if (a.secretStorage && typeof a.secretStorage.setSecret === "function") { a.secretStorage.setSecret(CAL_SECRET, v); return "keychain"; }
    } catch (e) {}
    try { a.saveLocalStorage(CAL_SECRET, v || null); } catch (e) {}
    return "local";
  }

  // an iCloud calendar on a device that has no password yet
  needsPassword() {
    return this.calendars().some((c) => c.kind === "icloud" && !c.off) && !!this.appleId() && !this.password();
  }

  // ask iCloud for the account's calendars and add or update them in the list (new ones are shown)
  async connect(appleId, password) {
    const found = await icloudCalendars(appleId, password);
    const c = this.nav.conf();
    if (!Array.isArray(c.calendars)) c.calendars = [];
    const seen = new Set();
    for (const f of found) {
      seen.add(f.url);
      let cal = c.calendars.find((x) => x.kind === "icloud" && x.url === f.url);
      if (!cal) { cal = { kind: "icloud", url: f.url }; c.calendars.push(cal); }
      cal.appleName = f.name;
      if (f.color) cal.appleColor = f.color;
    }
    c.calendars = c.calendars.filter((x) => x.kind !== "icloud" || seen.has(x.url));
    c.icloud = { appleId };
    await this.plugin.saveData(this.plugin.settings);
    return found.length;
  }

  stale(cal) {
    if (cal.kind === "icloud" && !this.password()) return false;
    const e = this.entry(cal);
    return !e || !e.fetched || Date.now() - e.fetched > CAL_REFRESH_MS || Date.now() + (CAL_HORIZON_DAYS - 7) * CAL_DAY > (e.to || 0);
  }

  // fetch the calendars that are due (all of them when force); one run at a time
  refresh(force) {
    if (this.busy) return this.busy;
    const due = this.calendars().filter((c) => force || this.stale(c));
    if (!due.length) return Promise.resolve();
    this.busy = (async () => {
      for (const cal of due) await this.fetchOne(cal);
      this.saveCache();
    })().finally(() => {
      this.busy = null;
      this.nav.eachView((v) => v.fillEvents && v.fillEvents());
    });
    return this.busy;
  }

  async fetchOne(cal) {
    const url = calHttpUrl(cal.url);
    const cache = this.loadCache();
    const old = cache[url];
    const now = Date.now();
    try {
      if (cal.kind === "icloud") {
        const pw = this.password();
        if (!pw || !this.appleId()) throw new Error("Enter your app-specific password on this device (Settings → Notion-style Kanban → iCloud).");
        const from = calDayStart(now) - CAL_DAY;
        const to = now + CAL_HORIZON_DAYS * CAL_DAY;
        const events = (await caldavEvents(url, this.appleId(), pw, from, to)).map(calCompact);
        cache[url] = { fetched: now, to, events };
        return;
      }
      const res = await obsidian.requestUrl({ url, method: "GET", throw: false, headers: { Accept: "text/calendar, */*" } });
      if (res.status >= 400) throw new Error(res.status === 404 ? "The link was not found (404). Is the calendar still shared as a public calendar?" : `The calendar server answered ${res.status}.`);
      const text = res.text || "";
      if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("That link did not return a calendar (.ics) file.");
      const parsed = parseIcs(text);
      const from = calDayStart(now) - CAL_DAY;
      const to = now + CAL_HORIZON_DAYS * CAL_DAY;
      const events = calExpand(parsed, from, to).map(calCompact);
      cache[url] = { fetched: now, to, name: parsed.name, color: parsed.color, events };
    } catch (e) {
      // keep the last good events; try again at the next refresh
      // (`to` is pushed out so the next try waits for the usual CAL_REFRESH_MS)
      cache[url] = Object.assign({ events: [] }, old || {}, { fetched: now, to: now + CAL_HORIZON_DAYS * CAL_DAY, error: (e && e.message) || String(e) });
    }
  }

  // the next `limit` events (or all within `days`), soonest first, that have not ended yet
  upcoming(limit, days) {
    const now = Date.now();
    const until = days ? calDayStart(now) + (days + 1) * CAL_DAY : Infinity;
    const out = [];
    for (const cal of this.calendars()) {
      if (cal.off) continue;
      const e = this.entry(cal);
      if (!e || !Array.isArray(e.events)) continue;
      const info = { name: this.name(cal), color: this.color(cal) };
      for (const x of e.events) {
        const end = x.e > x.s ? x.e : x.s + 1;
        if (end <= now || x.s >= until) continue;
        out.push({ title: x.t || "Untitled", start: x.s, end: x.e, allDay: !!x.a, location: x.l || "", notes: x.n || "", link: x.u || "", cal: info });
      }
    }
    out.sort((a, b) => a.start - b.start || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || a.title.localeCompare(b.title));
    if (!limit || out.length <= limit) return out;
    // the limit is a target: the last day shown is always shown in full
    const today = calDayStart(now);
    const dayOf = (ev) => Math.max(calDayStart(ev.start), today);
    const lastDay = dayOf(out[limit - 1]);
    let n = limit;
    while (n < out.length && dayOf(out[n]) === lastDay) n++;
    return out.slice(0, n);
  }

  // "none" (no calendars), "loading" (first fetch), "error" (nothing could be read), "ok"
  state() {
    const pw = !!this.password();
    const cals = this.calendars().filter((c) => !c.off && (c.kind !== "icloud" || pw));
    if (!cals.length) return this.needsPassword() ? "password" : "none";
    const entries = cals.map((c) => this.entry(c));
    if (entries.some((e) => e && !e.error)) return "ok";
    if (entries.every((e) => e && e.error)) return "error";
    return "loading";
  }

  firstError() {
    for (const c of this.calendars()) {
      const e = this.entry(c);
      if (e && e.error) return `${this.name(c)}: ${e.error}`;
    }
    return "";
  }

  // shared by the sidebar section and the "View all" window: day headers, then one row per event
  renderList(parent, events) {
    let lastDay = null;
    const today = calDayStart(Date.now());
    const now = Date.now();
    for (const ev of events) {
      const day = Math.max(calDayStart(ev.start), today);
      if (day !== lastDay) {
        parent.createDiv({ cls: "nk-sb-day" + (lastDay === null ? " is-first" : ""), text: calDayLabel(day) });
        lastDay = day;
      }
      const row = parent.createDiv({ cls: "nk-sb-row nk-sb-event", attr: { "aria-label": `${ev.title}\n${calRange(ev)}${ev.cal.name ? "\n" + ev.cal.name : ""}`, "data-tooltip-position": "right" } });
      const sq = row.createSpan({ cls: "nk-sb-icon" }).createSpan({ cls: "nk-sb-cal-square" });
      sq.style.backgroundColor = ev.cal.color;
      row.createSpan({ cls: "nk-sb-name", text: ev.title });
      const now_ = !ev.allDay && ev.start <= now;
      row.createSpan({ cls: "nk-sb-event-time" + (now_ ? " is-now" : ""), text: ev.allDay ? "All day" : now_ ? "Now" : calTime(ev.start) });
      row.onclick = () => new CalEventModal(this.app, ev).open();
    }
  }

  openSettings() {
    try {
      this.app.setting.open();
      this.app.setting.openTabById(this.plugin.manifest.id);
    } catch (e) {
      new obsidian.Notice("Open Settings → Notion-style Kanban → Upcoming events to add a calendar.");
    }
  }
}

class CalEventModal extends obsidian.Modal {
  constructor(app, ev) {
    super(app);
    this.ev = ev;
  }

  onOpen() {
    const ev = this.ev;
    const { contentEl } = this;
    this.modalEl.addClass("nk-cal-modal");
    contentEl.createEl("h3", { cls: "nk-cal-title", text: ev.title });
    const cal = contentEl.createDiv({ cls: "nk-cal-line nk-cal-calendar" });
    cal.createSpan({ cls: "nk-sb-cal-square" }).style.backgroundColor = ev.cal.color;
    cal.createSpan({ text: ev.cal.name });
    this.line("clock", calRange(ev));
    if (ev.location) this.line("map-pin", ev.location);
    if (ev.link) {
      const l = this.line("link", "");
      l.lastChild.createEl("a", { text: ev.link, href: ev.link });
    }
    if (ev.notes) contentEl.createDiv({ cls: "nk-cal-notes", text: ev.notes });
    const apple = obsidian.Platform.isMacOS || obsidian.Platform.isIosApp;
    const btns = contentEl.createDiv({ cls: "modal-button-container" });
    const open = btns.createEl("button", { text: apple ? "Open in Calendar" : "Open iCloud Calendar" });
    open.onclick = () => {
      // calshow: takes seconds since 2001-01-01 and opens Apple Calendar on that day
      const url = apple ? `calshow:${Math.floor((this.ev.start - Date.UTC(2001, 0, 1)) / 1000)}` : "https://www.icloud.com/calendar/";
      window.open(url);
      this.close();
    };
    btns.createEl("button", { cls: "mod-cta", text: "Close" }).onclick = () => this.close();
  }

  line(icon, text) {
    const el = this.contentEl.createDiv({ cls: "nk-cal-line" });
    setIconSafe(el.createSpan({ cls: "nk-cal-line-icon" }), [icon]);
    el.createSpan({ text });
    return el;
  }

  onClose() { this.contentEl.empty(); }
}

class CalAllModal extends obsidian.Modal {
  constructor(app, feeds) {
    super(app);
    this.feeds = feeds;
  }

  onOpen() {
    this.modalEl.addClass("nk-cal-all");
    this.titleEl.setText("Upcoming events");
    this.draw();
  }

  draw() {
    const { contentEl } = this;
    contentEl.empty();
    const events = this.feeds.upcoming(0, CAL_ALL_DAYS);
    const box = contentEl.createDiv({ cls: "nk-sb nk-cal-all-list" });
    if (events.length) this.feeds.renderList(box, events);
    else box.createDiv({ cls: "nk-sb-empty", text: `No events in the next ${CAL_ALL_DAYS} days` });
    const foot = contentEl.createDiv({ cls: "nk-cal-foot" });
    const times = this.feeds.calendars().map((c) => (this.feeds.entry(c) || {}).fetched).filter(Boolean);
    foot.createSpan({ text: times.length ? `Updated ${new Date(Math.min(...times)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "" });
    const err = this.feeds.firstError();
    if (err) foot.createSpan({ cls: "nk-cal-error", text: " · " + err });
    const btn = foot.createEl("button", { text: "Refresh" });
    btn.onclick = async () => {
      btn.disabled = true;
      btn.setText("Refreshing…");
      await this.feeds.refresh(true);
      this.draw();
    };
  }

  onClose() { this.contentEl.empty(); }
}

class SidebarView extends obsidian.ItemView {
  constructor(leaf, nav) {
    super(leaf);
    this.nav = nav;
    this.plugin = nav.plugin;
    this.rows = []; // { el, node }
    this.renderId = 0;
  }

  getViewType() { return SIDEBAR_VIEW; }
  getDisplayText() { return "Notion sidebar"; }
  getIcon() { return "panel-left"; }

  async onOpen() {
    this.contentEl.addClass("nk-sidebar");
    await this.render();
  }

  async onClose() { this.contentEl.empty(); }

  async render() {
    const id = ++this.renderId;
    const nav = this.nav;
    const c = nav.conf();
    const box = createDiv({ cls: "nk-sb" });
    this.rows = [];

    const top = box.createDiv({ cls: "nk-sb-top" });
    this.action(top, "search", "Search", () => this.app.commands.executeCommandById("switcher:open"));
    const rc = this.plugin.reminders;
    if (rc && rc.openInbox) {
      const inbox = this.action(top, "inbox", "Inbox", () => rc.openInbox());
      const n = rc.unreadCount ? rc.unreadCount() : 0;
      if (n) inbox.createSpan({ cls: "nk-sb-count", text: n > 99 ? "99+" : String(n) });
    }
    this.action(top, "square-pen", "New page", () => nav.newPage(nav.rootFolder()));

    const favs = c.favorites.map((p) => this.app.vault.getAbstractFileByPath(p)).filter((f) => f && nav.listable(f)).map((f) => nav.node(f));
    if (favs.length) await this.section(box, "favorites", "Favorites", favs, null);
    const root = nav.rootFolder();
    const rootNode = { key: c.root || "", kind: "folder", folder: root };
    await this.section(box, "private", root.isRoot() ? this.app.vault.getName() : "Private", await nav.children(rootNode), rootNode);
    if (nav.recentCount() > 0) await this.section(box, "recents", "Recents", nav.recentNodes(), null, { flat: true, empty: "No recent pages yet" });
    this.eventsList = null;
    if (nav.cal.count() > 0) {
      await this.section(box, "events", "Upcoming events", [], null, {
        fill: (list) => { this.eventsList = list; this.fillEvents(); },
        tool: { icon: "refresh-cw", label: "Refresh calendars", onClick: () => nav.cal.refresh(true) },
      });
    }

    if (id !== this.renderId) return; // a newer render started meanwhile
    const scroll = this.contentEl.scrollTop;
    this.contentEl.empty();
    this.contentEl.appendChild(box);
    this.contentEl.scrollTop = scroll;
    this.markActive();
  }

  // the Upcoming events list; redrawn on its own (every minute and after each fetch)
  fillEvents() {
    const list = this.eventsList;
    if (!list) return;
    const feeds = this.nav.cal;
    list.empty();
    const state = feeds.state();
    if (feeds.needsPassword()) {
      const r = list.createDiv({ cls: "nk-sb-row nk-sb-event-more" });
      setIconSafe(r.createSpan({ cls: "nk-sb-icon" }), ["key-round", "key", "lock"]);
      r.createSpan({ cls: "nk-sb-name", text: "Sign in to iCloud on this device" });
      r.onclick = () => feeds.openSettings();
      if (state === "password") return;
    }
    if (state === "none") {
      const r = list.createDiv({ cls: "nk-sb-row nk-sb-event-more" });
      setIconSafe(r.createSpan({ cls: "nk-sb-icon" }), ["calendar-plus", "calendar", "plus"]);
      r.createSpan({ cls: "nk-sb-name", text: "Connect a calendar" });
      r.onclick = () => feeds.openSettings();
      return;
    }
    feeds.refresh(false); // fetches only feeds that are due
    const events = feeds.upcoming(feeds.count());
    if (events.length) feeds.renderList(list, events);
    else {
      const text = state === "loading" ? "Loading…" : state === "error" ? "Couldn't load your calendar" : "No upcoming events";
      const e = list.createDiv({ cls: "nk-sb-empty nk-sb-event-empty", text });
      if (state === "error") e.setAttr("aria-label", feeds.firstError());
    }
    const more = list.createDiv({ cls: "nk-sb-row nk-sb-event-more" });
    setIconSafe(more.createSpan({ cls: "nk-sb-icon" }), ["ellipsis", "more-horizontal"]);
    more.createSpan({ cls: "nk-sb-name", text: "View all" });
    more.onclick = () => new CalAllModal(this.app, feeds).open();
  }

  action(parent, icon, label, onClick) {
    const el = parent.createDiv({ cls: "nk-sb-action" });
    setIconSafe(el.createSpan({ cls: "nk-sb-action-icon" }), [icon, "plus"]);
    el.createSpan({ text: label });
    el.onclick = onClick;
    return el;
  }

  async section(box, id, label, nodes, parentNode, opts) {
    opts = opts || {};
    const nav = this.nav;
    const c = nav.conf();
    const sec = box.createDiv({ cls: "nk-sb-section" });
    const head = sec.createDiv({ cls: "nk-sb-section-head" });
    head.createSpan({ cls: "nk-sb-section-label", text: label });
    const closed = c.closedSections.includes(id);
    if (opts.tool) {
      const tool = head.createSpan({ cls: "nk-sb-section-add", attr: { "aria-label": opts.tool.label } });
      setIconSafe(tool, [opts.tool.icon]);
      tool.onclick = (ev) => { ev.stopPropagation(); opts.tool.onClick(); };
    }
    if (parentNode) {
      const add = head.createSpan({ cls: "nk-sb-section-add", attr: { "aria-label": "New page" } });
      setIconSafe(add, ["plus"]);
      add.onclick = (ev) => { ev.stopPropagation(); nav.newPage(parentNode.folder); };
    }
    head.onclick = () => {
      c.closedSections = c.closedSections.filter((s) => s !== id);
      if (!closed) c.closedSections.push(id);
      nav.saveSoon();
      this.render();
    };
    if (closed) { sec.addClass("is-closed"); return; }
    const list = sec.createDiv({ cls: "nk-sb-list" });
    if (opts.fill) return opts.fill(list);
    // favorites are their own list: they keep the order they were added in
    // Recents rows are flat: no chevron, no dragging (their order is the order you opened them in)
    for (const n of nodes) await this.row(list, n, 0, parentNode ? parentNode.key : null, opts.flat ? null : nodes, id, opts.flat);
    if (!nodes.length) list.createDiv({ cls: "nk-sb-empty", text: opts.empty || "No pages inside" });
  }

  async row(list, n, depth, parentKey, siblings, sectionId, flat) {
    const nav = this.nav;
    const el = list.createDiv({ cls: `nk-sb-row nk-sb-${n.kind}` });
    el.style.setProperty("--nk-depth", String(depth));
    const exKey = `${sectionId}|${n.key}`;
    const canExpand = !flat && nav.expandable(n);
    // on desktop the chevron takes the icon's place on hover, like Notion, so there is no chevron column
    if (canExpand) el.addClass("is-expandable");
    const open = canExpand && nav.isExpanded(exKey);
    const chev = el.createSpan({ cls: "nk-sb-chevron" + (canExpand ? "" : " is-leaf") });
    if (canExpand) setIconSafe(chev, [open ? "chevron-down" : "chevron-right"]);
    const icon = el.createSpan({ cls: "nk-sb-icon" });
    nav.drawIcon(icon, n);
    el.createSpan({ cls: "nk-sb-name", text: nav.title(n) || "Untitled" });
    const tools = el.createSpan({ cls: "nk-sb-tools" });
    const more = tools.createSpan({ cls: "nk-sb-tool", attr: { "aria-label": "More" } });
    setIconSafe(more, ["ellipsis", "more-horizontal"]);
    if (n.kind !== "view") {
      const add = tools.createSpan({ cls: "nk-sb-tool", attr: { "aria-label": n.kind === "db" ? "New entry" : "Add a page inside" } });
      setIconSafe(add, ["plus"]);
      add.onclick = (ev) => { ev.stopPropagation(); nav.addInside(n, add); };
    }

    const toggle = () => { nav.setExpanded(exKey, !open); this.render(); };
    chev.onclick = (ev) => { ev.stopPropagation(); if (canExpand) toggle(); };
    el.onclick = (ev) => {
      if (n.kind === "folder") return canExpand && toggle();
      nav.open(n, ev.ctrlKey || ev.metaKey || ev.button === 1);
    };
    el.onauxclick = (ev) => { if (ev.button === 1 && n.kind !== "folder") nav.open(n, true); };
    const menu = (ev) => { ev.preventDefault(); ev.stopPropagation(); this.showMenu(n, ev, parentKey, siblings, icon); };
    el.oncontextmenu = menu;
    more.onclick = menu;

    // drag a row up or down among its siblings (favorites keep their own order)
    if (siblings && n.kind !== "view") {
      el.draggable = true;
      el.addEventListener("dragstart", (ev) => {
        this.dragging = { key: n.key, parentKey, sectionId };
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", n.key);
      });
      el.addEventListener("dragend", () => { this.dragging = null; this.clearDrop(); });
      el.addEventListener("dragover", (ev) => {
        const d = this.dragging;
        if (!d || d.parentKey !== parentKey || d.sectionId !== sectionId || d.key === n.key) return;
        ev.preventDefault();
        const r = el.getBoundingClientRect();
        this.clearDrop();
        el.addClass(ev.clientY < r.top + r.height / 2 ? "nk-sb-drop-above" : "nk-sb-drop-below");
      });
      el.addEventListener("dragleave", () => el.removeClass("nk-sb-drop-above", "nk-sb-drop-below"));
      el.addEventListener("drop", (ev) => {
        const d = this.dragging;
        if (!d || d.parentKey !== parentKey || d.sectionId !== sectionId) return;
        ev.preventDefault();
        const below = el.hasClass("nk-sb-drop-below");
        this.clearDrop();
        const rest = siblings.filter((s) => s.key !== d.key);
        const at = rest.findIndex((s) => s.key === n.key) + (below ? 1 : 0);
        this.reorder(sectionId, parentKey, siblings, d.key, at);
      });
    }
    this.rows.push({ el, node: n, exKey });

    if (open) {
      const kids = await nav.children(n);
      if (!kids.length) {
        const e = list.createDiv({ cls: "nk-sb-empty", text: n.kind === "db" ? "No views" : "No pages inside" });
        e.style.setProperty("--nk-depth", String(depth + 1));
      }
      for (const k of kids) await this.row(list, k, depth + 1, n.key, k.kind === "view" ? null : kids, sectionId);
    }
  }

  clearDrop() {
    this.contentEl.querySelectorAll(".nk-sb-drop-above, .nk-sb-drop-below").forEach((e) => e.removeClass("nk-sb-drop-above", "nk-sb-drop-below"));
  }

  async reorder(sectionId, parentKey, siblings, key, at) {
    if (sectionId === "favorites" && parentKey === null) {
      const c = this.nav.conf();
      const keys = c.favorites.filter((k) => k !== key);
      keys.splice(at, 0, key);
      c.favorites = keys;
      await this.plugin.saveData(this.plugin.settings);
      return this.nav.refreshViews();
    }
    await this.nav.move(parentKey, siblings, key, at);
  }

  showMenu(n, ev, parentKey, siblings, iconEl) {
    const nav = this.nav;
    const menu = new obsidian.Menu();
    if (n.kind !== "folder") menu.addItem((i) => i.setTitle("Open in new tab").setIcon("file-plus").onClick(() => nav.open(n, true)));
    menu.addItem((i) => i.setTitle("Change icon").setIcon("smile-plus").onClick(() => nav.pickIcon(n, iconEl)));
    if (n.kind !== "view") {
      menu.addItem((i) => i.setTitle(n.kind === "db" ? "New entry" : "Add a page inside").setIcon("plus").onClick(() => nav.addInside(n, iconEl)));
    }
    // phones can't drag rows: move them from the menu instead
    if (siblings && n.kind !== "view" && siblings.length > 1) {
      const idx = siblings.findIndex((s) => s.key === n.key);
      const fav = parentKey === null;
      const go = (to) => this.reorder(fav ? "favorites" : "", parentKey, siblings, n.key, to);
      if (idx > 0) menu.addItem((i) => i.setTitle("Move up").setIcon("arrow-up").onClick(() => go(idx - 1)));
      if (idx < siblings.length - 1) menu.addItem((i) => i.setTitle("Move down").setIcon("arrow-down").onClick(() => go(idx + 1)));
    }
    // Obsidian's own file menu (rename, move, delete, …) for the note, base or folder behind the row;
    // it also carries "Add to Favorites" (see load)
    const target = n.kind === "view" ? null : n.kind === "page" || n.kind === "db" ? n.file : n.folder;
    if (target) {
      menu.addSeparator();
      this.app.workspace.trigger("file-menu", menu, target, "nk-sidebar", this.leaf);
    }
    if (ev instanceof MouseEvent) menu.showAtMouseEvent(ev);
    else menu.showAtPosition({ x: 40, y: 120 });
  }

  markActive() {
    const f = this.app.workspace.getActiveFile();
    let viewName = null;
    const leaf = this.app.workspace.getMostRecentLeaf ? this.app.workspace.getMostRecentLeaf() : null;
    try { if (leaf && leaf.view && leaf.view.getViewType() === "bases") viewName = (leaf.getViewState().state || {}).viewName || null; } catch (e) {}
    for (const { el, node, exKey } of this.rows) {
      let on = false;
      if (f && node.file && node.file.path === f.path) {
        // an open database lights up its view when the views are showing, else the database itself
        on = node.kind === "view" ? viewName === node.view.name : !(node.kind === "db" && viewName && this.nav.isExpanded(exKey));
      }
      el.toggleClass("is-active", on);
    }
  }
}

// ----- remembered folds -----
// Obsidian keeps collapsed headings and lines in localStorage: per device, by line number, and it
// drops every fold of a note as soon as the note's line count differs from when they were saved
// (a property added by a board, an edit synced from another device, ...). FoldSync keeps them in
// data.json `folds` instead, so Sync carries them to every device, anchored to the folded line's
// text so they follow the line when it moves. A note made from a template starts with the
// template's folds. See docs/folds.md.
//
// data.json folds: { "<path>": { t: savedAt, n: lineCount, c?: 1 (copied from a template),
//   f: [ { p: 1 } (properties collapsed) | { l: line, b: line in body, x: line text } ] } }
// An entry with no f is a "nothing folded" marker so an older fold elsewhere doesn't come back.

const FOLD_FORGET_DAYS = 60;

function foldNorm(s) {
  return String(s || "").replace(/\r$/, "").trim();
}

function foldLineCount(text) {
  return String(text).split("\n").length;
}

// first line after the properties block (0 when there is none)
function foldBodyStart(text) {
  const m = /^﻿?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return 0;
  const n = (m[0].match(/\n/g) || []).length;
  return /\n$/.test(m[0]) ? n : n + 1;
}

function mergeFolds(a, b) {
  const out = Object.assign({}, a || {});
  for (const [k, v] of Object.entries(b || {})) if (!out[k] || (v && v.t > out[k].t)) out[k] = v;
  return out;
}

class FoldSync {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.ctx = null; // { path, text } while a markdown view loads a note
    this.saveSoon = obsidian.debounce(() => this.plugin.saveData(this.plugin.settings), 1500, true);
  }

  get store() {
    const s = this.plugin.settings;
    if (!s.folds || typeof s.folds !== "object" || Array.isArray(s.folds)) s.folds = {};
    return s.folds;
  }

  load() {
    const fm = this.app.foldManager;
    if (!fm || typeof fm.loadPath !== "function" || typeof fm.savePath !== "function") return;
    const self = this;
    const origLoad = (this.origLoad = fm.loadPath);
    const origSave = fm.savePath;
    const loadPath = function (path) {
      const local = origLoad.call(this, path);
      try { return self.loadFor(path, local); } catch (e) { console.warn("Notion-style Kanban: folds", e); return local; }
    };
    const savePath = function (path, info) {
      let before = null;
      try { before = origLoad.call(this, path); } catch (e) {}
      const r = origSave.call(this, path, info);
      try { self.saveFor(path, info, before); } catch (e) { console.warn("Notion-style Kanban: folds", e); }
      return r;
    };
    fm.loadPath = loadPath;
    fm.savePath = savePath;
    this.plugin.register(() => {
      if (fm.loadPath === loadPath) fm.loadPath = origLoad;
      if (fm.savePath === savePath) fm.savePath = origSave;
    });

    // Obsidian asks for a note's folds while a view loads it; remember that text so the folds
    // can be matched to it (the view hasn't finished loading, so it can't be asked yet)
    const proto = obsidian.MarkdownView && obsidian.MarkdownView.prototype;
    if (proto && typeof proto.setViewData === "function") {
      const orig = proto.setViewData;
      const patched = function (data, clear) {
        const prev = self.ctx;
        if (clear && this.file) self.ctx = this.subpath ? { path: this.file.path, skip: true } : { path: this.file.path, text: data };
        try { return orig.apply(this, arguments); } finally { self.ctx = prev; }
      };
      proto.setViewData = patched;
      this.plugin.register(() => { if (proto.setViewData === patched) proto.setViewData = orig; });
    }

    const p = this.plugin;
    p.registerEvent(this.app.vault.on("rename", (f, old) => {
      const s = this.store;
      if (!s[old]) return;
      s[f.path] = Object.assign({}, s[old], { t: Date.now() });
      delete s[old];
      this.saveSoon();
    }));
    p.registerEvent(this.app.vault.on("delete", (f) => {
      if (!this.store[f.path]) return;
      delete this.store[f.path];
      this.saveSoon();
    }));
    this.app.workspace.onLayoutReady(() => this.prune());
  }

  // "nothing folded" markers and notes that are gone, once they're old enough to have synced everywhere
  prune() {
    const s = this.store;
    const cutoff = Date.now() - FOLD_FORGET_DAYS * 864e5;
    let n = 0;
    for (const [k, v] of Object.entries(s)) {
      const old = !v || !(v.t > cutoff);
      if (old && (!v || !v.f || !v.f.length || !this.app.vault.getAbstractFileByPath(k))) { delete s[k]; n++; }
    }
    if (n) this.saveSoon();
  }

  isNote(path) {
    return typeof path === "string" && /\.md$/i.test(path);
  }

  // the note's current text, from the view loading it or an open tab
  textFor(path) {
    if (this.ctx && this.ctx.path === path) return this.ctx.skip ? undefined : this.ctx.text;
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const v = leaf.view;
      if (!v || !v.file || v.file.path !== path) continue;
      try {
        const t = v.getViewData();
        if (typeof t === "string") return t;
      } catch (e) {}
      if (typeof v.data === "string") return v.data;
    }
    return null;
  }

  entryFrom(info, text) {
    const lines = String(text).split("\n");
    const bs = foldBodyStart(text);
    const f = [];
    for (const fold of info.folds || []) {
      if (fold.from === 0 && bs > 0) f.push({ p: 1 });
      else if (fold.from >= 0 && fold.from < lines.length) f.push({ l: fold.from, b: fold.from - bs, x: foldNorm(lines[fold.from]) });
    }
    return { t: Date.now(), n: lines.length, f };
  }

  infoFrom(e, text) {
    if (text === null) {
      // no text to check against: use the saved lines (Obsidian skips them if the note changed)
      if (e.c) return null;
      return { folds: e.f.map((x) => (x.p ? { from: 0, to: 0 } : { from: x.l, to: x.l })), lines: e.n };
    }
    const lines = String(text).split("\n");
    const norm = lines.map(foldNorm);
    const bs = foldBodyStart(text);
    const used = new Set();
    const out = [];
    for (const x of e.f) {
      if (x.p) {
        if (bs > 0 && !used.has(0)) { used.add(0); out.push(0); }
        continue;
      }
      const at = bs + x.b;
      let hit = -1;
      if (at >= bs && at < lines.length && norm[at] === x.x && !used.has(at)) hit = at;
      else if (x.x) {
        // the line moved: take the nearest line with the same text
        let best = Infinity;
        for (let i = bs; i < lines.length; i++) {
          if (norm[i] !== x.x || used.has(i)) continue;
          const d = Math.abs(i - at);
          if (d < best) { best = d; hit = i; }
        }
      }
      // copied from a template: a heading with {{date}} in it reads differently in the new note
      if (hit < 0 && e.c && at >= bs && at < lines.length && norm[at] && !used.has(at)) hit = at;
      if (hit >= 0) { used.add(hit); out.push(hit); }
    }
    if (!out.length) return null;
    out.sort((a, b) => a - b);
    return { folds: out.map((l) => ({ from: l, to: l })), lines: lines.length };
  }

  loadFor(path, local) {
    if (!this.isNote(path)) return local;
    const text = this.textFor(path);
    if (text === undefined) return local;
    const e = this.store[path];
    if (!e) {
      // first visit since 0.35.0: keep this device's folds, and share them if they still fit
      if (local && local.folds && local.folds.length && typeof text === "string" && local.lines === foldLineCount(text)) {
        this.store[path] = this.entryFrom(local, text);
        this.saveSoon();
      }
      return local;
    }
    if (!e.f || !e.f.length) return null;
    return this.infoFrom(e, text);
  }

  saveFor(path, info, before) {
    if (!this.isNote(path)) return;
    const s = this.store;
    const old = s[path];
    if (!info || !info.folds || !info.folds.length) {
      // only worth a marker if something was folded before (here or on another device)
      const had = (old && old.f && old.f.length) || (!old && before && before.folds && before.folds.length);
      if (!had) return;
      s[path] = { t: Date.now(), f: [] };
      this.saveSoon();
      return;
    }
    const put = (text) => {
      if (foldLineCount(text) !== info.lines) return false;
      const e = this.entryFrom(info, text);
      const cur = s[path];
      if (cur && cur.n === e.n && !cur.c && JSON.stringify(cur.f) === JSON.stringify(e.f)) return true;
      s[path] = e;
      this.saveSoon();
      return true;
    };
    const text = this.textFor(path);
    if (typeof text === "string" && put(text)) return;
    // not open in a tab (a hover preview, an embed): match against the file
    const file = this.app.vault.getFileByPath(path);
    if (!file) return;
    const stamp = Date.now();
    this.app.vault.cachedRead(file).then((t) => {
      const cur = s[path];
      if (cur && cur.t > stamp) return;
      put(t);
    }).catch(() => {});
  }

  // a new note made from a template starts with the template's folds
  async copyFromTemplate(tplPath, notePath) {
    try {
      if (!this.isNote(tplPath) || !notePath) return;
      let e = this.store[tplPath];
      if (!e && this.origLoad) {
        const local = this.origLoad.call(this.app.foldManager, tplPath);
        const file = this.app.vault.getFileByPath(tplPath);
        if (local && local.folds && local.folds.length && file) {
          const text = await this.app.vault.read(file);
          if (local.lines === foldLineCount(text)) e = this.entryFrom(local, text);
        }
      }
      if (!e || !e.f || !e.f.length) return;
      this.store[notePath] = { t: Date.now(), n: 0, c: 1, f: e.f.map((x) => (x.p ? { p: 1 } : { l: -1, b: x.b, x: x.x })) };
      this.saveSoon();
    } catch (err) {
      console.warn("Notion-style Kanban: template folds", err);
    }
  }

  // a copy of a note (same text) gets the same folds
  copyExact(fromPath, toPath) {
    const e = this.store[fromPath];
    if (!e || !e.f || !e.f.length) return;
    this.store[toPath] = Object.assign({}, e, { t: Date.now() });
    this.saveSoon();
  }
}

class NotionStyleKanbanPlugin extends obsidian.Plugin {
  // ----- display titles -----

  async setDisplayTitle(file, raw) {
    const title = String(raw === undefined || raw === null ? "" : raw).replace(/\s+/g, " ").trim();
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    const had = Object.prototype.hasOwnProperty.call(fm, TITLE_KEY);
    const oldLabels = [file.basename, titleOf(fm)].filter(Boolean);
    if (!(had && titleOf(fm) === title)) {
      await this.app.fileManager.processFrontMatter(file, (f) => { f[TITLE_KEY] = title; });
    }
    // keep the file name close to the title, numbered only when another note already has it.
    // Rename first and relabel after: relabeling first rewrote the parent's link just before
    // Obsidian's own link update ran on a stale copy of it, which left the parent pointing at the
    // old file name (and the two-way sync then dropped the sub-task's Parent task too).
    if (title && !fileFitsTitle(file.basename, title)) {
      const folder = file.parent ? file.parent.path : "";
      const oldPath = file.path;
      const sources = this.linkSourcesOf(oldPath);
      let renamed = false;
      try {
        await this.app.fileManager.renameFile(file, uniqueNotePath(this.app, folder, safeFileName(title)));
        renamed = file.path !== oldPath;
      } catch (e) {
        console.warn("Notion-style Kanban: rename failed", e);
      }
      if (renamed) await this.settleRenamedLinks(file, oldPath, sources);
    }
    await this.retitleLinks([{ file, title: title || file.basename, oldLabels }]);
  }

  // notes whose links lead to this path
  linkSourcesOf(path) {
    const resolved = this.app.metadataCache.resolvedLinks || {};
    return Object.keys(resolved).filter((src) => src !== path && resolved[src] && resolved[src][path]);
  }

  // After a rename, wait for Obsidian to update the links in the notes that pointed at the old
  // name. Any link it missed is pointed at the new name here, so a parent never loses a sub-task.
  async settleRenamedLinks(file, oldPath, sources) {
    const mc = this.app.metadataCache;
    const live = () => sources.filter((src) => src !== file.path && this.app.vault.getFileByPath(src));
    const pending = () => live().filter((src) => !((mc.resolvedLinks || {})[src] || {})[file.path]);
    const wait = async (ms) => {
      const until = Date.now() + ms;
      while (pending().length && Date.now() < until) await new Promise((r) => window.setTimeout(r, 100));
    };
    await wait(3000);
    const left = pending();
    if (!left.length) return;
    const oldFull = oldPath.replace(/\.md$/, "");
    const oldBase = oldFull.split("/").pop();
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\[\\[(${esc(oldFull)}|${esc(oldBase)})(?:\\.md)?(?=[|#\\]])`, "g");
    const newFull = file.path.replace(/\.md$/, "");
    for (const src of left) {
      const f = this.app.vault.getFileByPath(src);
      if (!f) continue;
      await this.app.vault.process(f, (data) => data.replace(re, (m, lp) => `[[${lp === oldFull ? newFull : file.basename}`));
    }
    await wait(2000);
  }

  // Links whose label is the file name (or another old label) get the new title as their label.
  // targets: [{ file, title, oldLabels? }]. Returns { links, sources } when dryRun.
  async retitleLinks(targets, dryRun) {
    const byPath = new Map(targets.map((t) => [t.file.path, t]));
    const edits = new Map(); // source path -> [[original, replacement]]
    let links = 0;
    const resolved = this.app.metadataCache.resolvedLinks || {};
    for (const src of Object.keys(resolved)) {
      const dests = resolved[src];
      if (!Object.keys(dests).some((d) => byPath.has(d))) continue;
      const cache = this.app.metadataCache.getCache(src);
      if (!cache) continue;
      for (const l of [...(cache.frontmatterLinks || []), ...(cache.links || [])]) {
        const dest = this.app.metadataCache.getFirstLinkpathDest(obsidian.getLinkpath(l.link), src);
        const t = dest && byPath.get(dest.path);
        if (!t) continue;
        const label = l.displayText !== undefined ? l.displayText : "";
        const linkName = obsidian.getLinkpath(l.link).split("/").pop();
        const old = new Set([t.file.basename, linkName, ...(t.oldLabels || [])]);
        const alias = linkAlias(t.title);
        if (!old.has(label) || label === alias || !l.original.startsWith("[[")) continue;
        const rep = `[[${l.link}|${alias}]]`;
        if (!edits.has(src)) edits.set(src, []);
        edits.get(src).push([l.original, rep]);
        links++;
      }
    }
    if (dryRun) return { links, sources: edits.size };
    for (const [src, pairs] of edits) {
      const f = this.app.vault.getFileByPath(src);
      if (!f) continue;
      await this.app.vault.process(f, (data) => {
        // only touch the link text itself, in the frontmatter and the body alike
        let out = data;
        for (const [a, b] of pairs) out = out.split(a).join(b);
        return out;
      });
    }
    return { links, sources: edits.size };
  }

  async loadNotionTitles() {
    const path = obsidian.normalizePath(`${this.manifest.dir}/notion-titles.json`);
    if (!(await this.app.vault.adapter.exists(path))) return null;
    try {
      return JSON.parse(await this.app.vault.adapter.read(path));
    } catch (e) {
      new obsidian.Notice("notion-titles.json couldn't be read: " + e.message);
      return null;
    }
  }

  async planNotionTitles() {
    const map = await this.loadNotionTitles();
    if (!map) {
      new obsidian.Notice("No Notion titles found. Put notion-titles.json in the plugin folder first.");
      return null;
    }
    const norm = (id) => String(id || "").replace(/-/g, "").toLowerCase();
    const titles = new Map(Object.entries(map).map(([k, v]) => [norm(k), String(v).replace(/\s+/g, " ").trim()]));
    const notes = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
      if (!fm || !fm["notion-id"] || Object.prototype.hasOwnProperty.call(fm, TITLE_KEY)) continue;
      const title = titles.get(norm(fm["notion-id"]));
      if (!title || title === file.basename) continue;
      notes.push({ file, title });
    }
    notes.sort((a, b) => a.file.path.localeCompare(b.file.path));
    const counts = await this.retitleLinks(notes, true);
    return { notes, links: counts.links, sources: counts.sources };
  }

  async applyNotionTitles(plan, fixLinks) {
    const notice = new obsidian.Notice(`Setting titles on ${plan.notes.length} notes…`, 0);
    let done = 0;
    for (const n of plan.notes) {
      await this.app.fileManager.processFrontMatter(n.file, (fm) => { fm[TITLE_KEY] = n.title; });
      if (++done % 50 === 0) notice.setMessage(`Setting titles… ${done} of ${plan.notes.length}`);
    }
    let links = { links: 0, sources: 0 };
    if (fixLinks) {
      notice.setMessage("Updating link labels…");
      links = await this.retitleLinks(plan.notes);
    }
    notice.hide();
    new obsidian.Notice(`Titles set on ${done} notes` + (fixLinks ? `, ${links.links} links relabeled in ${links.sources} notes.` : "."));
  }

  openOptions(file, prop, anchorEl) {
    if (this.activeOptions) this.activeOptions.close();
    this.activeOptions = new OptionsPopover(this, file, prop, anchorEl);
    this.activeOptions.open();
  }

  // One-time clean-up (0.18.0): notes that got a separate "Notes Status" property go back to
  // Status, now that each database can have its own Status options.
  async mergeNotesStatus() {
    const OLD = "Notes Status";
    const todo = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
      if (fm && Object.keys(fm).some((k) => sameText(k, OLD))) todo.push(file);
    }
    if (!todo.length) return new obsidian.Notice('No notes have a "Notes Status" property.');
    const run = async () => {
      let n = 0;
      for (const file of todo) {
        await this.app.fileManager.processFrontMatter(file, (fm) => {
          const k = Object.keys(fm).find((x) => sameText(x, OLD));
          if (!k) return;
          const v = asString(Array.isArray(fm[k]) ? fm[k][0] : fm[k]).trim();
          const sk = Object.keys(fm).find((x) => sameText(x, "Status")) || "Status";
          if (v) fm[sk] = v;
          delete fm[k];
          n++;
        });
      }
      new obsidian.Notice(`Moved "Notes Status" into Status on ${n} note${n === 1 ? "" : "s"}.`);
    };
    new ConfirmModal(this.app, 'Move "Notes Status" into Status?', `${todo.length} note${todo.length === 1 ? "" : "s"} have "Notes Status". Its value replaces Status (when it has one) and the "Notes Status" property is removed.`, "Move", run).open();
  }

  schemaChanged() {
    this.app.workspace.trigger("nk:schema-changed");
  }

  openIconPicker(file, iconKey, anchorEl, pos) {
    if (this.activePicker) this.activePicker.close();
    this.activePicker = new IconPicker(this, file, iconKey || "icon", anchorEl, pos);
    this.activePicker.open();
  }

  async onExternalSettingsChange() {
    const fresh = (await this.loadData()) || {};
    const localInbox = this.settings.inbox;
    const names = this.settings.mentionNames;
    const localFolds = this.settings.folds;
    Object.assign(this.settings, fresh);
    this.settings.folds = mergeFolds(localFolds, fresh.folds);
    if (JSON.stringify(this.settings.folds) !== JSON.stringify(fresh.folds || {}) && this.folds) this.folds.saveSoon();
    this.settings.inbox = mergeInbox(localInbox, fresh.inbox);
    if (this.reminders && this.settings.mentionNames !== names) this.reminders.scanAll();
    if (this.reminders) this.reminders.refreshViews();
    if (this.viewTabs) this.viewTabs.refreshAll();
    this.schemaChanged();
    if (this.sidebarNav) this.sidebarNav.refreshViews();
  }

  async onload() {
    APP = this.app;
    this.settings = Object.assign({ recentIcons: [], savedIcons: [], pickerTab: null }, (await this.loadData()) || {});
    this.settings.recentIcons = this.settings.recentIcons.slice(0, RECENT_LIMIT);
    this.folds = new FoldSync(this);
    this.folds.load();
    this.registerHoverLinkSource(HOVER_SOURCE, { display: "Notion-style Kanban", defaultMod: true });

    this.schemas = new PropertySchemas(this);
    this.propertyPanel = new PropertyPanel(this);
    this.propertyPanel.load();
    this.register(() => this.propertyPanel.unload());

    this.noteIcons = new NoteIconHeader(this);
    this.noteIcons.load();
    this.register(() => this.noteIcons.unload());

    this.comments = new CommentsPanel(this);
    this.comments.load();
    this.register(() => this.comments.unload());
    this.addSettingTab(new CommentSettingTab(this.app, this));
    this.registerEditorExtension(commentHiderExtension());

    this.headingIndent = new HeadingIndent(this);
    this.headingIndent.load();

    this.linkIcons = new LinkIcons(this);
    this.linkIcons.load();

    this.relations = new RelationSections(this);
    this.relations.load();
    this.register(() => this.relations.unload());

    this.viewTabs = new ViewTabsBar(this);
    this.viewTabs.load();
    this.register(() => this.viewTabs.unload());

    this.noteButtons = new NoteButtons(this);
    this.noteButtons.load();

    this.templates = new TemplateLibrary(this);
    this.templates.load();
    this.register(() => this.templates.unload());

    this.sidebarNav = new SidebarNav(this);
    this.sidebarNav.load();
    this.register(() => this.sidebarNav.unload());
    this.dates = new DateMentions(this);
    this.dates.load();
    this.reminders = new ReminderCenter(this);
    this.reminders.load();
    this.register(() => this.reminders.unload());
    this.push = new ReminderPush(this);
    this.push.load();
    this.register(() => this.push.unload());
    // the run id on notes made by repeating templates is bookkeeping: hide it like Notion would
    if (!this.settings.propertyVisibility) this.settings.propertyVisibility = {};
    if (!this.settings.propertyVisibility[RUN_KEY]) this.settings.propertyVisibility[RUN_KEY] = "hide";
    if (!this.settings.propertyVisibility[ORDER_KEY]) this.settings.propertyVisibility[ORDER_KEY] = "hide";

    // zoom the board/table view in the active tab (per view, per device)
    const activeZoomView = () => {
      const leaf = this.app.workspace.getMostRecentLeaf ? this.app.workspace.getMostRecentLeaf() : this.app.workspace.activeLeaf;
      const host = leaf && leaf.view && leaf.view.containerEl;
      if (!host) return null;
      return [...(this.zoomViews || [])].find((v) => v.containerEl && v.containerEl.isConnected && host.contains(v.containerEl) && v.containerEl.offsetParent !== null) || null;
    };
    const zoomCmd = (id, name, fn) => this.addCommand({
      id, name,
      checkCallback: (checking) => {
        const v = activeZoomView();
        if (!v) return false;
        if (!checking) fn(v);
        return true;
      },
    });
    zoomCmd("zoom-in-view", "Zoom in on this board or table view", (v) => v.zoomBy(ZOOM_STEP));
    zoomCmd("zoom-out-view", "Zoom out of this board or table view", (v) => v.zoomBy(-ZOOM_STEP));
    zoomCmd("zoom-reset-view", "Reset zoom of this board or table view", (v) => v.setZoom(1));

    this.addCommand({
      id: "apply-notion-titles",
      name: "Use Notion page titles for imported notes",
      callback: async () => {
        const plan = await this.planNotionTitles();
        if (!plan) return;
        if (!plan.notes.length) return new obsidian.Notice("Every imported note already shows its Notion title.");
        new NotionTitlesModal(this, plan).open();
      },
    });
    this.addCommand({
      id: "set-display-title",
      name: "Edit title of current note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
          const go = async () => {
            if (!Object.prototype.hasOwnProperty.call(fm, TITLE_KEY)) await this.setDisplayTitle(file, displayTitle(file));
            this.focusTitlePath = file.path;
            this.noteIcons.refreshSoon();
          };
          go();
        }
        return true;
      },
    });

    // "Change icon" on any note's right-click menu (cards, sub-tasks, file explorer, tabs)
    let lastMouse = null;
    this.registerDomEvent(document, "contextmenu", (ev) => { lastMouse = { x: ev.clientX, y: ev.clientY }; }, true);
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof obsidian.TFile) || file.extension !== "md") return;
        menu.addItem((item) =>
          item.setTitle("Change icon").setIcon("smile-plus").onClick(() => this.openIconPicker(file, "icon", null, lastMouse))
        );
      })
    );
    this.addCommand({
      id: "change-note-icon",
      name: "Change icon of current note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) this.openIconPicker(file, "icon");
        return true;
      },
    });
    this.addCommand({
      id: "set-icons-by-value",
      name: "Set page icons by property value (e.g. Topic)",
      callback: () => {
        const f = this.app.workspace.getActiveFile();
        const db = (f && this.schemas.scopeOf(f)) || "Notes Database";
        new IconsByValueModal(this, db, "Topic").open();
      },
    });
    this.addCommand({
      id: "merge-notes-status",
      name: "Move \"Notes Status\" back into Status",
      callback: () => this.mergeNotesStatus(),
    });
    if (typeof this.registerBasesView !== "function") {
      new obsidian.Notice("Notion-style Kanban needs Obsidian 1.10 or later (Bases view API).");
      return;
    }
    this.kanbanViews = new Set();
    const orderChips = new OrderChipsPatcher(this);
    this.register(() => orderChips.destroy());
    this.registerBasesView(VIEW_TYPE, {
      name: "Notion Kanban",
      icon: "square-kanban",
      factory: (controller, containerEl) => new NotionKanbanView(controller, containerEl, this),
      options: viewOptions,
    });
    this.registerBasesView(TABLE_VIEW_TYPE, {
      name: "Notion Table",
      icon: "table",
      factory: (controller, containerEl) => new NotionTableView(controller, containerEl, this),
      options: tableViewOptions,
    });
  }
}

module.exports = NotionStyleKanbanPlugin;
