/** Reads the file explorer's order. The sort setting is not public API; on failure it falls back to name order. */

const SORT_ORDERS = [
  "alphabetical",
  "alphabeticalReverse",
  "byModifiedTime",
  "byModifiedTimeReverse",
  "byCreatedTime",
  "byCreatedTimeReverse"
];
const collator = new Intl.Collator(void 0, { usage: "sort", sensitivity: "base", numeric: true });
function compareNames(a, b) {
  return collator.compare(a, b);
}
export function sortFiles(files, sortOrder) {
  const arr = files.slice();
  const byName = (a, b) => compareNames(a.basename ?? a.name, b.basename ?? b.name);
  switch (sortOrder) {
    case "alphabeticalReverse":
      return arr.sort((a, b) => byName(b, a));
    // In Obsidian's sort settings, the plain name means newest first and "Reverse" means oldest first.
    case "byModifiedTime":
      return arr.sort((a, b) => b.stat.mtime - a.stat.mtime || byName(a, b));
    case "byModifiedTimeReverse":
      return arr.sort((a, b) => a.stat.mtime - b.stat.mtime || byName(a, b));
    case "byCreatedTime":
      return arr.sort((a, b) => b.stat.ctime - a.stat.ctime || byName(a, b));
    case "byCreatedTimeReverse":
      return arr.sort((a, b) => a.stat.ctime - b.stat.ctime || byName(a, b));
    case "alphabetical":
    default:
      return arr.sort(byName);
  }
}
function sortFolderChildren(children, sortOrder, isFolder) {
  const folders = children.filter(isFolder);
  const files = children.filter((c) => !isFolder(c));
  const sortedFolders = folders.slice().sort(
    (a, b) => sortOrder === "alphabeticalReverse" ? compareNames(b.name, a.name) : compareNames(a.name, b.name)
  );
  return [...sortedFolders, ...sortFiles(files, sortOrder)];
}
function flattenNotes(folder, getChildren, isFolder, isNote) {
  const out = [];
  const walk = (f) => {
    for (const c of getChildren(f)) {
      if (isFolder(c)) walk(c);
      else if (isNote(c)) out.push(c);
    }
  };
  walk(folder);
  return out;
}
export const OrderProvider = class {
  constructor(app) {
    this.app = app;
    this.method = "unknown";
    this.sortOrder = null;
  }
  explorerLeaf() {
    return this.app.workspace.getLeavesOfType("file-explorer")?.[0] ?? null;
  }
  explorerView() {
    const leaf = this.explorerLeaf();
    if (!leaf || leaf.isDeferred) return null;
    const v = leaf.view;
    return v && typeof v.getSortedFolderItems === "function" ? v : null;
  }
  readSortOrder() {
    const view = this.explorerView();
    if (view && typeof view.sortOrder === "string") return view.sortOrder;
    const leaf = this.explorerLeaf();
    const s = leaf?.getViewState?.()?.state?.sortOrder;
    if (typeof s === "string") return s;
    return null;
  }
  /** Direct children of a folder (folders and files) in file explorer order. */
  children(folder) {
    const view = this.explorerView();
    if (view) {
      try {
        const items = view.getSortedFolderItems(folder);
        if (Array.isArray(items)) {
          const files = items.map((it) => it?.file).filter(Boolean);
          if (files.length > 0 || folder.children.length === 0) {
            const seen = new Set(files);
            const rest = folder.children.filter((c) => !seen.has(c));
            this.method = "file explorer order";
            return rest.length ? [...files, ...sortFolderChildren(rest, this.readSortOrder() ?? "alphabetical", (c) => !!c.children)] : files;
          }
        }
      } catch (e) {
        console.warn("[Page Strider] getSortedFolderItems failed", e);
      }
    }
    const so = this.readSortOrder();
    this.sortOrder = so;
    if (so && SORT_ORDERS.includes(so)) {
      this.method = `computed from sort setting (${so})`;
      return sortFolderChildren(folder.children, so, (c) => !!c.children);
    }
    this.method = "by name (sort setting unreadable)";
    return sortFolderChildren(folder.children, "alphabetical", (c) => !!c.children);
  }
  /** Notes in range, in reading order. */
  notes(startFile, crossFolders) {
    this.sortOrder = this.readSortOrder();
    const isNote = (f) => !f.children && f.extension === "md";
    const isFolder = (f) => !!f.children;
    if (!crossFolders) {
      const folder = startFile.parent ?? this.app.vault.getRoot();
      return this.children(folder).filter(isNote);
    }
    return flattenNotes(this.app.vault.getRoot(), (f) => this.children(f), isFolder, isNote);
  }
};

