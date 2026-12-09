import type { DrawingType } from '../types';
import { CYCLE_TOOLS } from './cycles';
import { FIB_TOOLS } from './fib';
import { GANN_TOOLS } from './gann';
import { LINE_TOOLS } from './lines';
import { PATTERN_TOOLS } from './patterns';
import { PITCHFORK_TOOLS } from './pitchfork';
import { PROJECTION_TOOLS } from './projection';
import { SHAPE_TOOLS } from './shapes';
import { GROUP_LABEL, type ToolDef, type ToolGroup } from './core';

export const TOOLS: readonly ToolDef[] = [
  ...LINE_TOOLS,
  ...PITCHFORK_TOOLS,
  ...FIB_TOOLS,
  ...GANN_TOOLS,
  ...PATTERN_TOOLS,
  ...CYCLE_TOOLS,
  ...PROJECTION_TOOLS,
  ...SHAPE_TOOLS,
];

export const TOOL_BY_TYPE: ReadonlyMap<string, ToolDef> = new Map(TOOLS.map((t) => [t.type, t]));

export function toolDef(type: DrawingType): ToolDef {
  const t = TOOL_BY_TYPE.get(type);
  if (!t) throw new Error(`unknown drawing type ${type}`);
  return t;
}

/** Anchors a finished drawing of this type has. 'free' / 'poly' tools report 0 (variable). */
export function anchorCount(type: DrawingType): number {
  const a = toolDef(type).anchors;
  return typeof a === 'number' ? a : 0;
}

export const GROUP_ORDER: readonly ToolGroup[] = [
  'lines',
  'channels',
  'pitchfork',
  'fib',
  'gann',
  'patterns',
  'elliott',
  'cycles',
  'projection',
  'brushes',
  'arrows',
  'shapes',
  'text',
];

/** Tools grouped for menus, in toolbar order. */
export function toolGroups(): {
  id: ToolGroup;
  label: string;
  tools: { type: DrawingType; label: string }[];
}[] {
  return GROUP_ORDER.map((id) => ({
    id,
    label: GROUP_LABEL[id],
    tools: TOOLS.filter((t) => t.group === id).map((t) => ({
      type: t.type as DrawingType,
      label: t.label,
    })),
  }));
}
