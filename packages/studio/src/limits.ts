/** Project limits (the website enforces the same ones on its servers). */
export const LIMITS = {
  projects: 100,
  files: 50,
  fileBytes: 64 * 1024,
  projectBytes: 256 * 1024,
} as const;
