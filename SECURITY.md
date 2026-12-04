# Security policy

## Reporting a vulnerability

Please report vulnerabilities **privately** to **security@openwick.io**. Do not open public issues or pull requests
for security problems. Include what you found, steps or a minimal example that reproduces it, the commit or version,
and whether it concerns the web app, the desktop app or both. We acknowledge reports within three working days and
coordinate disclosure with you; we credit reporters who want to be credited.

## Scope

In scope, and treated as high severity:

- running code in the app's origin from outside: cross-site scripting through symbols, chart text notes, script
  names or output, library metadata, URL parameters or anything else the app renders;
- a script (from the community library, the marketplace or your own editor) escaping the engine: reading or writing
  files, making network requests, reaching the page or the desktop shell, or affecting anything but its own
  output;
- bypassing the SHA-256 check on downloaded library scripts, or getting the app to run a script that isn't the one
  the index lists;
- leaking a marketplace API token: to another origin, into logs, URLs or snapshots;
- abusing the desktop shell: calling Tauri commands or capabilities the app doesn't need, or reaching the local file
  system or network through them.

Out of scope: bugs in the script engine's sandbox itself (report those to
[openwick-engine](https://github.com/openwick-io/openwick-engine/security/policy)), data or availability problems of
Binance's public API, denial of service by feeding the app very large inputs on your own machine, and issues that
need an already compromised device or browser.

## Supported versions

Only `main` and the version served at [openwick.io/app](https://openwick.io/app) receive security fixes while the
project is pre-1.0.
