import { App, Modal, Notice, TFile } from "obsidian";
import { t } from "./i18n";

/*
 * Page Strider 1.1.x and earlier could save a note being edited in place as empty when the plugin was unloaded,
 * and updating a plugin unloads its old version. So the update from such a version can itself empty a note.
 * On the first load after that update, notes that became empty just before it are looked up in Obsidian's File
 * recovery (a core plugin; its database is not public API, and every access is checked), and the user is offered
 * the last snapshot that still had text.
 */

/** How long before this load a note must have become empty to be offered. */
const RECENT_MS = 15 * 60e3;

export interface EmptiedNote {
  file: TFile;
  text: string;
  ts: number;
}

interface Snapshot {
  ts: number;
  data: string;
}

/** A database request's result: Obsidian wraps the database so that requests are promises; a plain one is not. */
function resultOf<T>(req: unknown): Promise<T | null> {
  if (req && typeof (req as { then?: unknown }).then === "function") return (req as Promise<T>).catch(() => null);
  return new Promise((resolve) => {
    const r = req as IDBRequest<T> | null;
    if (!r || typeof r !== "object") {
      resolve(null);
      return;
    }
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(null);
  });
}

/** The snapshots of one path in File recovery's database, or null when it cannot be read. */
async function snapshotsOf(db: RecoveryDb, path: string): Promise<Snapshot[] | null> {
  try {
    const store = db.transaction("backups", "readonly").objectStore("backups");
    if (!store.indexNames.contains("path")) return null;
    const rows = await resultOf<unknown[]>(store.index("path").getAll(path));
    if (!Array.isArray(rows)) return null;
    const out: Snapshot[] = [];
    for (const row of rows) {
      const v = row as { ts?: unknown; data?: unknown };
      if (typeof v.ts === "number" && typeof v.data === "string") out.push({ ts: v.ts, data: v.data });
    }
    return out;
  } catch {
    return null;
  }
}

/** The parts of File recovery's database that are used (a plain IDBDatabase, or Obsidian's wrapper of one). */
interface RecoveryDb {
  objectStoreNames: DOMStringList;
  transaction(name: string, mode: "readonly"): { objectStore(name: string): { indexNames: DOMStringList; index(name: string): { getAll(key: string): unknown } } };
}

function recoveryDb(app: App): RecoveryDb | null {
  const ip = (app as unknown as { internalPlugins?: { getPluginById?: (id: string) => unknown } }).internalPlugins;
  const plugin = ip?.getPluginById?.("file-recovery") as { instance?: { db?: unknown } } | null | undefined;
  const db = plugin?.instance?.db as Partial<RecoveryDb> | null | undefined;
  if (!db || typeof db.transaction !== "function" || typeof db.objectStoreNames?.contains !== "function") return null;
  return db.objectStoreNames.contains("backups") ? (db as RecoveryDb) : null;
}

/** Empty notes changed within RECENT_MS before `now`, with the last snapshot that had text (taken before that). */
export async function findEmptiedNotes(app: App, now: number): Promise<EmptiedNote[]> {
  const files = app.vault.getMarkdownFiles().filter((f) => f.stat.size === 0 && now - f.stat.mtime >= -60e3 && now - f.stat.mtime < RECENT_MS);
  if (!files.length) return [];
  const db = recoveryDb(app);
  if (!db) return [];
  const out: EmptiedNote[] = [];
  for (const file of files) {
    const snaps = await snapshotsOf(db, file.path);
    if (!snaps) continue;
    const best = snaps.filter((s) => s.data.trim() !== "" && s.ts <= file.stat.mtime + 1000).sort((a, b) => b.ts - a.ts)[0];
    if (best) out.push({ file, text: best.data, ts: best.ts });
  }
  return out;
}

/** Writes a snapshot back, only while the note is still empty. */
export async function restoreNote(app: App, n: EmptiedNote): Promise<boolean> {
  if (!(app.vault.getAbstractFileByPath(n.file.path) instanceof TFile)) return false;
  let restored = false;
  await app.vault.process(n.file, (data) => {
    if (data.trim() !== "") return data;
    restored = true;
    return n.text;
  });
  return restored;
}

export class RecoverModal extends Modal {
  notes: EmptiedNote[];
  boxes: HTMLInputElement[] = [];

  constructor(app: App, notes: EmptiedNote[]) {
    super(app);
    this.notes = notes;
  }
  override onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText(t("recoverTitle"));
    contentEl.createEl("p", { text: t("recoverBody") });
    const list = contentEl.createDiv({ cls: "ps-recover-list" });
    this.boxes = this.notes.map((n) => {
      const row = list.createEl("label", { cls: "ps-recover-item" });
      const box = row.createEl("input", { type: "checkbox" });
      box.checked = true;
      row.createSpan({ text: ` ${n.file.path} ` });
      row.createSpan({ cls: "ps-recover-when", text: t("recoverFrom", new Date(n.ts).toLocaleString()) });
      return box;
    });
    contentEl.createEl("p", { cls: "setting-item-description", text: t("recoverNote") });
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const later = buttons.createEl("button", { text: t("recoverLater") });
    const ok = buttons.createEl("button", { text: t("recoverRestore"), cls: "mod-cta" });
    later.onclick = () => this.close();
    ok.onclick = () => void (async () => {
      ok.disabled = true;
      let count = 0;
      for (let i = 0; i < this.notes.length; i++) {
        if (this.boxes[i]?.checked && (await restoreNote(this.app, this.notes[i]))) count++;
      }
      new Notice(t("noticeRestored", count));
      this.close();
    })();
  }
  override onClose(): void {
    this.contentEl.empty();
  }
}
