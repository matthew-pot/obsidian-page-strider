import { App, Component, Editor, MarkdownFileInfo, Menu, Platform, Scope, TFile, Workspace, WorkspaceLeaf } from "obsidian";
import { Extension, Prec } from "@codemirror/state";
import { EditorView, ViewUpdate, keymap as cmKeymap } from "@codemirror/view";
import { around } from "monkey-around";
import { isNode, markdownEmbedFactory, vaultConfig } from "./internals";
import { t } from "./i18n";

/*
 * The in-place editor reuses Obsidian's embedded Markdown editor, which is not part of the public API.
 * The way the editor class is obtained follows "Embeddable CM Markdown Editor" by Fevol and mgmeyers (MIT):
 * https://gist.github.com/Fevol/caa478ce303e69eabede7b12b2323838
 * If it cannot be created, FallbackEditor (a plain textarea) is used instead.
 */

export interface EditorOptions {
  file: TFile;
  leaf?: WorkspaceLeaf | null;
  value?: string;
  onChange?: (editor: NoteEditor) => void;
  onEscape?: (editor: NoteEditor) => void;
  /**
   * Called once, just before the editor is disposed of, with the text it holds. Obsidian disposes of a view's editor
   * before the view's own close handler runs, so this is where unsaved text is written.
   */
  onDispose?: (text: string) => void;
}

/**
 * The one span that differs between two texts: replacing only it keeps the cursor, the selection and the scroll
 * position wherever the text around them is unchanged. Null when the texts are the same.
 */
export function changedRange(old: string, text: string): { from: number; to: number; insert: string } | null {
  if (old === text) return null;
  let a = 0;
  while (a < old.length && a < text.length && old[a] === text[a]) a++;
  let z = 0;
  while (z < old.length - a && z < text.length - a && old[old.length - 1 - z] === text[text.length - 1 - z]) z++;
  return { from: a, to: old.length - z, insert: text.slice(a, text.length - z) };
}

/** What the continuous view needs from an in-place editor. */
interface NoteEditorApi {
  currentText(): string;
  setText(text: string): void;
  focus(): void;
  /** Place the cursor at the clicked point, or at fallbackPos if the point cannot be resolved. */
  placeCursor(x: number, y: number, fallbackPos?: number): void;
  /** Scroll the cursor into view (used when the soft keyboard shrinks the view). */
  revealCursor(): void;
  /** True once the editor has been disposed of: its text is no longer the note's and must not be saved. */
  isDestroyed(): boolean;
  destroy(): void;
}

export interface EmbeddedNoteEditor extends Component, NoteEditorApi {
  kind: "embedded";
  editor: Editor & { cm: EditorView };
}

export type NoteEditor = EmbeddedNoteEditor | FallbackEditor;

/** Editors currently alive, so they can be disposed of when the plugin unloads. */
export const liveEditors = new Set<NoteEditor>();

/** The internal editor base class (not public API). Only the members Page Strider uses are declared. */
interface MarkdownEditorBase extends Component {
  app: App;
  containerEl: HTMLElement;
  editor: Editor & { cm: EditorView };
  activeCM?: EditorView;
  owner: MarkdownFileInfo & { editMode?: unknown; editor?: Editor; file: TFile | null };
  _loaded: boolean;
  set(text: string, clear?: boolean): void;
  onUpdate(update: ViewUpdate, changed: boolean): void;
  buildLocalExtensions(): Extension[];
  destroy(): void;
}
type MarkdownEditorBaseClass = new (
  app: App,
  container: HTMLElement,
  options: { app: App; file: TFile; onMarkdownScroll: () => void; syncScroll: () => void; getMode: () => string }
) => MarkdownEditorBase;

function resolveEditorBase(app: App): unknown {
  const factory = markdownEmbedFactory(app);
  if (!factory) throw new Error("Markdown embed factory not found");
  const widget = factory({ app, containerEl: createDiv() }, null, "");
  widget.editable = true;
  widget.showEditor();
  const proto: unknown = Object.getPrototypeOf(Object.getPrototypeOf(widget.editMode));
  widget.unload();
  return proto && typeof proto === "object" ? (proto as { constructor?: unknown }).constructor : undefined;
}

export type EmbeddedEditorClass = new (app: App, container: HTMLElement, opts: EditorOptions) => EmbeddedNoteEditor;

let EmbeddedClass: EmbeddedEditorClass | null = null;

export function getEmbeddedEditorClass(app: App): EmbeddedEditorClass {
  if (EmbeddedClass) return EmbeddedClass;
  const resolved = resolveEditorBase(app);
  if (typeof resolved !== "function") throw new Error("Editor base class not found");
  const Base = resolved as MarkdownEditorBaseClass;

  class EmbeddedEditor extends Base implements EmbeddedNoteEditor {
    declare kind: "embedded";
    declare opts: EditorOptions;
    declare scopePushed: boolean;
    declare psScope: Scope;
    declare psDestroyed: boolean;
    declare psNotified: boolean;
    declare onFocusIn: () => void;
    declare onFocusOut: (e: FocusEvent) => void;
    declare onContextMenu: (e: MouseEvent) => void;

    constructor(app2: App, container: HTMLElement, opts: EditorOptions) {
      super(app2, container, {
        app: app2,
        file: opts.file,
        onMarkdownScroll: () => {
        },
        // Newer Obsidian versions call the owner's syncScroll() when the editor scrolls (an uncaught error without it).
        // The continuous view keeps its own scroll position, so there is nothing to sync.
        syncScroll: () => {
        },
        getMode: () => "source",
      });
      this.kind = "embedded";
      this.opts = opts;
      this.scopePushed = false;
      this.psDestroyed = false;
      this.psNotified = false;
      this.psScope = new Scope(app2.scope);
      this.psScope.register(["Mod"], "Enter", () => true);
      this.owner.editMode = this;
      this.owner.editor = this.editor;
      this.owner.file = opts.file;
      this.set(opts.value ?? "");
      const editorHasFocus = () => !!(this.editor?.cm?.hasFocus || this.activeCM?.hasFocus);
      // Keep focus in this editor when Obsidian activates its own leaf without focus (setActiveLeaf(leaf, { focus: false })).
      const ws = app2.workspace as unknown as { setActiveLeaf: (this: Workspace, leaf: unknown, ...rest: unknown[]) => void };
      this.register(
        around(ws, {
          setActiveLeaf: (old) => function(this: Workspace, leaf: unknown, ...rest: unknown[]) {
            const params = rest[0];
            const focusFalse = !!params && typeof params === "object" && (params as { focus?: unknown }).focus === false;
            const sameLeaf = opts.leaf && leaf === opts.leaf;
            if (editorHasFocus() && sameLeaf && focusFalse) return;
            old.call(this, leaf, ...rest);
          },
        })
      );
      const contentDOM = this.editor.cm.contentDOM;
      this.onFocusIn = () => {
        if (!this.scopePushed) {
          app2.keymap.pushScope(this.psScope);
          this.scopePushed = true;
        }
        app2.workspace.activeEditor = this.owner;
      };
      this.onFocusOut = (e: FocusEvent) => {
        const next = e.relatedTarget;
        if (isNode(next) && contentDOM.contains(next)) return;
        this.popKeyScope();
      };
      // The embedded editor has no menu of its own: show one, and let other plugins add to it ("editor-menu"),
      // as they do in the normal view. On phones and tablets the system's own text menu is kept.
      this.onContextMenu = (e: MouseEvent) => {
        if (Platform.isMobile) return;
        e.preventDefault();
        this.showMenu(e);
      };
      contentDOM.addEventListener("focusin", this.onFocusIn);
      contentDOM.addEventListener("focusout", this.onFocusOut);
      contentDOM.addEventListener("contextmenu", this.onContextMenu);
      liveEditors.add(this);
    }
    showMenu(e: MouseEvent): void {
      const cm = this.editor.cm;
      const ed = this.editor;
      // Right-clicking outside the selection moves the cursor there first, as in the normal view.
      const pos = cm.posAtCoords({ x: e.clientX, y: e.clientY });
      const sel = cm.state.selection.main;
      if (pos != null && (sel.empty || pos < sel.from || pos > sel.to)) cm.dispatch({ selection: { anchor: pos } });
      const has = ed.somethingSelected();
      const menu = new Menu();
      menu.addItem((i) => i.setSection("clipboard").setTitle(t("menuCut")).setIcon("scissors").setDisabled(!has).onClick(() => {
        const text = ed.getSelection();
        void navigator.clipboard.writeText(text).then(() => {
          ed.replaceSelection("");
          ed.focus();
        });
      }));
      menu.addItem((i) => i.setSection("clipboard").setTitle(t("menuCopy")).setIcon("copy").setDisabled(!has).onClick(() => {
        void navigator.clipboard.writeText(ed.getSelection()).then(() => ed.focus());
      }));
      menu.addItem((i) => i.setSection("clipboard").setTitle(t("menuPaste")).setIcon("clipboard-paste").onClick(() => {
        void navigator.clipboard.readText().then((text) => {
          if (text) ed.replaceSelection(text);
          ed.focus();
        });
      }));
      menu.addItem((i) => i.setSection("selection").setTitle(t("menuSelectAll")).setIcon("text-select").onClick(() => {
        cm.dispatch({ selection: { anchor: 0, head: cm.state.doc.length } });
        ed.focus();
      }));
      this.app.workspace.trigger("editor-menu", menu, ed, this.owner);
      menu.showAtMouseEvent(e);
    }
    isDestroyed(): boolean {
      return this.psDestroyed;
    }
    popKeyScope(): void {
      if (this.scopePushed) {
        this.app.keymap.popScope(this.psScope);
        this.scopePushed = false;
      }
    }
    currentText(): string {
      return this.editor.cm.state.doc.toString();
    }
    setText(text: string): void {
      const cm = this.editor.cm;
      const d = changedRange(cm.state.doc.toString(), text);
      if (d) cm.dispatch({ changes: { from: d.from, to: d.to, insert: d.insert } });
    }
    focus(): void {
      this.editor.focus();
    }
    placeCursor(x: number, y: number, fallbackPos?: number): void {
      const cm = this.editor.cm;
      let pos: number | null = null;
      if (x >= 0 && y >= 0) {
        try {
          pos = cm.posAtCoords({ x, y }, false);
        } catch {
          pos = null;
        }
      }
      if (pos == null) pos = Math.min(fallbackPos ?? 0, cm.state.doc.length);
      cm.dispatch({ selection: { anchor: pos } });
    }
    revealCursor(): void {
      const cm = this.editor.cm;
      if (!cm.hasFocus) return;
      cm.dispatch({ effects: EditorView.scrollIntoView(cm.state.selection.main.head, { y: "nearest", yMargin: 24 }) });
    }
    override onUpdate(update: ViewUpdate, changed: boolean): void {
      super.onUpdate(update, changed);
      if (changed && !this.psDestroyed) this.opts?.onChange?.(this);
    }
    override buildLocalExtensions(): Extension[] {
      const exts = super.buildLocalExtensions();
      exts.push(
        Prec.highest(
          cmKeymap.of([
            {
              key: "Escape",
              run: (view: EditorView) => {
                if (view?.composing || view?.compositionStarted) return false;
                if (this.app && vaultConfig(this.app, "vimMode")) return false;
                this.opts?.onEscape?.(this);
                return true;
              },
            },
          ])
        )
      );
      return exts;
    }
    /** Hands the text to onDispose once, before anything of the editor is unloaded. */
    notifyDispose(): void {
      if (this.psNotified) return;
      this.psNotified = true;
      let text: string | null = null;
      try {
        text = this.currentText();
      } catch {
        text = null;
      }
      if (text != null) this.opts?.onDispose?.(text);
    }
    override destroy(): void {
      if (this.psDestroyed) return;
      this.notifyDispose();
      this.psDestroyed = true;
      const contentDOM = this.editor?.cm?.contentDOM;
      if (contentDOM) {
        contentDOM.removeEventListener("focusin", this.onFocusIn);
        contentDOM.removeEventListener("focusout", this.onFocusOut);
        contentDOM.removeEventListener("contextmenu", this.onContextMenu);
      }
      if (this._loaded) this.unload();
      this.popKeyScope();
      if (this.app.workspace.activeEditor === this.owner) this.app.workspace.activeEditor = null;
      this.containerEl.empty();
      super.destroy();
      liveEditors.delete(this);
    }
    override onunload(): void {
      // Before the base class unloads the editor, so that its text can still be read.
      this.notifyDispose();
      super.onunload();
      this.destroy();
    }
  }
  EmbeddedClass = EmbeddedEditor;
  return EmbeddedClass;
}

export class FallbackEditor extends Component implements NoteEditorApi {
  kind = "fallback" as const;
  app: App;
  opts: EditorOptions;
  containerEl: HTMLElement;
  ta: HTMLTextAreaElement;
  autosize: boolean;
  destroyed = false;

  constructor(app: App, container: HTMLElement, opts: EditorOptions) {
    super();
    this.app = app;
    this.opts = opts;
    this.containerEl = container;
    this.ta = container.createEl("textarea", { cls: "ps-fallback-editor" });
    this.ta.value = opts.value ?? "";
    this.ta.spellcheck = false;
    // The textarea grows with its content through CSS (field-sizing: content). Where that is not
    // supported (Safari, so the iOS app), its height is set from the content instead.
    this.autosize = typeof CSS !== "undefined" && typeof CSS.supports === "function" && !CSS.supports("field-sizing", "content");
    this.ta.addEventListener("input", () => {
      this.fit();
      this.opts?.onChange?.(this);
    });
    if (this.autosize) {
      this.ta.addClass("ps-autosize");
      window.requestAnimationFrame(() => this.fit());
    }
    this.ta.addEventListener("keydown", (e) => {
      // During IME composition Chromium reports key "Process", so only a real Esc matches.
      if (e.key === "Escape" && !e.isComposing) {
        e.preventDefault();
        this.opts?.onEscape?.(this);
      }
    });
    liveEditors.add(this);
  }
  currentText(): string {
    return this.ta.value;
  }
  setText(text: string): void {
    const d = changedRange(this.ta.value, text);
    if (!d) return;
    this.ta.setRangeText(d.insert, d.from, d.to, "preserve");
    this.ta.dispatchEvent(new Event("input"));
  }
  fit(): void {
    if (!this.autosize) return;
    this.ta.setCssProps({ "--ps-fallback-height": "auto" });
    this.ta.setCssProps({ "--ps-fallback-height": `${this.ta.scrollHeight}px` });
  }
  focus(): void {
    this.ta.focus({ preventScroll: true });
  }
  revealCursor(): void {
    // The browser keeps the caret of a focused textarea visible by itself.
  }
  placeCursor(_x: number, _y: number, fallbackPos?: number): void {
    const p = Math.min(fallbackPos ?? 0, this.ta.value.length);
    this.ta.setSelectionRange(p, p);
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
  destroy(): void {
    this.dispose();
    this.unload();
  }
  dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.opts?.onDispose?.(this.ta.value);
  }
  override onunload(): void {
    this.dispose();
    this.containerEl.empty();
    liveEditors.delete(this);
  }
}

export function diagnoseEmbeddedEditor(app: App): { ok: true } | { ok: false; error: string } {
  try {
    getEmbeddedEditorClass(app);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
