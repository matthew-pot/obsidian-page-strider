# Contributing to Page Strider

Thanks for your interest in improving Page Strider. Bug reports, suggestions and pull requests are welcome.

## Reporting a bug

Please [open an issue](https://github.com/matthew-pot/obsidian-page-strider/issues) and include:

- What you did, what you expected, and what happened instead.
- Your Obsidian version and operating system.
- The diagnostic report: run the command **Copy diagnostic report** (or **Run self-test**) and paste the result into the issue. The report contains the plugin and Obsidian versions, the plugin's settings and its own log. It does not include the contents of your notes.

If the problem involves particular notes, a small example vault or a description of the folder and note names helps. Please don't share notes that contain private information.

## Suggesting a feature

Open an issue describing the problem you want to solve and how you use continuous reading. Page Strider deliberately follows Obsidian's own file explorer order and keeps a small set of settings, so suggestions that fit that approach are the easiest to accept.

## Development

Requirements: Node.js 22 or later.

```sh
npm install
npm run dev     # rebuild main.js on every change
npm run lint    # lint with eslint-plugin-obsidianmd
npm run build   # production build
```

The source is in `src/`:

| File | Contents |
| --- | --- |
| `main.js` | Plugin entry point: commands, settings, opening notes in continuous view |
| `view.js` | The continuous view: loading neighbors, scroll anchoring, editing, external changes |
| `editor.js` | The in-place editor (Obsidian's embedded editor, with a plain-text fallback) |
| `order.js` | Reading order from the file explorer |
| `settings.js` | Settings tab and defaults |
| `i18n.js` | English and Japanese interface strings |
| `selftest.js` | The self-test command |

To try a build, copy `main.js`, `manifest.json` and `styles.css` into a test vault's `.obsidian/plugins/page-strider/` folder, reload Obsidian, and run **Run self-test**. Please use a test vault, not your main vault.

## Pull requests

- Keep each pull request to one change, and describe what it changes and why.
- Run `npm run lint` and `npm run build` before submitting, and run the self-test in Obsidian.
- New interface text needs both an English and a Japanese string in `src/i18n.js`. If you don't write Japanese, add the English string and say so in the pull request.
- Add a line to `CHANGELOG.md` under a heading for the next version.

Releases are made by the maintainer. Publishing a GitHub release builds the plugin, attaches the files and creates artifact attestations automatically.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
