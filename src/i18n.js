import { getLanguage } from "obsidian";

/** UI strings. English is the default; Japanese is used when Obsidian's language is Japanese. */
const STRINGS = {
  en: {
    pluginName: "Page Strider",
    continuousSuffix: (name) => `${name} (continuous)`,
    switchToNormal: "Switch to normal view",
    toggleView: "Toggle continuous and normal view",
    openFromCurrent: "Open continuous view from this note in a new tab",
    nextNote: "Go to next note",
    prevNote: "Go to previous note",
    openCurrentInTab: "Open current note in a normal tab",
    runSelfTest: "Run self-test",
    copyReport: "Copy diagnostic report",
    menuOpenFolder: "Open folder in continuous view",
    menuOpenFromNote: "Open continuous view from this note",
    noticeOpenNoteFirst: "Page Strider: open a note first.",
    noticeFallbackEditor: "Page Strider: the standard editor is unavailable, so a plain-text editor will be used.",
    noticeSaveFailed: (name) => `Page Strider: could not save "${name}". Your edits are kept in the editor.`,
    noticeDeletedWhileEditing: (name) => `Page Strider: "${name}" was deleted while you were editing it.`,
    noticeReportCopied: "Page Strider: report copied to the clipboard.",
    noticeReportCopyFailed: "Page Strider: could not copy the report. Run \"Copy diagnostic report\" again.",
    conflictTitle: "This note was changed outside the editor",
    conflictBody: (name) => `"${name}" was changed by sync or another tab while you were editing it. Which version do you want to keep?`,
    conflictKeepMine: "Keep my edits",
    conflictLoadTheirs: "Load the external changes",
    startNotFound: (path) => `The starting note could not be found: ${path}`,
    noNotes: "There are no notes to show.",
    vaultRoot: "(vault root)",
    emptyNote: "(Empty note. Click to start writing.)",
    showMore: (n) => `Show the rest (about ${n} more characters)`,
    renderFailed: (msg) => `Could not render this note: ${msg}`,
    scopeVault: "vault",
    scopeFolder: (name) => `folder "${name}"`,
    markerTop: (where) => `Start of the ${where}`,
    markerBottom: (where) => `End of the ${where}`,
    statusBar: (name, i, n) => `Continuous: ${name} (${i}/${n})`,
    statusBarTitle: (method) => `Order: ${method}`,
    setAutoOpenName: "Open notes in continuous view",
    setAutoOpenDesc: "When on, notes opened at startup or from the file explorer, search or links open in continuous view. When off, continuous view starts only from the ribbon icon or a command. Newly created notes and notes opened from a note title stay in normal view.",
    setScopeName: "Reading range",
    setScopeDesc: "What happens at the end of a folder.",
    setScopeSame: "Stop at the end of the folder",
    setScopeCross: "Continue into the next folder",
    setPrefetchName: "Preload distance",
    setPrefetchDesc: "Load the next note when the edge comes within this many screen heights.",
    setKeepName: "Notes kept rendered",
    setKeepDesc: "Notes farther than this many notes from the one on screen are unrendered to save memory.",
    setHeaderName: "Show note titles",
    setFrontmatterName: "Show frontmatter",
    setAutoExitName: "Stop editing when the note scrolls away",
    setAutoExitDesc: "Save and return to reading view when the note being edited scrolls far off screen.",
    setLargeName: "Large note threshold (characters)",
    setLargeDesc: "Notes longer than this render only their beginning, with a button to show the rest. Minimum 1000.",
  },
  ja: {
    pluginName: "Page Strider",
    continuousSuffix: (name) => `${name}（連続表示）`,
    switchToNormal: "通常の表示に切り替える",
    toggleView: "連続表示と通常の表示を切り替える",
    openFromCurrent: "このノートから連続表示（新しいタブ）",
    nextNote: "次のノートへ",
    prevNote: "前のノートへ",
    openCurrentInTab: "現在のノートを通常のタブで開く",
    runSelfTest: "自動テストを実行",
    copyReport: "診断情報をコピー",
    menuOpenFolder: "フォルダを連続表示",
    menuOpenFromNote: "このノートから連続表示",
    noticeOpenNoteFirst: "Page Strider：先にノートを開いてください。",
    noticeFallbackEditor: "Page Strider：標準のエディターを使えないため、簡易エディターに切り替えます。",
    noticeSaveFailed: (name) => `Page Strider：「${name}」を保存できませんでした。編集内容はエディターに残っています。`,
    noticeDeletedWhileEditing: (name) => `Page Strider：編集中の「${name}」が削除されました。`,
    noticeReportCopied: "Page Strider：結果をクリップボードにコピーしました。",
    noticeReportCopyFailed: "Page Strider：コピーできませんでした。コマンド「診断情報をコピー」をもう一度実行してください。",
    conflictTitle: "編集中のノートが外部で変更されました",
    conflictBody: (name) => `「${name}」を編集している間に、同期や別のタブでこのノートが書き換えられました。どちらを残しますか。`,
    conflictKeepMine: "自分の編集を残す",
    conflictLoadTheirs: "外部の変更を読み込む",
    startNotFound: (path) => `起点のノートが見つかりません：${path}`,
    noNotes: "表示できるノートがありません。",
    vaultRoot: "（保管庫の直下）",
    emptyNote: "（空のノート。クリックすると書き始められます）",
    showMore: (n) => `続きを表示（残り約${n}文字）`,
    renderFailed: (msg) => `描画に失敗しました：${msg}`,
    scopeVault: "保管庫",
    scopeFolder: (name) => `フォルダ「${name}」`,
    markerTop: (where) => `${where}の先頭`,
    markerBottom: (where) => `${where}の終わり`,
    statusBar: (name, i, n) => `連続表示：${name}（${i}/${n}）`,
    statusBarTitle: (method) => `並び順：${method}`,
    setAutoOpenName: "ノートを開いたら自動で連続表示にする",
    setAutoOpenDesc: "オン（初期値）にすると、起動時やファイル一覧・検索・リンクからノートを開いたときに最初から連続表示になる。オフにすると、リボンのアイコンかコマンドを使ったときだけ連続表示になる。作ったばかりのノートと、ノート名の見出しから開いたタブは通常の表示のまま。",
    setScopeName: "読み込みの範囲",
    setScopeDesc: "フォルダの端に来たときの動き。",
    setScopeSame: "同じフォルダ内で止める",
    setScopeCross: "次のフォルダへ進む",
    setPrefetchName: "先読みの距離",
    setPrefetchDesc: "端からこの距離（画面何枚分）に入ったら、次のノートを読み込む。",
    setKeepName: "描画を保つノート数",
    setKeepDesc: "画面のノートから前後にこの数より離れたノートは、描画を外してメモリを空ける。",
    setHeaderName: "ノート名の見出しを表示",
    setFrontmatterName: "フロントマターを表示",
    setAutoExitName: "画面外へ出た編集を自動で終える",
    setAutoExitDesc: "編集中のノートが画面から大きく離れたら、保存して表示に戻す。",
    setLargeName: "大きなノートの閾値（文字数）",
    setLargeDesc: "これを超えるノートは冒頭だけ描画し、「続きを表示」ボタンを置く。1000以上。",
  },
};

let current = null;

function detectLanguage() {
  try {
    // getLanguage() exists from Obsidian 1.8.7; older versions fall back to English.
    const lang = typeof getLanguage === "function" ? getLanguage() : "en";
    return typeof lang === "string" && lang.toLowerCase().startsWith("ja") ? "ja" : "en";
  } catch {
    return "en";
  }
}

/** Look up a UI string. Function entries take arguments. */
export function t(key, ...args) {
  if (!current) current = STRINGS[detectLanguage()];
  const v = current[key] ?? STRINGS.en[key] ?? key;
  return typeof v === "function" ? v(...args) : v;
}
