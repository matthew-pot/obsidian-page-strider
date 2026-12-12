import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  combineNotes, compareNames, findAll, foldCase, indexOfLine, lineAtIndex, lineOfBlockText, plainRuns, probeForLine,
  sortEntries, splitFrontmatter, toggleTaskLine,
} from "../src/text.ts";

describe("splitFrontmatter", () => {
  it("splits a frontmatter block from the body", () => {
    const r = splitFrontmatter("---\ntitle: A\n---\nBody\n");
    assert.equal(r.fm, "---\ntitle: A\n---\n");
    assert.equal(r.body, "Body\n");
    assert.equal(r.fmLines, 3);
  });
  it("accepts an empty block and CRLF line ends", () => {
    assert.equal(splitFrontmatter("---\n---\nX").body, "X");
    assert.equal(splitFrontmatter("---\r\na: 1\r\n---\r\nX").body, "X");
  });
  it("leaves a note without frontmatter as it is", () => {
    const r = splitFrontmatter("# Title\n---\nnot frontmatter\n---\n");
    assert.equal(r.fm, "");
    assert.equal(r.fmLines, 0);
  });
});

describe("sorting", () => {
  const items = [
    { name: "Note 10", m: 3, c: 1 },
    { name: "note 2", m: 1, c: 3 },
    { name: "Note 1", m: 2, c: 2 },
  ];
  const k = { name: (x: typeof items[number]) => x.name, mtime: (x: typeof items[number]) => x.m, ctime: (x: typeof items[number]) => x.c };
  const names = (order: string | null) => sortEntries(items, order, k).map((x) => x.name);
  it("compares names case-insensitively, with numbers in numeric order", () => {
    assert.ok(compareNames("Note 2", "Note 10") < 0);
    assert.equal(compareNames("a", "A"), 0);
  });
  it("follows each of the file explorer's sort settings", () => {
    assert.deepEqual(names("alphabetical"), ["Note 1", "note 2", "Note 10"]);
    assert.deepEqual(names("alphabeticalReverse"), ["Note 10", "note 2", "Note 1"]);
    assert.deepEqual(names("byModifiedTime"), ["Note 10", "Note 1", "note 2"]);
    assert.deepEqual(names("byModifiedTimeReverse"), ["note 2", "Note 1", "Note 10"]);
    assert.deepEqual(names("byCreatedTime"), ["note 2", "Note 1", "Note 10"]);
    assert.deepEqual(names("byCreatedTimeReverse"), ["Note 10", "Note 1", "note 2"]);
    assert.deepEqual(names(null), names("alphabetical"));
  });
  it("does not change the input", () => {
    const before = items.map((x) => x.name);
    names("alphabeticalReverse");
    assert.deepEqual(items.map((x) => x.name), before);
  });
});

describe("lines", () => {
  const data = "zero\none\ntwo\n";
  it("converts between offsets and lines", () => {
    assert.equal(lineAtIndex(data, 0), 0);
    assert.equal(lineAtIndex(data, data.indexOf("two")), 2);
    assert.equal(indexOfLine(data, 2), data.indexOf("two"));
    assert.equal(indexOfLine(data, 9), data.length);
  });
  it("splits text into plain runs at Markdown marks, longest first", () => {
    assert.deepEqual(plainRuns("**Bold** text and [[a link]]"), ["text and", "a link", "Bold"]);
    assert.deepEqual(plainRuns("a | b"), []);
  });
  it("finds the line of a clicked block from its text", () => {
    const note = "# Title\n\nFirst paragraph here.\n\n- item with **bold** words\n";
    assert.equal(lineOfBlockText(note, "First paragraph here."), 2);
    assert.equal(lineOfBlockText(note, "item with bold words"), 4);
    assert.equal(lineOfBlockText(note, "nowhere to be found"), null);
    // A paragraph wrapped over two lines in the source is one line of text once rendered.
    assert.equal(lineOfBlockText("a\n\nwrapped across\nsource lines here\n", "wrapped across source lines here"), 2);
  });
  it("describes a line by its text and how often that text came before", () => {
    const note = "- [ ] Same task text\n\n> Same task text\n";
    assert.deepEqual(probeForLine(note, 0), { run: "Same task text", before: 0 });
    assert.deepEqual(probeForLine(note, 2), { run: "Same task text", before: 1 });
    assert.equal(probeForLine(note, 1), null);
    assert.equal(probeForLine(note, 99), null);
  });
});

describe("toggleTaskLine", () => {
  it("checks and unchecks tasks, in lists, numbered lists and quotes", () => {
    assert.equal(toggleTaskLine("- [ ] a", 0), "- [x] a");
    assert.equal(toggleTaskLine("- [x] a", 0), "- [ ] a");
    assert.equal(toggleTaskLine("1. [ ] a", 0), "1. [x] a");
    assert.equal(toggleTaskLine("> - [ ] a", 0), "> - [x] a");
    assert.equal(toggleTaskLine("  * [/] a", 0), "  * [ ] a");
  });
  it("keeps CRLF line ends and other lines", () => {
    assert.equal(toggleTaskLine("x\r\n- [ ] a\r\ny", 1), "x\r\n- [x] a\r\ny");
  });
  it("changes nothing on a line that is not a task", () => {
    assert.equal(toggleTaskLine("plain [ ] text", 0), null);
    assert.equal(toggleTaskLine("- [ ] a", 5), null);
  });
});

describe("findAll", () => {
  it("finds every match, case-insensitively and without overlaps", () => {
    assert.deepEqual(findAll("The cat, the hat. THE end", "the"), [0, 9, 18]);
    assert.deepEqual(findAll("aaaa", "aa"), [0, 2]);
    assert.deepEqual(findAll("abc", ""), []);
  });
  it("keeps offsets in step with the text when lower case changes a character's length", () => {
    assert.equal(foldCase("İx").length, "İx".length);
    assert.deepEqual(findAll("İstanbul x", "x"), [9]);
  });
});

describe("combineNotes", () => {
  it("joins notes in order with their titles as headings, without frontmatter", () => {
    const out = combineNotes([
      { title: "One", text: "---\na: 1\n---\n\nFirst body\n" },
      { title: "Two", text: "" },
      { title: "Three", text: "Third\n\n" },
    ]);
    assert.equal(out, "# One\n\nFirst body\n\n# Two\n\n# Three\n\nThird\n");
  });
});
