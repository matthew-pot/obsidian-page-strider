/** Reads the file explorer's order. The sort setting is not public API; on failure it falls back to name order. */
import { App, TAbstractFile, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import { FileExplorerView, SortOrder, asFileExplorerView, isFolder, isSortOrder, sortedItemFiles } from "./internals";

const collator = new Intl.Collator(undefined, { usage: "sort", sensitivity: "base", numeric: true });
function compareNames(a: string, b: string): number {
  return collator.compare(a, b);
}
function baseName(f: TAbstractFile): string {
  return f instanceof TFile ? f.basename : f.name;
}
function mtime(f: TAbstractFile): number {
  return f instanceof TFile ? f.stat.mtime : 0;
}
function ctime(f: TAbstractFile): number {
  return f instanceof TFile ? f.stat.ctime : 0;
}
export function sortFiles<T extends TAbstractFile>(files: readonly T[], sortOrder: string | null): T[] {
  const arr = files.slice();
  const byName = (a: T, b: T) => compareNames(baseName(a), baseName(b));
  switch (sortOrder) {
    case "alphabeticalReverse":
      return arr.sort((a, b) => byName(b, a));
    // In Obsidian's sort settings, the plain name means newest first and "Reverse" means oldest first.
    case "byModifiedTime":
      return arr.sort((a, b) => mtime(b) - mtime(a) || byName(a, b));
    case "byModifiedTimeReverse":
      return arr.sort((a, b) => mtime(a) - mtime(b) || byName(a, b));
    case "byCreatedTime":
      return arr.sort((a, b) => ctime(b) - ctime(a) || byName(a, b));
    case "byCreatedTimeReverse":
      return arr.sort((a, b) => ctime(a) - ctime(b) || byName(a, b));
    case "alphabetical":
    default:
      return arr.sort(byName);
  }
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
  notes(start: OrderBase, crossFolders: boolean): TFile[] {
    this.sortOrder = this.readSortOrder();
    if (!crossFolders) {
      const folder = start.parent ?? this.app.vault.getRoot();
      return this.children(folder).filter(isNote);
    }
    return flattenNotes(this.app.vault.getRoot(), (f) => this.children(f), isNote);
  }
}
