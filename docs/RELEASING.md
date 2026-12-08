# Releasing

Releases are tag-driven. Pushing a tag `v*` builds the installers for Linux, macOS and Windows and creates a
**draft** GitHub Release whose notes are the matching section of [CHANGELOG.md](../CHANGELOG.md).

1. Move the entries under `## [Unreleased]` in `CHANGELOG.md` to a new `## [X.Y.Z] - YYYY-MM-DD` section.
2. `node scripts/set-version.mjs X.Y.Z` (updates `Cargo.toml`, `apps/app/package.json`, `tauri.conf.json`).
3. Commit: `chore(release): vX.Y.Z`.
4. `git tag vX.Y.Z && git push origin main vX.Y.Z`.
5. Wait for the Release workflow, review the draft on GitHub, then publish it.

`node scripts/release-notes.mjs X.Y.Z` prints the notes the workflow will use. The workflow fails if the tag
does not match the version in the files. A tag with a hyphen (`v0.2.0-rc.1`) is marked as a pre-release.
