# Page Strider

Read a folder of notes as one continuous page. As you scroll, Page Strider loads the notes before and after the current one in the order shown in the file explorer. Click any note to edit it in place, without leaving the page.

It suits notes whose order means something: daily notes, meeting notes, chapters of a draft.

![Page Strider demo: opening a daily note from the file explorer, scrolling down and up as neighboring notes load, adding a task in place, and ticking it while reading](https://raw.githubusercontent.com/matthew-pot/obsidian-page-strider/main/docs/demo.gif)

## Features

- **Continuous reading.** Neighboring notes load as you approach the top or bottom of the page, and distant notes are unrendered to keep memory use low.
- **File explorer order.** The reading order follows the file explorer's sort setting (name, modified time or created time, ascending or descending). Change the sort, and the page rebuilds around the note you are reading.
- **Edit in place.** Click a note's text to edit just that note with Obsidian's own editor, including Live Preview, link suggestions and editor commands. Press `Esc` or click outside the note to return to reading. Changes are saved automatically.
- **Safe editing.** If the note you are editing changes on disk (for example, through sync), you choose which version to keep. If a save fails, your text stays in the editor.
- **Checkboxes and links work while reading.** Task checkboxes toggle directly, and internal links open as usual.

## How it behaves by default

With the default settings, notes you open from the file explorer, search, quick switcher or links open in continuous view. To use the normal single-note view for a tab, click the page icon at the top right of the tab or the scroll icon in the ribbon. Opening another note in that tab returns it to continuous view.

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
| Click a note's text | Edits that note in place |
| `Esc`, or click outside the note | Returns to reading |
| Right-click the note you are editing | Shows the editor menu: Cut, Copy, Paste, Select all, and the items other plugins add |
| Click a note's title | Opens the note in a normal tab |
| Right-click a folder → **Open folder in continuous view** | Starts from the first note in the folder |
| Right-click a note → **Open continuous view from this note** | Starts from that note in a new tab |

### On mobile

Page Strider works in the Obsidian app on iOS, iPadOS and Android. Tap a note's text to edit it; the keyboard opens at the point you tapped. There is no `Esc` key, so while you edit, a check mark button appears at the top of the view: tap it, or tap outside the note, to return to reading. Tap a note's title to open it in a normal tab, and long-press a folder or note in the file explorer for the menu items above.

### Commands

None of the commands have default hotkeys. You can assign them in **Settings → Hotkeys**.

- **Toggle continuous and normal view**
- **Open continuous view from this note in a new tab**
- **Go to next note** / **Go to previous note**
- **Open current note in a normal tab**
- **Run self-test**
- **Copy diagnostic report**

### Settings

| Setting | Default | Description |
| --- | --- | --- |
| Open notes in continuous view | On | Open notes in continuous view automatically |
| Reading range | Stop at the end of the folder | Or continue into the next folder |
| Preload distance | 1 screen | How early the next note is loaded |
| Notes kept rendered | 3 | Notes farther away than this are unrendered to save memory |
| Show note titles | On | Show each note's title above it |
| Show frontmatter | Off | Show each note's frontmatter as YAML |
| Stop editing when the note scrolls away | On | Save and return to reading when the edited note scrolls far off screen |
| Large note threshold | 50,000 characters | Longer notes show only their beginning, with a button to show the rest |

The interface follows Obsidian's language setting. It is available in English, Chinese (Simplified and Traditional), French, German, Indonesian, Italian, Japanese, Korean, Portuguese (Brazil), Russian, Spanish, Turkish, Ukrainian and Vietnamese. Other languages show English. When Obsidian is set to Portuguese (Portugal), the Brazilian Portuguese text is shown.

## Compatibility and limitations

- **Mobile.** Mobile support is new in 1.1.0. On iOS, inserting the previous note while a fast upward scroll is still coasting can stop the scroll; scroll again to continue. If you find other problems on a phone or tablet, please report them with the diagnostic report.
- **Private APIs.** Obsidian has no public API for three things Page Strider needs, so it relies on internal APIs for them:
  - reading the file explorer's sort order
  - creating the embedded editor used for editing in place
  - changing how notes open, so that they open in continuous view

  An Obsidian update could break any of these. If the embedded editor cannot be created, Page Strider switches to a plain-text editor, and reading keeps working. After updating Obsidian, you can run **Run self-test** to check that everything still works.
- **Custom sorting plugins.** Plugins that keep their own manual order, such as Custom File Explorer sorting, are not supported. Page Strider follows Obsidian's built-in sort settings.
- **Vim mode.** With Vim key bindings turned on, `Esc` is left to Vim. Click outside the note to stop editing.
- **Not yet tested:** Japanese and other IME input while editing, and macOS and Windows separately.

## Self-test

**Run self-test** creates a temporary folder with 30 test notes, then checks scrolling, editing, saving, checkboxes, renaming and deleting inside that folder only. It copies a report to the clipboard and moves the test folder to the trash, following your **Deleted files** setting.

## If notes became empty after updating

Versions 1.1.x and earlier could save a note you were editing in the continuous view as empty when the plugin was updated, turned off or reloaded. This was fixed in 1.2.0, but the update itself still runs the old version's shutdown once. On the first load after updating, Page Strider 1.2.1 and later look for notes that became empty in the minutes before and offer to restore them from Obsidian's **File recovery** core plugin. You can also restore any note yourself from **Settings → File recovery**, which keeps snapshots for 7 days by default.

## Privacy

Page Strider makes no network requests and collects no telemetry. It reads and writes only notes in your vault: the notes you view or edit, and the temporary folder used by the self-test. After an update from 1.1.x or earlier it reads, once, the File recovery snapshots of notes that just became empty.

**Run self-test** and **Copy diagnostic report** write a plain-text report to the clipboard so you can share it. The report contains the plugin and Obsidian versions, the plugin's settings and its own log. Page Strider reads the clipboard only when you choose **Paste** in the menu of the note you are editing.

## Building from source

```sh
npm install
npm run build   # production build to main.js
npm run dev     # rebuild on change
npm run lint    # lint with eslint-plugin-obsidianmd
```

The source is in `src/`. The release build bundles everything into `main.js`.

## License

[MIT](LICENSE) © 2026 Matthew

Page Strider includes [monkey-around](https://github.com/pjeby/monkey-around) (ISC). Its in-place editor uses a technique adapted from [Embeddable CM Markdown Editor](https://gist.github.com/Fevol/caa478ce303e69eabede7b12b2323838) by Fevol and mgmeyers (MIT). For details, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
