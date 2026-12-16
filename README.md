# Page Strider

Read a folder of notes as one continuous page. As you scroll, Page Strider loads the notes before and after the current one in the order shown in the file explorer. Click any note to edit it in Obsidian's normal editor.

It suits notes whose order means something: daily notes, meeting notes, chapters of a draft.

![Page Strider demo: opening a daily note from the file explorer, scrolling down and up as neighboring notes load, adding a task in place, and ticking it while reading](https://raw.githubusercontent.com/matthew-pot/obsidian-page-strider/main/docs/demo.gif)

## Features

- **Continuous reading.** Neighboring notes load as you approach the top or bottom of the page, and distant notes are unrendered to keep memory use low.
- **File explorer order.** The reading order follows the file explorer's sort setting (name, modified time or created time, ascending or descending). Change the sort, and the page rebuilds around the note you are reading.
- **Read across folders.** Keep scrolling past the last note of a folder and the first note of the next folder follows, in file explorer order, with the folder's name above it. To stay inside one folder, set **Reading range** to stop at the end of the folder; the folder's end then offers **Continue into the next folder**. The view's **More options** menu and the command **Toggle continuing into other folders** switch it for one tab.
- **Edit in the normal editor.** Click a note's text, or the empty space to its left or right, and the tab switches to Obsidian's normal editor for that note, with the cursor on the line you clicked. Every editor feature, command and plugin works there as usual. Run **Toggle continuous and normal view** to return to the continuous view, at the place the editor was showing.
- **Find in the page.** Press `Ctrl/Cmd+F` (or use the search icon at the top right) to search every note in the page. Matches are highlighted, and `Enter` / `Shift+Enter` move through them, loading other notes as needed.
- **Works with the rest of Obsidian.** The note on screen is Obsidian's active note, so the outline, backlinks, bookmarks, "Reveal file in navigation" and other plugins follow it as you scroll. Links to a heading or block, outline and backlink entries, and search results open at the right place in the continuous view.
- **Note titles act like files.** Right-click a title for the file menu (rename, delete, move, open to the right, and what other plugins add); drag a title into a note to link to it. The same file menu is in the view's **More options** menu.
- **Checkboxes and links work while reading.** Task checkboxes toggle directly, and internal links and tags open as usual. Each note shows its place in the reading order (for example `3 / 12`).
- **Combine into one note.** **Combine notes into one note** writes the notes in the page into a new note, each under its title as a heading, ready to print or export to PDF with Obsidian.

## How it behaves by default

With the default settings, notes you open from the file explorer, search, quick switcher or links open in continuous view. To use the normal single-note view for a tab, click the page icon at the top right of the tab. Opening another note in that tab returns it to continuous view.

To turn continuous view off altogether, click the scroll icon in the status bar at the bottom right; click it again to turn it back on. The icon is highlighted while continuous view is on and struck through while it is off. It switches the open tabs and changes the setting **Open notes in continuous view**, so notes you open afterwards follow it too. (Obsidian has no status bar on phones and tablets: use the setting there. The scroll icon in the ribbon menu switches the current tab.)

Newly created notes open in the normal view so you can type the title right away. So do notes that another plugin opens to edit them (in source mode), so that the plugin finds the editor it expects. To open notes in the normal view by default, turn off **Open notes in continuous view** in the plugin settings.

## Installation

### From Community plugins

1. Open **Settings → Community plugins** and select **Browse**.
2. Search for "Page Strider", then select **Install** and **Enable**.

### Manually

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release on this repository's Releases page.
2. Copy them into `<your vault>/.obsidian/plugins/page-strider/`.
3. Reload Obsidian and enable **Page Strider** in **Settings → Community plugins**.

## Usage

| Action | What it does |
| --- | --- |
| Scroll | Loads the previous and next notes in file explorer order |
| Click a note's text, or the space to its left or right | Opens that note in the normal editor, in the same tab, at the line clicked |
| **Toggle continuous and normal view** | Returns from the normal editor to the continuous view |
| Click a note's title | Opens the note in a normal tab |
| Right-click a note's title | Shows the note's file menu |
| Drag a note's title | Drop it into a note to link to it, or onto a tab to open it |
| `Ctrl/Cmd+F` | Finds text in the notes of the page |
| Right-click a folder → **Open folder in continuous view** | Starts from the first note in the folder |
| Right-click a note → **Open continuous view from this note** | Starts from that note in a new tab |

### On mobile

Page Strider works in the Obsidian app on iOS, iPadOS and Android. Tap a note's text to edit it in the normal editor. Tap a note's title to open it in a normal tab, and long-press a folder or note in the file explorer for the menu items above.

### Commands

None of the commands have default hotkeys. You can assign them in **Settings → Hotkeys**.

- **Toggle continuous and normal view**
- **Open continuous view from this note in a new tab**
- **Find in continuous view**
- **Combine notes into one note**
- **Go to next note** / **Go to previous note**
- **Open current note in a normal tab**
- **Run self-test**
- **Copy diagnostic report**

### Settings

| Setting | Default | Description |
| --- | --- | --- |
| Open notes in continuous view | On | Open notes in continuous view automatically |
| Reading range | Continue into the next folder | Or stop at the end of the folder |
| Preload distance | 1 screen | How early the next note is loaded |
| Notes kept rendered | 3 | Notes farther away than this are unrendered to save memory |
| Show note titles | On | Show each note's title above it |
| Show properties | Off | Show each note's properties above it, as a table |
| Skip excluded files | On | Leave out notes matched by **Settings → Files and links → Excluded files** (a note you open yourself is always shown) |
| Large note threshold | 50,000 characters | Longer notes show only their beginning, with a button to show the rest |

The interface follows Obsidian's language setting. It is available in English, Chinese (Simplified and Traditional), French, German, Indonesian, Italian, Japanese, Korean, Portuguese (Brazil), Russian, Spanish, Turkish, Ukrainian and Vietnamese. Other languages show English. When Obsidian is set to Portuguese (Portugal), the Brazilian Portuguese text is shown.

## Compatibility and limitations

- **Mobile.** Mobile support is new in 1.1.0. On iOS, inserting the previous note while a fast upward scroll is still coasting can stop the scroll; scroll again to continue. If you find other problems on a phone or tablet, please report them with the diagnostic report.
- **Private APIs.** Obsidian has no public API for two things Page Strider needs, so it relies on internal APIs for them:
  - reading the file explorer's sort order (if it cannot be read, notes are ordered by name)
  - changing how notes open, so that they open in continuous view

  A few smaller features also use internal APIs, each with a fallback: telling Obsidian which note is on screen (falls back to announcing it with the public "file-open" event), checking **Excluded files** (falls back to showing every note), renaming from a menu (falls back to opening the note) and dragging a title (falls back to dragging a link as text). An Obsidian update could break any of these. After updating Obsidian, you can run **Run self-test** to check that everything still works.
- **Custom sorting plugins.** Plugins that keep their own manual order, such as Custom File Explorer sorting, are not supported. Page Strider follows Obsidian's built-in sort settings.
- **Find in page** highlights matches with the CSS Custom Highlight API. Where it is not available, only the current match is shown, as a selection.
- **Not yet tested:** Windows and Linux separately (tested on macOS).

## Self-test

**Run self-test** creates a temporary folder with 30 test notes, then checks scrolling, finding, links to blocks, the title menu, opening a note in the editor at the line clicked and coming back to the same place, checkboxes, renaming, deleting and combining inside that folder only. It copies a report to the clipboard and moves the test folder to the trash, following your **Deleted files** setting.

## If notes became empty after updating

Versions 1.1.x and earlier could save a note you were editing in the continuous view as empty when the plugin was updated, turned off or reloaded. This was fixed in 1.2.0, but the update itself still runs the old version's shutdown once. On the first load after updating, Page Strider 1.2.1 and later look for notes that became empty in the minutes before and offer to restore them from Obsidian's **File recovery** core plugin. You can also restore any note yourself from **Settings → File recovery**, which keeps snapshots for 7 days by default.

## Privacy

Page Strider makes no network requests and collects no telemetry. It reads and writes only notes in your vault: the notes you view, the checkboxes you tick, the note created by **Combine notes into one note**, and the temporary folder used by the self-test. After an update from 1.1.x or earlier it reads, once, the File recovery snapshots of notes that just became empty.

**Run self-test** and **Copy diagnostic report** write a plain-text report to the clipboard so you can share it. The report contains the plugin and Obsidian versions, the plugin's settings and its own log.

## Building from source

```sh
npm install
npm run build   # production build to main.js
npm run dev     # rebuild on change
npm run lint    # lint with eslint-plugin-obsidianmd
npm run check   # type-check
npm test        # unit tests (Node's test runner)
```

The source is in `src/`. The release build bundles everything into `main.js`.

## License

[MIT](LICENSE) © 2026 Matthew

Page Strider includes [monkey-around](https://github.com/pjeby/monkey-around) (ISC). For details, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
