# Changelog

## 1.0.2

- Changed: the plugin declares its own `settings` property, so it no longer relies on `Plugin.settings`, which only exists from Obsidian 1.13.0. This resolves the community directory's minimum-version check.
- Changed: minor style cleanups (no `!important`, simpler hover style on note titles).

## 1.0.1

- Fixed: clicking a checkbox in reading view could toggle a task in a different list, or do nothing. Page Strider now finds the task's line from Obsidian's metadata cache, and opens the note for editing instead of changing anything when the task cannot be identified reliably.

## 1.0.0

- First public release.
