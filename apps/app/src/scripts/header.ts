import type { ParamDef, ScriptKind } from './types';

export interface ScriptHeader {
  name?: string;
  kind?: ScriptKind;
  category?: string;
  version?: string;
  author?: string;
  license?: string;
  description?: string;
  tags?: string[];
}

/** Parse the leading `# key: value` comment block of a script. */
export function parseHeader(source: string): ScriptHeader {
  const out: ScriptHeader = {};
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    if (!line.startsWith('#')) break;
    const m = /^#\s*([a-z]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = (m[1] as string).toLowerCase();
    const val = (m[2] as string).trim();
    if (!val) continue;
    if (key === 'kind') {
      if (val === 'indicator' || val === 'strategy') out.kind = val;
    } else if (key === 'tags')
      out.tags = val
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    else if (
      key === 'name' ||
      key === 'category' ||
      key === 'version' ||
      key === 'author' ||
      key === 'license' ||
      key === 'description'
    )
      out[key] = val;
  }
  return out;
}

/** Header kind, else `strategy` when the script emits signals, else `indicator`. */
export function detectKind(source: string): ScriptKind {
  const h = parseHeader(source).kind;
  if (h) return h;
  return /(^|[^\w.])signal\s*\(/m.test(stripComments(source)) ? 'strategy' : 'indicator';
}

function stripComments(source: string): string {
  return source
    .split('\n')
    .map((l) => (l.trimStart().startsWith('#') ? '' : l))
    .join('\n');
}

const PARAM_RE =
  /\bparam\s*\(\s*(?:"([^"]+)"|'([^']+)')\s*,\s*("[^"]*"|'[^']*'|True|False|-?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)\s*[,)]/g;

/** Find `param("name", default)` calls (first occurrence wins) and infer their types. */
export function extractParams(source: string): ParamDef[] {
  const seen = new Set<string>();
  const out: ParamDef[] = [];
  const code = stripComments(source);
  for (const m of code.matchAll(PARAM_RE)) {
    const name = (m[1] ?? m[2]) as string;
    if (seen.has(name)) continue;
    seen.add(name);
    const lit = m[3] as string;
    if (lit === 'True' || lit === 'False')
      out.push({ name, default: lit === 'True', type: 'bool' });
    else if (lit.startsWith('"') || lit.startsWith("'"))
      out.push({ name, default: lit.slice(1, -1), type: 'string' });
    else {
      const n = Number(lit.replace(/_/g, ''));
      const isInt = !/[.eE]/.test(lit);
      out.push({ name, default: n, type: isInt ? 'int' : 'float' });
    }
  }
  return out;
}
