import type { ParamDef, ParamValue } from './types';

export interface ParamField {
  name: string;
  label: string;
  /** Which control the settings dialog renders. */
  control: 'int' | 'float' | 'bool' | 'text';
  default: ParamValue;
  step: number | 'any';
}

const label = (n: string) => {
  const s = n.replace(/[_-]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Param schema (from the catalogue or the script) → settings dialog fields. */
export function paramFields(defs: readonly ParamDef[]): ParamField[] {
  return defs.map((d) => ({
    name: d.name,
    label: label(d.name),
    control:
      d.type === 'int' ? 'int' : d.type === 'float' ? 'float' : d.type === 'bool' ? 'bool' : 'text',
    default: d.default,
    step: d.type === 'int' ? 1 : 'any',
  }));
}

/** Validate untrusted values against the schema; unknown names are dropped, bad values reset. */
export function coerceParams(
  defs: readonly ParamDef[],
  values: Record<string, unknown> | undefined,
): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const d of defs) {
    const v = values?.[d.name];
    switch (d.type) {
      case 'int':
        out[d.name] =
          typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : (d.default as number);
        break;
      case 'float':
        out[d.name] = typeof v === 'number' && Number.isFinite(v) ? v : (d.default as number);
        break;
      case 'bool':
        out[d.name] = typeof v === 'boolean' ? v : (d.default as boolean);
        break;
      default:
        out[d.name] = typeof v === 'string' ? v.slice(0, 200) : (d.default as string);
    }
  }
  return out;
}

export function defaultParams(defs: readonly ParamDef[]): Record<string, ParamValue> {
  return coerceParams(defs, undefined);
}
