import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OFFICIAL_ICON_SETS, OFFICIAL_PREFIXES } from '../index.js';
import { requireOfficialSetPath } from '../locate.js';
import { AWS, GCP } from '../src/sources.ts';

interface Set {
  prefix: string;
  info: { name: string; total: number; version: string; license: { title: string; url: string } };
  icons: Record<string, { body: string; width: number; height: number }>;
  aliases: Record<string, { parent: string }>;
}
const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
/** A set's Iconify JSON: sets/ for Azure and Kubernetes, the cached download (`pnpm icons:fetch`) for AWS and Google Cloud. */
const setFile = (prefix: string) => readFileSync(requireOfficialSetPath(prefix));
const readSet = (prefix: string): Set => JSON.parse(setFile(prefix).toString('utf8'));

describe('official icon sets', () => {
  it('lists the four sets in the manifest with their sources', () => {
    expect(OFFICIAL_PREFIXES).toEqual(['aws', 'azure', 'gcp', 'k8s']);
    for (const s of OFFICIAL_ICON_SETS) {
      expect(s.source).toMatch(/^https:\/\//);
      expect(s.licenseUrl).toMatch(/^https:\/\//);
      expect(s.version).toBeTruthy();
      expect(setFile(s.prefix).length).toBe(s.bytes);
      // What a conversion of the pinned downloads (the build, the CLI's first-run download, `pnpm icons:fetch`) reproduces.
      expect(createHash('sha256').update(setFile(s.prefix)).digest('hex')).toBe(s.sha256);
    }
  });

  it('says which sets may be redistributed: AWS and Google Cloud may not (downloaded on first use)', () => {
    expect(Object.fromEntries(OFFICIAL_ICON_SETS.map((s) => [s.prefix, s.redistributable]))).toEqual({ aws: false, azure: true, gcp: false, k8s: true });
    expect(OFFICIAL_ICON_SETS.find((s) => s.prefix === 'aws')!.downloadBytes).toBe(AWS.zip.bytes);
    expect(OFFICIAL_ICON_SETS.find((s) => s.prefix === 'gcp')!.downloadBytes).toBe(GCP.core.bytes + GCP.categories.bytes);
  });

  it('commits names only for AWS and Google Cloud, matching their sets', () => {
    for (const s of OFFICIAL_ICON_SETS.filter((m) => !m.redistributable)) {
      const names = read<{ prefix: string; version: string; icons: string[]; aliases: Record<string, string> }>(`sets/${s.prefix}.names.json`);
      const set = readSet(s.prefix);
      expect(names).toEqual({
        prefix: s.prefix,
        version: s.version,
        icons: Object.keys(set.icons),
        aliases: Object.fromEntries(Object.entries(set.aliases).map(([a, v]) => [a, v.parent])),
      });
    }
  });

  for (const manifest of OFFICIAL_ICON_SETS) {
    describe(manifest.prefix, () => {
      const set = readSet(manifest.prefix);
      const meta = read<{ icons: Record<string, { title: string; category: string; kind: string }> }>(manifest.meta);

      it('is Iconify JSON with sane icons', () => {
        expect(set.prefix).toBe(manifest.prefix);
        expect(Object.keys(set.icons)).toHaveLength(manifest.total);
        expect(set.info.total).toBe(manifest.total);
        for (const [name, icon] of Object.entries(set.icons)) {
          expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
          expect(icon.width > 0 && icon.height > 0, name).toBe(true);
          expect(icon.body, name).not.toMatch(/<style|<script|<image|<foreignObject|\sclass="|xlink:|\son[a-z]+=|<title|<metadata|sodipodi:|inkscape:/i);
          expect(icon.body.length, name).toBeLessThan(60_000);
        }
      });

      it("prefixes every id with the icon's own name", () => {
        for (const [name, icon] of Object.entries(set.icons))
          for (const m of icon.body.matchAll(/\sid="([^"]+)"/g)) expect(m[1].startsWith(`${manifest.prefix}-${name}_`), `${name}: ${m[1]}`).toBe(true);
      });

      it('has aliases that resolve and meta for every icon', () => {
        for (const [alias, { parent }] of Object.entries(set.aliases)) {
          let cur = parent;
          for (let i = 0; i < 5 && !set.icons[cur]; i++) cur = set.aliases[cur]?.parent;
          expect(set.icons[cur], `${alias} → ${parent}`).toBeDefined();
          expect(set.icons[alias], `${alias} is also an icon`).toBeUndefined();
        }
        for (const name of Object.keys(set.icons)) expect(meta.icons[name]?.title, name).toBeTruthy();
        for (const s of manifest.samples) expect(set.icons[s]).toBeDefined();
      });
    });
  }

  it('has the names diagrams use', () => {
    const has = (full: string) => {
      const [p, n] = full.split(':');
      const set = readSet(p);
      return !!(set.icons[n] || set.aliases[n]);
    };
    for (const n of [
      'aws:lambda', 'aws:api-gateway', 'aws:apigateway', 'aws:dynamodb', 'aws:amazon-dynamodb', 'aws:s3', 'aws:ec2', 'aws:rds', 'aws:cloudfront', 'aws:route-53',
      'aws:group-vpc', 'aws:group-region', 'aws:group-cloud', 'aws:group-account', 'aws:group-public-subnet', 'aws:group-private-subnet', 'aws:s3-bucket', 'aws:users',
      'azure:functions', 'azure:function-app', 'azure:app-service', 'azure:cosmos-db', 'azure:aks', 'azure:key-vault', 'azure:virtual-network', 'azure:sql-database',
      'gcp:cloud-run', 'gcp:bigquery', 'gcp:gke', 'gcp:cloud-storage', 'gcp:pub-sub', 'gcp:cloud-functions', 'gcp:category-networking',
      'k8s:pod', 'k8s:deploy', 'k8s:deployment', 'k8s:svc', 'k8s:ing', 'k8s:cm', 'k8s:secret', 'k8s:pvc', 'k8s:sts', 'k8s:ds', 'k8s:job', 'k8s:cronjob', 'k8s:hpa', 'k8s:ns', 'k8s:node',
    ])
      expect(has(n), n).toBe(true);
  });
});
