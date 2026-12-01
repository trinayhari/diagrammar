/**
 * File names, folders and environment variables, including the ones from before the project was renamed
 * from FlowDraft to Diagrammar, which are still read so existing workspaces and setups keep working.
 */

/** Extension of diagram source files. New diagrams are always written with it. */
export const EXT = '.dg';
/** Extension used before the rename. Such files are read, listed and saved in place, never created. */
export const LEGACY_EXT = '.fd';
/** Both, preferred first. */
export const SOURCE_EXTS = [EXT, LEGACY_EXT] as const;

/** The workspace's own folder (history snapshots). */
export const DATA_DIR = '.diagrammar';
/** Its name before the rename; moved to DATA_DIR when the store opens a workspace. */
export const LEGACY_DATA_DIR = '.flowdraft';
/** Both, for checks that must never read or write inside them. */
export const DATA_DIRS = [DATA_DIR, LEGACY_DATA_DIR] as const;

/** Is this a diagram source file name (`.dg`, or the legacy `.fd`)? */
export function isSourceFile(name: string): boolean {
  return name.endsWith(EXT) || name.endsWith(LEGACY_EXT);
}

/** `name` without a source extension (either one, any case); unchanged when it has none. */
export function stripSourceExt(name: string): string {
  const lower = name.toLowerCase();
  for (const ext of SOURCE_EXTS) if (lower.endsWith(ext)) return name.slice(0, -ext.length);
  return name;
}

/** `DIAGRAMMAR_<name>`, falling back to the pre-rename `FLOWDRAFT_<name>`. */
export function env(name: string): string | undefined {
  return process.env[`DIAGRAMMAR_${name}`] ?? process.env[`FLOWDRAFT_${name}`];
}
