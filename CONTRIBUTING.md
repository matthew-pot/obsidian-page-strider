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
npm run lint    # lint with eslint-plugin-obsidianmd (type-aware)
npm run check   # type-check with tsc
npm test        # unit tests for src/text.ts (Node's built-in test runner)
npm run build   # production build
```

The source is in `src/`:

| File | Contents |
| --- | --- |
| `main.ts` | Plugin entry point: commands, settings, opening notes in continuous view |
| `view.ts` | The continuous view: loading neighbors, scroll anchoring, find in page, title menus, external changes |
| `text.ts` | Text helpers with no dependency on Obsidian (frontmatter, sorting, line lookup, tasks, search), unit-tested in `test/` |
| `order.ts` | Reading order from the file explorer |
| `settings.ts` | Settings tab and defaults |
| `i18n.ts` | Interface language selection |
| `locales/` | Interface strings, one file per language (`en.ts` defines the keys) |
| `selftest.ts` | The self-test command |
| `internals.ts` | Typed access to the parts of Obsidian that are not public API |

To try a build, copy `main.js`, `manifest.json` and `styles.css` into a test vault's `.obsidian/plugins/page-strider/` folder, reload Obsidian, and run **Run self-test**. Please use a test vault, not your main vault.

## Pull requests

- Keep each pull request to one change, and describe what it changes and why.
- Run `npm run lint`, `npm run check`, `npm test` and `npm run build` before submitting (CI runs them on every push and pull request), and run the self-test in Obsidian.
- New interface text needs an entry in every file in `src/locales/`; `npm run check` fails if one is missing. For languages you don't write, copy the English text and say so in the pull request.
- Corrections to a translation are welcome as their own pull request.
- Add a line to `CHANGELOG.md` under a heading for the next version.

Releases are made by the maintainer. Publishing a GitHub release builds the plugin, attaches the files and creates artifact attestations automatically.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
