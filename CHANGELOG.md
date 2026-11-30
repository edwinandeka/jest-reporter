# Change Log

## [2.2.0]

### Added
- **Debug profile**: debug any spec file, `describe` or single test from the Testing view (or the editor gutter). Jest runs in band under the Node debugger, so breakpoints work, and results still show up when the session ends.
- **Coverage profile**: run with coverage from the Testing view. Line, branch and function coverage is shown in the editor and in the Test Coverage view, and the results panel gets a per-file coverage table. The report is written to a temporary folder, so no `coverage/` folder is left in your project.
- **Run All Tests in Folder** from the Explorer context menu (it was listed before, but did nothing).
- Debug and Coverage buttons in the results panel to re-run the last tests in that mode.
- A failing test now points at the exact failing line, and simple `toBe`/`toEqual` failures open VS Code's expected/received diff.
- Test durations, per-suite counts and total coverage in the results panel.
- "Run stopped" state when a run is stopped.

### Changed
- Results panel redesigned to follow the VS Code theme (light, dark and high contrast), with native-looking controls and icons.
- In stack traces, your own code is highlighted and `node_modules` / Node frames are dimmed.
- Jest is started directly with Node (no shell), and is looked up from the spec folder upwards, so monorepos with a Jest per package work.
- `jestTestExplorer.autoOpen` now only controls opening the Testing view; tests are always loaded.

### Fixed
- Stop now actually stops Jest (before, only the intermediate shell was killed).
- Nested `describe` blocks, `test()`, tests outside a `describe`, and `it.skip` / `it.only` / `it.each` are now discovered and marked correctly.
- Running a single test no longer marks its sibling tests as skipped.
- Test names with quotes or parentheses can be run on their own.
- Skipped tests (`it.skip`) are marked as skipped.
- A normal test failure no longer marks the whole file as errored.
- On startup only the last spec file was loaded, and projects without Git showed repeated error popups.
- Failure diffs with repeated lines were altered.
- Test output is no longer interpreted as HTML in the results panel.

## [2.1.2]

- Previous release.
