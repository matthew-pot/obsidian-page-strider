import { Component, Scope } from "obsidian";
import { Prec } from "@codemirror/state";
import { keymap as cmKeymap } from "@codemirror/view";
import { around } from "monkey-around";

/*
 * The in-place editor reuses Obsidian's embedded Markdown editor, which is not part of the public API.
 * The way the editor class is obtained follows "Embeddable CM Markdown Editor" by Fevol and mgmeyers (MIT):
 * https://gist.github.com/Fevol/caa478ce303e69eabede7b12b2323838
 * If it cannot be created, FallbackEditor (a plain textarea) is used instead.
 */
export const liveEditors = /* @__PURE__ */ new Set();
function resolveEditorBase(app) {
  const widget = app.embedRegistry.embedByExtension.md(
    { app, containerEl: createDiv() },
    null,
    ""
  );
  widget.editable = true;
  widget.showEditor();
  const proto = Object.getPrototypeOf(Object.getPrototypeOf(widget.editMode));
  widget.unload();
  return proto.constructor;
}
let EmbeddedClass = null;
export function getEmbeddedEditorClass(app) {
  if (EmbeddedClass) return EmbeddedClass;
  const Base = resolveEditorBase(app);
  if (typeof Base !== "function") throw new Error("Editor base class not found");
  EmbeddedClass = class EmbeddedNoteEditor extends Base {
    constructor(app2, container, opts) {
      super(app2, container, {
        app: app2,
        file: opts.file,
        onMarkdownScroll: () => {
        },
        getMode: () => "source"
      });
      this.kind = "embedded";
      this.opts = opts;
      this.scopePushed = false;
      this.psScope = new Scope(app2.scope);
      this.psScope.register(["Mod"], "Enter", () => true);
      this.owner.editMode = this;
      this.owner.editor = this.editor;
      this.owner.file = opts.file;
      this.set(opts.value ?? "");
      const editorHasFocus = () => !!(this.editor?.cm?.hasFocus || this.activeCM?.hasFocus);
      this.register(
        around(app2.workspace, {
          setActiveLeaf: (old) => function(leaf, params) {
            const hasFocus = editorHasFocus();
            const sameLeaf = opts.leaf && leaf === opts.leaf;
            if (hasFocus && sameLeaf && params?.focus === false) return;
            return old.call(this, leaf, params);
          }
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
      this.onFocusOut = (e) => {
        const next = e.relatedTarget;
        if (next && contentDOM.contains(next)) return;
        this.popKeyScope();
      };
      contentDOM.addEventListener("focusin", this.onFocusIn);
      contentDOM.addEventListener("focusout", this.onFocusOut);
      liveEditors.add(this);
    }
    popKeyScope() {
      if (this.scopePushed) {
        this.app.keymap.popScope(this.psScope);
        this.scopePushed = false;
      }
    }
    currentText() {
      return this.editor.cm.state.doc.toString();
    }
    setText(text) {
      const cm = this.editor.cm;
      cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: text } });
    }
    focus() {
      this.editor.focus();
    }
    /** Place the cursor at the clicked point, or at fallbackPos if the point cannot be resolved. */
    placeCursor(x, y, fallbackPos) {
      const cm = this.editor.cm;
      let pos = null;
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
    onUpdate(update, changed) {
      super.onUpdate(update, changed);
      if (changed) this.opts?.onChange?.(this);
    }
    buildLocalExtensions() {
      const exts = super.buildLocalExtensions();
      exts.push(
        Prec.highest(
          cmKeymap.of([
            {
              key: "Escape",
              run: (view) => {
                if (view?.composing || view?.compositionStarted) return false;
                if (this.app?.vault?.getConfig?.("vimMode")) return false;
                this.opts?.onEscape?.(this);
                return true;
              }
            }
          ])
        )
      );
      return exts;
    }
    destroy() {
      if (this.psDestroyed) return;
      this.psDestroyed = true;
      const contentDOM = this.editor?.cm?.contentDOM;
      if (contentDOM) {
        contentDOM.removeEventListener("focusin", this.onFocusIn);
        contentDOM.removeEventListener("focusout", this.onFocusOut);
      }
      if (this._loaded) this.unload();
      this.popKeyScope();
      if (this.app.workspace.activeEditor === this.owner) this.app.workspace.activeEditor = null;
      this.containerEl.empty();
      super.destroy();
      liveEditors.delete(this);
    }
    onunload() {
      super.onunload();
      this.destroy();
    }
  };
  return EmbeddedClass;
}
export const FallbackEditor = class extends Component {
  constructor(app, container, opts) {
    super();
    this.kind = "fallback";
    this.app = app;
    this.opts = opts;
    this.containerEl = container;
    this.ta = container.createEl("textarea", { cls: "ps-fallback-editor" });
    this.ta.value = opts.value ?? "";
    this.ta.spellcheck = false;
    // The textarea grows with its content through CSS (field-sizing: content).
    this.ta.addEventListener("input", () => {
      this.opts?.onChange?.(this);
    });
    this.ta.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        this.opts?.onEscape?.(this);
      }
    });
    liveEditors.add(this);
  }
  currentText() {
    return this.ta.value;
  }
  setText(t) {
    this.ta.value = t;
    this.ta.dispatchEvent(new Event("input"));
  }
  focus() {
    this.ta.focus({ preventScroll: true });
  }
  placeCursor(_x, _y, fallbackPos) {
    const p = Math.min(fallbackPos ?? 0, this.ta.value.length);
    this.ta.setSelectionRange(p, p);
  }
  destroy() {
    this.unload();
  }
  onunload() {
    this.containerEl.empty();
    liveEditors.delete(this);
  }
};
export function diagnoseEmbeddedEditor(app) {
  try {
    getEmbeddedEditorClass(app);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e?.message ?? String(e) };
  }
}

