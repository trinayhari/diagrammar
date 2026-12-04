/** One of the official sets in `sets/<prefix>.json` (Iconify JSON) with its `sets/<prefix>.meta.json`. */
export interface OfficialIconSet {
  /** Icon name prefix: `aws`, `azure`, `gcp`, `k8s`. */
  prefix: string;
  /** Display name, e.g. "AWS Architecture Icons". */
  name: string;
  /** The vendor's release the set was built from (`2026.07.31`, `V25`, a commit). */
  version: string;
  /** ISO date (or month) of that release. */
  released: string;
  /** The release in words. */
  release: string;
  /** Where the vendor publishes the icons. */
  source: string;
  author: string;
  /** The vendor's terms in a few words; `licenseUrl` has them in full (see NOTICE). */
  license: string;
  licenseUrl: string;
  spdx?: string;
  /** What the set is good for, with example names. */
  description: string;
  samples: string[];
  /** Icons (aliases not counted). */
  total: number;
  aliases: number;
  /** Size of the set's JSON file. */
  bytes: number;
  /** SHA-256 of the set's JSON file, which a conversion of the pinned downloads reproduces byte for byte. */
  sha256: string;
  /**
   * Whether the vendor's terms let Diagrammar ship the icons in its npm package (Azure, Kubernetes). AWS's and Google's
   * don't, so the published CLI downloads those from the vendor on first use (see NOTICE).
   */
  redistributable: boolean;
  /** Size of the vendor's downloads the set is built from (zips; not given for Kubernetes' single files). */
  downloadBytes?: number;
  /** Paths inside this package: `sets/aws.json`, `sets/aws.meta.json`. */
  file: string;
  meta: string;
}

/** Per-icon details in `sets/<prefix>.meta.json`, keyed by icon or alias name. */
export interface OfficialIconMeta {
  title: string;
  category: string;
  kind: 'service' | 'resource' | 'group' | 'category' | 'product' | 'component';
  keywords?: string[];
  /** Group icons: the boundary color the vendor uses for that group (e.g. VPC #8C4FFF). */
  color?: string;
  /** A variant for dark backgrounds. */
  dark?: boolean;
  /** Google Cloud products without an icon of their own: the category icon they use. */
  icon?: string;
}

export interface OfficialIconSetMeta {
  prefix: string;
  name: string;
  version: string;
  released: string;
  release: string;
  source: string;
  icons: Record<string, OfficialIconMeta>;
}

export declare const OFFICIAL_ICON_SETS: OfficialIconSet[];
export declare const OFFICIAL_PREFIXES: string[];
