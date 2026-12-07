# @openwick/studio

The parts of the Openwick Studio that the Openwick app and openwick.io share, as plain TypeScript/React source
(no build step): project paths and limits, the code editor with Starlark highlighting, the file tree, quick open,
modal, run analysis (trades, equity, params) and CSV candle import.

The host app brings React and its own colours. The styles (`editor.css`, `studio.css`) only use these CSS variables:
`--bg --bg-2 --surface --surface-2 --surface-3 --text --text-2 --muted --faint --line --line-2 --line-3 --accent
--accent-soft --accent-line --accent-text --up --up-soft --down --down-soft --info --radius --radius-sm --shadow-2
--font-sans --font-mono`.

```ts
import { CodeEditor, FileTree, scanParams, tradesFrom } from '@openwick/studio';
import '@openwick/studio/studio.css';
```
