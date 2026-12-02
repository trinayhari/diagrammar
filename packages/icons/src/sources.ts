/**
 * The official downloads the sets are built from. Each is pinned (URL + SHA-256, or a git commit), so a build
 * reproduces the committed JSON byte for byte; `pnpm --filter @diagrammar/icons check-sources` looks for newer
 * releases on the vendors' pages. To move to a new release, change the entry, run `build:icons --update-hashes`,
 * look at the rendered examples, and update the README's table.
 *
 * `redistributable` says whether the vendor's terms let Diagrammar ship the icons in its npm package. AWS and Google
 * publish their icons for drawing architecture diagrams but grant no right to redistribute them, so the published
 * `diagrammar` package downloads those two from these URLs on first use (checking the hashes) instead; Microsoft
 * allows copying and distributing its icons for that use, and the Kubernetes icons are Apache-2.0. See ../NOTICE.
 */

export interface ZipSource {
  url: string;
  sha256: string;
  /** Size of the download. */
  bytes: number;
}

export const AWS = {
  name: 'AWS Architecture Icons',
  /** The asset package's own release date (its folders are suffixed _07312026). */
  version: '2026.07.31',
  released: '2026-07-31',
  release: 'Q3 2026 (July 31, 2026) asset package',
  page: 'https://aws.amazon.com/architecture/icons/',
  redistributable: false,
  zip: {
    url: 'https://d1.awsstatic.com/onedam/marketing-channels/website/public/shared/architecture-icon-release/Icon-package_07312026.5846e92413caa21490223536cc97f1269e44fa92.zip',
    sha256: 'd2d166c453526471749d520e0db022c459abef759d2946cf2dd1d1c992dc6526',
    bytes: 13988918,
  } satisfies ZipSource,
  author: { name: 'Amazon Web Services', url: 'https://aws.amazon.com/architecture/icons/' },
  license: {
    title: 'AWS Architecture Icons terms (use in architecture diagrams)',
    url: 'https://aws.amazon.com/architecture/icons/',
  },
};

export const AZURE = {
  name: 'Azure Architecture Icons',
  version: 'V25',
  released: '2025-08',
  release: 'Azure_Public_Service_Icons_V25 (August 2025 update; page updated 2026-07-09)',
  page: 'https://learn.microsoft.com/en-us/azure/architecture/icons/',
  redistributable: true,
  zip: {
    url: 'https://arch-center.azureedge.net/icons/Azure_Public_Service_Icons_V25.zip',
    sha256: 'f293d99252b3638557dd08ccbff9f2529083473d39b373fb2af29a7200351339',
    bytes: 1045239,
  } satisfies ZipSource,
  author: { name: 'Microsoft', url: 'https://learn.microsoft.com/en-us/azure/architecture/icons/' },
  license: {
    title: 'Microsoft Azure icon terms (architecture diagrams, training materials, documentation)',
    url: 'https://learn.microsoft.com/en-us/azure/architecture/icons/#icon-terms',
  },
};

export const GCP = {
  name: 'Google Cloud Icons',
  version: '2025.08',
  released: '2025-08-21',
  release: 'Product icon system introduced in 2025 (zips dated 2025-08-21; guide updated May 2026)',
  page: 'https://cloud.google.com/icons',
  redistributable: false,
  /** Unique icons of the core products (4-color). */
  core: {
    url: 'https://services.google.com/fh/files/misc/core-products-icons.zip',
    sha256: '6531a10f58bc599c24d9a455d81dd757c1a03c3c43da9cddf639b859c1c1eece',
    bytes: 318678,
  } satisfies ZipSource,
  /** Category icons every other product uses (2-color). */
  categories: {
    url: 'https://services.google.com/fh/files/misc/category-icons.zip',
    sha256: 'e5bc3abd3527dc2500e9bff7f15870783e2c764129c49b7cd4c1b4e105345002',
    bytes: 795968,
  } satisfies ZipSource,
  /** The guide that says which category icon each product uses (read by hand into GCP_PRODUCTS in build.mts). */
  guide: 'https://services.google.com/fh/files/misc/google-cloud-product-icons.pdf',
  author: { name: 'Google Cloud', url: 'https://cloud.google.com/icons' },
  license: {
    title: 'Google Cloud icons (for architecture diagrams; Google brand guidelines)',
    url: 'https://cloud.google.com/icons',
  },
};

export const K8S = {
  name: 'Kubernetes Icons',
  /** kubernetes/community commit the icons are taken from. */
  commit: '3fee69ad263e629006d328e6635eaa1f99fc6bd7',
  version: '3fee69a',
  released: '2026-12-01',
  release: 'kubernetes/community icons/ at 3fee69a (2026-12-01)',
  page: 'https://github.com/kubernetes/community/tree/master/icons',
  redistributable: true,
  raw: 'https://raw.githubusercontent.com/kubernetes/community',
  author: { name: 'The Kubernetes Authors', url: 'https://github.com/kubernetes/community/tree/master/icons' },
  license: { title: 'Apache License 2.0', spdx: 'Apache-2.0', url: 'https://github.com/kubernetes/community/blob/master/LICENSE' },
};
