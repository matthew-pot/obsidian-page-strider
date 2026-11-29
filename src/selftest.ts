/**
 * Self-test: creates a temporary folder of notes, exercises scrolling, editing and reordering
 * inside it only, copies a report to the clipboard, then moves the folder to the trash.
 */
import { TAbstractFile, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import type PageStrider from "./main";
import { errorMessage } from "./internals";
import { StriderView, readState } from "./view";

const N = 30;
function paragraphs(i: number): string {
  const n = 2 + i % 5;
  const p = `This is a paragraph of Note ${i}. It is long enough to exercise scrolling and lazy rendering.`.repeat(4);
  return Array.from({ length: n }, (_, k) => `${p} (${k + 1})`).join("\n\n");
}
/** Throws when a test note or frame that the test itself created is missing, which aborts the test with a message. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value == null) throw new Error(`${what} not found`);
  return value;
}
export async function runSelfTest(plugin: PageStrider): Promise<void> {
  const app = plugin.app;
  const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
  const waitFor = async (cond: () => boolean, ms = 4e3) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (cond()) return true;
      await wait(50);
    }
    return !!cond();
  };
  const pass = (m: string) => plugin.log("PASS", m);
  const fail = (m: string) => plugin.log("FAIL", m);
  const info = (m: string) => plugin.log("INFO", m);
  const errors: string[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => {
    errors.push(a.map((x) => errorMessage(x)).join(" "));
    origError.apply(console, a);
  };
  const onWinErr = (e: ErrorEvent) => {
    errors.push(e.message || errorMessage(e.error));
  };
  window.addEventListener("error", onWinErr);
  const start = plugin.entries.length;
  info("Self-test started");
  let testLeaf: WorkspaceLeaf | null = null;
  let createdFolder: TAbstractFile | null = null;
  plugin.testing = true;
  try {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
    const folder = `Page Strider self-test ${stamp}`;
    await app.vault.createFolder(folder);
    createdFolder = app.vault.getAbstractFileByPath(folder);
    const files: TFile[] = [];
    for (let i = 1; i <= N; i++) {
      let body = `# Note ${i}

${paragraphs(i)}
`;
      if (i === 5) body += "\n- [ ] Checkbox test\n\nLink to [[Note 6]]\n";
      files.push(await app.vault.create(`${folder}/Note ${i}.md`, body));
    }
    const byName = (name: string): TFile => {
      const f = app.vault.getAbstractFileByPath(`${folder}/${name}.md`);
      if (!(f instanceof TFile)) throw new Error(`Test note ${name} not found`);
      return f;
    };
    info(`Created test folder: ${folder} (${N} notes)`);
    await wait(300);
    const order = plugin.orderProvider.notes(files[0], false);
    const so = plugin.orderProvider.readSortOrder();
    info(`Order source: ${plugin.orderProvider.method} (sort setting=${so ?? "unreadable"})`);
    const names = order.map((f) => f.basename);
    if (so === "alphabetical" || so == null) {
      const ok = names.join(",") === files.map((f) => f.basename).join(",");
      ok ? pass("Order: names sort numerically (Note 2 before Note 10)") : fail(`Order: unexpected order: ${names.slice(0, 12).join(",")}...`);
    } else {
      info(`Sort setting is not by name; order check skipped: ${names.slice(0, 5).join(",")}...`);
    }
    const startFile = byName("Note 20");
    const leaf = await plugin.openView(startFile, { crossFolders: false });
    testLeaf = leaf;
    await waitFor(() => leaf.view instanceof StriderView && leaf.view.started && leaf.view.frames.length >= 3);
    const opened = leaf.view;
    if (!(opened instanceof StriderView) || !opened.started) {
      fail("Continuous view did not open");
      return;
    }
    const v: StriderView = opened;
    await wait(400);
    const sf = v.frames.find((f) => f.file === startFile);
    const top0 = sf ? v.frameTop(sf) : NaN;
    Math.abs(top0) < 3 ? pass("Start: the starting note is at the top of the view") : fail(`Start: the starting note is offset (${top0.toFixed(1)}px)`);
    const hasPrev = v.frames.some((f) => f.file.basename === "Note 19");
    const hasNext = v.frames.some((f) => f.file.basename === "Note 21");
    hasPrev && hasNext ? pass("Start: neighboring notes were loaded") : fail(`Start: neighboring notes missing (prev=${hasPrev}, next=${hasNext})`);
    const contiguous = () => {
      const idx = v.frames.map((f) => v.order.indexOf(f.file));
      return idx.every((v, k) => v >= 0 && (k === 0 || v === idx[k - 1] + 1));
    };
    const step = async (dy: number) => {
      const f = v.centerFrame();
      const before = f ? v.frameTop(f) : 0;
      const st0 = v.scroller.scrollTop;
      v.scrollByPx(dy);
      const applied = v.scroller.scrollTop - st0;
      await wait(250);
      if (!f || !f.el.isConnected) return 0;
      return Math.abs(v.frameTop(f) - (before - applied));
    };
    const lastName = () => v.frames.at(-1)?.file.basename;
    let maxDown = 0;
    for (let k = 0; k < 80 && !(lastName() === `Note ${N}` && !v.bottomMarker.hasClass("ps-hidden")); k++) {
      maxDown = Math.max(maxDown, await step(v.scroller.clientHeight * 0.8));
    }
    lastName() === `Note ${N}` ? pass(`Down: loaded through the last note (Note ${N})`) : fail(`Down: did not reach the end (last=${lastName()})`);
    !v.bottomMarker.hasClass("ps-hidden") ? pass("Down: the end-of-folder marker appeared") : fail("Down: the end-of-folder marker did not appear");
    maxDown < 3 ? pass(`Down: no jumps (max ${maxDown.toFixed(1)}px)`) : fail(`Down: the view jumped (max ${maxDown.toFixed(1)}px)`);
    const rendered = v.frames.filter((f) => f.state === "rendered").length;
    const holders = v.frames.filter((f) => f.state === "placeholder").length;
    const limit = v.settings.keepRendered * 2 + 1;
    rendered <= limit && holders > 0 ? pass(`Release: ${rendered} rendered (limit ${limit}), ${holders} placeholders`) : fail(`Release: ${rendered} rendered (limit ${limit}), ${holders} placeholders`);
    let maxUp = 0;
    for (let k = 0; k < 120 && !(v.frames[0].file.basename === "Note 1" && v.scroller.scrollTop <= 1); k++) {
      maxUp = Math.max(maxUp, await step(-v.scroller.clientHeight * 0.8));
    }
    v.frames[0].file.basename === "Note 1" ? pass("Up: loaded back to the first note (Note 1)") : fail(`Up: did not reach the start (first=${v.frames[0].file.basename})`);
    maxUp < 3 ? pass(`Up: no jumps (max ${maxUp.toFixed(1)}px)`) : fail(`Up: the view jumped (max ${maxUp.toFixed(1)}px)`);
    contiguous() ? pass("Sequence: shown notes follow the order without gaps") : fail("Sequence: shown notes are out of order");
    const f15 = must(v.frames.find((f) => f.file.basename === "Note 15"), "Note 15 frame");
    v.scrollToFrame(f15, false);
    await wait(500);
    const t15a = v.frameTop(f15);
    await wait(500);
    const t15b = v.frameTop(f15);
    f15.state === "rendered" ? pass("Re-render: a note scrolled back into range was rendered again") : fail(`Re-render: Note 15 state=${f15.state}`);
    Math.abs(t15b - t15a) < 3 ? pass("Re-render: no jump after re-rendering") : fail(`Re-render: the view jumped (${(t15b - t15a).toFixed(1)}px)`);
    await v.enterEdit(f15, null);
    await waitFor(() => !!v.editing, 2e3);
    const ed = v.editing?.editor;
    if (!ed) {
      fail("Edit: could not start editing Note 15");
    } else {
      pass(`Edit: editing started (${ed.kind === "embedded" ? "embedded editor" : "plain-text editor"})`);
      await wait(200);
      const topBefore = v.frameTop(f15);
      const extra = "\n" + Array.from({ length: 30 }, (_, k) => `Added line ${k + 1}`).join("\n");
      if (ed.kind === "embedded") {
        const cm = ed.editor.cm;
        cm.dispatch({ changes: { from: cm.state.doc.length, insert: extra }, selection: { anchor: cm.state.doc.length + extra.length } });
      } else {
        ed.setText(ed.currentText() + extra);
      }
      await wait(300);
      const topAfter = v.frameTop(f15);
      Math.abs(topAfter - topBefore) < 3 ? pass("Edit: the edited note stays in place as it grows") : fail(`Edit: the edited note moved as it grew (${(topAfter - topBefore).toFixed(1)}px)`);
      await v.exitEdit("self-test");
      const disk = await app.vault.read(f15.file);
      disk.includes("Added line 30") ? pass("Edit: saved on exit") : fail("Edit: not saved");
      f15.state === "rendered" && f15.body.textContent.includes("Added line 30") ? pass("Edit: returned to reading view with the latest content") : fail(`Edit: did not return to reading view (state=${f15.state})`);
    }
    const f5 = must(v.frames.find((f) => f.file.basename === "Note 5"), "Note 5 frame");
    v.scrollToFrame(f5, false);
    await waitFor(() => f5.state === "rendered", 2e3);
    await wait(200);
    const cb = f5.body.querySelector("input.task-list-item-checkbox");
    if (!cb) {
      fail("Checkbox: no checkbox was rendered");
    } else {
      cb.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await wait(600);
      const d5 = await app.vault.read(f5.file);
      d5.includes("- [x] Checkbox test") ? pass("Checkbox: clicking toggled the task in the note") : fail("Checkbox: clicking did not change the note");
      if (v.editing) await v.exitEdit("self-test");
    }
    const link = f5.body.querySelector("a.internal-link");
    link ? pass("Link: internal link was rendered") : fail("Link: internal link was not rendered");
    const f6 = must(v.frames.find((f) => f.file.basename === "Note 6"), "Note 6 frame");
    await app.vault.process(f6.file, (d) => d + "\nA sentence added externally.\n");
    await wait(600);
    f6.state !== "rendered" || f6.body.textContent.includes("A sentence added externally.") ? pass("External change: the shown note was re-rendered") : fail("External change: not reflected");
    const f8 = must(v.frames.find((f) => f.file.basename === "Note 8"), "Note 8 frame");
    v.scrollToFrame(f8, false);
    await wait(400);
    const anchorTop = v.frameTop(f8);
    await app.fileManager.renameFile(byName("Note 7"), `${folder}/Note 99.md`);
    await wait(900);
    const n99 = v.order.map((f) => f.basename);
    (so === "alphabetical" || so == null ? n99.at(-1) === "Note 99" : n99.includes("Note 99")) && !v.frames.some((f) => f.file.basename === "Note 7") ? pass("Rename: order rebuilt (Note 7 renamed to Note 99)") : fail(`Rename: order not rebuilt (last=${n99.at(-1)})`);
    const trashed = byName("Note 9");
    await app.fileManager.trashFile(trashed);
    await wait(900);
    !v.frames.some((f) => f.file.path === `${folder}/Note 9.md`) && contiguous() ? pass("Delete: the deleted note was removed and the gap closed") : fail("Delete: frame left behind or order broken");
    const anchorTop2 = f8.el.isConnected ? v.frameTop(f8) : NaN;
    Math.abs(anchorTop2 - anchorTop) < 3 ? pass("Rebuild: the centered note kept its position") : fail(`Rebuild: position shifted (${(anchorTop2 - anchorTop).toFixed(1)}px)`);
    const st = readState(v.getState());
    st.file && Number.isFinite(st.offset) ? pass(`State: saved (${st.file.split("/").pop() ?? ""}, ${st.offset ?? 0}px)`) : fail("State: not saved");
  } catch (e) {
    fail(`Self-test aborted (${errorMessage(e)})`);
    origError(e);
  } finally {
    plugin.testing = false;
    if (testLeaf) {
      try {
        testLeaf.detach();
      } catch {
        // The test tab may already be closed.
      }
    }
    console.error = origError;
    // Move the test notes to the trash, following the user's deletion setting.
    if (createdFolder instanceof TFolder) {
      try {
        await app.fileManager.trashFile(createdFolder);
        info("Moved the test folder to the trash");
      } catch (e) {
        fail(`Could not remove the test folder (${errorMessage(e)})`);
      }
    }
    window.removeEventListener("error", onWinErr);
    const own = errors.filter((m) => !m.startsWith("[Page Strider]"));
    own.length ? fail(`Console errors: ${own.length}: ${own.slice(0, 3).join(" / ").slice(0, 300)}`) : pass("No console errors during the test");
    const run = plugin.entries.slice(start);
    info(`Self-test finished: PASS ${run.filter((e) => e.level === "PASS").length}, FAIL ${run.filter((e) => e.level === "FAIL").length}`);
    await plugin.copyReport(start);
  }
}

