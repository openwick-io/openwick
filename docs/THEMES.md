# Themes

A theme is one TOML file. It sets colours and nothing else: no CSS, fonts, URLs or code. The two
built-in themes are themselves theme files,
[`dark.toml`](../apps/app/src/theme/themes/dark.toml) and
[`light.toml`](../apps/app/src/theme/themes/light.toml); both set every key, so they are the
complete reference.

## A minimal theme

Six colours are required. Everything else is derived from them.

```toml
format = 1

[meta]
id = "catppuccin-mocha"
name = "Catppuccin Mocha"
base = "dark"

[ui]
bg = "#1e1e2e"
surface = "#313244"
text = "#cdd6f4"
accent = "#f9e2af"
up = "#a6e3a1"
down = "#f38ba8"
```

## Colours

A value is one of `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(r, g, b)` or `rgba(r, g, b, a)`.
Named colours, `var()`, `color-mix()` and every other CSS syntax are rejected.

## `format`

Optional. The only supported value is `1`.

## `[meta]`

| Key           | Required | Value                                                                          |
| ------------- | -------- | ------------------------------------------------------------------------------ |
| `id`          | yes      | Lower-case letters, digits and `-`, at most 48 characters. Also the file name. |
| `name`        | yes      | Shown in the app, at most 48 characters.                                       |
| `base`        | yes      | `"dark"` or `"light"`: sets shadows, native controls and derived defaults.     |
| `version`     | no       | Semantic version, e.g. `"1.0.0"`.                                              |
| `author`      | no       | At most 64 characters.                                                         |
| `license`     | no       | SPDX identifier, e.g. `"MIT"`.                                                 |
| `description` | no       | At most 200 characters.                                                        |

## `[ui]`

Each key is the CSS custom property of the same name (`bg-2` is `--bg-2`). `bg`, `surface`, `text`,
`up` and `down` must be opaque.

| Key                          | Used for                                | Default when missing                 |
| ---------------------------- | --------------------------------------- | ------------------------------------ |
| `bg`                         | App background                          | required                             |
| `surface`                    | Panels, dialogs, the chart              | required                             |
| `text`                       | Primary text                            | required                             |
| `accent`                     | Buttons, selection, focus               | required                             |
| `up`, `down`                 | Rising and falling prices, buy and sell | required                             |
| `bg-2`                       | Recessed background                     | between `bg` and `surface`           |
| `surface-2`, `surface-3`     | Raised surfaces, hover                  | `surface` tinted towards `text`      |
| `line`, `line-2`, `line-3`   | Hairlines, from faint to strong         | `text` at low alpha                  |
| `text-2`, `muted`, `faint`   | Secondary, tertiary and disabled text   | `text` blended towards `bg`          |
| `accent-ink`                 | Text on an `accent` fill                | ink or white, whichever reads better |
| `accent-text`                | Accent used as a text colour            | `accent`                             |
| `accent-soft`, `accent-line` | Accent tint and accent border           | `accent` at low alpha                |
| `up-soft`, `down-soft`       | Tints behind gains and losses           | `up` / `down` at low alpha           |
| `info`, `info-soft`          | Links, informational badges             | the base theme's blue                |
| `neutral`, `neutral-soft`    | Close signals, neutral badges           | the base theme's violet              |
| `warn`                       | Warnings                                | `accent-text`                        |
| `overlay`                    | Backdrop behind dialogs                 | darkened `bg` at alpha               |
| `header-bg`                  | Translucent top bar                     | `bg` at alpha                        |
| `grid-line`                  | Background graticule                    | `text` at low alpha                  |
| `tip-bg`, `tip-fg`           | Tooltips                                | `text` and `bg` (inverted)           |
| `on-danger`                  | Text on a `down` fill                   | white                                |
| `logo-flame`                 | The flame in the logo                   | `accent`                             |

## `[chart]`

Optional. The canvas chart's palette; every key falls back to a `[ui]` colour.

| Key                                     | Default when missing          |
| --------------------------------------- | ----------------------------- |
| `background`                            | `surface`                     |
| `text`, `text-muted`                    | `text-2`, `muted`             |
| `grid`                                  | `grid-line`                   |
| `axis-border`, `pane-separator`         | `line`, `line-2`              |
| `up`, `down`                            | `up`, `down`                  |
| `volume-up`, `volume-down`              | chart `up` / `down` at alpha  |
| `line`                                  | `info`                        |
| `area-top`, `area-bottom`               | chart `line` at alpha         |
| `accent`, `on-accent`                   | `accent`, `accent-ink`        |
| `crosshair`                             | `text` at alpha               |
| `crosshair-label`, `on-crosshair-label` | a raised surface and its text |
| `selection`                             | chart `accent`                |
| `buy`, `sell`, `close`                  | chart `up`, `down`, `neutral` |
| `tooltip-bg`, `tooltip-text`            | `surface-2` at alpha, `text`  |

## `[syntax]`

Optional. Highlighting in the script editor.

| Key        | Default when missing  |
| ---------- | --------------------- |
| `keyword`  | `neutral`             |
| `function` | `info`                |
| `string`   | `up`                  |
| `number`   | `accent-text`         |
| `builtin`  | the base theme's cyan |

## Validation

A file is rejected when it is not valid TOML, is larger than 32 KiB, misses a required key or holds
a value that is not a colour. Unknown keys and a `text` on `bg` contrast below 4.5:1 only produce
warnings, so a theme written for a newer version of the app still loads.

## Installing themes

**Settings**, **Appearance** lists the built-in themes and the catalogue of
[openwick-themes](https://github.com/openwick-io/openwick-themes) in one order, dark and light apart. Choosing a
catalogue theme for the first time downloads it, checks it against the SHA-256 in the catalogue's index and keeps a
copy on the device. Catalogue themes that share their first word and their base (Catppuccin Frappé, Macchiato, Mocha)
are shown as one card with a button per variant. **Import theme** installs a `.toml` file under **Your themes**, where
it can be removed again.

The app carries a snapshot of the catalogue (`apps/app/src/generated/themes-snapshot.json`), which it uses when the
CDN cannot be reached. Refresh it from a checkout of the themes repository:

```sh
OPENWICK_THEMES_DIR=../openwick-themes pnpm sync-themes
```

## In the code

- `apps/app/src/theme/format.ts`: the keys and `parseTheme` (validation).
- `apps/app/src/theme/resolve.ts`: `resolveTheme`, the derived defaults.
- `apps/app/src/theme/index.ts`: the built-in and installed themes, `getTheme`, `installTheme` and `applyTheme`.
- `apps/app/src/theme/catalogue.ts`: the catalogue, its bundled fallback and download verification.
- `apps/app/src/components/ThemePicker.tsx`: the picker in the settings dialog.

`applyTheme` sets `data-theme` to the theme's base and `data-theme-id` to its id on `<html>`, and writes the colours
as inline custom properties. `styles.css` keeps the built-in values for the first paint; `theme.test.ts` fails when
the stylesheet and the built-in theme files disagree. Installed themes are stored in `localStorage` under
`openwick.themes` as their original TOML and parsed again on every start.
