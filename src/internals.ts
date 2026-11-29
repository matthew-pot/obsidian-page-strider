/**
 * Typed access to the parts of Obsidian that Page Strider uses but that are not in the public API.
 * Every accessor checks that the member exists and degrades to "not available" when it does not.
 */
import { App, TAbstractFile, TFile, TFolder, View, WorkspaceLeaf } from "obsidian";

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

/** Vault.getConfig() (internal). */
export function vaultConfig(app: App, key: string): unknown {
  const vault = app.vault as unknown as { getConfig?: unknown };
  if (typeof vault.getConfig !== "function") return undefined;
  return (vault.getConfig as (k: string) => unknown).call(app.vault, key);
}

/** Opens global search with a query, if the core search plugin is available (internal). */
export function openGlobalSearch(app: App, query: string): void {
  const ip = (app as unknown as { internalPlugins?: { getPluginById?: (id: string) => unknown } }).internalPlugins;
  const plugin = ip?.getPluginById?.("global-search") as { instance?: { openGlobalSearch?: (q: string) => void } } | null | undefined;
  plugin?.instance?.openGlobalSearch?.(query);
}

/** Factory of embedded Markdown widgets (internal). */
export interface MarkdownEmbedWidget {
  editable: boolean;
  showEditor(): void;
  editMode: object;
  unload(): void;
}
type MarkdownEmbedFactory = (ctx: { app: App; containerEl: HTMLElement }, file: TFile | null, subpath: string) => MarkdownEmbedWidget;

export function markdownEmbedFactory(app: App): MarkdownEmbedFactory | null {
  const reg = (app as unknown as { embedRegistry?: { embedByExtension?: Record<string, unknown> } }).embedRegistry;
  const md = reg?.embedByExtension?.md;
  return typeof md === "function" ? (md as MarkdownEmbedFactory) : null;
}

/** True for a DOM node of any window (each pop-out window has its own Node class). */
export function isNode(target: EventTarget | null | undefined): target is Node {
  return !!target && typeof (target as Partial<Node>).instanceOf === "function" && (target as Node).instanceOf(Node);
}

/** True for a DOM element of any window. */
export function isElement(target: EventTarget | null | undefined): target is Element {
  return isNode(target) && target.instanceOf(Element);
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
