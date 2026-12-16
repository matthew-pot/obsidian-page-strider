/**
 * Self-test: creates a temporary folder of notes, exercises scrolling, editing and reordering
 * inside it only, copies a report to the clipboard, then moves the folder to the trash.
 */
import { MarkdownView, Menu, TAbstractFile, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import type PageStrider from "./main";
import { errorMessage } from "./internals";
import { StriderView, readState } from "./view";

const N = 30;
/** Each paragraph starts with its own text, so that a click on it can be traced back to its line. */
function paragraphs(i: number): string {
  const n = 2 + i % 5;
  const p = `This is a paragraph of Note ${i}. It is long enough to exercise scrolling and lazy rendering. `.repeat(4);
  return Array.from({ length: n }, (_, k) => `Paragraph ${k + 1} of Note ${i}. ${p}`).join("\n\n");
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
      if (i === 12) body += "\nBlock target sentence for the reference test. ^blk12\n";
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
    let v: StriderView = opened;
    await wait(400);
    const sf = v.frames.find((f) => f.file === startFile);
    const top0 = sf ? v.frameTop(sf) : NaN;
    Math.abs(top0) < 3 ? pass("Start: the starting note is at the top of the view") : fail(`Start: the starting note is offset (${top0.toFixed(1)}px)`);
    const hasPrev = v.frames.some((f) => f.file.basename === "Note 19");
    const hasNext = v.frames.some((f) => f.file.basename === "Note 21");
    hasPrev && hasNext ? pass("Start: neighboring notes were loaded") : fail(`Start: neighboring notes missing (prev=${hasPrev}, next=${hasNext})`);
    await waitFor(() => app.workspace.getActiveFile() === v.current?.file, 2e3);
    app.workspace.getActiveFile() === v.current?.file ? pass("Active file: Obsidian sees the note on screen as the active file") : fail(`Active file: ${app.workspace.getActiveFile()?.basename ?? "none"} instead of ${v.current?.file.basename ?? "none"}`);
    const pos = sf?.posEl.getText() ?? "";
    pos === `20 / ${N}` ? pass(`Position: the note shows its place in the order (${pos})`) : fail(`Position: unexpected label "${pos}"`);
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
    const domLimit = (v.settings.keepRendered + 10) * 2 + 1;
    v.frames.length <= domLimit && v.frames[0].file.basename !== "Note 1" ? pass(`Trim: ${v.frames.length} notes kept in the page (limit ${domLimit}); farther ones were taken out`) : fail(`Trim: ${v.frames.length} notes in the page (limit ${domLimit}, first=${v.frames[0].file.basename})`);
    let maxUp = 0;
    for (let k = 0; k < 120 && !(v.frames[0].file.basename === "Note 1" && v.scroller.scrollTop <= 1); k++) {
      maxUp = Math.max(maxUp, await step(-v.scroller.clientHeight * 0.8));
    }
    v.frames[0].file.basename === "Note 1" ? pass("Up: loaded back to the first note (Note 1)") : fail(`Up: did not reach the start (first=${v.frames[0].file.basename})`);
    maxUp < 3 ? pass(`Up: no jumps (max ${maxUp.toFixed(1)}px)`) : fail(`Up: the view jumped (max ${maxUp.toFixed(1)}px)`);
    contiguous() ? pass("Sequence: shown notes follow the order without gaps") : fail("Sequence: shown notes are out of order");
    // Notes far from the screen were taken out of the page; ensureFrame loads one back.
    const f15r = must(await v.ensureFrame(byName("Note 15")), "Note 15 frame");
    v.scrollToFrame(f15r, false);
    await wait(500);
    const t15a = v.frameTop(f15r);
    await wait(500);
    const t15b = v.frameTop(f15r);
    f15r.state === "rendered" ? pass("Re-render: a note scrolled back into range was rendered again") : fail(`Re-render: Note 15 state=${f15r.state}`);
    Math.abs(t15b - t15a) < 3 ? pass("Re-render: no jump after re-rendering") : fail(`Re-render: the view jumped (${(t15b - t15a).toFixed(1)}px)`);
    // Find in page: one note has the text, sixteen times (four paragraphs, four sentences each).
    v.openFind();
    await v.runFind("paragraph of Note 17.");
    const f17 = v.frames.find((f) => f.file.basename === "Note 17");
    const n17 = f17 ? v.rangesIn(f17).length : 0;
    v.find.notes.length === 1 && n17 === 16 && v.find.matchIdx === 0 ? pass(`Find: found the text in 1 note, ${n17} times, and showed the first`) : fail(`Find: notes=${v.find.notes.length}, matches=${n17}, index=${v.find.matchIdx}`);
    const r0 = v.currentRange();
    const vis = (r: Range | null) => {
      if (!r) return false;
      const a = r.getBoundingClientRect();
      const sc = v.scroller.getBoundingClientRect();
      return a.top >= sc.top && a.bottom <= sc.bottom;
    };
    vis(r0) ? pass("Find: the match was scrolled into view") : fail("Find: the match is not on screen");
    await v.findStep(1);
    v.find.matchIdx === 1 ? pass("Find: Next moves to the second match") : fail(`Find: Next went to index ${v.find.matchIdx}`);
    await v.findStep(-1);
    await v.findStep(-1);
    v.find.matchIdx === 15 ? pass("Find: Previous from the first match wraps to the last") : fail(`Find: Previous went to index ${v.find.matchIdx}`);
    await v.runFind("no such text 4f1c9");
    v.find.notes.length === 0 ? pass("Find: no results for text that is not there") : fail("Find: found text that is not there");
    v.closeFind();
    // A block reference opens at the block.
    await waitFor(() => !!app.metadataCache.getFileCache(byName("Note 12"))?.blocks?.blk12, 3e3);
    const f12 = await v.ensureFrame(byName("Note 12"));
    if (!f12) {
      fail("Block: Note 12 could not be shown");
    } else {
      await v.goTo(f12, { subpath: "#^blk12" });
      await wait(300);
      const blockEl = Array.from(f12.body.querySelectorAll("p")).find((p) => p.textContent?.includes("Block target sentence"));
      const top = blockEl ? blockEl.getBoundingClientRect().top - v.scroller.getBoundingClientRect().top : NaN;
      top >= 0 && top < 60 ? pass(`Block: a block reference scrolls to its block (${top.toFixed(0)}px from the top)`) : fail(`Block: the block is ${top.toFixed(0)}px from the top`);
    }
    // The title's menu is the file menu of Obsidian and other plugins.
    const f15b = must(await v.ensureFrame(byName("Note 15")), "Note 15 frame");
    let menuFile: TAbstractFile | null = null;
    let shown: Menu | null = null;
    const ref = app.workspace.on("file-menu", (menu, file) => {
      menuFile = file;
      shown = menu;
    });
    f15b.titleEl.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    app.workspace.offref(ref);
    (shown as Menu | null)?.hide();
    menuFile === f15b.file ? pass("Title: right-click shows the note's file menu") : fail("Title: right-click did not show the file menu");
    const f5 = must(await v.ensureFrame(byName("Note 5")), "Note 5 frame");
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
    }
    const link = f5.body.querySelector("a.internal-link");
    link ? pass("Link: internal link was rendered") : fail("Link: internal link was not rendered");
    const f6 = must(await v.ensureFrame(byName("Note 6")), "Note 6 frame");
    await app.vault.process(f6.file, (d) => d + "\nA sentence added externally.\n");
    await wait(600);
    f6.state !== "rendered" || f6.body.textContent.includes("A sentence added externally.") ? pass("External change: the shown note was re-rendered") : fail("External change: not reflected");
    // Clicking a note's text opens it in the normal editor at the line clicked; toggling back keeps the place.
    const f13 = must(await v.ensureFrame(byName("Note 13")), "Note 13 frame");
    v.scrollToFrame(f13, false);
    await wait(300);
    const para = must(Array.from(f13.body.querySelectorAll("p")).find((p) => p.textContent?.startsWith("Paragraph 3 of Note 13.")), "Paragraph 3 of Note 13");
    const data13 = await app.vault.read(f13.file);
    const want = data13.split("\n").findIndex((l) => l.startsWith("Paragraph 3 of Note 13."));
    const r = para.getBoundingClientRect();
    para.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }));
    await waitFor(() => leaf.view instanceof MarkdownView && leaf.view.file === f13.file, 3e3);
    const mv = leaf.view;
    if (!(mv instanceof MarkdownView)) {
      fail("Edit: clicking the text did not open the normal editor");
    } else {
      pass("Edit: clicking the text opened the normal editor in the same tab");
      !plugin.isContinuousOn() ? pass("Status bar: the icon shows continuous view as off in the normal editor") : fail("Status bar: the icon shows continuous view as on in the normal editor");
      await wait(300);
      const cur = mv.editor.getCursor().line;
      cur === want ? pass(`Edit: the cursor is on the line clicked (line ${want + 1})`) : fail(`Edit: the cursor is on line ${cur + 1}, not ${want + 1}`);
      mv.editor.setCursor({ line: want, ch: 0 });
      mv.editor.scrollIntoView({ from: { line: want, ch: 0 }, to: { line: want, ch: 0 } }, false);
      await wait(300);
      await plugin.toggleCurrent(null, leaf);
      await waitFor(() => leaf.view instanceof StriderView && leaf.view.started, 3e3);
      const back = leaf.view;
      if (!(back instanceof StriderView)) {
        fail("Back: the tab did not return to continuous view");
      } else {
        await wait(500);
        plugin.isContinuousOn() ? pass("Status bar: the icon shows continuous view as on again") : fail("Status bar: the icon shows continuous view as off in continuous view");
        !back.effectiveCrossFolders ? pass("Back: the tab kept its reading range (this folder only)") : fail("Back: the tab's reading range was lost");
        const p3 = back.frames.find((f) => f.file === f13.file)?.body.querySelectorAll("p");
        const target = p3 ? Array.from(p3).find((p) => p.textContent?.startsWith("Paragraph 3 of Note 13.")) : undefined;
        const sc = back.scroller.getBoundingClientRect();
        const tr = target?.getBoundingClientRect();
        back.current?.file === f13.file && tr && tr.bottom > sc.top && tr.top < sc.bottom ? pass("Back: continuous view returned to the place shown in the editor") : fail(`Back: current=${back.current?.file.basename ?? "none"}, paragraph ${tr ? `${(tr.top - sc.top).toFixed(0)}px from the top` : "not rendered"}`);
      }
    }
    if (!(leaf.view instanceof StriderView)) throw new Error("the test tab is no longer in continuous view");
    v = leaf.view;
    const f8 = must(await v.ensureFrame(byName("Note 8")), "Note 8 frame");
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
    // Combining writes every note in range into one note, in order, and opens it in a normal tab.
    const combined = createdFolder instanceof TFolder ? await v.combineToNote(createdFolder) : null;
    if (!combined) {
      fail("Combine: no note was created");
    } else {
      const text = await app.vault.read(combined);
      const i1 = text.indexOf("# Note 1\n");
      const i30 = text.indexOf("# Note 30\n");
      i1 >= 0 && i30 > i1 && !text.includes("# Note 9\n") ? pass(`Combine: "${combined.basename}" holds the notes in reading order`) : fail("Combine: the combined note is incomplete or out of order");
      app.workspace.getLeavesOfType("markdown").filter((l) => l.view instanceof MarkdownView && l.view.file === combined).forEach((l) => l.detach());
    }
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

