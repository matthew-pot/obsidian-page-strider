import { FileView, MarkdownView, Notice, OpenViewState, Plugin, TFile, TFolder, WorkspaceLeaf, apiVersion } from "obsidian";
import { around } from "monkey-around";
import { liveEditors, diagnoseEmbeddedEditor } from "./editor";
import { VIEW_TYPE, StriderState, StriderView } from "./view";
import { OrderProvider } from "./order";
import { DEFAULT_SETTINGS, StriderSettingTab, StriderSettings, mergeSettings } from "./settings";
import { runSelfTest } from "./selftest";
import { RecoverModal, findEmptiedNotes } from "./recover";
import { t } from "./i18n";
import { FileExplorerView, floatingSplit } from "./internals";

export type LogLevel = "INFO" | "PASS" | "FAIL";
export interface LogEntry {
  level: LogLevel;
  msg: string;
  time: string;
}

const RECENT_CREATE_TTL_MS = 5e3;
export default class PageStrider extends Plugin {
  /**
   * The plugin's own settings. Declared here so that it does not refer to Plugin.settings,
   * which only exists from Obsidian 1.13.0.
   */
  override settings: StriderSettings = { ...DEFAULT_SETTINGS };
  entries: LogEntry[] = [];
  editorMode: "unknown" | "embedded" | "fallback" = "unknown";
  lastOrderMethod = "unknown";
  lastExitReason: string | null = null;
  testing = false;
  layoutReady = false;
  declare orderProvider: OrderProvider;
  statusEl: HTMLElement | null = null;
  normalLeaves = new WeakMap<WorkspaceLeaf, TFile>();
  convertingLeaves = new WeakSet<WorkspaceLeaf>();
  recentlyCreated = new Map<TFile, number>();
  leafUnpatch: (() => void) | null = null;
  explorerUnpatch: (() => void) | null = null;
  patchedView: FileExplorerView | null = null;
  lastSortOrder: string | null = null;
  /** True once the notes emptied by an update from 1.1.x or earlier have been looked for (1.2.1). */
  recoveryChecked = false;

  override async onload(): Promise<void> {
    const loadedAt = Date.now();
    this.entries = [];
    this.editorMode = "unknown";
    this.lastOrderMethod = "unknown";
    this.testing = false;
    this.layoutReady = false;
    await this.loadSettings();
    this.orderProvider = new OrderProvider(this.app);
    this.registerView(VIEW_TYPE, (leaf) => new StriderView(leaf, this));
    this.registerHoverLinkSource(VIEW_TYPE, { display: "Page Strider", defaultMod: true });
    this.addSettingTab(new StriderSettingTab(this.app, this));
    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("ps-status");
    this.updateStatusBar();
    this.normalLeaves = new WeakMap();
    this.convertingLeaves = new WeakSet();
    this.recentlyCreated = new Map();
    this.patchLeafOpenFile();
    this.addRibbonIcon("scroll-text", t("toggleView"), () => void this.toggleCurrent());
    this.addCommand({
      id: "toggle",
      name: t("toggleView"),
      checkCallback: (checking: boolean) => {
        const leaf = this.getTargetMainLeaf();
        const ok = !!(leaf && (leaf.view instanceof StriderView || this.getMarkdownLeafFile(leaf)?.extension === "md"));
        if (ok && !checking) void this.toggleCurrent();
        return ok;
      }
    });
    this.addCommand({
      id: "open-from-current",
      name: t("openFromCurrent"),
      checkCallback: (checking: boolean) => {
        const file = this.getCurrentTargetFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.openView(file);
        return true;
      }
    });
    this.addCommand({
      id: "next-note",
      name: t("nextNote"),
      checkCallback: (checking: boolean) => this.withActiveView(checking, (v) => void v.moveBy(1))
    });
    this.addCommand({
      id: "prev-note",
      name: t("prevNote"),
      checkCallback: (checking: boolean) => this.withActiveView(checking, (v) => void v.moveBy(-1))
    });
    this.addCommand({
      id: "open-current-in-tab",
      name: t("openCurrentInTab"),
      checkCallback: (checking: boolean) => this.withActiveView(checking, (v) => {
        if (v.current) void v.openInTab(v.current, "tab");
      })
    });
    this.addCommand({ id: "self-test", name: t("runSelfTest"), callback: () => void this.runSelfTest() });
    this.addCommand({ id: "copy-report", name: t("copyReport"), callback: () => void this.copyReport() });
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFolder) {
          const first = this.orderProvider.notes({ parent: file }, false)[0];
          if (!first) return;
          menu.addItem((i) => i.setTitle(t("menuOpenFolder")).setIcon("scroll-text").onClick(() => void this.openView(first)));
        } else if (file instanceof TFile && file.extension === "md") {
          menu.addItem((i) => i.setTitle(t("menuOpenFromNote")).setIcon("scroll-text").onClick(() => void this.openView(file)));
        }
      })
    );
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      this.updateStatusBar();
      this.checkSortOrder();
      if (this.layoutReady && leaf) this.maybeConvertLeaf(leaf);
    }));
    this.registerEvent(this.app.workspace.on("layout-change", () => {
      this.patchLeafOpenFile();
      this.patchExplorer();
      if (this.layoutReady) this.convertAllMarkdownLeaves();
    }));
    this.app.workspace.onLayoutReady(() => {
      this.layoutReady = true;
      this.patchLeafOpenFile();
      this.registerEvent(this.app.vault.on("create", (f) => {
        if (f instanceof TFile && !this.testing) {
          const now = Date.now();
          this.recentlyCreated.set(f, now);
          for (const [k, ts] of this.recentlyCreated) {
            if (now - ts > RECENT_CREATE_TTL_MS) this.recentlyCreated.delete(k);
          }
        }
      }));
      this.registerEvent(this.app.workspace.on("file-open", () => {
        this.convertAllMarkdownLeaves();
      }));
      this.convertAllMarkdownLeaves();
      this.patchExplorer();
      const d = diagnoseEmbeddedEditor(this.app);
      if (d.ok) {
        this.editorMode = "embedded";
        this.log("INFO", "Self-check: embedded editor available");
      } else {
        this.editorMode = "fallback";
        this.log("FAIL", `Self-check: embedded editor unavailable (${d.error}); editing will use the plain-text editor`);
      }
      this.lastSortOrder = this.orderProvider.readSortOrder();
      if (!this.recoveryChecked) void this.offerRecovery(loadedAt);
    });
    this.log("INFO", `Loaded Page Strider ${this.manifest.version}, Obsidian apiVersion=${apiVersion}`);
  }
  override onunload(): void {
    this.leafUnpatch?.();
    this.leafUnpatch = null;
    this.explorerUnpatch?.();
    this.explorerUnpatch = null;
    // Save what is being edited before the editors are disposed of (1.2.0: before, the note could be saved empty).
    for (const v of this.getViews()) v.saveNow();
    for (const ed of [...liveEditors]) ed.destroy();
    this.recentlyCreated.clear();
  }
  runSelfTest(): Promise<void> {
    return runSelfTest(this);
  }
  async loadSettings(): Promise<void> {
    const data: unknown = await this.loadData();
    this.settings = mergeSettings(data);
    this.recoveryChecked = !!data && typeof data === "object" && (data as { recoveryChecked?: unknown }).recoveryChecked === true;
  }
  async saveSettings(): Promise<void> {
    await this.saveData({ ...this.settings, recoveryChecked: this.recoveryChecked });
  }
  /**
   * The first load after updating from 1.1.x or earlier: the old version, unloaded by the update, could save a note
   * being edited as empty. Such notes are offered back from File recovery.
   */
  async offerRecovery(loadedAt: number): Promise<void> {
    try {
      const notes = await findEmptiedNotes(this.app, loadedAt);
      this.log("INFO", `Recovery check: ${notes.length} emptied note(s) found`);
      if (notes.length) new RecoverModal(this.app, notes).open();
    } catch (e) {
      this.log("FAIL", `Recovery check failed (${e instanceof Error ? e.message : String(e)})`);
    }
    this.recoveryChecked = true;
    await this.saveSettings();
  }
  /** Open continuous views, looked up from the workspace instead of being stored on the plugin. */
  getViews(): StriderView[] {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view).filter((v): v is StriderView => v instanceof StriderView);
  }
  refreshViews(): void {
    for (const v of this.getViews()) void v.refresh();
  }
  withActiveView(checking: boolean, fn: (v: StriderView) => void): boolean {
    const v = this.app.workspace.getActiveViewOfType(StriderView);
    if (!v) return false;
    if (!checking) fn(v);
    return true;
  }
  isMainAreaLeaf(leaf: WorkspaceLeaf | null | undefined): leaf is WorkspaceLeaf {
    if (!leaf) return false;
    const root = leaf.getRoot() as unknown;
    if (!root) return false;
    if (root === this.app.workspace.leftSplit || root === this.app.workspace.rightSplit) return false;
    const floating = floatingSplit(this.app);
    return root === this.app.workspace.rootSplit || (floating != null && root === floating);
  }
  isRecentlyCreated(file: TFile): boolean {
    if (this.testing) return false;
    const t = this.recentlyCreated.get(file);
    if (!t) return false;
    if (Date.now() - t < RECENT_CREATE_TTL_MS) return true;
    this.recentlyCreated.delete(file);
    return false;
  }
  getMarkdownLeafFile(leaf: WorkspaceLeaf | null | undefined): TFile | null {
    if (!leaf || leaf.isDeferred) return null;
    const viewType = leaf.view.getViewType();
    if (viewType !== "markdown") return null;
    if (leaf.view instanceof FileView && leaf.view.file instanceof TFile) return leaf.view.file;
    const path = leaf.getViewState().state?.file;
    if (typeof path === "string") {
      const af = this.app.vault.getAbstractFileByPath(path);
      if (af instanceof TFile) return af;
    }
    return null;
  }
  getMainLeaves(): WorkspaceLeaf[] {
    const out: WorkspaceLeaf[] = [];
    const seen = new Set<WorkspaceLeaf>();
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (seen.has(leaf)) return;
      seen.add(leaf);
      if (this.isMainAreaLeaf(leaf)) out.push(leaf);
    });
    return out;
  }
  getTargetMainLeaf(): WorkspaceLeaf | null {
    const ws = this.app.workspace;
    const active = ws.getActiveViewOfType(StriderView)?.leaf ?? ws.getActiveViewOfType(MarkdownView)?.leaf ?? null;
    if (this.isMainAreaLeaf(active)) return active;
    const recent = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    if (this.isMainAreaLeaf(recent)) return recent;
    return this.getMainLeaves()[0] ?? null;
  }
  getCurrentTargetFile(): TFile | null {
    const sv = this.app.workspace.getActiveViewOfType(StriderView);
    if (sv?.current?.file) return sv.current.file;
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile instanceof TFile) return activeFile;
    const leaf = this.getTargetMainLeaf();
    if (leaf?.view instanceof StriderView) return leaf.view.current?.file ?? null;
    return this.getMarkdownLeafFile(leaf);
  }
  shouldOpenInStrider(leaf: WorkspaceLeaf, file: unknown, openState: OpenViewState | undefined): file is TFile {
    if (!this.settings.autoOpen || this.testing) return false;
    if (!(file instanceof TFile) || file.extension !== "md") return false;
    if (!this.isMainAreaLeaf(leaf)) return false;
    const normalFile = this.normalLeaves.get(leaf);
    if (normalFile) {
      if (normalFile === file) return false;
      this.normalLeaves.delete(leaf);
    }
    if (this.isRecentlyCreated(file)) {
      this.normalLeaves.set(leaf, file);
      return false;
    }
    // A plugin that opens a note to edit it asks for the source mode: it gets the normal view and its editor.
    const mode = (openState?.state as { mode?: unknown } | undefined)?.mode;
    if (mode === "source") {
      this.normalLeaves.set(leaf, file);
      return false;
    }
    const rawSub = openState?.eState?.subpath;
    if ((typeof rawSub === "string" && rawSub.startsWith("#^")) || openState?.eState?.match) {
      this.normalLeaves.set(leaf, file);
      return false;
    }
    return true;
  }
  /** Wraps WorkspaceLeaf.openFile so notes open directly in continuous view. */
  patchLeafOpenFile(): void {
    if (this.leafUnpatch) return;
    const sampleLeaf = this.app.workspace.getMostRecentLeaf() ?? this.orderProvider?.explorerLeaf() ?? this.getMainLeaves()[0] ?? null;
    const proto = (typeof WorkspaceLeaf === "function" ? WorkspaceLeaf.prototype : null)
      ?? (sampleLeaf ? Object.getPrototypeOf(sampleLeaf) as WorkspaceLeaf : null);
    if (!proto || typeof proto.openFile !== "function") return;
    const shouldOpen = (leaf: WorkspaceLeaf, file: TFile, openState: OpenViewState | undefined) => this.shouldOpenInStrider(leaf, file, openState);
    this.leafUnpatch = around(proto, {
      openFile: (old) => async function(this: WorkspaceLeaf, file: TFile, openState?: OpenViewState): Promise<void> {
        if (shouldOpen(this, file, openState)) {
          const active = openState?.active ?? true;
          const rawSub = openState?.eState?.subpath;
          const subpath = typeof rawSub === "string" ? rawSub : void 0;
          const state: StriderState = { file: file.path, offset: 0, subpath };
          await this.setViewState({ type: VIEW_TYPE, active, state: { ...state } }, openState?.eState);
          return;
        }
        return old.call(this, file, openState);
      }
    });
  }
  /** Converts Markdown tabs (at startup, on enable, after history navigation) to continuous view. */
  convertAllMarkdownLeaves(): void {
    if (!this.settings.autoOpen || this.testing) return;
    for (const leaf of this.getMainLeaves()) {
      this.maybeConvertLeaf(leaf);
    }
  }
  maybeConvertLeaf(leaf: WorkspaceLeaf): void {
    if (!this.settings.autoOpen || this.testing) return;
    if (!this.isMainAreaLeaf(leaf) || leaf.isDeferred) return;
    if (this.convertingLeaves.has(leaf)) return;
    const file = this.getMarkdownLeafFile(leaf);
    if (!file || file.extension !== "md") return;
    const normalFile = this.normalLeaves.get(leaf);
    if (normalFile) {
      if (normalFile === file) return;
      this.normalLeaves.delete(leaf);
    }
    if (this.isRecentlyCreated(file)) {
      this.normalLeaves.set(leaf, file);
      return;
    }
    const rawSub = leaf.getViewState().state?.subpath;
    const subpath = typeof rawSub === "string" ? rawSub : undefined;
    if (subpath?.startsWith("#^")) {
      this.normalLeaves.set(leaf, file);
      return;
    }
    const isActive = this.app.workspace.getActiveViewOfType(MarkdownView)?.leaf === leaf;
    this.convertingLeaves.add(leaf);
    window.setTimeout(() => void (async () => {
      try {
        if (!this.settings.autoOpen || this.testing) return;
        if (this.normalLeaves.get(leaf) === file) return;
        if (leaf.view.getViewType() !== "markdown") return;
        const state: StriderState = { file: file.path, offset: 0, subpath };
        await leaf.setViewState({ type: VIEW_TYPE, active: isActive, state: { ...state } });
      } finally {
        this.convertingLeaves.delete(leaf);
      }
    })(), 0);
  }
  /** Toggles the current tab between continuous and normal view. */
  async toggleCurrent(view: StriderView | null = null): Promise<void> {
    let sv = view ?? this.app.workspace.getActiveViewOfType(StriderView);
    if (!sv) {
      const target = this.getTargetMainLeaf();
      if (target?.view instanceof StriderView) sv = target.view;
    }
    if (sv) {
      const file2 = sv.current?.file;
      await sv.exitEdit("switch to normal view");
      const leaf = sv.leaf;
      if (file2) {
        this.normalLeaves.set(leaf, file2);
        await leaf.openFile(file2);
      }
      return;
    }
    let leaf: WorkspaceLeaf | null = this.app.workspace.getActiveViewOfType(MarkdownView)?.leaf ?? null;
    if (!leaf) {
      const target = this.getTargetMainLeaf();
      if (target && this.getMarkdownLeafFile(target)) leaf = target;
    }
    const file = this.getMarkdownLeafFile(leaf);
    if (!leaf || !file || file.extension !== "md") {
      new Notice(t("noticeOpenNoteFirst"));
      return;
    }
    this.normalLeaves.delete(leaf);
    await leaf.setViewState({ type: VIEW_TYPE, active: true, state: { file: file.path, offset: 0 } });
  }
  async openView(file: TFile, extraState: StriderState = {}): Promise<WorkspaceLeaf> {
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE, active: true, state: { file: file.path, offset: 0, ...extraState } });
    await this.app.workspace.revealLeaf(leaf);
    return leaf;
  }
  // Rebuild when the file explorer's sort order changes.
  patchExplorer(): void {
    const view = this.orderProvider.explorerView();
    if (!view) return;
    if (this.patchedView === view) return;
    this.explorerUnpatch?.();
    this.patchedView = view;
    const onSort = () => window.setTimeout(() => this.checkSortOrder(true), 50);
    this.explorerUnpatch = around(view, {
      requestSort: (old) => function(this: FileExplorerView, ...args: unknown[]) {
        const r = old.apply(this, args);
        onSort();
        return r;
      }
    });
  }
  checkSortOrder(force = false): void {
    const so = this.orderProvider.readSortOrder();
    if (force || so !== this.lastSortOrder) {
      this.lastSortOrder = so;
      for (const v of this.getViews()) v.scheduleReorder();
    }
  }
  updateStatusBar(view?: StriderView): void {
    if (!this.statusEl) return;
    const v = view ?? this.app.workspace.getActiveViewOfType(StriderView);
    if (!v || !v.current) {
      this.statusEl.setText("");
      this.statusEl.toggle(false);
      return;
    }
    const i = v.order.indexOf(v.current.file);
    this.statusEl.toggle(true);
    this.statusEl.setText(t("statusBar", v.current.file.basename, i + 1, v.order.length));
    this.statusEl.setAttr("title", t("statusBarTitle", this.lastOrderMethod));
  }
  log(level: LogLevel, msg: string): void {
    const time = new Date().toLocaleTimeString();
    this.entries.push({ level, msg, time });
    if (this.entries.length > 500) this.entries.shift();
    // Entries go to the diagnostic report; only failures are written to the console.
    if (level === "FAIL") console.error(`[Page Strider] ${msg}`);
  }
  reportText(fromIndex = 0): string {
    const head = [
      `Page Strider ${this.manifest.version} / apiVersion ${apiVersion}`,
      `Editor: ${this.editorMode === "embedded" ? "embedded" : this.editorMode === "fallback" ? "plain-text fallback" : "unknown"}`,
      `Order: ${this.lastOrderMethod} (sort setting=${this.orderProvider.readSortOrder() ?? "unreadable"})`,
      `Settings: ${JSON.stringify(this.settings)}`
    ];
    const lines = this.entries.slice(fromIndex).map((e) => `${e.time} [${e.level}] ${e.msg}`);
    return [...head, "", ...lines].join("\n");
  }
  async copyReport(fromIndex = 0): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.reportText(fromIndex));
      new Notice(t("noticeReportCopied"));
    } catch {
      new Notice(t("noticeReportCopyFailed"));
    }
  }
}
