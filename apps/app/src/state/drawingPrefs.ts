import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  isDrawingType,
  styleOf,
  type Chart,
  type DashStyle,
  type Drawing,
  type DrawingStyle,
  type DrawingType,
  type MagnetMode,
} from '@openwick/chart';
import { readJson, writeJson } from '../lib/storage';

export const DRAWING_PREFS_KEY = 'openwick.drawprefs';

/** A named style for one drawing tool. `text` is only kept for text-like tools. */
export interface DrawingTemplate {
  id: string;
  name: string;
  type: DrawingType;
  style: DrawingStyle;
  text?: string;
}

export interface DrawingPrefs {
  magnetMode: MagnetMode;
  favourites: DrawingType[];
  templates: DrawingTemplate[];
  /** Style new drawings of a tool start with. */
  defaults: Partial<Record<string, DrawingStyle>>;
}

const HEX = /^#[0-9a-fA-F]{3,8}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined;

/** Validate an untrusted style object. */
export function sanitizeStyle(raw: unknown): DrawingStyle {
  const out: DrawingStyle = {};
  if (!isObj(raw)) return out;
  if (typeof raw.color === 'string' && HEX.test(raw.color)) out.color = raw.color;
  const w = num(raw.width, 0.5, 12);
  if (w !== undefined) out.width = w;
  if (raw.dash === 'solid' || raw.dash === 'dashed' || raw.dash === 'dotted')
    out.dash = raw.dash as DashStyle;
  if (typeof raw.extendLeft === 'boolean') out.extendLeft = raw.extendLeft;
  if (typeof raw.extendRight === 'boolean') out.extendRight = raw.extendRight;
  if (Array.isArray(raw.levels))
    out.levels = raw.levels.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (isObj(raw.levelColors)) {
    const lc: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.levelColors))
      if (typeof v === 'string' && HEX.test(v)) lc[k] = v;
    out.levelColors = lc;
  }
  const f = num(raw.fillAlpha, 0, 1);
  if (f !== undefined) out.fillAlpha = f;
  const fs = num(raw.fontSize, 6, 96);
  if (fs !== undefined) out.fontSize = fs;
  if (typeof raw.showLabels === 'boolean') out.showLabels = raw.showLabels;
  return out;
}

/**
 * Validate persisted prefs. `legacyMagnet` is the old boolean workspace flag: when no magnet mode was saved yet,
 * an enabled flag becomes `strong` (the old behaviour: always snap).
 */
export function sanitizePrefs(raw: unknown, legacyMagnet = false): DrawingPrefs {
  const o = isObj(raw) ? raw : {};
  const m = o.magnetMode;
  const magnetMode: MagnetMode =
    m === 'off' || m === 'weak' || m === 'strong' ? m : legacyMagnet ? 'strong' : 'off';
  const favourites = Array.isArray(o.favourites)
    ? [...new Set(o.favourites.filter(isDrawingType))].slice(0, 24)
    : [];
  const templates: DrawingTemplate[] = [];
  if (Array.isArray(o.templates))
    for (const t of o.templates) {
      if (!isObj(t) || typeof t.id !== 'string' || typeof t.name !== 'string') continue;
      if (!isDrawingType(t.type)) continue;
      templates.push({
        id: t.id.slice(0, 40),
        name: t.name.slice(0, 40),
        type: t.type,
        style: sanitizeStyle(t.style),
        ...(typeof t.text === 'string' ? { text: t.text.slice(0, 200) } : {}),
      });
    }
  const defaults: Record<string, DrawingStyle> = {};
  if (isObj(o.defaults))
    for (const [k, v] of Object.entries(o.defaults))
      if (isDrawingType(k)) defaults[k] = sanitizeStyle(v);
  return { magnetMode, favourites, templates: templates.slice(0, 100), defaults };
}

export const MAGNET_CYCLE: MagnetMode[] = ['off', 'weak', 'strong'];

/** Everything the drawing UI shares: persisted prefs, templates, favourites, magnet mode, quick-search state. */
export function useDrawingPrefs(
  chart: Chart | null,
  legacyMagnet: boolean,
  setLegacyMagnet: (on: boolean) => void,
) {
  const [prefs, setPrefs] = useState<DrawingPrefs>(() =>
    sanitizePrefs(readJson(DRAWING_PREFS_KEY), legacyMagnet),
  );
  const [searchOpen, setSearchOpen] = useState(false);

  const change = useCallback((fn: (p: DrawingPrefs) => DrawingPrefs) => {
    setPrefs((p) => {
      const next = fn(p);
      writeJson(DRAWING_PREFS_KEY, next);
      return next;
    });
  }, []);

  useEffect(() => chart?.setMagnetMode(prefs.magnetMode), [chart, prefs.magnetMode]);
  useEffect(() => chart?.setToolDefaults(prefs.defaults), [chart, prefs.defaults]);

  const setMagnetMode = useCallback(
    (m: MagnetMode) => {
      change((p) => ({ ...p, magnetMode: m }));
      setLegacyMagnet(m !== 'off');
    },
    [change, setLegacyMagnet],
  );
  const cycleMagnet = useCallback(
    () =>
      setMagnetMode(
        MAGNET_CYCLE[(MAGNET_CYCLE.indexOf(prefs.magnetMode) + 1) % MAGNET_CYCLE.length] ?? 'off',
      ),
    [prefs.magnetMode, setMagnetMode],
  );

  const toggleFavourite = useCallback(
    (t: DrawingType) =>
      change((p) => ({
        ...p,
        favourites: p.favourites.includes(t)
          ? p.favourites.filter((x) => x !== t)
          : [...p.favourites, t].slice(-24),
      })),
    [change],
  );

  const saveTemplate = useCallback(
    (d: Drawing, name: string, withText: boolean) => {
      const nm = name.trim().slice(0, 40);
      if (!nm) return;
      change((p) => ({
        ...p,
        templates: [
          ...p.templates.filter((t) => !(t.type === d.type && t.name === nm)),
          {
            id: `t${Date.now().toString(36)}${p.templates.length}`,
            name: nm,
            type: d.type,
            style: styleOf(d),
            ...(withText && d.text ? { text: d.text } : {}),
          },
        ],
      }));
    },
    [change],
  );
  const deleteTemplate = useCallback(
    (id: string) => change((p) => ({ ...p, templates: p.templates.filter((t) => t.id !== id) })),
    [change],
  );
  const applyTemplate = useCallback(
    (drawingId: string, t: DrawingTemplate) => {
      const blank: Record<string, undefined> = {};
      for (const k of [
        'width',
        'dash',
        'extendLeft',
        'extendRight',
        'levels',
        'levelColors',
        'fillAlpha',
        'fontSize',
        'showLabels',
      ])
        blank[k] = undefined;
      chart?.updateDrawing(drawingId, {
        ...blank,
        ...t.style,
        ...(t.text !== undefined ? { text: t.text } : {}),
      });
    },
    [chart],
  );
  const setDefault = useCallback(
    (d: Drawing) => change((p) => ({ ...p, defaults: { ...p.defaults, [d.type]: styleOf(d) } })),
    [change],
  );
  const clearDefault = useCallback(
    (type: DrawingType) =>
      change((p) => {
        const defaults = { ...p.defaults };
        delete defaults[type];
        return { ...p, defaults };
      }),
    [change],
  );

  return useMemo(
    () => ({
      prefs,
      magnetMode: prefs.magnetMode,
      setMagnetMode,
      cycleMagnet,
      toggleFavourite,
      saveTemplate,
      deleteTemplate,
      applyTemplate,
      setDefault,
      clearDefault,
      searchOpen,
      setSearchOpen,
    }),
    [
      prefs,
      setMagnetMode,
      cycleMagnet,
      toggleFavourite,
      saveTemplate,
      deleteTemplate,
      applyTemplate,
      setDefault,
      clearDefault,
      searchOpen,
    ],
  );
}

export type DrawingPrefsApi = ReturnType<typeof useDrawingPrefs>;
