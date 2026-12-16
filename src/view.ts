import {
  Component, FileView, Keymap, MarkdownRenderer, Menu, Notice, PaneType, Platform, Scope, TAbstractFile, TFile, TFolder,
  ViewStateResult, WorkspaceLeaf, debounce, normalizePath, parseYaml, setIcon,
} from "obsidian";
import { t } from "./i18n";
import {
  errorMessage, isElement, isUserIgnored, loadViewFile, openGlobalSearch, promptForFileRename, startFileDrag,
  updateLeafHeader, viewTitleEl, waitAtMost,
} from "./internals";
import type { OrderBase } from "./order";
import type PageStrider from "./main";
import type { StriderSettings } from "./settings";
import {
  combineNotes, findAll, lineAtIndex, lineOfBlockText, normalizeSpace, probeForLine, splitFrontmatter, toggleTaskLine,
} from "./text";

export const VIEW_TYPE = "page-strider";

/**
 * Notes kept in the page (rendered or as placeholders) beyond the rendered ones, on each side. Farther notes are
 * taken out of the page altogether, so a long session does not keep thousands of elements; they are loaded again
 * when scrolled back to.
 */
const DOM_BUFFER = 10;
/** Block elements that hold the text of one line or paragraph of a rendered note. */
const BLOCK_SELECTOR = "p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, .callout-title, dt, dd";
/**
 * How long to wait for a note to be read or rendered, in milliseconds. Rendering waits for the code blocks and embeds
 * of other plugins, which can take long or never finish; one such note must not keep the others from loading.
 */
const RENDER_WAIT_MS = 1000;
/** Space kept above a note's heading, line or search match scrolled to the top. */
const TOP_MARGIN = 12;

export type FrameState = "empty" | "rendered" | "placeholder" | "destroyed";

/** One note in the continuous view. */
export interface Frame {
  file: TFile;
  el: HTMLDivElement;
  header: HTMLDivElement;
  folderEl: HTMLDivElement;
  titleEl: HTMLDivElement;
  posEl: HTMLDivElement;
  body: HTMLDivElement;
  state: FrameState;
  component: Component | null;
  token: number;
  showAll: boolean;
  fmLines: number;
}

interface Anchor {
  frame: Frame;
  offset: number;
}

/** View state saved in the workspace layout and passed by setViewState(). */
export interface StriderState {
  file?: string | null;
  offset?: number;
  subpath?: string | null;
  /** A line of the note (0-based) to show at the top, for example the line the normal editor was showing. */
  line?: number;
  crossFolders?: boolean;
}

/** Where in a note to scroll to: a heading or block (subpath), or a line. */
export interface Target {
  subpath?: string | null;
  line?: number | null;
}

/** Reads a frame's state afresh (it can change during an await, which type narrowing does not see). */
function isDestroyed(f: Frame): boolean {
  return f.state === "destroyed";
}
function isRendered(f: Frame): boolean {
  return f.state === "rendered";
}

/** A property value as text: lists are split by the caller, objects are shown as JSON. */
function propertyText(item: unknown): string {
  if (item === null || item === undefined) return "";
  if (typeof item === "string") return item;
  if (typeof item === "number" || typeof item === "boolean" || typeof item === "bigint") return item.toString();
  try {
    return JSON.stringify(item) ?? "";
  } catch {
    return "";
  }
}

/** The CSS Custom Highlight registry of a window, where available. */
function highlightRegistry(win: Window): HighlightRegistry | null {
  return (win as unknown as { CSS?: { highlights?: HighlightRegistry } }).CSS?.highlights ?? null;
}

export function readState(state: unknown): StriderState {
  if (!state || typeof state !== "object") return {};
  const s = state as Record<string, unknown>;
  const out: StriderState = {};
  if (typeof s.file === "string") out.file = s.file;
  if (typeof s.offset === "number") out.offset = s.offset;
  if (typeof s.subpath === "string") out.subpath = s.subpath;
  if (typeof s.line === "number" && Number.isFinite(s.line)) out.line = s.line;
  if (typeof s.crossFolders === "boolean") out.crossFolders = s.crossFolders;
  return out;
}

/**
 * The line (0-based) an ephemeral state points at: `line` (outline, backlinks, "go to line") or the first `match`
 * of a search result.
 */
export function lineFromEphemeral(eState: unknown): number | null {
  if (!eState || typeof eState !== "object") return null;
  const e = eState as { line?: unknown; match?: unknown };
  if (typeof e.line === "number" && Number.isFinite(e.line)) return Math.max(0, Math.floor(e.line));
  const m = e.match as { content?: unknown; matches?: unknown } | undefined;
  if (m && typeof m.content === "string" && Array.isArray(m.matches)) {
    const first: unknown = m.matches[0];
    if (Array.isArray(first) && typeof first[0] === "number") return lineAtIndex(m.content, first[0]);
  }
  return null;
}

/** Search inside the page (the find bar). */
interface FindState {
  query: string;
  /** Notes in reading order whose text contains the query. */
  notes: TFile[];
  noteIdx: number;
  matchIdx: number;
  /** Bumped by every new search, so that an older search that is still reading notes stops. */
  gen: number;
}

export class StriderView extends FileView {
  plugin: PageStrider;
  frames: Frame[] = [];
  order: TFile[] = [];
  orderIndex = new Map<TFile, number>();
  startPath: string | null = null;
  pendingState: StriderState | null = null;
  started = false;
  current: Frame | null = null;
  anchor: Anchor | null = null;
  filling = false;
  reordering = false;
  reorderQueued = false;
  smoothScrolling = false;
  smoothTimer: number | null = null;
  rafPending = false;
  reorderTimer: number | null = null;
  domReady = false;
  overrideCrossFolders: boolean | null = null;
  startGen = 0;
  scopeFolder: TFolder | null = null;
  /** Whether notes lie before and after the folder in the vault's order; reset when the order changes. */
  beyondFolder: { before: boolean; after: boolean } | null = null;
  lastGoodState: { file: string; offset: number } | null = null;
  find: FindState = { query: "", notes: [], noteIdx: 0, matchIdx: 0, gen: 0 };
  findOpen = false;
  paintPending = false;
  declare scroller: HTMLElement;
  declare topMarker: HTMLDivElement;
  declare framesEl: HTMLDivElement;
  declare bottomMarker: HTMLDivElement;
  declare emptyEl: HTMLDivElement;
  declare findEl: HTMLDivElement;
  declare findInput: HTMLInputElement;
  declare findCount: HTMLDivElement;
  declare ro: ResizeObserver;

  constructor(leaf: WorkspaceLeaf, plugin: PageStrider) {
    super(leaf);
    this.plugin = plugin;
    // The view follows the note on screen as its file (so Obsidian's panes and commands see it), and it stays open
    // without one (for example while the note on screen is being deleted).
    this.allowNoFile = true;
    this.navigation = true;
    // Mod+F searches the page, as it searches the note in the normal view.
    this.scope = new Scope(this.app.scope);
    this.scope.register(["Mod"], "f", () => {
      this.openFind();
      return false;
    });
  }
  get settings(): StriderSettings {
    return this.plugin.settings;
  }
  get effectiveCrossFolders(): boolean {
    return this.overrideCrossFolders !== null ? this.overrideCrossFolders : this.settings.crossFolders;
  }
  getViewType(): string {
    return VIEW_TYPE;
  }
  override getIcon(): string {
    return "scroll-text";
  }
  override getDisplayText(): string {
    return this.current ? t("continuousSuffix", this.current.file.basename) : t("pluginName");
  }
  override canAcceptExtension(): boolean {
    return false;
  }
  // ---------- View state ----------
  override getState(): Record<string, unknown> {
    const extra: StriderState = this.overrideCrossFolders !== null ? { crossFolders: this.overrideCrossFolders } : {};
    const f = this.current ?? this.frames[0];
    if (!f) {
      const file = this.pendingState?.file ?? this.startPath;
      return file ? { file, ...extra } : { ...extra };
    }
    const visible = !!this.scroller?.clientHeight;
    // A background tab cannot be measured (it reads 0), so return the last measured position.
    if (!visible && this.lastGoodState?.file === f.file.path) return { ...this.lastGoodState, ...extra };
    const offset = this.frameTop(f);
    const st: { file: string; offset: number } = { file: f.file.path, offset: Number.isFinite(offset) ? Math.round(offset) : 0 };
    if (visible) this.lastGoodState = st;
    return { ...st, ...extra };
  }
  override async setState(rawState: unknown, result: ViewStateResult): Promise<void> {
    const state = readState(rawState);
    if (typeof state.crossFolders === "boolean") {
      this.overrideCrossFolders = state.crossFolders;
    }
    // FileView makes the starting note the view's file (and records the move in the tab's history).
    const forSuper: Record<string, unknown> = { ...(rawState && typeof rawState === "object" ? rawState : {}) };
    if (typeof forSuper.file !== "string") delete forSuper.file;
    await super.setState(forSuper, result);
    if (!state.file) return;
    const target: Target = { subpath: state.subpath ?? null, line: state.line ?? null };
    if (!this.domReady) {
      this.pendingState = state;
    } else if (!this.started || state.file !== this.current?.file.path) {
      const shown = this.frames.find((f) => f.file.path === state.file && f.state !== "destroyed");
      if (this.started && shown) await this.goTo(shown, target);
      else await this.start(state.file, state.offset ?? 0, target);
    } else if (state.subpath || state.line !== undefined) {
      if (this.current) await this.goTo(this.current, target);
    } else if (typeof state.offset === "number" && this.current && Math.abs(this.frameTop(this.current) - state.offset) > 5) {
      this.anchor = { frame: this.current, offset: state.offset };
      this.restoreAnchor();
    }
    // The note on screen may differ from the starting note (a saved position in another note).
    if (this.current && this.file !== this.current.file) await loadViewFile(this, this.current.file);
  }
  override setEphemeralState(eState: unknown): void {
    super.setEphemeralState(eState);
    if (!eState || typeof eState !== "object" || !this.current) return;
    const subpath = (eState as { subpath?: unknown }).subpath;
    const line = lineFromEphemeral(eState);
    if (typeof subpath === "string" || line !== null) {
      void this.goTo(this.current, { subpath: typeof subpath === "string" ? subpath : null, line });
    }
  }
  /** Scrolls to a note in the page, and to a heading, block or line in it. */
  async goTo(f: Frame, target: Target = {}): Promise<void> {
    if (f.state !== "rendered") await this.renderFrame(f);
    if (isDestroyed(f)) return;
    const off = await this.targetOffset(f, target);
    this.smoothScrolling = false;
    this.anchor = { frame: f, offset: off ?? 0 };
    this.restoreAnchor();
    this.updateCurrent(true);
    void this.fill();
  }
  /**
   * The offset to give a frame so that a heading, block or line of it is at the top of the view; null when the
   * target cannot be found (the note's top is used then).
   */
  async targetOffset(f: Frame, target: Target): Promise<number | null> {
    const sub = target.subpath ?? null;
    if (sub && sub.startsWith("#")) {
      const raw = sub.slice(1).trim();
      if (raw.startsWith("^")) {
        const block = this.app.metadataCache.getFileCache(f.file)?.blocks?.[raw.slice(1).toLowerCase()];
        if (block) return this.offsetForLine(f, block.position.start.line);
      } else if (raw) {
        const off = this.headingOffset(f, raw);
        if (off !== null) return off;
        const norm = (s: string) => normalizeSpace(s).toLowerCase();
        const want = norm(raw.split("#").pop() ?? raw);
        const h = this.app.metadataCache.getFileCache(f.file)?.headings?.find((x) => norm(x.heading) === want);
        if (h) return this.offsetForLine(f, h.position.start.line);
      }
    }
    if (typeof target.line === "number") return this.offsetForLine(f, target.line);
    return null;
  }
  headingOffset(f: Frame, raw: string): number | null {
    const headings = Array.from(f.body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
    const norm = (s: string) => normalizeSpace(s).toLowerCase();
    const target = norm(raw.split("#").pop() ?? raw);
    const h = headings.find((el) => norm(el.dataset.heading ?? el.textContent ?? "") === target);
    return h ? this.offsetOfElement(f, h) : null;
  }
  offsetOfElement(f: Frame, el: Element): number {
    return -(el.getBoundingClientRect().top - f.el.getBoundingClientRect().top) + TOP_MARGIN;
  }
  /**
   * The offset that puts a line of the note at the top. Rendered notes carry no line numbers, so the line's text is
   * looked for in the rendered blocks (the n-th block with that text, when it repeats); a line without text uses the
   * next one, and when nothing matches, the line's share of the note's height is used.
   */
  async offsetForLine(f: Frame, line: number): Promise<number | null> {
    if (f.state !== "rendered") return null;
    let data: string;
    try {
      data = await this.app.vault.cachedRead(f.file);
    } catch {
      return null;
    }
    if (!isRendered(f)) return null;
    const { fmLines } = splitFrontmatter(data);
    if (line <= fmLines) return 0;
    const lines = data.split("\n");
    for (let l = line; l < Math.min(lines.length, line + 20); l++) {
      const probe = probeForLine(data, l);
      if (!probe) continue;
      const blocks = Array.from(f.body.querySelectorAll(BLOCK_SELECTOR))
        .filter((el) => !el.closest(".ps-properties, .internal-embed"))
        .filter((el) => normalizeSpace(el.textContent ?? "").includes(probe.run));
      // The innermost blocks only (a list item and the paragraph inside it hold the same text).
      const inner = blocks.filter((el) => !blocks.some((o) => o !== el && el.contains(o)));
      if (inner.length) return this.offsetOfElement(f, inner[Math.min(probe.before, inner.length - 1)]);
    }
    const box = f.body.getBoundingClientRect();
    const frameTop = f.el.getBoundingClientRect().top;
    if (box.height <= 0 || lines.length <= 1) return 0;
    const frac = Math.min(1, Math.max(0, (line - fmLines) / Math.max(1, lines.length - 1 - fmLines)));
    return -(box.top - frameTop + frac * box.height) + TOP_MARGIN;
  }
  // ---------- Start and close ----------
  ensureDom(): void {
    if (this.domReady) return;
    const c = this.contentEl;
    c.empty();
    c.addClass("ps-view");
    this.scroller = c;
    this.buildFindBar(c);
    this.topMarker = c.createDiv({ cls: "ps-marker ps-marker-top" });
    this.framesEl = c.createDiv({ cls: "ps-frames" });
    this.bottomMarker = c.createDiv({ cls: "ps-marker ps-marker-bottom" });
    this.emptyEl = c.createDiv({ cls: "ps-empty" });
    this.ro = new ResizeObserver(() => {
      if (!this.smoothScrolling) this.restoreAnchor();
      this.scheduleTick();
    });
    this.ro.observe(c);
    this.registerDomEvent(c, "scroll", () => {
      if (this.smoothScrolling) {
        if (this.smoothTimer) window.clearTimeout(this.smoothTimer);
        this.smoothTimer = window.setTimeout(() => {
          this.smoothScrolling = false;
          this.captureAnchor();
          this.scheduleTick();
        }, 150);
      } else {
        this.captureAnchor();
      }
      this.scheduleTick();
    }, { passive: true });
    this.registerDomEvent(c, "wheel", (e) => {
      if (e.deltaY < 0 && c.scrollTop <= 1 && this.frames.length > 0) {
        const first = this.frames[0];
        if (this.neighbor(first.file, -1)) this.scheduleTick();
      }
    }, { passive: true });
    this.registerDomEvent(c, "click", (e) => this.onMarginClick(e));
    // Touch counterpart of the wheel handler: pulling down at the top loads the previous note.
    this.registerDomEvent(c, "touchmove", () => {
      if (c.scrollTop <= 1 && this.frames.length > 0) this.scheduleTick();
    }, { passive: true });
    this.domReady = true;
  }
  override async onOpen(): Promise<void> {
    this.ensureDom();
    this.addAction("search", t("findInPage"), () => this.openFind());
    this.addAction("file-text", t("switchToNormal"), () => void this.plugin.toggleCurrent(this));
    this.registerEvent(this.app.vault.on("modify", (f) => void this.onModify(f)));
    this.registerEvent(this.app.vault.on("create", (f) => this.onStructureChange(f)));
    this.registerEvent(this.app.vault.on("rename", (f) => this.onStructureChange(f)));
    this.registerEvent(this.app.vault.on("delete", (f) => this.onStructureChange(f)));
    if (this.pendingState) {
      const s = this.pendingState;
      this.pendingState = null;
      if (s.file) await this.start(s.file, s.offset ?? 0, { subpath: s.subpath ?? null, line: s.line ?? null });
    }
  }
  override async onClose(): Promise<void> {
    if (this.reorderTimer) {
      window.clearTimeout(this.reorderTimer);
      this.reorderTimer = null;
    }
    if (this.smoothTimer) {
      window.clearTimeout(this.smoothTimer);
      this.smoothTimer = null;
    }
    this.startGen++;
    this.find.gen++;
    this.clearHighlights();
    for (const f of this.frames) this.destroyFrame(f);
    this.frames = [];
    this.current = null;
    this.ro?.disconnect();
    this.plugin.updateStatusBar();
    await super.onClose();
  }
  override onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source);
    menu.addItem((i) => i.setSection("pane").setTitle(t("switchToNormal")).setIcon("file-text").onClick(() => void this.plugin.toggleCurrent(this)));
    menu.addItem((i) => i.setSection("find").setTitle(t("findInPage")).setIcon("search").onClick(() => this.openFind()));
    menu.addItem((i) => i.setSection("find").setTitle(t("crossFolders")).setIcon("folders").setChecked(this.effectiveCrossFolders)
      .onClick(() => void this.setCrossFolders(!this.effectiveCrossFolders)));
    menu.addItem((i) => i.setSection("action").setTitle(t("combineNotes")).setIcon("files").setDisabled(!this.order.length).onClick(() => void this.combineToNote()));
    // As in the normal view: the note on screen's own menu.
    const file = this.current?.file;
    if (file) this.addFileItems(menu, file, source);
  }
  /** Rename and delete, then the items Obsidian and other plugins add to a file's menu. */
  addFileItems(menu: Menu, file: TFile, source: string): void {
    menu.addItem((i) => i.setSection("action").setTitle(t("menuRename")).setIcon("pencil").onClick(() => {
      if (!promptForFileRename(this.app, file)) void this.openInTab(file, "tab");
    }));
    menu.addItem((i) => i.setSection("danger").setTitle(t("menuDelete")).setIcon("trash-2").setWarning(true).onClick(() => {
      void this.app.fileManager.promptForDeletion(file);
    }));
    this.app.workspace.trigger("file-menu", menu, file, source, this.leaf);
  }
  computeOrder(startFile: OrderBase): TFile[] {
    try {
      return this.plugin.orderProvider.notes(startFile, this.effectiveCrossFolders, this.noteFilter());
    } catch (e) {
      console.error("[Page Strider] order failed", e);
      this.plugin.log("FAIL", `Order could not be computed (${errorMessage(e)}); showing the starting note only`);
      return startFile instanceof TFile ? [startFile] : [];
    }
  }
  /** Which notes belong in the page: excluded files are left out (unless the page started from one). */
  noteFilter(): (f: TFile) => boolean {
    if (!this.settings.skipExcluded) return () => true;
    const startPath = this.startPath;
    return (f) => f.path === startPath || !isUserIgnored(this.app, f.path);
  }
  setOrder(order: TFile[]): void {
    this.order = order;
    this.orderIndex = new Map(order.map((f, i) => [f, i]));
    this.beyondFolder = null;
  }
  /**
   * Reads on into the other folders (in file explorer order), or back to the folder of the note on screen.
   * Applies to this tab only, keeps the place, and is kept with the tab.
   */
  async setCrossFolders(cross: boolean): Promise<void> {
    if (cross === this.effectiveCrossFolders) return;
    this.overrideCrossFolders = cross;
    if (!cross) this.scopeFolder = this.current?.file.parent ?? this.frames[0]?.file.parent ?? this.app.vault.getRoot();
    this.updateAllHeaders();
    await this.reorder();
    this.updateMarkers();
    this.plugin.updateStatusBar();
    this.app.workspace.requestSaveLayout();
  }
  /**
   * Whether notes outside the folder come before and after it in the whole vault's order, so that the
   * folder's start and end can offer to read on. Computed once per order.
   */
  notesBeyondFolder(): { before: boolean; after: boolean } {
    if (this.beyondFolder) return this.beyondFolder;
    const first = this.order[0];
    const last = this.order[this.order.length - 1];
    let res = { before: false, after: false };
    if (first && last) {
      try {
        const all = this.plugin.orderProvider.notes(first, true, this.noteFilter());
        res = { before: all.indexOf(first) > 0, after: all.lastIndexOf(last) < all.length - 1 && all.includes(last) };
      } catch {
        // Without the vault's order, the markers simply offer nothing.
      }
    }
    this.beyondFolder = res;
    return res;
  }
  async start(path: string, offset = 0, target: Target = {}): Promise<void> {
    this.ensureDom();
    // If starts overlap, only the latest one continues.
    const gen = ++this.startGen;
    for (const f2 of this.frames) this.destroyFrame(f2);
    this.frames = [];
    this.current = null;
    this.anchor = null;
    this.started = false;
    this.smoothScrolling = false;
    this.lastGoodState = null;
    this.emptyEl.setText("");
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      this.startPath = path;
      this.setOrder([]);
      this.scopeFolder = null;
      this.topMarker.addClass("ps-hidden");
      this.bottomMarker.addClass("ps-hidden");
      this.emptyEl.setText(t("startNotFound", path));
      this.plugin.updateStatusBar();
      return;
    }
    this.startPath = file.path;
    this.scopeFolder = file.parent ?? this.app.vault.getRoot();
    this.setOrder(this.computeOrder(file));
    if (!this.orderIndex.has(file)) this.setOrder([file]);
    this.plugin.lastOrderMethod = this.plugin.orderProvider.method;
    const f = this.createFrame(file);
    this.frames = [f];
    this.framesEl.appendChild(f.el);
    await this.renderFrame(f);
    if (gen !== this.startGen) return;
    const targetOff = target.subpath || typeof target.line === "number" ? await this.targetOffset(f, target) : null;
    if (gen !== this.startGen) return;
    this.anchor = { frame: f, offset: targetOff ?? offset };
    this.restoreAnchor();
    this.started = true;
    await this.fill();
    if (gen !== this.startGen) return;
    this.restoreAnchor();
    this.updateCurrent(true);
  }
  // ---------- Note frames ----------
  createFrame(file: TFile): Frame {
    const el = createDiv({ cls: "ps-frame" });
    const header = el.createDiv({ cls: "ps-frame-header" });
    const folderEl = header.createDiv({ cls: "ps-frame-folder" });
    const titleEl = header.createDiv({
      cls: "ps-frame-title inline-title",
      attr: { role: "link", tabindex: "0", draggable: "true" },
    });
    const posEl = header.createDiv({ cls: "ps-frame-pos" });
    const body = el.createDiv({ cls: "ps-frame-body markdown-rendered" });
    const f: Frame = { file, el, header, folderEl, titleEl, posEl, body, state: "empty", component: null, token: 0, showAll: false, fmLines: 0 };
    titleEl.addEventListener("click", (e) => void this.openInTab(f.file, Keymap.isModEvent(e) || "tab"));
    // The title works from the keyboard too: Enter or Space opens the note, the context menu key shows its menu.
    titleEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        void this.openInTab(f.file, Keymap.isModEvent(e) || "tab");
      }
    });
    titleEl.addEventListener("contextmenu", (e) => this.showFileMenu(f.file, e));
    titleEl.addEventListener("dragstart", (e) => this.onTitleDragStart(e, f.file));
    body.addEventListener("click", (e) => this.onBodyClick(e, f));
    body.addEventListener("mouseover", (e) => this.onBodyHover(e, f));
    this.ro.observe(el);
    this.updateHeader(f, null);
    return f;
  }
  destroyFrame(f: Frame): void {
    f.token++;
    this.ro?.unobserve(f.el);
    if (f.component) {
      this.removeChild(f.component);
      f.component = null;
    }
    f.el.remove();
    f.state = "destroyed";
  }
  updateHeader(f: Frame, prev: Frame | null): void {
    f.header.toggleClass("ps-hidden", !this.settings.showHeader);
    f.titleEl.setText(f.file.basename);
    f.titleEl.setAttr("aria-label", t("titleAria", f.file.basename));
    const showFolder = this.effectiveCrossFolders && (!prev || prev.file.parent !== f.file.parent);
    f.folderEl.setText(showFolder ? f.file.parent?.path && f.file.parent.path !== "/" ? f.file.parent.path : t("vaultRoot") : "");
    f.folderEl.toggleClass("ps-hidden", !showFolder);
    // Where this note is in the reading order; shown on every platform (the status bar is not shown on phones).
    const i = this.orderIndex.get(f.file);
    f.posEl.setText(i === undefined ? "" : t("position", i + 1, this.order.length));
  }
  updateAllHeaders(): void {
    this.frames.forEach((f, i) => this.updateHeader(f, this.frames[i - 1] ?? null));
  }
  async renderFrame(f: Frame): Promise<void> {
    if (f.state === "destroyed") return;
    const token = ++f.token;
    let text = "";
    try {
      const read = this.app.vault.cachedRead(f.file).then((s) => (text = s));
      if (!await waitAtMost(read, RENDER_WAIT_MS)) {
        // Still being read (for example downloaded from a cloud drive): shown when it arrives.
        this.plugin.log("INFO", "A note is slow to read; the others are loaded meanwhile");
        void read.then(() => {
          if (token === f.token) void this.renderFrame(f);
        }, () => {});
        return;
      }
    } catch {
      return;
    }
    if (token !== f.token || isDestroyed(f)) return;
    const comp = new Component();
    this.addChild(comp);
    const out = createDiv();
    // What is rendered so far is shown when the time runs out; the rest appears in it as it is finished.
    const wait = async (work: Promise<void>) => {
      if (await waitAtMost(work, RENDER_WAIT_MS, (e) => console.error("[Page Strider] render failed", e))) return;
      this.plugin.log("INFO", "A note is slow to render; shown as far as it is ready");
    };
    const { fm, body, fmLines } = splitFrontmatter(text);
    f.fmLines = fmLines;
    try {
      if (this.settings.showFrontmatter && fm) await wait(this.renderProperties(out, fm, f.file, comp));
      let md = body;
      let rest = 0;
      if (!f.showAll && md.length > this.settings.largeNoteChars) {
        const cut = md.lastIndexOf("\n", this.settings.largeNoteChars);
        const at = cut > 0 ? cut : this.settings.largeNoteChars;
        rest = md.length - at;
        md = md.slice(0, at);
      }
      if (md.trim() === "") {
        out.createDiv({ cls: "ps-empty-note", text: t("emptyNote") });
      } else {
        await wait(MarkdownRenderer.render(this.app, md, out.createDiv(), f.file.path, comp));
      }
      if (rest > 0) {
        const more = out.createEl("button", { cls: "ps-more", text: t("showMore", rest.toLocaleString()) });
        more.addEventListener("click", (e) => {
          e.stopPropagation();
          f.showAll = true;
          void this.renderFrame(f);
        });
      }
    } catch (e) {
      console.error("[Page Strider] render failed", e);
      out.createDiv({ cls: "ps-error", text: t("renderFailed", errorMessage(e)) });
    }
    if (token !== f.token || isDestroyed(f)) {
      this.removeChild(comp);
      return;
    }
    const old = f.component;
    f.body.replaceChildren(...Array.from(out.childNodes));
    f.component = comp;
    if (old) this.removeChild(old);
    f.el.removeClass("ps-placeholder");
    f.state = "rendered";
    if (this.findOpen && this.find.query) this.schedulePaint();
  }
  /**
   * The note's properties as a table, like the Properties view of a note: links and tags in values work.
   * Frontmatter that is not valid YAML is shown as it is.
   */
  async renderProperties(out: HTMLElement, fm: string, file: TFile, comp: Component): Promise<void> {
    const inner = fm.replace(/^---\r?\n/, "").replace(/(?:\r?\n)?---[ \t]*(?:\r?\n)?$/, "");
    if (!inner.trim()) return;
    let data: unknown;
    try {
      data = parseYaml(inner);
    } catch {
      data = undefined;
    }
    const box = out.createDiv({ cls: "ps-properties" });
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      await MarkdownRenderer.render(this.app, "```yaml\n" + inner + "\n```", box, file.path, comp);
      return;
    }
    const table = box.createEl("table");
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      const row = table.createEl("tr");
      row.createEl("th", { text: key });
      const cell = row.createEl("td");
      const items = Array.isArray(value) ? (value as unknown[]) : [value];
      const isTags = key === "tags" || key === "tag";
      for (const item of items) {
        const text = propertyText(item);
        if (!text) continue;
        const span = cell.createSpan({ cls: "ps-property-value" });
        if (isTags) {
          await MarkdownRenderer.render(this.app, "#" + text.replace(/^#/, ""), span, file.path, comp);
        } else if (/\[\[[^\]]+\]\]|\[[^\]]*\]\([^)]+\)/.test(text)) {
          await MarkdownRenderer.render(this.app, text, span, file.path, comp);
        } else {
          span.setText(text);
        }
      }
    }
  }
  releaseFrame(f: Frame): void {
    if (f.state !== "rendered") return;
    const h = f.el.offsetHeight;
    f.token++;
    f.el.setCssProps({ "--ps-placeholder-height": `${h}px` });
    f.el.addClass("ps-placeholder");
    if (f.component) {
      this.removeChild(f.component);
      f.component = null;
    }
    f.body.empty();
    f.state = "placeholder";
  }
  // ---------- Scroll anchoring ----------
  frameTop(f: Frame): number {
    return f.el.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top;
  }
  isVisible(f: Frame): boolean {
    const r = f.el.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    return r.bottom > s.top && r.top < s.bottom;
  }
  centerFrame(): Frame | null {
    if (!this.frames.length) return null;
    const s = this.scroller.getBoundingClientRect();
    const mid = s.top + s.height / 2;
    const n = this.frames.length;
    const c = Math.max(0, this.current ? this.frames.indexOf(this.current) : -1);
    let best: Frame | null = null;
    let bestD = Infinity;
    for (let d = 0; d < n; d++) {
      let any = false;
      for (const j of d === 0 ? [c] : [c - d, c + d]) {
        const f = this.frames[j] as Frame | undefined;
        if (!f) continue;
        any = true;
        const r = f.el.getBoundingClientRect();
        if (r.top <= mid && r.bottom >= mid) return f;
        const dist = Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
        if (dist < bestD) {
          bestD = dist;
          best = f;
        }
      }
      if (!any) break;
    }
    return best;
  }
  captureAnchor(): void {
    const f = this.centerFrame();
    if (!f) return;
    this.anchor = { frame: f, offset: this.frameTop(f) };
  }
  restoreAnchor(): void {
    if (this.smoothScrolling) return;
    const a = this.anchor;
    if (!a || !a.frame.el.isConnected) return;
    const d = this.frameTop(a.frame) - a.offset;
    if (Math.abs(d) > 0.5) this.scroller.scrollTop += d;
  }
  scheduleTick(): void {
    if (this.rafPending) return;
    this.rafPending = true;
    window.requestAnimationFrame(() => {
      this.rafPending = false;
      this.updateCurrent();
      void this.fill();
    });
  }
  // ---------- Loading neighbors ----------
  neighbor(file: TFile, dir: number): TFile | null {
    const i = this.orderIndex.get(file);
    if (i === undefined) return null;
    return this.order[i + dir] ?? null;
  }
  async fill(): Promise<void> {
    if (this.filling || this.reordering || this.smoothScrolling || !this.started || !this.frames.length) return;
    if (!this.scroller.clientHeight) return;
    this.filling = true;
    try {
      for (let guard = 0; guard < 40; guard++) {
        if (!this.frames.length) break;
        const s = this.scroller.getBoundingClientRect();
        const pre = this.settings.prefetchScreens * Math.max(200, this.scroller.clientHeight);
        const first = this.frames[0];
        const last = this.frames[this.frames.length - 1];
        let did = false;
        if (last.el.getBoundingClientRect().bottom - s.bottom < pre) {
          const next = this.neighbor(last.file, 1);
          if (next && !this.frames.some((x) => x.file === next)) {
            await this.insertFrame(next, "after");
            did = true;
          }
        }
        if (s.top - first.el.getBoundingClientRect().top < pre || this.scroller.scrollTop <= 2) {
          const prev = this.neighbor(first.file, -1);
          if (prev && !this.frames.some((x) => x.file === prev)) {
            await this.insertFrame(prev, "before");
            did = true;
          }
        }
        if (!did) break;
      }
    } finally {
      this.filling = false;
      this.updateMarkers();
    }
  }
  async insertFrame(file: TFile, where: "before" | "after"): Promise<Frame> {
    if (!this.anchor || !this.anchor.frame.el.isConnected) this.captureAnchor();
    const f = this.createFrame(file);
    if (where === "after") {
      const prev = this.frames[this.frames.length - 1] ?? null;
      this.frames.push(f);
      this.framesEl.appendChild(f.el);
      this.updateHeader(f, prev);
    } else {
      const next = this.frames[0] as Frame | undefined;
      this.frames.unshift(f);
      this.framesEl.insertBefore(f.el, this.framesEl.firstChild);
      this.updateHeader(f, null);
      if (next) this.updateHeader(next, f);
    }
    this.restoreAnchor();
    await this.renderFrame(f);
    this.restoreAnchor();
    return f;
  }
  updateMarkers(): void {
    const first = this.frames[0] as Frame | undefined;
    const last = this.frames[this.frames.length - 1] as Frame | undefined;
    const atTop = !!first && !this.neighbor(first.file, -1);
    const atBottom = !!last && !this.neighbor(last.file, 1);
    const folderPath = first?.file.parent?.path;
    const where = this.effectiveCrossFolders ? t("scopeVault") : t("scopeFolder", folderPath === "/" || !folderPath ? t("vaultRoot") : folderPath);
    const beyond = !this.effectiveCrossFolders && (atTop || atBottom) ? this.notesBeyondFolder() : { before: false, after: false };
    this.fillMarker(this.topMarker, atTop ? t("markerTop", where) : "", atTop && beyond.before ? t("continuePrevFolder") : null);
    this.fillMarker(this.bottomMarker, atBottom ? t("markerBottom", where) : "", atBottom && beyond.after ? t("continueNextFolder") : null);
    this.topMarker.toggleClass("ps-hidden", !atTop);
    this.bottomMarker.toggleClass("ps-hidden", !atBottom);
  }
  /** A start or end marker: its text, and a button to read on into the other folders when there are any. */
  fillMarker(el: HTMLElement, text: string, continueLabel: string | null): void {
    el.empty();
    el.createSpan({ text });
    if (!continueLabel) return;
    const b = el.createEl("button", { cls: "ps-marker-continue", text: continueLabel });
    b.addEventListener("click", () => void this.setCrossFolders(true));
  }
  // ---------- Current note, unrendering and trimming ----------
  updateCurrent(force = false): void {
    const f = this.centerFrame();
    if (!f) return;
    if (f === this.current && !force) return;
    this.current = f;
    // The note on screen is the view's file: the outline, backlinks and other panes, "Reveal file", bookmarks and
    // other plugins follow it.
    if (this.file !== f.file) void loadViewFile(this, f.file).catch((e: unknown) => console.error("[Page Strider] could not set the view's file", e));
    updateLeafHeader(this.leaf);
    viewTitleEl(this)?.setText(this.getDisplayText());
    this.plugin.updateStatusBar(this);
    this.manageRendering();
    this.app.workspace.requestSaveLayout();
  }
  manageRendering(): void {
    if (!this.current) return;
    const ci = this.frames.indexOf(this.current);
    if (ci < 0) return;
    const keep = this.settings.keepRendered;
    this.frames.forEach((f, i) => {
      const near = Math.abs(i - ci) <= keep;
      if (near && (f.state === "placeholder" || f.state === "empty")) void this.renderFrame(f);
      else if (!near && f.state === "rendered") this.releaseFrame(f);
    });
    this.trimFrames(ci, keep + DOM_BUFFER);
  }
  /** Takes notes farther than `limit` from the current one out of the page, keeping the scroll position. */
  trimFrames(ci: number, limit: number): void {
    const lo = Math.max(0, ci - limit);
    const hi = Math.min(this.frames.length - 1, ci + limit);
    if (lo === 0 && hi === this.frames.length - 1) return;
    const kept = this.frames.slice(lo, hi + 1);
    const gone = [...this.frames.slice(0, lo), ...this.frames.slice(hi + 1)];
    if (!this.anchor || !kept.includes(this.anchor.frame)) this.captureAnchor();
    for (const f of gone) this.destroyFrame(f);
    this.frames = kept;
    if (lo > 0) this.updateHeader(kept[0], null);
    this.restoreAnchor();
    this.updateMarkers();
  }
  // ---------- Clicks ----------
  onBodyHover(e: MouseEvent, f: Frame): void {
    // Touch screens have no hover; a tap would only emulate one.
    if (Platform.isMobile) return;
    const target = e.target;
    if (!isElement(target)) return;
    const a = target.closest<HTMLElement>("a.internal-link");
    if (!a) return;
    this.app.workspace.trigger("hover-link", {
      event: e,
      source: VIEW_TYPE,
      hoverParent: this,
      targetEl: a,
      linktext: a.dataset.href ?? a.getAttribute("href"),
      sourcePath: f.file.path
    });
  }
  onBodyClick(e: MouseEvent, f: Frame): void {
    if (f.state !== "rendered" && f.state !== "placeholder") return;
    const el = e.target;
    if (!isElement(el)) return;
    const a = el.closest("a");
    if (a) {
      const href = a.dataset.href ?? a.getAttribute("href") ?? "";
      if (a.classList.contains("internal-link")) {
        e.preventDefault();
        void this.app.workspace.openLinkText(href, f.file.path, Keymap.isModEvent(e));
      } else if (a.classList.contains("tag")) {
        e.preventDefault();
        openGlobalSearch(this.app, `tag:${a.textContent ?? ""}`);
      } else if (href.startsWith("#")) {
        e.preventDefault();
        const id = decodeURIComponent(href.slice(1));
        const targetEl = id ? Array.from(f.body.querySelectorAll("[id]")).find((el) => el.id === id) : null;
        if (targetEl) {
          const top = this.scroller.scrollTop + (targetEl.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top) - 24;
          this.scroller.scrollTo({ top, behavior: "smooth" });
        }
      }
      return;
    }
    const cb = el.closest<HTMLInputElement>("input.task-list-item-checkbox");
    if (cb) {
      e.preventDefault();
      e.stopPropagation();
      void this.toggleTask(f, cb, e);
      return;
    }
    if (el.closest("button, .internal-embed, img, video, audio, iframe, .ps-more, .copy-code-button, .callout-fold, .ps-properties")) return;
    if (el.win.getSelection()?.toString()) return;
    // A note is edited in Obsidian's own editor, where every plugin and command works as usual.
    void this.editInNormalView(f, e);
  }
  /**
   * A click in the empty space left or right of the notes edits the note level with it, as a click on
   * its text does, with the cursor on the line beside the click.
   */
  onMarginClick(e: MouseEvent): void {
    // Margins are not part of any element inside the view, so a click there targets the view itself.
    if (e.target !== this.scroller || e.button !== 0) return;
    if (this.scroller.win.getSelection()?.toString()) return;
    const y = e.clientY;
    const f = this.frames.find((fr) => {
      const r = fr.el.getBoundingClientRect();
      return r.height > 0 && y >= r.top && y < r.bottom;
    });
    if (!f || (f.state !== "rendered" && f.state !== "placeholder")) return;
    void this.editInNormalView(f, e, this.blockAtY(f, y));
  }
  /** The innermost block of the note's text level with a height on screen, or the nearest one; null if none. */
  blockAtY(f: Frame, y: number): Element | null {
    let best: Element | null = null;
    let bestDist = Infinity;
    for (const el of Array.from(f.body.querySelectorAll(BLOCK_SELECTOR))) {
      if (el.closest(".internal-embed, .ps-properties")) continue;
      const r = el.getBoundingClientRect();
      if (r.height <= 0) continue;
      const dist = y < r.top ? r.top - y : y >= r.bottom ? y - r.bottom : 0;
      // Later blocks in document order are nested deeper (a list item's paragraph), so ties go to them.
      if (dist <= bestDist) {
        best = el;
        bestDist = dist;
      }
      if (r.top > y && dist > bestDist) break;
    }
    return best;
  }
  /**
   * Switches this tab to Obsidian's normal editor for the note, with the cursor on the line clicked
   * (found from the text clicked, or from where in the note the click was). `block` is the block of the
   * note's text to take the line from, when the click was not on the text itself.
   */
  async editInNormalView(f: Frame, e: MouseEvent | null, block?: Element | null): Promise<void> {
    let line: number | undefined;
    try {
      line = await this.lineAt(f, e, block);
    } catch {
      line = undefined;
    }
    if (isDestroyed(f)) return;
    await this.plugin.openNormal(this.leaf, f.file, { mode: "source", line });
  }
  /** The line of the note under a click in its rendered frame, or undefined. */
  async lineAt(f: Frame, e: MouseEvent | null, blockEl?: Element | null): Promise<number | undefined> {
    if (!e) return undefined;
    const data = await this.app.vault.cachedRead(f.file);
    const target = isElement(e.target) ? e.target : null;
    const block = blockEl !== undefined ? blockEl : target?.closest(BLOCK_SELECTOR);
    const found = lineOfBlockText(data, block?.textContent ?? "");
    if (found !== null) return found;
    const lines = data.split("\n");
    const box = f.body.getBoundingClientRect();
    if (box.height <= 0) return undefined;
    const frac = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height));
    return Math.min(lines.length - 1, Math.round(frac * (lines.length - 1)));
  }
  /**
   * Line in the file of a rendered task checkbox, or null if it cannot be determined safely.
   * Rendered list items number their lines relative to their own list, not to the note, so the
   * checkbox's position among the note's rendered tasks is matched with the tasks in Obsidian's
   * metadata cache, whose positions are lines in the file.
   */
  taskLineOf(f: Frame, cb: HTMLInputElement): number | null {
    const items = this.app.metadataCache.getFileCache(f.file)?.listItems ?? [];
    const tasks = items.filter((it) => it.task !== undefined);
    const boxes = Array.from(f.body.querySelectorAll<HTMLInputElement>("input.task-list-item-checkbox")).filter((el) => !el.closest(".internal-embed, .ps-properties"));
    const i = boxes.indexOf(cb);
    if (i < 0) return null;
    // A large note that is only partly rendered shows its first tasks; otherwise the counts must match.
    const truncated = !!f.body.querySelector(".ps-more");
    if (truncated ? boxes.length > tasks.length : boxes.length !== tasks.length) return null;
    return tasks[i].position.start.line;
  }
  async toggleTask(f: Frame, cb: HTMLInputElement, e: MouseEvent): Promise<void> {
    const line = this.taskLineOf(f, cb);
    if (line === null) {
      await this.editInNormalView(f, e);
      return;
    }
    let changed = false;
    await this.app.vault.process(f.file, (data) => {
      const next = toggleTaskLine(data, line);
      if (next === null) return data;
      changed = true;
      return next;
    });
    // If the line cannot be identified, open the note for editing instead of silently doing nothing.
    if (!changed) await this.editInNormalView(f, e);
  }
  async openInTab(file: TFile, newLeaf: PaneType | boolean): Promise<void> {
    const leaf = this.app.workspace.getLeaf(newLeaf);
    await this.plugin.openNormal(leaf, file);
  }
  /** The menu of a note title: open it, then the file menu of Obsidian and other plugins. */
  showFileMenu(file: TFile, evt: MouseEvent): void {
    evt.preventDefault();
    const menu = new Menu();
    menu.addItem((i) => i.setSection("open").setTitle(t("menuOpenInNewTab")).setIcon("file-plus").onClick(() => void this.openInTab(file, "tab")));
    if (!Platform.isPhone) {
      menu.addItem((i) => i.setSection("open").setTitle(t("menuOpenToRight")).setIcon("separator-vertical").onClick(() => void this.openInTab(file, "split")));
    }
    menu.addItem((i) => i.setSection("open").setTitle(t("menuOpenFromNote")).setIcon("scroll-text").onClick(() => void this.plugin.openView(file)));
    this.addFileItems(menu, file, "page-strider-title");
    menu.showAtMouseEvent(evt);
  }
  /** Dragging a title drags the note, as from the file explorer (drop it into a note for a link, or onto a tab). */
  onTitleDragStart(e: DragEvent, file: TFile): void {
    if (startFileDrag(this.app, e, file)) return;
    const link = this.app.fileManager.generateMarkdownLink(file, "");
    e.dataTransfer?.setData("text/plain", link);
  }
  // ---------- Find in page ----------
  buildFindBar(c: HTMLElement): void {
    this.findEl = c.createDiv({ cls: "ps-find ps-hidden", attr: { role: "search" } });
    this.findInput = this.findEl.createEl("input", {
      type: "search",
      cls: "ps-find-input",
      attr: { placeholder: t("findPlaceholder"), "aria-label": t("findInPage"), spellcheck: "false" },
    });
    this.findCount = this.findEl.createDiv({ cls: "ps-find-count", attr: { "aria-live": "polite" } });
    const button = (icon: string, label: string, onClick: () => void) => {
      const b = this.findEl.createDiv({ cls: "clickable-icon ps-find-button", attr: { role: "button", tabindex: "0", "aria-label": label } });
      setIcon(b, icon);
      b.addEventListener("click", onClick);
      b.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      });
    };
    button("arrow-up", t("findPrev"), () => void this.findStep(-1));
    button("arrow-down", t("findNext"), () => void this.findStep(1));
    button("x", t("findClose"), () => this.closeFind());
    const run = debounce(() => void this.runFind(this.findInput.value), 250, true);
    this.findInput.addEventListener("input", () => run());
    this.findInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (this.findInput.value !== this.find.query) void this.runFind(this.findInput.value);
        else void this.findStep(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.closeFind();
      }
    });
  }
  openFind(): void {
    this.ensureDom();
    this.findOpen = true;
    this.findEl.removeClass("ps-hidden");
    this.findInput.focus();
    this.findInput.select();
    if (this.findInput.value && this.findInput.value === this.find.query) this.schedulePaint();
  }
  closeFind(): void {
    this.findOpen = false;
    this.find.gen++;
    this.findEl.addClass("ps-hidden");
    this.clearHighlights();
    this.find.query = "";
    this.find.notes = [];
    this.findCount.setText("");
    this.scroller.focus({ preventScroll: true });
  }
  /** Looks for the query in every note in range, then shows the first match from the note on screen onward. */
  async runFind(query: string): Promise<void> {
    const gen = ++this.find.gen;
    this.find.query = query;
    this.find.notes = [];
    if (!query) {
      this.clearHighlights();
      this.findCount.setText("");
      return;
    }
    this.findCount.setText(t("findSearching"));
    const notes: TFile[] = [];
    for (const file of this.order) {
      let text: string;
      try {
        text = await this.app.vault.cachedRead(file);
      } catch {
        continue;
      }
      if (gen !== this.find.gen) return;
      const searched = this.settings.showFrontmatter ? text : splitFrontmatter(text).body;
      if (findAll(searched, query).length) notes.push(file);
    }
    if (gen !== this.find.gen) return;
    this.find.notes = notes;
    if (!notes.length) {
      this.clearHighlights();
      this.findCount.setText(t("findNone"));
      return;
    }
    const here = this.current ? this.orderIndex.get(this.current.file) ?? 0 : 0;
    const from = notes.findIndex((f) => (this.orderIndex.get(f) ?? 0) >= here);
    await this.showMatch(from < 0 ? 0 : from, 0, 1, gen);
  }
  /** Moves to the next (1) or previous (-1) match, into the next note with one when this note has no more. */
  async findStep(dir: 1 | -1): Promise<void> {
    const { notes, noteIdx, matchIdx } = this.find;
    if (!notes.length) {
      if (this.findInput.value) await this.runFind(this.findInput.value);
      return;
    }
    const f = this.frames.find((x) => x.file === notes[noteIdx]);
    const n = f && f.state === "rendered" ? this.rangesIn(f).length : 0;
    const next = matchIdx + dir;
    if (f && next >= 0 && next < n) await this.showMatch(noteIdx, next, dir, this.find.gen);
    else await this.showMatch((noteIdx + dir + notes.length) % notes.length, dir > 0 ? 0 : -1, dir, this.find.gen);
  }
  /**
   * Shows match `matchIdx` (-1: the last) of note `noteIdx` of the results, loading the note into the page first.
   * A note whose match is not in its rendered text (for example only in a link target) is passed over.
   */
  async showMatch(noteIdx: number, matchIdx: number, dir: 1 | -1, gen: number): Promise<void> {
    const notes = this.find.notes;
    for (let tries = 0; tries < notes.length; tries++) {
      const f = await this.ensureFrame(notes[noteIdx]);
      if (gen !== this.find.gen) return;
      let ranges = f ? this.rangesIn(f) : [];
      if (f && !ranges.length && !f.showAll && f.body.querySelector(".ps-more")) {
        f.showAll = true;
        await this.renderFrame(f);
        if (gen !== this.find.gen) return;
        ranges = this.rangesIn(f);
      }
      if (f && ranges.length) {
        const mi = matchIdx < 0 ? ranges.length - 1 : Math.min(matchIdx, ranges.length - 1);
        this.find.noteIdx = noteIdx;
        this.find.matchIdx = mi;
        this.scrollToRange(ranges[mi]);
        this.paintHighlights();
        this.findCount.setText(t("findCount", mi + 1, ranges.length, noteIdx + 1, notes.length));
        return;
      }
      noteIdx = (noteIdx + dir + notes.length) % notes.length;
      matchIdx = dir > 0 ? 0 : -1;
    }
    this.clearHighlights();
    this.findCount.setText(t("findNone"));
  }
  /** The frame of a note, loading it next to the page or rebuilding the page around it, and rendered. */
  async ensureFrame(file: TFile): Promise<Frame | null> {
    let f = this.frames.find((x) => x.file === file && x.state !== "destroyed");
    if (!f) {
      const first = this.frames[0] as Frame | undefined;
      const last = this.frames[this.frames.length - 1] as Frame | undefined;
      if (last && this.neighbor(last.file, 1) === file) f = await this.insertFrame(file, "after");
      else if (first && this.neighbor(first.file, -1) === file) f = await this.insertFrame(file, "before");
      else {
        await this.start(file.path, 0);
        f = this.frames.find((x) => x.file === file);
      }
    }
    if (f && f.state !== "rendered") await this.renderFrame(f);
    return f && isRendered(f) ? f : null;
  }
  /** Ranges of the query's matches in a rendered frame's text. */
  rangesIn(f: Frame): Range[] {
    const q = this.find.query;
    if (!q || f.state !== "rendered") return [];
    const doc = f.body.doc;
    const walker = doc.createTreeWalker(f.body, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    const starts: number[] = [];
    let text = "";
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const tn = n as Text;
      if (tn.parentElement?.closest(".ps-more, .copy-code-button")) continue;
      nodes.push(tn);
      starts.push(text.length);
      text += tn.data;
    }
    const at = (pos: number): [Text, number] | null => {
      let lo = 0;
      let hi = nodes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= pos) lo = mid;
        else hi = mid - 1;
      }
      const node = nodes[lo] as Text | undefined;
      return node ? [node, Math.min(pos - starts[lo], node.length)] : null;
    };
    const out: Range[] = [];
    for (const s of findAll(text, q)) {
      const a = at(s);
      const b = at(s + q.length - 1);
      if (!a || !b) continue;
      const r = doc.createRange();
      r.setStart(a[0], a[1]);
      r.setEnd(b[0], b[1] + 1);
      out.push(r);
    }
    return out;
  }
  scrollToRange(r: Range): void {
    const rect = r.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    if (rect.top >= s.top + 40 && rect.bottom <= s.bottom - 40) return;
    this.scrollByPx(rect.top - (s.top + s.height / 3));
  }
  schedulePaint(): void {
    if (this.paintPending) return;
    this.paintPending = true;
    window.requestAnimationFrame(() => {
      this.paintPending = false;
      if (this.findOpen) this.paintHighlights();
    });
  }
  /**
   * Highlights every match in the rendered notes, and the current one more strongly, with the CSS Custom Highlight
   * API. Where it is not available, the current match is selected instead.
   */
  paintHighlights(): void {
    const win = this.containerEl.win;
    const current = this.currentRange();
    const HighlightCtor = (win as unknown as { Highlight?: typeof Highlight }).Highlight;
    const registry = highlightRegistry(win);
    if (typeof HighlightCtor === "function" && registry) {
      const all: Range[] = [];
      for (const f of this.frames) if (f.state === "rendered") all.push(...this.rangesIn(f));
      registry.set("ps-find", new HighlightCtor(...all));
      if (current) registry.set("ps-find-current", new HighlightCtor(current));
      else registry.delete("ps-find-current");
      return;
    }
    if (current) {
      const sel = win.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(current);
    }
  }
  currentRange(): Range | null {
    const { notes, noteIdx, matchIdx } = this.find;
    const f = this.frames.find((x) => x.file === notes[noteIdx]);
    if (!f) return null;
    return this.rangesIn(f)[matchIdx] ?? null;
  }
  clearHighlights(): void {
    const registry = highlightRegistry(this.containerEl.win);
    registry?.delete("ps-find");
    registry?.delete("ps-find-current");
  }
  // ---------- Combine into one note ----------
  /**
   * Writes the notes in range into one new note (each note's title as a heading, without frontmatter) and opens it
   * in a normal tab, where it can be printed or exported to PDF. `folder` overrides where it is created.
   */
  async combineToNote(folder?: TFolder): Promise<TFile | null> {
    const files = this.order.slice();
    if (!files.length) return null;
    const notes: { title: string; text: string }[] = [];
    for (const f of files) {
      try {
        notes.push({ title: f.basename, text: await this.app.vault.cachedRead(f) });
      } catch {
        // A note that cannot be read is left out.
      }
    }
    const scope = this.effectiveCrossFolders || !this.scopeFolder || this.scopeFolder.isRoot() ? this.app.vault.getName() : this.scopeFolder.name;
    const parent = folder ?? this.app.fileManager.getNewFileParent(this.current?.file.path ?? "");
    const dir = parent.isRoot() ? "" : `${parent.path}/`;
    const base = t("combinedName", scope).replace(/[\\/:*?"<>|#^[\]]/g, " ").trim();
    let path = normalizePath(`${dir}${base}.md`);
    for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${dir}${base} ${n}.md`);
    try {
      const file = await this.app.vault.create(path, combineNotes(notes));
      new Notice(t("noticeCombined", notes.length, file.basename));
      await this.openInTab(file, "tab");
      return file;
    } catch (e) {
      new Notice(t("noticeCombineFailed", errorMessage(e)));
      return null;
    }
  }
  // ---------- External changes ----------
  async onModify(file: TAbstractFile): Promise<void> {
    if (/byModified/.test(this.plugin.orderProvider.sortOrder ?? "")) this.scheduleReorder();
    const f = this.frames.find((x) => x.file === file);
    if (!f || !(file instanceof TFile)) return;
    if (f.state === "rendered") await this.renderFrame(f);
  }
  onStructureChange(file: TAbstractFile): void {
    if (!this.app.workspace.layoutReady) return;
    if (file instanceof TFile && file.extension !== "md") return;
    this.scheduleReorder();
  }
  scheduleReorder(): void {
    if (this.reorderTimer) window.clearTimeout(this.reorderTimer);
    this.reorderTimer = window.setTimeout(() => {
      this.reorderTimer = null;
      void this.reorder();
    }, 200);
  }
  /** Basis for computing the order. Within a single folder, keep the folder the view started in. */
  scopeBase(): OrderBase | null {
    if (!this.effectiveCrossFolders && this.scopeFolder) {
      const fo = this.scopeFolder;
      const alive = fo === this.app.vault.getRoot() || this.app.vault.getAbstractFileByPath(fo.path) === fo;
      if (alive) return { parent: fo };
    }
    const base = this.frames.find((f) => this.app.vault.getAbstractFileByPath(f.file.path) === f.file);
    return base?.file ?? this.frames[0]?.file ?? null;
  }
  /** Recompute the order and rebuild around the note at the centre of the view. */
  async reorder(): Promise<void> {
    if (!this.started || !this.frames.length) return;
    if (this.reordering) {
      this.reorderQueued = true;
      return;
    }
    this.reordering = true;
    let res: { restart?: string; changed?: boolean } | null = null;
    try {
      res = await this.reorderCore();
    } finally {
      this.reordering = false;
    }
    if (res?.restart) await this.start(res.restart, 0);
    else if (res?.changed) {
      await this.fill();
      this.updateMarkers();
    }
    if (this.reorderQueued) {
      this.reorderQueued = false;
      this.scheduleReorder();
    }
  }
  async reorderCore(): Promise<{ restart?: string; changed?: boolean } | null> {
    const gen = this.startGen;
    const base = this.scopeBase();
    if (!base) return null;
    const newOrder = this.computeOrder(base);
    this.plugin.lastOrderMethod = this.plugin.orderProvider.method;
    const same = newOrder.length === this.order.length && newOrder.every((x, i) => x === this.order[i]);
    if (same) {
      this.updateAllHeaders();
      this.updateMarkers();
      return null;
    }
    this.setOrder(newOrder);
    this.captureAnchor();
    let anchorFrame: Frame | null = this.anchor?.frame ?? this.current;
    let bi = anchorFrame ? this.frames.indexOf(anchorFrame) : -1;
    if (!anchorFrame || bi < 0 || !this.orderIndex.has(anchorFrame.file)) {
      anchorFrame = null;
      const old = this.frames;
      const c = Math.max(0, bi);
      for (let d = 0; d < old.length && !anchorFrame; d++) {
        for (const j of [c - d, c + d]) {
          const o = old[j] as Frame | undefined;
          if (o && this.orderIndex.has(o.file)) {
            anchorFrame = o;
            break;
          }
        }
      }
      if (!anchorFrame) {
        if (newOrder.length) return { restart: newOrder[0].path };
        for (const f of this.frames) this.destroyFrame(f);
        this.frames = [];
        this.current = null;
        this.anchor = null;
        await loadViewFile(this, null);
        this.topMarker.addClass("ps-hidden");
        this.bottomMarker.addClass("ps-hidden");
        this.emptyEl.setText(t("noNotes"));
        this.plugin.updateStatusBar();
        return null;
      }
      this.anchor = { frame: anchorFrame, offset: this.frameTop(anchorFrame) };
      bi = this.frames.indexOf(anchorFrame);
    }
    const ai = this.orderIndex.get(anchorFrame.file) ?? 0;
    const before = bi;
    const after = this.frames.length - 1 - bi;
    const lo = Math.max(0, ai - before);
    const hi = Math.min(newOrder.length - 1, ai + after);
    const slice = newOrder.slice(lo, hi + 1);
    const byFile = new Map(this.frames.map((f) => [f.file, f]));
    const fresh: Frame[] = [];
    const next = slice.map((file) => {
      const ex = byFile.get(file);
      if (ex && ex.state !== "destroyed") return ex;
      const nf = this.createFrame(file);
      fresh.push(nf);
      return nf;
    });
    const keepSet = new Set(next);
    for (const f of this.frames) {
      if (!keepSet.has(f)) this.destroyFrame(f);
    }
    // Keep the anchor frame in place in the DOM and move the others around it.
    const cur = Array.from(this.framesEl.children);
    const inPlace = cur.length === next.length && next.every((f, i) => cur[i] === f.el);
    if (!inPlace) {
      const pi = next.indexOf(anchorFrame);
      for (let i = 0; i < pi; i++) this.framesEl.insertBefore(next[i].el, anchorFrame.el);
      for (let i = pi + 1; i < next.length; i++) this.framesEl.appendChild(next[i].el);
    }
    this.frames = next;
    this.updateAllHeaders();
    this.restoreAnchor();
    for (const f of fresh) {
      await this.renderFrame(f);
      if (gen !== this.startGen) return null;
    }
    this.restoreAnchor();
    this.updateCurrent(true);
    return { changed: true };
  }
  // ---------- Navigation ----------
  scrollToFrame(f: Frame, smooth = true): void {
    const top = this.scroller.scrollTop + this.frameTop(f);
    if (smooth) {
      this.smoothScrolling = true;
      if (this.smoothTimer) window.clearTimeout(this.smoothTimer);
      this.smoothTimer = window.setTimeout(() => {
        this.smoothScrolling = false;
        if (f.el.isConnected) this.anchor = { frame: f, offset: this.frameTop(f) };
        this.scheduleTick();
      }, 400);
      this.scroller.scrollTo({ top, behavior: "smooth" });
    } else {
      this.smoothScrolling = false;
      this.scroller.scrollTo({ top, behavior: "auto" });
      this.anchor = { frame: f, offset: this.frameTop(f) };
    }
  }
  /** Programmatic scroll; re-captures the anchor immediately. */
  scrollByPx(dy: number): void {
    this.smoothScrolling = false;
    this.scroller.scrollTop += dy;
    this.captureAnchor();
  }
  async moveBy(dir: number): Promise<void> {
    if (!this.current) return;
    const i = this.frames.indexOf(this.current);
    let target = this.frames[i + dir] as Frame | undefined;
    if (!target) {
      const nextFile = this.neighbor(this.current.file, dir);
      if (nextFile) {
        target = await this.insertFrame(nextFile, dir > 0 ? "after" : "before");
        this.updateMarkers();
      }
    }
    if (target) this.scrollToFrame(target);
  }
  async refresh(): Promise<void> {
    if (!this.effectiveCrossFolders && this.current) this.scopeFolder = this.current.file.parent ?? this.app.vault.getRoot();
    this.updateAllHeaders();
    for (const f of this.frames) if (f.state === "rendered") await this.renderFrame(f);
    await this.reorder();
    this.manageRendering();
  }
}
