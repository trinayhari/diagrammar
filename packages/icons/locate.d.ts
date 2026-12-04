/** The CLI's icon cache folder ($DIAGRAMMAR_ICON_CACHE, $XDG_CACHE_HOME/diagrammar/icons or ~/.cache/diagrammar/icons). */
export declare function iconCacheDir(): string;
/** <cache>/<prefix>-<version>.json, the file the CLI's first-use download (and `pnpm icons:fetch`) writes. */
export declare function cachedSetPath(prefix: string): string;
/** sets/<prefix>.json if it's in this package, else the cached download; undefined if neither. */
export declare function officialSetPath(prefix: string): string | undefined;
/** Like officialSetPath(), but throws with how to get the set when it isn't here. */
export declare function requireOfficialSetPath(prefix: string): string;
