# Changelog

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
