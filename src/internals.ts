/**
 * Typed access to the parts of Obsidian that Page Strider uses but that are not in the public API.
 * Every accessor checks that the member exists and degrades to "not available" when it does not.
 */
import { App, FileView, TAbstractFile, TFile, TFolder, View, WorkspaceLeaf } from "obsidian";

/** Sort settings of the core file explorer. */
export const SORT_ORDERS = [
  "alphabetical",
  "alphabeticalReverse",
  "byModifiedTime",
  "byModifiedTimeReverse",
  "byCreatedTime",
  "byCreatedTimeReverse",
] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

export function isSortOrder(s: unknown): s is SortOrder {
  return typeof s === "string" && (SORT_ORDERS as readonly string[]).includes(s);
}

/** The core file explorer view (internal). */
export interface FileExplorerView extends View {
  getSortedFolderItems(folder: TFolder): unknown;
  requestSort(...args: unknown[]): unknown;
  sortOrder?: unknown;
}

export function asFileExplorerView(view: View | null | undefined): FileExplorerView | null {
  if (!view) return null;
  const v = view as Partial<FileExplorerView>;
  return typeof v.getSortedFolderItems === "function" && typeof v.requestSort === "function" ? (view as FileExplorerView) : null;
}

/** Files returned by the file explorer's getSortedFolderItems(), skipping anything unexpected. */
export function sortedItemFiles(items: unknown): TAbstractFile[] | null {
  if (!Array.isArray(items)) return null;
  const list: unknown[] = items;
  const out: TAbstractFile[] = [];
  for (const it of list) {
    if (it && typeof it === "object" && "file" in it) {
      const file = it.file;
      if (file instanceof TFile || file instanceof TFolder) out.push(file);
    }
  }
  return out;
}

/** Workspace.floatingSplit (internal): the container of pop-out windows. Only compared by identity. */
export function floatingSplit(app: App): unknown {
  return (app.workspace as unknown as { floatingSplit?: unknown }).floatingSplit ?? null;
}

/** WorkspaceLeaf.updateHeader() (internal): refreshes the tab title. */
export function updateLeafHeader(leaf: WorkspaceLeaf): void {
  const l = leaf as unknown as { updateHeader?: unknown };
  if (typeof l.updateHeader === "function") (l.updateHeader as () => void).call(leaf);
}

/** View.titleEl (internal): the title in the view header. */
export function viewTitleEl(view: View): HTMLElement | null {
  const el = (view as unknown as { titleEl?: unknown }).titleEl;
  return el instanceof HTMLElement ? el : null;
}

/** Opens global search with a query, if the core search plugin is available (internal). */
export function openGlobalSearch(app: App, query: string): void {
  const ip = (app as unknown as { internalPlugins?: { getPluginById?: (id: string) => unknown } }).internalPlugins;
  const plugin = ip?.getPluginById?.("global-search") as { instance?: { openGlobalSearch?: (q: string) => void } } | null | undefined;
  plugin?.instance?.openGlobalSearch?.(query);
}

/** MetadataCache.isUserIgnored() (internal): true for a path matched by Settings → Files and links → Excluded files. */
export function isUserIgnored(app: App, path: string): boolean {
  const mc = app.metadataCache as unknown as { isUserIgnored?: unknown };
  if (typeof mc.isUserIgnored !== "function") return false;
  try {
    return (mc.isUserIgnored as (p: string) => unknown).call(app.metadataCache, path) === true;
  } catch {
    return false;
  }
}

/**
 * FileView.loadFile() (internal): makes a file the view's file, updates the view header and, for the active tab,
 * lets Obsidian announce it ("file-open"), so the core panes and other plugins follow the note on screen.
 * Without it, the public `file` property is set and "file-open" is triggered directly.
 */
export async function loadViewFile(view: FileView, file: TFile | null): Promise<void> {
  const v = view as unknown as { loadFile?: unknown };
  if (typeof v.loadFile === "function") {
    await (v.loadFile as (f: TFile | null) => Promise<unknown>).call(view, file);
    return;
  }
  if (view.file === file) return;
  view.file = file;
  updateLeafHeader(view.leaf);
  if (view.app.workspace.getActiveViewOfType(FileView) === view) view.app.workspace.trigger("file-open", file);
}

/** FileManager.promptForFileRename() (internal). Returns false when it is not available. */
export function promptForFileRename(app: App, file: TFile): boolean {
  const fm = app.fileManager as unknown as { promptForFileRename?: unknown };
  if (typeof fm.promptForFileRename !== "function") return false;
  void (fm.promptForFileRename as (f: TFile) => unknown).call(app.fileManager, file);
  return true;
}

/**
 * DragManager (internal): starts dragging a file, so that it can be dropped into a note (as a link), onto a tab
 * or into the file explorer. Returns false when it is not available.
 */
export function startFileDrag(app: App, evt: DragEvent, file: TFile): boolean {
  const dm = (app as unknown as { dragManager?: { dragFile?: unknown; onDragStart?: unknown } }).dragManager;
  if (!dm || typeof dm.dragFile !== "function" || typeof dm.onDragStart !== "function") return false;
  try {
    const data: unknown = (dm.dragFile as (e: DragEvent, f: TFile) => unknown).call(dm, evt, file);
    (dm.onDragStart as (e: DragEvent, d: unknown) => unknown).call(dm, evt, data);
    return true;
  } catch {
    return false;
  }
}

/**
 * True for a DOM element of any window. Since Obsidian 1.16, `instanceof` matches the elements of pop-out windows
 * too. Before, each pop-out window had its own Element class, which only Obsidian's instanceOf() (now deprecated)
 * saw through.
 */
export function isElement(target: EventTarget | null | undefined): target is Element {
  if (!target) return false;
  if (target instanceof Element) return true;
  const old = target as unknown as { instanceOf?: (type: unknown) => boolean };
  return typeof old.instanceOf === "function" && old.instanceOf(Element);
}

/** A readable message for a thrown value or a logged argument. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  if (typeof e === "number" || typeof e === "boolean" || typeof e === "bigint" || typeof e === "symbol") return e.toString();
  if (e === undefined || e === null) return String(e);
  try {
    return JSON.stringify(e) ?? Object.prototype.toString.call(e);
  } catch {
    return Object.prototype.toString.call(e);
  }
}

/** True for a folder-like abstract file. */
export function isFolder(f: TAbstractFile): f is TFolder {
  return f instanceof TFolder;
}

/**
 * Plugins that, like Page Strider, turn notes opened in a tab into their own view, and keep a WeakMap of
 * the tabs to leave in the normal view (Related Reel: `autoOpen.normalLeaves`). Page Strider adds the tab
 * there when it opens a note in the normal editor on purpose, so that the other plugin does not take the
 * tab over. Only plugins with exactly that shape are touched.
 */
export function keepNormalInOtherPlugins(app: App, leaf: WorkspaceLeaf, file: TFile, selfId: string): void {
  const plugins = (app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins;
  if (!plugins || typeof plugins !== "object") return;
  for (const [id, p] of Object.entries(plugins)) {
    if (id === selfId || !p || typeof p !== "object") continue;
    const auto = (p as { autoOpen?: unknown }).autoOpen;
    const map = auto && typeof auto === "object" ? (auto as { normalLeaves?: unknown }).normalLeaves : undefined;
    if (map instanceof WeakMap) map.set(leaf, file);
  }
}

/**
 * Waits for `work`, but no longer than `ms`. Returns false when the time ran out; the work itself goes on.
 * An error after that is passed to `onLateError`, since nobody awaits the work any more.
 */
export async function waitAtMost(work: Promise<unknown>, ms: number, onLateError: (e: unknown) => void = () => {}): Promise<boolean> {
  let timer = 0;
  let late = false;
  const done = work.then(() => true, (e: unknown) => {
    if (!late) throw e;
    onLateError(e);
    return false;
  });
  const timeout = new Promise<boolean>((resolve) => {
    timer = window.setTimeout(() => {
      late = true;
      resolve(false);
    }, ms);
  });
  try {
    return await Promise.race([done, timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

/** The note shown in a tab that Related Reel has taken over (its view state: `current`, or `origin`), or null. */
export function relatedReelFile(app: App, leaf: WorkspaceLeaf | null | undefined): TFile | null {
  if (!leaf || leaf.view.getViewType() !== "related-reel") return null;
  const state = leaf.getViewState().state;
  const path = state?.current ?? state?.origin;
  return typeof path === "string" ? app.vault.getFileByPath(path) : null;
}
