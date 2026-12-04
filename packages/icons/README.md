# @diagrammar/icons

The vendors' own, current architecture icons for Diagrammar, as [Iconify JSON](https://iconify.design/docs/types/iconify-json.html):

| prefix | set | release | icons | aliases | JSON (gzip) |
|---|---|---|---|---|---|
| `aws` | AWS Architecture Icons — service tiles, resource icons, group (boundary) icons, category icons | Asset package **07312026** (Q3 2026, released July 31, 2026) from [aws.amazon.com/architecture/icons](https://aws.amazon.com/architecture/icons/) | 857 | 989 | 1.2 MB (410 KB) |
| `azure` | Azure Architecture Icons | **V25** (`Azure_Public_Service_Icons_V25.zip`, the August 2025 update; page updated 2026-07-09) from [learn.microsoft.com/azure/architecture/icons](https://learn.microsoft.com/en-us/azure/architecture/icons/) | 627 | 1314 | 1.3 MB (320 KB) |
| `gcp` | Google Cloud icons — 19 core product icons, 26 category icons, ~470 product names mapped to their category icon | The 2025 icon system (zips dated 2025-08-21; product guide updated May 2026) from [cloud.google.com/icons](https://cloud.google.com/icons) | 45 | 475 | 95 KB (27 KB) |
| `k8s` | Kubernetes community icons — resources and components | kubernetes/community `icons/` at [`3fee69a`](https://github.com/kubernetes/community/tree/3fee69ad263e629006d328e6635eaa1f99fc6bd7/icons) (2026-12-01) | 76 | 76 | 185 KB (22 KB) |

About 2.75 MB in all (about 0.8 MB gzipped). The server reads a set's file the first time one of its icons is asked for;
the editor fetches a set's JSON only when a diagram uses that prefix.

This package isn't published. The `diagrammar` npm package ships Azure's and the Kubernetes sets (Microsoft allows
distributing its icons for diagrams; Kubernetes' are Apache-2.0) but not AWS's or Google's, whose terms grant no
redistribution right: it bundles this package's converter (`src/convert.ts`) and, the first time a diagram uses an
`aws:` or `gcp:` icon, downloads the pinned zips from the vendors, checks their SHA-256, converts them (the same
JSON as `sets/`, byte for byte; the manifest's `sha256` says so) and caches the result. Each manifest entry says
which (`redistributable`) and how big the download is (`downloadBytes`). The repository doesn't hold AWS's or Google's artwork either
(`sets/aws.json` and `sets/gcp.json` are git-ignored; only their names are committed, `sets/<prefix>.names.json`):
`pnpm icons:fetch` at the root does the same download and conversion into the CLI's cache, and
`@diagrammar/icons/locate` (`officialSetPath(prefix)`) finds a set in `sets/` or that cache.

Checked when built (2026-12-02): the AWS page links the 07312026 package as its latest (the `aws-icons` npm package,
v3.3.0 of March 2026, predates it, so the official package is used directly); the Azure page links V25; Google's two
zips are the downloads on the icon page; the Kubernetes icons are the folder's latest commit. AWS publishes packages
at the end of January, April and July, so the next one is due at the end of January 2027.

## Names

Kebab-case, without vendor prefixes, plus aliases for the official and the usual names:

- `aws:lambda`, `aws:api-gateway` (`aws:apigateway`, `aws:amazon-api-gateway`), `aws:dynamodb` (`aws:amazon-dynamodb`),
  `aws:s3` (`aws:simple-storage-service`), `aws:ec2`, `aws:rds`, `aws:elb`, `aws:sqs`, `aws:sns`, `aws:eks`…
  Resources are `<service>-<resource>`: `aws:s3-bucket`, `aws:lambda-function`, `aws:vpc-nat-gateway`,
  `aws:alb`. General resource glyphs keep their names (`aws:users`, `aws:client`, `aws:mobile-client`,
  `aws:internet`), with a `-dark` variant for dark backgrounds, which Diagrammar draws by itself in a dark theme (`aws:user` → `aws:user-dark`). Group icons are `aws:group-*`: `group-cloud`,
  `group-cloud-logo`, `group-region`, `group-account`, `group-vpc`, `group-public-subnet`, `group-private-subnet`,
  `group-auto-scaling`, `group-corporate-data-center`, `group-ec2-instance-contents`, `group-server-contents`,
  `group-spot-fleet`, `group-iot-greengrass-deployment` (AWS has no availability-zone icon: it draws AZs as a
  dashed box). Category icons are `aws:category-*`.
- `azure:functions` (`azure:function-app`), `azure:app-service`, `azure:cosmos-db`, `azure:aks`
  (`azure:kubernetes-service`), `azure:sql-database`, `azure:storage-account`, `azure:key-vault`,
  `azure:virtual-network`, `azure:front-door`, `azure:api-management`… Names are the portal's, singular where
  that reads better (the official plural, `azure:key-vaults`, is an alias). V25 has no icon for Microsoft Entra ID
  itself (only its features, `azure:entra-*`).
- `gcp:cloud-run`, `gcp:bigquery`, `gcp:gke`, `gcp:cloud-storage`, `gcp:cloud-sql`, `gcp:spanner`,
  `gcp:compute-engine`, `gcp:alloydb`, `gcp:vertex-ai`, `gcp:apigee`, `gcp:looker`… are Google's unique core-product
  icons. Since 2025 every other product uses its category's icon (`gcp:category-networking`, …), and Google's guide
  says which: `gcp:pub-sub` (`gcp:pubsub`) draws Data Analytics, `gcp:cloud-functions` Serverless Computing,
  `gcp:memorystore` Databases, `gcp:cloud-load-balancing` Networking. Google's guide says the older console icons
  should not be used as of 2026, so they aren't included.
- `k8s:pod`, `k8s:deploy` (`k8s:deployment`), `k8s:rs`, `k8s:sts`, `k8s:ds`, `k8s:job`, `k8s:cronjob`, `k8s:hpa`,
  `k8s:svc` (`k8s:service`), `k8s:ing` (`k8s:ingress`), `k8s:netpol`, `k8s:ep`, `k8s:cm`, `k8s:secret`, `k8s:pvc`,
  `k8s:pv`, `k8s:sc`, `k8s:vol`, `k8s:ns`, `k8s:quota`, `k8s:limits`, `k8s:crd`, `k8s:sa`, `k8s:role`, `k8s:c-role`,
  `k8s:rb`, `k8s:crb`, `k8s:user`, `k8s:group`, `k8s:node`, `k8s:control-plane`, `k8s:etcd`, `k8s:ca`, and the
  control-plane components `k8s:api`, `k8s:c-m`, `k8s:c-c-m`, `k8s:sched`, `k8s:kubelet`, `k8s:k-proxy` (these
  six exist only with their label drawn in, as in the upstream set). Every resource and infrastructure icon also
  comes in the upstream labeled variant, with the kind's short name drawn under the glyph: `k8s:deploy-labeled`,
  `k8s:svc-labeled`, `k8s:node-labeled`… (from `icons/svg/resources/labeled` and `infrastructure_components/labeled`).

`sets/<prefix>.meta.json` gives each icon (and each Google product alias) a display name, the vendor's category, a
kind (`service`, `resource`, `group`, `category`, `product`, `component`), search keywords, and for AWS groups the
boundary color AWS uses (`aws:group-vpc` → `#8C4FFF`).

## Use

```js
import { OFFICIAL_ICON_SETS } from '@diagrammar/icons';
// [{ prefix: 'aws', name: 'AWS Architecture Icons', version: '2026.07.31', file: 'sets/aws.json', … }, …]
import { requireOfficialSetPath } from '@diagrammar/icons/locate';
const aws = JSON.parse(readFileSync(requireOfficialSetPath('aws'), 'utf8')); // after `pnpm icons:fetch`
```

`index.js` has no data, only the manifest, so it's safe to import anywhere; load a set's file when you need it.

## Building

```sh
pnpm icons:fetch                                             # from the root: just AWS and Google Cloud, into the cache
pnpm --filter @diagrammar/icons build:icons                  # download (cached in .cache/), convert, write sets/ and index.js
pnpm --filter @diagrammar/icons check-sources                # is a newer release out?
pnpm --filter @diagrammar/icons build:icons --update-hashes  # accept a changed download at a pinned URL
```

`src/sources.ts` pins every download (URL and SHA-256, or a git commit), so a build reproduces the
JSON byte for byte (the manifest's `sha256`); builds of the rest of the repo never need the network. The conversion lives in `src/convert.ts` (shared with the CLI's first-run download); it unzips the vendor packages,
picks the files (AWS: the 48 px service icons, 48 px resource icons, 32 px group icons with their `_Dark` variants,
48 px category icons; Azure: every service icon; Google: the core and category icons; Kubernetes: the resource and
infrastructure icons, unlabeled and labeled, and the labeled control-plane components), and runs each SVG through SVGO: metadata, titles and comments are dropped, `<style>` rules are inlined as
attributes (Illustrator's `.st0` classes would leak between icons otherwise), `xlink:href` becomes `href`, raster
images and scripts are refused, and every id is prefixed with the icon's own name (`azure-functions_a`), so the
gradients and clip paths of two icons never clash (Diagrammar's renderer also prefixes ids per drawing). Names,
aliases and Google's product → category table live in `scripts/build.mts`.

## Licenses

See [NOTICE](NOTICE) and [LICENSES/](LICENSES). In short:

- **AWS** allows customers and partners to use the icons to create architecture diagrams (and in whitepapers,
  presentations, data sheets and posters). The package has no license file and AWS publishes no redistribution
  license, so the `diagrammar` npm package doesn't include them: it downloads them from AWS on first use.
- **Microsoft** permits use in architectural diagrams, training materials and documentation, and allows copying,
  distributing and displaying the icons only for that use. Don't crop, flip, rotate or distort them, and name the
  service near its icon.
- **Google** publishes the icons for building architecture diagrams; there is no separate license text, and
  Google's brand rules apply. Like AWS's, they're downloaded from Google on first use, not shipped on npm.
- **Kubernetes** icons are Apache-2.0.

The icons are trademarks of their owners. They are for drawing those vendors' services, not for representing your
own product.
