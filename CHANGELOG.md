# Changelog

## 1.7.4

- Fixed: the item that starts continuous view from a note appeared twice in the menu of a note title.

## 1.7.3

- Fixed: with Obsidian 1.16.2 or later, **Rename** and **Delete** appeared twice in the menu of a note title and in the view's **More options** menu. Obsidian now adds them itself; with earlier versions Page Strider still does.
- Changed: `instanceOf()`, deprecated in Obsidian 1.16, is only used with earlier versions, where pop-out windows need it.

## 1.7.2

- Removed: the buttons that read on into the previous or next folder, shown at a folder's start and end when **Reading range** is set to stop there. To read on in one tab, use **Continue into other folders** in the **More options** menu, or the command **Toggle continuing into other folders**.
- Fixed: a tab where you switched **Continue into other folders** yourself went back to the **Reading range** setting after you edited a note in it, or turned continuous view off and on. The tab now keeps its choice.

## 1.7.1

- Removed: the text in the status bar with the note's name and its place in the order. The icon shows whether continuous view is on, and each note shows its place next to its title.

## 1.7.0

- Added: a status bar icon that turns continuous view on and off with one click, without opening another note. It is highlighted while continuous view is on and struck through while it is off. Turning it off switches the open continuous tabs to the normal view, and notes opened afterwards stay in the normal view until you turn it on again (it changes the setting **Open notes in continuous view**). To switch a single tab only, use the page icon at the top right of the tab or the command **Toggle continuous and normal view**, as before.
- Removed: the scroll icon in the ribbon, now that the status bar has one. It stays on phones and tablets, which have no status bar.
- Fixed: the continuous view could stay empty, or stop loading more notes, when a note's rendering never finished (for example a code block of another plugin that waits for something). Such a note is now shown as far as it is ready after a second, and the others load as usual.
- Fixed: with Related Reel also set to open notes in its own view, the two plugins could compete for a tab. While continuous view is on, Page Strider now comes first.

## 1.6.0

- Changed: scrolling now continues from one folder into the next by default, without a button: **Reading range** defaults to **Continue into the next folder**. Settings saved by earlier versions are moved to it once, since they hold the old default; to stay inside one folder, choose **Stop at the end of the folder** again, and that choice is kept. Tabs where you switched **Continue into other folders** yourself keep their choice.

## 1.5.1

- Fixed: with another plugin that opens notes in its own view (for example Related Reel), clicking a note's text or the space beside it, the page icon, or a note's title showed that plugin's view instead of Obsidian's editor. Page Strider now opens the normal editor directly, without going through `openFile`, and asks such plugins to leave that tab in the normal view.

## 1.5.0

- Added: **Continue into other folders**. At the start or end of a folder, a button reads on into the previous or next folder, in file explorer order, without leaving your place. The view's **More options** menu and the command **Toggle continuing into other folders** turn it on and off for the tab; the tab keeps the choice. The setting **Reading range** is still the default for new tabs.
- Added: clicking the empty space to the left or right of a note also opens it in the normal editor, with the cursor on the line beside the click. Before, only a click on the note's text did.

## 1.4.0

- Added: **Find in continuous view** (`Ctrl/Cmd+F`, the search icon at the top right, or the command) searches every note in the page. All matches are highlighted; `Enter` and `Shift+Enter`, or the arrows, move through them, loading other notes as needed.
- Added: the note on screen is now Obsidian's active note. The outline, backlinks, bookmarks, "Reveal file in navigation", the file explorer's highlight and other plugins follow it as you scroll, and the view header shows its folder.
- Added: right-clicking a note's title shows its file menu (open in a new tab or to the right, rename, delete, and the items of Obsidian and other plugins). The view's **More options** menu has the same items for the note on screen. A title can be dragged into a note to link to it, and focused with `Tab` and opened with `Enter`.
- Added: **Combine notes into one note** writes the notes in the page into a new note, each under its title as a heading, and opens it, ready to print or export to PDF.
- Added: each note shows its place in the reading order (for example `3 / 12`), also on phones, where there is no status bar.
- Added: **Skip excluded files** (on by default) leaves out notes matched by Settings → Files and links → Excluded files. A note you open yourself is still shown.
- Changed: returning from the normal editor with **Toggle continuous and normal view** keeps your place: the line at the top of the editor is shown at the top of the continuous view. Before, the note was shown from its beginning.
- Changed: links to a block (`#^id`), search results, and outline and backlink entries now open in continuous view at the right place, instead of switching the tab to the normal view.
- Changed: **Show frontmatter** is now **Show properties** and shows a table, with working links and tags, instead of YAML.
- Changed: clicking a paragraph whose source has formatting inside it (for example `**bold**`) now puts the cursor on the right line more often.
- Changed: notes far from the screen are now taken out of the page, not only unrendered, so a long reading session keeps a small, steady number of elements.
- Changed: views are rebuilt once a setting stops changing, not on every step of a slider. A large note threshold that cannot be used is marked and explained instead of being ignored silently.
- Changed: the offer to restore notes emptied by an update from 1.1.x or earlier is no longer shown to new installations.
- Removed: the in-place editor, unused since 1.3.0, with its setting **Stop editing when the note scrolls away**, its mobile **Done** button and its start-up check. Page Strider no longer creates Obsidian's internal embedded editor at all.
- Development: unit tests for the text helpers (`npm test`), and a CI workflow that lints, type-checks, tests and builds every push and pull request. Releases are type-checked and tested too.

## 1.3.0

- Changed: clicking a note's text no longer edits it inside the continuous view. The tab switches to Obsidian's normal editor for that note, with the cursor on the line clicked, so that every editor feature, command and plugin works as usual (the in-place editor could get in their way). Run **Toggle continuous and normal view** to return to the continuous view.

## 1.2.2

- Fixed: scrolling inside a note being edited in place raised an error ("this.owner.syncScroll is not a function") in recent Obsidian versions, which call this when an editor scrolls.

## 1.2.1

- Added: updating from 1.1.x or earlier runs the old version's shutdown, which could save notes being edited in place as empty (fixed in 1.2.0, but the old code still runs once during the update). On the first load after the update, Page Strider looks for notes that became empty in the minutes before, and offers to restore them from Obsidian's File recovery. Only notes that are still empty are restored, and only after you choose Restore. If you closed the window, earlier versions are also in Settings → File recovery.

## 1.2.0

- Fixed: when the plugin was disabled or updated, or a tab closed, while a note was being edited, the note could be saved empty, or the last few keystrokes were lost. Obsidian disposes of the editor before the view's close handler runs; the text the editor holds is now written just before it is disposed of, and a disposed editor is never saved.
- Added: right-clicking the note being edited shows a menu, as in the normal view: Cut, Copy, Paste and Select all, with the items other plugins add to the editor menu (for example AI actions of other plugins). On phones and tablets the system's own text menu is kept.
- Changed: when another plugin opens a note to edit it (asking for source mode), the note opens in the normal view, where that plugin finds the editor it expects, and the tab stays normal.

## 1.1.1

- Changed: when a note being edited is changed outside the editor (by sync, another tab or another plugin) and nothing has been typed since the last save, Page Strider takes the new text without asking which version to keep. It still asks when there are unsaved edits. Before, a plugin that writes to the note repeatedly, such as a game record after every move, made it ask every time.
- Changed: loading a note's new text replaces only the part that changed, so the cursor and scroll position stay where they were.

## 1.1.0

- Added: mobile support (iOS, iPadOS and Android). The plugin is no longer desktop only.
- Added: on mobile, tapping a note's text opens the soft keyboard right away, and a check mark button in the view header ends editing, since there is no `Esc` key.
- Changed: when the soft keyboard (or any resize) shrinks the view while editing on mobile, the cursor is scrolled back into view.
- Changed: pulling down at the top of the page on a touch screen loads the previous note, as scrolling up with a mouse wheel already did.
- Changed: link hover previews are skipped on touch screens, and a note title no longer stays highlighted after a tap.
- Changed: the plain-text fallback editor grows with its content on iOS too, where CSS `field-sizing` is not available.

## 1.0.5

- Changed: the settings tab no longer returns a value from callbacks where Obsidian expects none (`Setting` is thenable, so returning it looked like a Promise). This resolves the community scorecard warning "Promise-returning function provided to property where a void return was expected". Behavior is unchanged.

## 1.0.4

- Added: the interface is now available in Chinese (Simplified and Traditional), French, German, Indonesian, Italian, Korean, Portuguese (Brazil), Russian, Spanish, Turkish, Ukrainian and Vietnamese, in addition to English and Japanese. Page Strider follows Obsidian's language setting; Portuguese (Portugal) uses the Brazilian Portuguese text, and other languages use English.

## 1.0.3

- Changed: settings are now also defined through Obsidian's declarative settings API, so on Obsidian 1.13.0 and later they appear in the settings search. Earlier versions show the same settings tab as before.
- Changed: the source is now TypeScript with strict type checking. Obsidian's non-public members that Page Strider uses are accessed in one place, and each access checks that the member exists. Behavior is unchanged.
- Changed: saved settings are read key by key, and a value of the wrong type falls back to its default.

## 1.0.2

- Changed: the plugin declares its own `settings` property, so it no longer relies on `Plugin.settings`, which only exists from Obsidian 1.13.0. This resolves the community directory's minimum-version check.
- Changed: minor style cleanups (no `!important`, simpler hover style on note titles).

## 1.0.1

- Fixed: clicking a checkbox in reading view could toggle a task in a different list, or do nothing. Page Strider now finds the task's line from Obsidian's metadata cache, and opens the note for editing instead of changing anything when the task cannot be identified reliably.

## 1.0.0

- First public release.
