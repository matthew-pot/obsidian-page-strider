/** Reads the file explorer's order. The sort setting is not public API; on failure it falls back to name order. */
import { App, TAbstractFile, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import { FileExplorerView, SortOrder, asFileExplorerView, isFolder, isSortOrder, sortedItemFiles } from "./internals";
import { compareNames, sortEntries } from "./text";

const KEYS = {
  name: (f: TAbstractFile) => f instanceof TFile ? f.basename : f.name,
  mtime: (f: TAbstractFile) => f instanceof TFile ? f.stat.mtime : 0,
  ctime: (f: TAbstractFile) => f instanceof TFile ? f.stat.ctime : 0,
};
export function sortFiles<T extends TAbstractFile>(files: readonly T[], sortOrder: string | null): T[] {
  return sortEntries<T>(files, sortOrder, KEYS);
}
function sortFolderChildren(children: readonly TAbstractFile[], sortOrder: SortOrder): TAbstractFile[] {
  const folders = children.filter(isFolder);
  const files = children.filter((c) => !isFolder(c));
  const sortedFolders = folders.slice().sort(
    (a, b) => sortOrder === "alphabeticalReverse" ? compareNames(b.name, a.name) : compareNames(a.name, b.name)
  );
  return [...sortedFolders, ...sortFiles(files, sortOrder)];
}
function flattenNotes(folder: TFolder, getChildren: (f: TFolder) => TAbstractFile[], isNote: (f: TAbstractFile) => f is TFile): TFile[] {
  const out: TFile[] = [];
  const walk = (f: TFolder) => {
    for (const c of getChildren(f)) {
      if (isFolder(c)) walk(c);
      else if (isNote(c)) out.push(c);
    }
  };
  walk(folder);
  return out;
}
const isNote = (f: TAbstractFile): f is TFile => f instanceof TFile && f.extension === "md";

/** A starting point for the order: a note, or a folder to read (single-folder range). */
export type OrderBase = TFile | { parent: TFolder };

export class OrderProvider {
  app: App;
  method = "unknown";
  sortOrder: string | null = null;

  constructor(app: App) {
    this.app = app;
  }
  explorerLeaf(): WorkspaceLeaf | null {
    return this.app.workspace.getLeavesOfType("file-explorer")[0] ?? null;
  }
  explorerView(): FileExplorerView | null {
    const leaf = this.explorerLeaf();
    if (!leaf || leaf.isDeferred) return null;
    return asFileExplorerView(leaf.view);
  }
  readSortOrder(): string | null {
    const view = this.explorerView();
    if (view && typeof view.sortOrder === "string") return view.sortOrder;
    const s = this.explorerLeaf()?.getViewState().state?.sortOrder;
    if (typeof s === "string") return s;
    return null;
  }
  /** Direct children of a folder (folders and files) in file explorer order. */
  children(folder: TFolder): TAbstractFile[] {
    const view = this.explorerView();
    if (view) {
      try {
        const files = sortedItemFiles(view.getSortedFolderItems(folder));
        if (files && (files.length > 0 || folder.children.length === 0)) {
          const seen = new Set<TAbstractFile>(files);
          const rest = folder.children.filter((c) => !seen.has(c));
          this.method = "file explorer order";
          if (!rest.length) return files;
          const so = this.readSortOrder();
          return [...files, ...sortFolderChildren(rest, isSortOrder(so) ? so : "alphabetical")];
        }
      } catch (e) {
        console.warn("[Page Strider] getSortedFolderItems failed", e);
      }
    }
    const so = this.readSortOrder();
    this.sortOrder = so;
    if (isSortOrder(so)) {
      this.method = `computed from sort setting (${so})`;
      return sortFolderChildren(folder.children, so);
    }
    this.method = "by name (sort setting unreadable)";
    return sortFolderChildren(folder.children, "alphabetical");
  }
  /** Notes in range, in reading order. */
  /**
   * Notes in range, in reading order. `keep`, when given, decides which notes are included (used to skip
   * excluded files); folders are walked either way.
   */
  notes(start: OrderBase, crossFolders: boolean, keep: (f: TFile) => boolean = () => true): TFile[] {
    this.sortOrder = this.readSortOrder();
    const want = (f: TAbstractFile): f is TFile => isNote(f) && keep(f);
    if (!crossFolders) {
      const folder = start.parent ?? this.app.vault.getRoot();
      return this.children(folder).filter(want);
    }
    return flattenNotes(this.app.vault.getRoot(), (f) => this.children(f), want);
  }
}
