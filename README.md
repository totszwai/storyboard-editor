# Storyboard Editor

Human-friendly visual navigator and editor for `story-ip-repo-workflow` canonical story repositories.

## Desktop app (Windows)

Download `storyboard-editor_<version>_x64-setup.exe` from the [Releases](https://github.com/totszwai/storyboard-editor/releases) page and run it.

- The installer is unsigned, so Windows SmartScreen shows a warning on first run. Choose **More info**, then **Run anyway**.
- Use **Open Folder** to pick a story folder, including a network share such as `\\SERVER\share\storyboard-editor\<story>`.
- The desktop app sends **Notify Update** webhooks through native HTTP, so the browser CORS limit does not apply.
- Releases are built by `.github/workflows/build-windows.yml` when a `v*` tag is pushed. Keep versions in sync with `pnpm version:bump <version>` before tagging.
