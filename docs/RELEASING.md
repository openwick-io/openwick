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

## Android

The Release (Android) workflow builds one `.apk` for 64-bit devices (arm64 and x86_64; the engine does not build for 32-bit) next to the desktop builds and attaches it to the same draft release as
`Openwick_<version>_android.apk`. It signs with the release key from the repository secrets `ANDROID_KEYSTORE_BASE64`
(the `.jks` file, base64), `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS`. Without them it signs with a one-off
key and warns: such an APK installs, but the next version cannot update it in place. Keep the release key safe, a lost
key means users have to uninstall and reinstall.

If only the Android build failed, push a tag `android-vX.Y.Z` on the release commit: it rebuilds the APK and attaches it to
release `vX.Y.Z` without touching the desktop installers.
