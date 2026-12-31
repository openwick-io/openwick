import { scanParams } from '@openwick/studio';
import type { DraftInput } from './types';

/** The inputs of a script, as the website stores them. */
export const draftParams = (files: Record<string, string>): DraftInput['params'] =>
  scanParams(files).map(({ name, type, def }) => ({ name, type, def }));
