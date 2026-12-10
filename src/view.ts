import { App, Component, ItemView, Keymap, MarkdownRenderer, Modal, Notice, PaneType, Platform, TAbstractFile, TFile, TFolder, ViewStateResult, WorkspaceLeaf } from "obsidian";
import { EditorOptions, FallbackEditor, NoteEditor, getEmbeddedEditorClass } from "./editor";
import { t } from "./i18n";
import { errorMessage, isElement, isNode, openGlobalSearch, updateLeafHeader, viewTitleEl } from "./internals";
import type { OrderBase } from "./order";
import type PageStrider from "./main";
import type { StriderSettings } from "./settings";

export const VIEW_TYPE = "page-strider";
const SAVE_DELAY_MS = 800;
export function splitFrontmatter(text: string): { fm: string; body: string; fmLines: number } {
  const m = text.match(/^---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/);
  if (!m) return { fm: "", body: text, fmLines: 0 };
  return { fm: m[0], body: text.slice(m[0].length), fmLines: (m[0].match(/\n/g) ?? []).length };
}
type ConflictChoice = "mine" | "theirs";

class ConflictModal extends Modal {
  file: TFile;
  onChoose: (choice: ConflictChoice) => void;
  chosen: boolean;

  constructor(app: App, file: TFile, onChoose: (choice: ConflictChoice) => void) {
    super(app);
    this.file = file;
    this.onChoose = onChoose;
    this.chosen = false;
  }
  override onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(t("conflictTitle"));
    contentEl.createEl("p", {
      text: t("conflictBody", this.file.basename)
    });
    const row = contentEl.createDiv({ cls: "modal-button-container" });
    const mine = row.createEl("button", { text: t("conflictKeepMine"), cls: "mod-cta" });
    const theirs = row.createEl("button", { text: t("conflictLoadTheirs") });
    mine.onclick = () => {
      this.chosen = true;
      this.onChoose("mine");
      this.close();
    };
    theirs.onclick = () => {
      this.chosen = true;
      this.onChoose("theirs");
      this.close();
    };
  }
  override onClose(): void {
    if (!this.chosen) {
      this.chosen = true;
      this.onChoose("mine");
    }
    this.contentEl.empty();
  }
}

export type FrameState = "empty" | "rendered" | "placeholder" | "editing" | "destroyed";

/** One note in the continuous view. */
export interface Frame {
  file: TFile;
  el: HTMLDivElement;
  header: HTMLDivElement;
  folderEl: HTMLDivElement;
  titleEl: HTMLDivElement;
  body: HTMLDivElement;
  state: FrameState;
  component: Component | null;
  token: number;
  showAll: boolean;
  fmLines: number;
}

/** The note being edited in place. */
interface EditSession {
  frame: Frame;
  editor: NoteEditor;
  timer: number | null;
  lastSaved: string | null;
  conflict: boolean;
  saving: boolean;
  saveFailed: boolean;
  modal: Modal | null;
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
  crossFolders?: boolean;
}

export function readState(state: unknown): StriderState {
  if (!state || typeof state !== "object") return {};
  const s = state as Record<string, unknown>;
  const out: StriderState = {};
  if (typeof s.file === "string") out.file = s.file;
  if (typeof s.offset === "number") out.offset = s.offset;
  if (typeof s.subpath === "string") out.subpath = s.subpath;
  if (typeof s.crossFolders === "boolean") out.crossFolders = s.crossFolders;
  return out;
}


export class StriderView extends ItemView {
  plugin: PageStrider;
  frames: Frame[];
  order: TFile[];
  startPath: string | null;
  pendingState: StriderState | null;
  started: boolean;
  current: Frame | null;
  anchor: Anchor | null;
  editing: EditSession | null;
  exitPromise: Promise<void> | null;
  savePromise: Promise<void>;
  filling: boolean;
  reordering: boolean;
  reorderQueued: boolean;
  smoothScrolling: boolean;
  smoothTimer: number | null;
  rafPending: boolean;
  reorderTimer: number | null;
  domReady: boolean;
  overrideCrossFolders: boolean | null;
  startGen: number;
  scopeFolder: TFolder | null;
  reorderDeferred: boolean;
  lastGoodState: { file: string; offset: number } | null;
  declare scroller: HTMLElement;
  declare topMarker: HTMLDivElement;
  declare framesEl: HTMLDivElement;
  declare bottomMarker: HTMLDivElement;
  declare emptyEl: HTMLDivElement;
  declare ro: ResizeObserver;
  /** Header action that ends editing; shown on mobile, where there is no Esc key. */
  doneEl: HTMLElement | null = null;
  /** Hidden text field focused during a tap on mobile, so the soft keyboard opens (see primeKeyboard). */
  keyboardPrimer: HTMLTextAreaElement | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: PageStrider) {
    super(leaf);
    this.plugin = plugin;
    this.frames = [];
    this.order = [];
    this.startPath = null;
    this.pendingState = null;
    this.started = false;
    this.current = null;
    this.anchor = null;
    this.editing = null;
    this.exitPromise = null;
    this.savePromise = Promise.resolve();
    this.filling = false;
    this.reordering = false;
    this.reorderQueued = false;
    this.smoothScrolling = false;
    this.smoothTimer = null;
    this.rafPending = false;
    this.reorderTimer = null;
    this.domReady = false;
    this.navigation = true;
    this.overrideCrossFolders = null;
    this.startGen = 0;
    this.scopeFolder = null;
    this.reorderDeferred = false;
    this.lastGoodState = null;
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
  getDisplayText(): string {
    return this.current ? t("continuousSuffix", this.current.file.basename) : t("pluginName");
  }
  // ---------- View state ----------
  override getState(): Record<string, unknown> {
    const extra: StriderState = this.overrideCrossFolders !== null ? { crossFolders: this.overrideCrossFolders } : {};
    const f = this.current ?? this.frames[0];
    if (!f) return { file: this.pendingState?.file ?? this.startPath, ...extra };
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
    if (state.file) {
      if (!this.domReady) {
        this.pendingState = state;
      } else if (!this.started || state.file !== this.current?.file.path) {
        // Moving to another note in the same tab should be recorded in back/forward history.
        if (this.started && result) result.history = true;
        await this.start(state.file, state.offset ?? 0, state.subpath ?? null);
      } else if (state.subpath && this.current) {
        const off = this.findSubpathOffset(this.current, state.subpath);
        if (off !== null) {
          this.anchor = { frame: this.current, offset: off };
          this.restoreAnchor();
        }
      } else if (typeof state.offset === "number" && this.current && Math.abs(this.frameTop(this.current) - state.offset) > 5) {
        this.anchor = { frame: this.current, offset: state.offset };
        this.restoreAnchor();
      }
    }
    return super.setState(rawState, result);
  }
  override setEphemeralState(eState: unknown): void {
    super.setEphemeralState(eState);
    const subpath = eState && typeof eState === "object" ? (eState as { subpath?: unknown }).subpath : undefined;
    if (typeof subpath === "string" && this.current) {
      const off = this.findSubpathOffset(this.current, subpath);
      if (off !== null) {
        this.anchor = { frame: this.current, offset: off };
        this.restoreAnchor();
      }
    }
  }
  findSubpathOffset(f: Frame, subpath: string | null): number | null {
    if (!subpath || !subpath.startsWith("#")) return null;
    const raw = subpath.slice(1).trim();
    if (!raw || raw.startsWith("^")) return null;
    const headings = Array.from(f.body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
    const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
    const target = norm(raw.split("#").pop() ?? raw);
    const h = headings.find((el) => norm(el.dataset.heading ?? el.textContent ?? "") === target);
    if (!h) return null;
    return -(h.getBoundingClientRect().top - f.el.getBoundingClientRect().top) + 12;
  }
  // ---------- Start and close ----------
  ensureDom(): void {
    if (this.domReady) return;
    const c = this.contentEl;
    c.empty();
    c.addClass("ps-view");
    this.scroller = c;
    this.topMarker = c.createDiv({ cls: "ps-marker ps-marker-top" });
    this.framesEl = c.createDiv({ cls: "ps-frames" });
    this.bottomMarker = c.createDiv({ cls: "ps-marker ps-marker-bottom" });
    this.emptyEl = c.createDiv({ cls: "ps-empty" });
    this.ro = new ResizeObserver((entries) => {
      if (!this.smoothScrolling) this.restoreAnchor();
      // On mobile the view shrinks when the soft keyboard opens; keep the cursor above the keyboard.
      if (Platform.isMobile && this.editing && entries.some((en) => en.target === c)) this.editing.editor.revealCursor();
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
    // Touch counterpart of the wheel handler: pulling down at the top loads the previous note.
    this.registerDomEvent(c, "touchmove", () => {
      if (c.scrollTop <= 1 && this.frames.length > 0) this.scheduleTick();
    }, { passive: true });
    // A tap also fires mousedown (but scrolling does not), so this covers tapping outside on mobile too.
    this.registerDomEvent(c, "mousedown", (e) => this.onMouseDownAnywhere(e), true);
    this.domReady = true;
  }
  override async onOpen(): Promise<void> {
    this.ensureDom();
    this.addAction("file-text", t("switchToNormal"), () => void this.plugin.toggleCurrent(this));
    if (Platform.isMobile) {
      this.doneEl = this.addAction("check", t("doneEditing"), () => void this.exitEdit("done button"));
      this.syncEditingUi();
    }
    this.registerEvent(this.app.vault.on("modify", (f) => void this.onModify(f)));
    this.registerEvent(this.app.vault.on("create", (f) => this.onStructureChange(f)));
    this.registerEvent(this.app.vault.on("rename", (f) => this.onStructureChange(f)));
    this.registerEvent(this.app.vault.on("delete", (f) => this.onDelete(f)));
    if (this.pendingState) {
      const s = this.pendingState;
      this.pendingState = null;
      if (s.file) await this.start(s.file, s.offset ?? 0, s.subpath ?? null);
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
    // Write the text being edited at once: when the plugin unloads, the editor is disposed of before an awaited
    // save could read it.
    this.saveNow();
    await this.forceExitEdit("view closed");
    for (const f of this.frames) this.destroyFrame(f);
    this.frames = [];
    this.ro?.disconnect();
    this.dropKeyboardPrimer();
    this.plugin.updateStatusBar();
  }
  computeOrder(startFile: OrderBase): TFile[] {
    try {
      return this.plugin.orderProvider.notes(startFile, this.effectiveCrossFolders);
    } catch (e) {
      console.error("[Page Strider] order failed", e);
      this.plugin.log("FAIL", `Order could not be computed (${errorMessage(e)}); showing the starting note only`);
      return startFile instanceof TFile ? [startFile] : [];
    }
  }
  async start(path: string, offset = 0, subpath: string | null = null): Promise<void> {
    this.ensureDom();
    // If starts overlap, only the latest one continues.
    const gen = ++this.startGen;
    await this.forceExitEdit("restart");
    if (gen !== this.startGen) return;
    for (const f2 of this.frames) this.destroyFrame(f2);
    this.frames = [];
    this.current = null;
    this.anchor = null;
    this.started = false;
    this.smoothScrolling = false;
    this.reorderDeferred = false;
    this.lastGoodState = null;
    this.emptyEl.setText("");
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      this.startPath = path;
      this.order = [];
      this.scopeFolder = null;
      this.topMarker.addClass("ps-hidden");
      this.bottomMarker.addClass("ps-hidden");
      this.emptyEl.setText(t("startNotFound", path));
      this.plugin.updateStatusBar();
      return;
    }
    this.startPath = file.path;
    this.scopeFolder = file.parent ?? this.app.vault.getRoot();
    this.order = this.computeOrder(file);
    if (!this.order.includes(file)) this.order = [file];
    this.plugin.lastOrderMethod = this.plugin.orderProvider.method;
    const f = this.createFrame(file);
    this.frames = [f];
    this.framesEl.appendChild(f.el);
    await this.renderFrame(f);
    if (gen !== this.startGen) return;
    const subOffset = subpath ? this.findSubpathOffset(f, subpath) : null;
    const initialOffset = subOffset !== null ? subOffset : offset;
    this.anchor = { frame: f, offset: initialOffset };
    this.restoreAnchor();
    this.started = true;
    await this.fill();
    if (gen !== this.startGen) return;
    this.restoreAnchor();
    this.updateCurrent(true);
  }
  /** Always end editing (on restart, out of range or close). Tries to save, then disposes of any remaining editor. */
  async forceExitEdit(reason: string): Promise<void> {
    const ed0 = this.editing;
    if (ed0?.conflict) {
      ed0.modal?.close();
      ed0.conflict = false;
    }
    await this.exitEdit(reason, true);
    if (this.exitPromise) await this.exitPromise;
    const left = this.editing;
    if (!left) return;
    if (left.timer) {
      window.clearTimeout(left.timer);
      left.timer = null;
    }
    left.modal?.close();
    left.conflict = false;
    this.editing = null;
    this.syncEditingUi();
    this.removeChild(left.editor);
    left.editor.destroy();
    left.frame.el.removeClass("ps-is-editing");
    if (left.frame.state === "editing") left.frame.state = "empty";
  }
  // ---------- Note frames ----------
  createFrame(file: TFile): Frame {
    const el = createDiv({ cls: "ps-frame" });
    const header = el.createDiv({ cls: "ps-frame-header" });
    const folderEl = header.createDiv({ cls: "ps-frame-folder" });
    const titleEl = header.createDiv({ cls: "ps-frame-title inline-title" });
    const body = el.createDiv({ cls: "ps-frame-body markdown-rendered" });
    const f: Frame = { file, el, header, folderEl, titleEl, body, state: "empty", component: null, token: 0, showAll: false, fmLines: 0 };
    titleEl.addEventListener("click", (e) => void this.openInTab(f, Keymap.isModEvent(e) || "tab"));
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
    const showFolder = this.effectiveCrossFolders && (!prev || prev.file.parent !== f.file.parent);
    f.folderEl.setText(showFolder ? f.file.parent?.path && f.file.parent.path !== "/" ? f.file.parent.path : t("vaultRoot") : "");
    f.folderEl.toggleClass("ps-hidden", !showFolder);
  }
  updateAllHeaders(): void {
    this.frames.forEach((f, i) => this.updateHeader(f, this.frames[i - 1] ?? null));
  }
  async renderFrame(f: Frame): Promise<void> {
    if (f.state === "editing" || f.state === "destroyed") return;
    const token = ++f.token;
    let text: string;
    try {
      text = await this.app.vault.cachedRead(f.file);
    } catch {
      return;
    }
    if (token !== f.token || this.isGone(f)) return;
    const comp = new Component();
    this.addChild(comp);
    const out = createDiv();
    const { fm, body, fmLines } = splitFrontmatter(text);
    f.fmLines = fmLines;
    try {
      if (this.settings.showFrontmatter && fm) {
        const inner = fm.replace(/^---\r?\n/, "").replace(/(?:\r?\n)?---[ \t]*(?:\r?\n)?$/, "");
        if (inner.trim()) {
          const fmEl = out.createDiv({ cls: "ps-frontmatter" });
          await MarkdownRenderer.render(this.app, "```yaml\n" + inner + "\n```", fmEl, f.file.path, comp);
        }
      }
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
        await MarkdownRenderer.render(this.app, md, out.createDiv(), f.file.path, comp);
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
    if (token !== f.token || this.isGone(f)) {
      this.removeChild(comp);
      return;
    }
    const old = f.component;
    f.body.replaceChildren(...Array.from(out.childNodes));
    f.component = comp;
    if (old) this.removeChild(old);
    f.el.removeClass("ps-placeholder");
    f.state = "rendered";
  }
  /** True once the frame was taken over by the editor or destroyed (the state can change during an await). */
  isGone(f: Frame): boolean {
    return f.state === "editing" || f.state === "destroyed";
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
    const f = this.editing && this.isVisible(this.editing.frame) ? this.editing.frame : this.centerFrame();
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
    const i = this.order.indexOf(file);
    if (i < 0) return null;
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
    this.topMarker.setText(atTop ? t("markerTop", where) : "");
    this.bottomMarker.setText(atBottom ? t("markerBottom", where) : "");
    this.topMarker.toggleClass("ps-hidden", !atTop);
    this.bottomMarker.toggleClass("ps-hidden", !atBottom);
  }
  // ---------- Current note and unrendering ----------
  updateCurrent(force = false): void {
    const f = this.centerFrame();
    if (!f) return;
    if (f === this.current && !force) return;
    this.current = f;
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
      else if (!near && f.state === "editing" && this.settings.autoExitOffscreen) {
        void this.exitEdit("scrolled off screen").then(() => {
          const ni = this.current ? this.frames.indexOf(this.current) : -1;
          const fi = this.frames.indexOf(f);
          if (ni >= 0 && fi >= 0 && Math.abs(fi - ni) > keep) this.releaseFrame(f);
        });
      }
    });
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
    if (el.closest("button, .internal-embed, img, video, audio, iframe, .ps-more, .copy-code-button, .callout-fold")) return;
    if (window.getSelection()?.toString()) return;
    // 1.3.0: a note is edited in Obsidian's own editor, where every plugin and command works as usual.
    void this.editInNormalView(f, e);
  }
  /**
   * Switches this tab to Obsidian's normal editor for the note, with the cursor on the line clicked
   * (found from the text clicked, or from where in the note the click was).
   */
  async editInNormalView(f: Frame, e: MouseEvent | null): Promise<void> {
    if (this.editing) await this.exitEdit("switch to normal view");
    let line: number | undefined;
    try {
      line = await this.lineAt(f, e);
    } catch {
      line = undefined;
    }
    if (f.state === "destroyed") return;
    this.plugin.normalLeaves.set(this.leaf, f.file);
    await this.leaf.openFile(f.file, { active: true, state: { mode: "source" }, eState: line === undefined ? undefined : { line } });
  }
  /** The line of the note under a click in its rendered frame, or undefined. */
  async lineAt(f: Frame, e: MouseEvent | null): Promise<number | undefined> {
    if (!e) return undefined;
    const data = await this.app.vault.cachedRead(f.file);
    const lines = data.split("\n");
    const target = isNode(e.target) && e.target.instanceOf(Element) ? e.target : null;
    const block = target?.closest("p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, .callout-title, dt, dd");
    const text = (block?.textContent ?? "").replace(/\s+/g, " ").trim();
    // Runs of plain text from the block, longest first, as Markdown marks may sit between them in the file.
    const runs = text.split(/[*_`~=[\]()#|>!]+/).map((r) => r.trim()).filter((r) => r.length >= 4).sort((a, b) => b.length - a.length);
    for (const r of runs) {
      const probe = r.slice(0, 40);
      const at = data.indexOf(probe);
      if (at >= 0 && data.indexOf(probe, at + 1) < 0) return data.slice(0, at).split("\n").length - 1;
    }
    const box = f.body.getBoundingClientRect();
    if (box.height <= 0) return undefined;
    const frac = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height));
    return Math.min(lines.length - 1, Math.round(frac * (lines.length - 1)));
  }
  /**
   * On iOS and Android the soft keyboard opens only when a text field is focused during the tap itself.
   * The editor is created after an await, so focus a hidden field now; focus then moves to the editor,
   * and the keyboard stays open.
   */
  primeKeyboard(): void {
    if (!Platform.isMobile) return;
    this.dropKeyboardPrimer();
    const el = this.containerEl.doc.body.createEl("textarea", { cls: "ps-keyboard-primer", attr: { "aria-hidden": "true", tabindex: "-1" } });
    el.focus({ preventScroll: true });
    this.keyboardPrimer = el;
  }
  dropKeyboardPrimer(): void {
    this.keyboardPrimer?.remove();
    this.keyboardPrimer = null;
  }
  /** Shows the header action that ends editing while a note is being edited (mobile only). */
  syncEditingUi(): void {
    this.doneEl?.toggle(!!this.editing);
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
    const boxes = Array.from(f.body.querySelectorAll<HTMLInputElement>("input.task-list-item-checkbox")).filter((el) => !el.closest(".internal-embed, .ps-frontmatter"));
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
    const taskRe = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)(.)\]/;
    let changed = false;
    await this.app.vault.process(f.file, (data) => {
      const eol = data.includes("\r\n") ? "\r\n" : "\n";
      const lines = data.split(/\r?\n/);
      const L = lines[line] as string | undefined;
      if (L != null && taskRe.test(L)) {
        lines[line] = L.replace(taskRe, (_m: string, head: string, c: string) => head + (c === " " ? "x" : " ") + "]");
        changed = true;
        return lines.join(eol);
      }
      return data;
    });
    // If the line cannot be identified, start editing instead of silently doing nothing.
    if (!changed) await this.editInNormalView(f, e);
  }
  onMouseDownAnywhere(e: MouseEvent): void {
    if (!this.editing || this.editing.conflict) return;
    if (isNode(e.target) && this.editing.frame.el.contains(e.target)) return;
    if (e.target === this.scroller && e.offsetX >= this.scroller.clientWidth) return;
    void this.exitEdit("clicked outside");
  }
  async openInTab(f: Frame, newLeaf: PaneType | boolean): Promise<void> {
    if (this.editing?.frame === f) await this.exitEdit("open in normal tab");
    const leaf = this.app.workspace.getLeaf(newLeaf);
    this.plugin.normalLeaves.set(leaf, f.file);
    await leaf.openFile(f.file);
  }
  // ---------- Editing ----------
  async enterEdit(f: Frame, evt: MouseEvent | null): Promise<void> {
    if (this.exitPromise) await this.exitPromise;
    if (this.editing?.frame === f) return;
    if (this.editing) await this.exitEdit("switched note");
    if (this.editing) return;
    if (f.state === "destroyed" || !f.el.isConnected) return;
    let text: string;
    try {
      text = await this.app.vault.read(f.file);
    } catch {
      return;
    }
    if (this.isGone(f) || !f.el.isConnected) return;
    if (this.editing) return;
    this.anchor = { frame: f, offset: this.frameTop(f) };
    f.token++;
    if (f.component) {
      this.removeChild(f.component);
      f.component = null;
    }
    f.body.empty();
    f.el.removeClass("ps-placeholder");
    f.state = "editing";
    f.el.addClass("ps-is-editing");
    const holder = f.body.createDiv({ cls: "ps-editor-holder" });
    let session: EditSession | null = null;
    const opts: EditorOptions = {
      file: f.file,
      leaf: this.leaf,
      value: text,
      onChange: () => this.scheduleSave(),
      onEscape: () => void this.exitEdit("Esc"),
      // 1.2.0: text not saved yet when the editor is disposed of (the tab closed, the plugin disabled or updated,
      // Obsidian quitting) is written now. A conflict waiting for a choice is left as it is.
      onDispose: (last: string) => {
        const s = session;
        if (!s || s.conflict || last === s.lastSaved) return;
        if (s.timer) {
          window.clearTimeout(s.timer);
          s.timer = null;
        }
        if (!(this.app.vault.getAbstractFileByPath(s.frame.file.path) instanceof TFile)) return;
        s.lastSaved = last;
        void this.app.vault.modify(s.frame.file, last).catch((e: unknown) => {
          console.error("[Page Strider] save on close failed", e);
        });
      }
    };
    let ed: NoteEditor | null = null;
    if (this.plugin.editorMode !== "fallback") {
      try {
        const C = getEmbeddedEditorClass(this.app);
        ed = new C(this.app, holder, opts);
        this.addChild(ed);
        this.plugin.editorMode = "embedded";
      } catch (e) {
        console.error("[Page Strider] embedded editor failed", e);
        this.plugin.editorMode = "fallback";
        this.plugin.log("FAIL", `Embedded editor unavailable; using the plain-text editor (${errorMessage(e)})`);
        new Notice(t("noticeFallbackEditor"));
        holder.empty();
        ed = null;
      }
    }
    if (!ed) {
      ed = new FallbackEditor(this.app, holder, opts);
      this.addChild(ed);
    }
    const editor = ed;
    this.editing = { frame: f, editor: ed, timer: null, lastSaved: text, conflict: false, saving: false, saveFailed: false, modal: null };
    session = this.editing;
    this.syncEditingUi();
    this.restoreAnchor();
    const fallbackPos = splitFrontmatter(text).fm.length;
    window.requestAnimationFrame(() => {
      if (this.editing?.editor !== editor) {
        this.dropKeyboardPrimer();
        return;
      }
      this.restoreAnchor();
      editor.placeCursor(evt?.clientX ?? -1, evt?.clientY ?? -1, fallbackPos);
      editor.focus();
      this.dropKeyboardPrimer();
    });
  }
  scheduleSave(): void {
    const ed = this.editing;
    if (!ed) return;
    if (ed.timer) window.clearTimeout(ed.timer);
    ed.timer = window.setTimeout(() => void this.save(), SAVE_DELAY_MS);
  }
  save(): Promise<void> {
    const ed = this.editing;
    if (!ed) return this.savePromise;
    if (ed.timer) {
      window.clearTimeout(ed.timer);
      ed.timer = null;
    }
    this.savePromise = this.savePromise.then(() => this.doSave(ed)).catch(() => {
    });
    return this.savePromise;
  }
  async doSave(ed: EditSession): Promise<void> {
    if (ed.conflict) return;
    // A disposed editor no longer holds the note's text (it may be empty): saving it would erase the note.
    if (ed.editor.isDestroyed()) return;
    ed.saveFailed = false;
    const text = ed.editor.currentText();
    if (text === ed.lastSaved) return;
    if (!(this.app.vault.getAbstractFileByPath(ed.frame.file.path) instanceof TFile)) return;
    const prev = ed.lastSaved;
    ed.lastSaved = text;
    ed.saving = true;
    try {
      await this.app.vault.modify(ed.frame.file, text);
    } catch (e) {
      ed.lastSaved = prev;
      ed.saveFailed = true;
      console.error("[Page Strider] save failed", e);
      this.plugin.log("FAIL", `Save failed (${ed.frame.file.basename}: ${errorMessage(e)})`);
      new Notice(t("noticeSaveFailed", ed.frame.file.basename));
    } finally {
      ed.saving = false;
    }
  }
  /**
   * Writes the text being edited at once, while the editor still holds it: when the view closes, and when the plugin
   * unloads (disabled, updated, or Obsidian quitting), which disposes of the editors.
   */
  saveNow(): void {
    const ed = this.editing;
    if (!ed || ed.conflict || ed.editor.isDestroyed()) return;
    if (ed.timer) {
      window.clearTimeout(ed.timer);
      ed.timer = null;
    }
    const text = ed.editor.currentText();
    if (text === ed.lastSaved) return;
    if (!(this.app.vault.getAbstractFileByPath(ed.frame.file.path) instanceof TFile)) return;
    ed.lastSaved = text;
    void this.app.vault.modify(ed.frame.file, text).catch((e: unknown) => {
      console.error("[Page Strider] save on unload failed", e);
    });
  }
  exitEdit(reason: string, force = false): Promise<void> {
    if (this.exitPromise) return this.exitPromise;
    if (!this.editing) return Promise.resolve();
    this.exitPromise = this.doExit(reason, force).finally(() => {
      this.exitPromise = null;
    });
    return this.exitPromise;
  }
  async doExit(reason: string, force = false): Promise<void> {
    const ed = this.editing;
    if (!ed) return;
    await this.save();
    if (this.editing !== ed) return;
    if (ed.conflict) {
      return;
    }
    // If saving failed, keep the editor open so the text is not lost.
    if (ed.saveFailed && !force) return;
    const f = ed.frame;
    if (this.isVisible(f)) this.anchor = { frame: f, offset: this.frameTop(f) };
    this.editing = null;
    this.syncEditingUi();
    this.removeChild(ed.editor);
    ed.editor.destroy();
    f.el.removeClass("ps-is-editing");
    if (f.state === "editing") f.state = "empty";
    this.plugin.lastExitReason = reason;
    if (f.el.isConnected && this.frames.includes(f)) await this.renderFrame(f);
    this.restoreAnchor();
    if (this.reorderDeferred) {
      this.reorderDeferred = false;
      this.scheduleReorder();
    }
  }
  // ---------- External changes ----------
  async onModify(file: TAbstractFile): Promise<void> {
    const f = this.frames.find((x) => x.file === file);
    if (/byModified/.test(this.plugin.orderProvider.sortOrder ?? "")) {
      // With modified-time sorting every save changes the order; defer rebuilding until editing ends.
      if (this.editing) this.reorderDeferred = true;
      else this.scheduleReorder();
    }
    if (!f || !(file instanceof TFile)) return;
    const ed = this.editing;
    if (ed && ed.frame === f) {
      if (ed.saving || ed.conflict) return;
      let disk: string;
      try {
        disk = await this.app.vault.read(file);
      } catch {
        return;
      }
      if (this.editing !== ed || ed.saving || ed.conflict) return;
      const mine = ed.editor.currentText();
      if (disk === ed.lastSaved || disk === mine) {
        ed.lastSaved = disk;
        return;
      }
      if (mine === ed.lastSaved) {
        // Nothing typed since the last save (a save may still be scheduled, but it would write the same text),
        // so there is nothing to lose: take the new text without asking.
        // Only the part that changed is replaced, so the cursor stays where it was (a plugin writing to the
        // note, such as a game record after every move, would otherwise ask each time).
        ed.lastSaved = disk;
        ed.editor.setText(disk);
        return;
      }
      ed.conflict = true;
      this.plugin.log("INFO", `Note changed externally while editing (${file.basename})`);
      const modal = new ConflictModal(this.app, file, (choice) => void (async () => {
        ed.modal = null;
        if (choice === "theirs") {
          if (this.editing === ed) {
            // The note may have changed again before the choice was made, so read it again.
            let latest = disk;
            try {
              latest = await this.app.vault.read(file);
            } catch {
              // Keep the content read when the conflict was detected.
            }
            if (this.editing === ed) {
              ed.editor.setText(latest);
              ed.lastSaved = latest;
            }
          }
          ed.conflict = false;
        } else {
          ed.conflict = false;
          ed.lastSaved = null;
          if (this.editing === ed) await this.save();
          else if (this.app.vault.getAbstractFileByPath(file.path) instanceof TFile) {
            await this.app.vault.modify(file, mine);
          }
        }
      })());
      ed.modal = modal;
      modal.open();
      return;
    }
    if (f.state === "rendered") await this.renderFrame(f);
  }
  onDelete(file: TAbstractFile): void {
    const ed = this.editing;
    if (ed && ed.frame.file === file) {
      if (ed.timer) window.clearTimeout(ed.timer);
      ed.modal?.close();
      ed.conflict = false;
      this.editing = null;
      this.syncEditingUi();
      this.removeChild(ed.editor);
      ed.editor.destroy();
      ed.frame.el.removeClass("ps-is-editing");
      ed.frame.body.empty();
      if (ed.frame.state === "editing") ed.frame.state = "empty";
      new Notice(t("noticeDeletedWhileEditing", ed.frame.file.basename));
    }
    this.onStructureChange(file);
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
    this.order = newOrder;
    this.captureAnchor();
    let anchorFrame: Frame | null = this.anchor?.frame ?? this.current;
    let bi = anchorFrame ? this.frames.indexOf(anchorFrame) : -1;
    if (!anchorFrame || bi < 0 || !newOrder.includes(anchorFrame.file)) {
      anchorFrame = null;
      const old = this.frames;
      const c = Math.max(0, bi);
      for (let d = 0; d < old.length && !anchorFrame; d++) {
        for (const j of [c - d, c + d]) {
          const o = old[j] as Frame | undefined;
          if (o && newOrder.includes(o.file)) {
            anchorFrame = o;
            break;
          }
        }
      }
      if (!anchorFrame) {
        if (newOrder.length) return { restart: newOrder[0].path };
        await this.forceExitEdit("no notes left");
        if (gen !== this.startGen) return null;
        for (const f of this.frames) this.destroyFrame(f);
        this.frames = [];
        this.current = null;
        this.anchor = null;
        this.topMarker.addClass("ps-hidden");
        this.bottomMarker.addClass("ps-hidden");
        this.emptyEl.setText(t("noNotes"));
        this.plugin.updateStatusBar();
        return null;
      }
      this.anchor = { frame: anchorFrame, offset: this.frameTop(anchorFrame) };
      bi = this.frames.indexOf(anchorFrame);
    }
    const ai = newOrder.indexOf(anchorFrame.file);
    const before = bi;
    const after = this.frames.length - 1 - bi;
    const lo = Math.max(0, ai - before);
    const hi = Math.min(newOrder.length - 1, ai + after);
    const slice = newOrder.slice(lo, hi + 1);
    const byFile = new Map(this.frames.map((f) => [f.file, f]));
    const keepFiles = new Set(slice);
    // End editing of a frame that falls out of range before frames are rebuilt.
    if (this.editing && !keepFiles.has(this.editing.frame.file)) {
      await this.forceExitEdit("out of range after reorder");
      if (gen !== this.startGen) return null;
    }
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
    // Keep the edited (or anchor) frame in place in the DOM; moving it would drop the editor's focus.
    const cur = Array.from(this.framesEl.children);
    const inPlace = cur.length === next.length && next.every((f, i) => cur[i] === f.el);
    if (!inPlace) {
      const pivot = this.editing && keepSet.has(this.editing.frame) ? this.editing.frame : anchorFrame;
      const pi = pivot ? next.indexOf(pivot) : -1;
      if (pivot) for (let i = 0; i < pi; i++) this.framesEl.insertBefore(next[i].el, pivot.el);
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
    let t = this.frames[i + dir] as Frame | undefined;
    if (!t) {
      const nextFile = this.neighbor(this.current.file, dir);
      if (nextFile) {
        t = await this.insertFrame(nextFile, dir > 0 ? "after" : "before");
        this.updateMarkers();
      }
    }
    if (t) this.scrollToFrame(t);
  }
  async refresh(): Promise<void> {
    if (!this.effectiveCrossFolders && this.current) this.scopeFolder = this.current.file.parent ?? this.app.vault.getRoot();
    this.updateAllHeaders();
    for (const f of this.frames) if (f.state === "rendered") await this.renderFrame(f);
    await this.reorder();
    this.manageRendering();
  }
}

