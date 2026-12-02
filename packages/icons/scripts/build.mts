/**
 * Builds sets/{aws,azure,gcp,k8s}.json (Iconify JSON) and their sets/*.meta.json from the vendors' official
 * downloads (scripts/sources.mts pins each one), plus index.js, the manifest the server and the editor read.
 *
 *   pnpm --filter @diagrammar/icons build:icons                  # download (cached in .cache/), convert, write
 *   pnpm --filter @diagrammar/icons build:icons --update-hashes  # accept new downloads at the pinned URLs
 *   pnpm --filter @diagrammar/icons check-sources                # is a newer release out?
 *
 * Every SVG goes through SVGO: editor metadata, titles and comments are dropped, <style> rules are inlined as
 * attributes (classes such as Illustrator's .st0 would leak between icons otherwise), xlink:href becomes href, and
 * every id is prefixed with the icon's own name, so gradients and clip paths of two icons on a page never clash.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { optimize } from 'svgo';
import { AWS, AZURE, GCP, K8S, type ZipSource } from './sources.mts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache');
const OUT = join(ROOT, 'sets');
const args = new Set(process.argv.slice(2));
const UPDATE = args.has('--update-hashes');

// ---------------------------------------------------------------------------------------------------------------
// Types

interface IconifyIcon {
  body: string;
  width: number;
  height: number;
}
interface IconMeta {
  /** Display name, e.g. "AWS Lambda". */
  title: string;
  /** Vendor category, e.g. "Compute". */
  category: string;
  kind: 'service' | 'resource' | 'group' | 'category' | 'product' | 'component';
  keywords?: string[];
  /** Group icons: the boundary color the vendor uses for that group. */
  color?: string;
  /** The icon is a variant for dark backgrounds. */
  dark?: boolean;
  /** Products drawn with a category icon (Google Cloud's general products): the icon they use. */
  icon?: string;
}
interface SetBuilder {
  prefix: string;
  icons: Record<string, IconifyIcon>;
  aliases: Record<string, { parent: string }>;
  meta: Record<string, IconMeta>;
  /** name → origin, to explain collisions */
  origin: Record<string, string>;
  skipped: string[];
}

const newSet = (prefix: string): SetBuilder => ({ prefix, icons: {}, aliases: {}, meta: {}, origin: {}, skipped: [] });

function addIcon(set: SetBuilder, name: string, svg: string, meta: IconMeta, origin: string): boolean {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) throw new Error(`${set.prefix}: bad icon name "${name}" (from ${origin})`);
  if (set.icons[name] || set.aliases[name]) {
    set.skipped.push(`${name}: ${origin} (kept ${set.origin[name]})`);
    return false;
  }
  set.icons[name] = toIconify(svg, `${set.prefix}-${name}`, origin);
  set.meta[name] = meta;
  set.origin[name] = origin;
  return true;
}

function addAlias(set: SetBuilder, alias: string, parent: string, meta?: IconMeta) {
  alias = kebab(alias);
  if (!alias || alias === parent || set.icons[alias] || set.aliases[alias]) return false;
  if (!set.icons[parent] && !set.aliases[parent]) throw new Error(`${set.prefix}: alias ${alias} → unknown ${parent}`);
  set.aliases[alias] = { parent };
  if (meta) set.meta[alias] = meta;
  return true;
}

/** "Amazon API-Gateway (Classic)" → "amazon-api-gateway-classic" */
function kebab(s: string): string {
  return s
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const titleCase = (s: string) => s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------------------------------------
// SVG → Iconify

const PRESENTATION = /^(fill|fill-rule|fill-opacity|stroke|stroke-[a-z]+|opacity|clip-rule|color|style|transform|font-[a-z]+|text-anchor|shape-rendering)$/;

function toIconify(svg: string, idPrefix: string, origin: string): IconifyIcon {
  const { data } = optimize(svg, {
    multipass: true,
    floatPrecision: 3,
    plugins: [
      {
        name: 'preset-default',
        params: {
          overrides: {
            // Inline every rule, also those matched by several elements: classes leak between icons on one page.
            inlineStyles: { onlyMatchedOnce: false },
            // Keep ids long enough to be unique once prefixed; cleanupIds still drops unused ones.
            cleanupIds: { minify: true },
          },
        },
      },
      'convertStyleToAttrs',
      'removeTitle',
      'removeDesc',
      'removeDimensions',
      'removeXlink',
      'removeRasterImages',
      'removeScripts',
      { name: 'prefixIds', params: { prefix: idPrefix, delim: '_', prefixClassNames: true } },
    ],
  });
  const m = /^<svg([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(data.trim());
  if (!m) throw new Error(`${origin}: no <svg> root after optimizing`);
  const attrs = parseAttrs(m[1]);
  let body = m[2];
  const vb = (attrs.viewBox ?? '').split(/[\s,]+/).map(Number);
  if (vb.length !== 4 || vb.some((n) => !Number.isFinite(n)) || vb[2] <= 0 || vb[3] <= 0) throw new Error(`${origin}: no usable viewBox`);
  const [x, y, w, h] = vb;
  const wrap: string[] = [];
  for (const [k, v] of Object.entries(attrs)) if (PRESENTATION.test(k)) wrap.push(`${k}="${v}"`);
  if (x || y) wrap.push(`transform="translate(${-x} ${-y})"`);
  if (wrap.length) body = `<g ${wrap.join(' ')}>${body}</g>`;
  for (const bad of [/<style/i, /<script/i, /<foreignObject/i, /<image/i, /\sclass="/, /xlink:/, /\son[a-z]+="/i])
    if (bad.test(body)) throw new Error(`${origin}: ${bad} left in the optimized SVG`);
  return { body, width: round(w), height: round(h) };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([:\w-]+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Downloads

async function download(url: string, file: string, sha256?: string): Promise<Buffer> {
  mkdirSync(CACHE, { recursive: true });
  const path = join(CACHE, file);
  let buf: Buffer;
  if (existsSync(path)) buf = readFileSync(path);
  else {
    const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (diagrammar icons build)' } });
    if (!res.ok) throw new Error(`GET ${url}: ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
    writeFileSync(path, buf);
  }
  const got = createHash('sha256').update(buf).digest('hex');
  if (sha256 && got !== sha256) {
    if (UPDATE) console.log(`  ${file}: new sha256 ${got} (update scripts/sources.mts)`);
    else throw new Error(`${url} changed: sha256 ${got}, expected ${sha256}. Run with --update-hashes to accept it.`);
  }
  return buf;
}

async function unzip(src: ZipSource, file: string): Promise<Map<string, string>> {
  const buf = await download(src.url, file, src.sha256);
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => /\.svg$/i.test(f.name) && !/(^|\/)(__MACOSX|\._)/.test(f.name) });
  const out = new Map<string, string>();
  for (const name of Object.keys(files).sort()) out.set(name, strFromU8(files[name]));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// AWS

/** Canonical short names for services people call by their abbreviation (official name stays an alias). */
const AWS_SHORT: Record<string, string> = {
  'simple-storage-service': 's3',
  'simple-storage-service-glacier': 's3-glacier',
  's3-on-outposts': 's3-on-outposts',
  'simple-queue-service': 'sqs',
  'simple-notification-service': 'sns',
  'simple-email-service': 'ses',
  'elastic-load-balancing': 'elb',
  'virtual-private-cloud': 'vpc',
  'elastic-block-store': 'ebs',
  'elastic-file-system': 'efs',
  'elastic-container-service': 'ecs',
  'elastic-kubernetes-service': 'eks',
  'elastic-container-registry': 'ecr',
  'identity-and-access-management': 'iam',
  'key-management-service': 'kms',
  'managed-streaming-for-apache-kafka': 'msk',
  'managed-workflows-for-apache-airflow': 'mwaa',
  'managed-service-for-apache-flink': 'managed-flink',
  'managed-service-for-prometheus': 'managed-prometheus',
  'opensearch-service': 'opensearch',
  'elastic-vmware-service': 'evs',
  'command-line-interface': 'cli',
  'cloud-development-kit': 'cdk',
  'iam-identity-center': 'iam-identity-center',
  'x-ray': 'x-ray',
};

/** More names people use (alias → canonical). */
const AWS_ALIASES: Record<string, string[]> = {
  lambda: ['functions', 'serverless-function'],
  'api-gateway': ['apigw', 'api-gw'],
  s3: ['s3-bucket-service', 'simple-storage'],
  ec2: ['elastic-compute-cloud', 'ec2-service'],
  rds: ['relational-database-service'],
  elb: ['load-balancer', 'elastic-load-balancer'],
  'route-53': ['route53'],
  cloudfront: ['cdn'],
  'step-functions': ['sfn', 'stepfunctions'],
  eventbridge: ['event-bridge', 'cloudwatch-events'],
  cognito: ['cognito-user-pool'],
  'secrets-manager': ['secretsmanager'],
  'certificate-manager': ['acm'],
  'x-ray': ['xray'],
  elasticache: ['elasti-cache'],
  'opensearch': ['elasticsearch-service', 'open-search'],
  'data-firehose': ['firehose', 'kinesis-firehose', 'kinesis-data-firehose'],
  'systems-manager': ['ssm'],
  waf: ['web-application-firewall'],
  'mq': ['amazon-mq'],
  ecs: ['container-service'],
  'database-migration-service': ['dms'],
  'cloudwatch': ['cloud-watch'],
  'sagemaker-ai': ['sagemaker-service'],
  'directory-service': ['active-directory'],
};

/** Resource icons whose generated names read badly. */
const AWS_RESOURCE_RENAME: Record<string, string> = {
  'vpc-virtual-private-cloud-vpc': 'vpc-resource',
  'elb-application-load-balancer': 'alb',
  'elb-network-load-balancer': 'nlb',
  'elb-gateway-load-balancer': 'gwlb',
  'elb-classic-load-balancer': 'clb',
};

const AWS_KEYWORDS: Record<string, string> = {
  lambda: 'serverless function faas compute',
  s3: 'object storage bucket blob files',
  dynamodb: 'nosql database key value table',
  rds: 'relational database sql postgres mysql',
  aurora: 'relational database sql postgres mysql',
  ec2: 'virtual machine vm server instance compute',
  ecs: 'containers docker tasks',
  eks: 'kubernetes k8s containers cluster',
  fargate: 'serverless containers',
  ecr: 'container registry docker images',
  'api-gateway': 'api rest http websocket gateway',
  cloudfront: 'cdn edge cache content delivery',
  'route-53': 'dns domain',
  elb: 'load balancer alb nlb',
  sqs: 'queue messages',
  sns: 'pubsub topic notification push',
  eventbridge: 'event bus events',
  'step-functions': 'workflow state machine orchestration',
  cognito: 'auth identity users login sign-in',
  iam: 'identity permissions roles policies',
  kms: 'encryption keys',
  'secrets-manager': 'secrets credentials passwords',
  cloudwatch: 'monitoring logs metrics alarms',
  elasticache: 'cache redis memcached valkey',
  kinesis: 'streaming stream events',
  msk: 'kafka streaming',
  opensearch: 'search elasticsearch',
  redshift: 'data warehouse analytics',
  athena: 'sql query analytics',
  glue: 'etl data catalog',
  'sagemaker-ai': 'machine learning ml training',
  bedrock: 'llm genai generative ai models',
  vpc: 'network virtual private cloud',
  efs: 'file system nfs',
  ebs: 'block storage volume disk',
  waf: 'firewall',
  'cloudformation': 'infrastructure as code iac',
};

async function buildAws(): Promise<SetBuilder> {
  const files = await unzip(AWS.zip, 'aws-icon-package.zip');
  const set = newSet('aws');
  const shortOf = new Map<string, string>(); // official kebab (no vendor) → canonical
  const strip = (k: string) => k.replace(/^(aws|amazon)-/, '');
  const canonical = (raw: string) => {
    const k = strip(kebab(raw));
    return AWS_SHORT[k] ?? k;
  };

  // Service icons (the colored tiles), 48 px artwork.
  for (const [path, svg] of files) {
    const m = /^Architecture-Service-Icons_\d+\/Arch_([^/]+)\/48\/Arch_(.+)_48\.svg$/.exec(path);
    if (!m) continue;
    const category = titleCase(m[1]);
    let raw = m[2];
    let dark = false;
    if (/_(Dark|Light)$/.test(raw)) {
      dark = raw.endsWith('_Dark');
      raw = raw.replace(/_(Dark|Light)$/, '');
    }
    const official = kebab(raw);
    const base = canonical(raw);
    shortOf.set(strip(official), base);
    const name = dark ? `${base}-dark` : base;
    const title = titleCase(raw).replace(/ and /g, ' & ');
    if (set.meta[name]) {
      // The same service listed under a second category (Compute Optimizer, Kinesis Video Streams).
      if (!set.meta[name].category.includes(category)) set.meta[name].category += `, ${category}`;
      continue;
    }
    const kw = AWS_KEYWORDS[base]?.split(' ');
    addIcon(set, name, svg, { title, category, kind: 'service', ...(kw ? { keywords: kw } : {}), ...(dark ? { dark } : {}) }, path);
    if (!dark) {
      addAlias(set, official, name);
      addAlias(set, strip(official), name);
      addAlias(set, `aws-${base}`, name);
      addAlias(set, `amazon-${base}`, name);
      addAlias(set, base.replace(/-/g, ''), name);
      for (const a of AWS_ALIASES[base] ?? []) addAlias(set, a, name);
    }
  }

  // Group icons (AWS Cloud, Region, VPC, subnets, account...), drawn at a boundary's top-left corner.
  const GROUP_RENAME: Record<string, string> = { 'virtual-private-cloud-vpc': 'vpc', 'auto-scaling-group': 'auto-scaling', 'aws-cloud-logo': 'cloud-logo', 'aws-cloud': 'cloud', 'aws-account': 'account' };
  for (const [path, svg] of files) {
    const m = /^Architecture-Group-Icons_\d+\/(.+)_32(_Dark)?\.svg$/.exec(path);
    if (!m) continue;
    const k = kebab(m[1]);
    const base = `group-${GROUP_RENAME[k] ?? strip(k)}`;
    const name = m[2] ? `${base}-dark` : base;
    const color = /<rect[^>]*fill="(#[0-9A-Fa-f]{6})"/.exec(svg)?.[1]?.toUpperCase();
    addIcon(set, name, svg, { title: `${titleCase(m[1])} group`, category: 'Groups', kind: 'group', ...(color ? { color } : {}), ...(m[2] ? { dark: true } : {}) }, path);
    if (!m[2]) {
      addAlias(set, `group-${k}`, name);
      addAlias(set, `${base.slice(6)}-group`, name);
    }
  }
  // Availability zones have no icon of their own (AWS draws them as a dashed box); subnets are the usual ones.

  // Resource icons: a service's parts (Lambda function, S3 bucket, NAT gateway), glyphs without a tile.
  for (const [path, svg] of files) {
    let m = /^Resource-Icons_\d+\/Res_General-Icons\/Res_48_(Light|Dark)\/Res_(.+)_48_(?:Light|Dark)\.svg$/.exec(path);
    if (m) {
      const dark = m[1] === 'Dark';
      const base = strip(kebab(m[2]));
      const name = dark ? `${base}-dark` : base;
      // A general icon named like a service (Shield, Management Console) keeps its "general-" prefix.
      const free = !set.icons[name] && !set.aliases[name];
      const final = free ? name : `general-${name}`;
      if (addIcon(set, final, svg, { title: titleCase(m[2]), category: 'General', kind: 'resource', ...(dark ? { dark } : {}) }, path) && !dark && free)
        addAlias(set, `general-${base}`, final);
      continue;
    }
    m = /^Resource-Icons_\d+\/Res_([^/]+)\/Res_(.+)_48\.svg$/.exec(path);
    if (!m) continue;
    const category = titleCase(m[1]);
    const raw = m[2];
    const us = raw.indexOf('_');
    let name: string;
    let title: string;
    if (us > 0) {
      const svc = strip(kebab(raw.slice(0, us)));
      const svcShort = shortOf.get(svc) ?? AWS_SHORT[svc] ?? svc;
      let res = strip(kebab(raw.slice(us + 1)));
      // "AWS-Glue_AWS-Glue-for-Ray" → "glue-for-ray", "Amazon-EC2_EC2-Instance-Contents"…
      for (const p of [svc, svcShort]) if (res.startsWith(p + '-')) res = res.slice(p.length + 1);
      name = res.startsWith(svcShort + '-') ? res : `${svcShort}-${res}`;
      title = `${titleCase(raw.slice(0, us))} ${titleCase(raw.slice(us + 1))}`;
      name = AWS_RESOURCE_RENAME[name] ?? name;
      // A resource named like a service (EC2 Auto Scaling) gets a "-resource" suffix.
      if (set.icons[name] || set.aliases[name]) name += '-resource';
      if (addIcon(set, name, svg, { title, category, kind: 'resource' }, path) && svcShort !== svc) addAlias(set, `${svc}-${res}`, name);
    } else {
      let k = strip(kebab(raw));
      for (const [long, short] of Object.entries(AWS_SHORT)) if (k.startsWith(long + '-')) k = short + k.slice(long.length);
      name = AWS_RESOURCE_RENAME[k] ?? k;
      if (set.icons[name] || set.aliases[name]) name += '-resource';
      addIcon(set, name, svg, { title: titleCase(raw), category, kind: 'resource' }, path);
    }
  }
  addAlias(set, 'application-load-balancer', 'alb');
  addAlias(set, 'network-load-balancer', 'nlb');
  addAlias(set, 'nat-gateway', 'vpc-nat-gateway');
  addAlias(set, 'internet-gateway', 'vpc-internet-gateway');

  // Category icons.
  for (const [path, svg] of files) {
    const m = /^Category-Icons_\d+\/Arch-Category_48\/Arch-Category_(.+)_48\.svg$/.exec(path);
    if (!m) continue;
    addIcon(set, `category-${kebab(m[1])}`, svg, { title: `${titleCase(m[1])} (category)`, category: titleCase(m[1]), kind: 'category' }, path);
  }
  return set;
}

// ---------------------------------------------------------------------------------------------------------------
// Azure

/** Canonical names: the official (plural) portal names, singular where that's how people say it. */
const AZURE_RENAME: Record<string, string> = {
  'function-apps': 'functions',
  'app-services': 'app-service',
  'azure-a': 'azure',
  azureattestation: 'attestation',
  machinesazurearc: 'arc-machines-2',
  vpnclientwindows: 'vpn-client-windows',
  'kubernetes-services': 'aks',
  'front-door-and-cdn-profiles': 'front-door',
  'api-management-services': 'api-management',
  'azure-cosmos-db': 'cosmos-db',
  'web-application-firewall-policies-waf': 'waf-policies',
  'web-app-database': 'web-app-and-database',
  promethus: 'prometheus',
  pubsub: 'web-pubsub',
};
const AZURE_ALIASES: Record<string, string[]> = {
  functions: ['function-app', 'function-apps', 'azure-functions'],
  'app-service': ['app-services', 'web-app', 'web-apps'],
  aks: ['kubernetes-service', 'kubernetes-services', 'azure-kubernetes-service'],
  'cosmos-db': ['cosmosdb', 'cosmos'],
  'sql-database': ['azure-sql-database', 'sql-db'],
  'storage-accounts': ['storage', 'blob-storage'],
  'key-vaults': ['keyvault'],
  'azure-service-bus': ['servicebus'],
  'front-door': ['front-door-and-cdn-profile', 'frontdoor', 'cdn'],
  'entra-managed-identities': ['managed-identity'],
  'azure-openai': ['openai'],
  'container-apps-environments': ['container-apps', 'container-app'],
  'virtual-machine': ['vm'],
  'vm-scale-sets': ['vmss', 'scale-set'],
  'log-analytics-workspaces': ['log-analytics'],
  'application-insights': ['app-insights'],
  'api-management': ['apim', 'api-management-service'],
  'azure-synapse-analytics': ['synapse'],
  'azure-database-postgresql-server': ['postgresql', 'postgres', 'database-for-postgresql'],
  'azure-database-mysql-server': ['mysql', 'database-for-mysql'],
  'cache-redis': ['redis', 'redis-cache'],
  'event-hubs': ['eventhubs'],
  'event-grid-topics': ['event-grid', 'eventgrid'],
  'azure-ai-foundry-iq': ['foundry-iq'],
  'monitor': ['azure-monitor'],
  'azure-devops': ['devops'],
};
/** Last words whose singular reads better as a name (official plural kept as an alias). */
const PLURALS: Record<string, string> = {
  services: 'service', apps: 'app', accounts: 'account', networks: 'network', vaults: 'vault', gateways: 'gateway',
  balancers: 'balancer', groups: 'group', zones: 'zone', hubs: 'hub', factories: 'factory', instances: 'instance',
  clusters: 'cluster', workspaces: 'workspace', profiles: 'profile', registries: 'registry', machines: 'machine',
  topics: 'topic', endpoints: 'endpoint', certificates: 'certificate', domains: 'domain', environments: 'environment',
  plans: 'plan', sets: 'set', disks: 'disk', interfaces: 'interface', addresses: 'address', prefixes: 'prefix',
  tables: 'table', circuits: 'circuit', firewalls: 'firewall', bastions: 'bastion', pools: 'pool', jobs: 'job',
  subscriptions: 'subscription', policies: 'policy', identities: 'identity', namespaces: 'namespace', users: 'user',
  routes: 'route', servers: 'server', databases: 'database', galleries: 'gallery', images: 'image', keys: 'key',
};

async function buildAzure(): Promise<SetBuilder> {
  const files = await unzip(AZURE.zip, `azure-${AZURE.version}.zip`);
  const set = newSet('azure');
  // Real categories first, then the catch-alls, so a duplicated icon is filed where people look for it.
  const rank = (p: string) => (/\/(new icons|other|general|menu)\//.test(p) ? 1 : 0);
  const entries = [...files].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
  const seen = new Map<string, string>(); // content hash → name
  for (const [path, svg] of entries) {
    const m = /^Azure_Public_Service_Icons\/Icons\/([^/]+)\/\d+\s*-icon-service-(.+)\.svg$/.exec(path);
    if (!m) continue;
    const category = m[1].replace(/\b[a-z]/g, (c) => c.toUpperCase());
    const raw = m[2].trim();
    const official = kebab(raw);
    let name = AZURE_RENAME[official] ?? official.replace(/^azure-(?=.)/, '');
    const words = name.split('-');
    const last = words[words.length - 1];
    if (!AZURE_RENAME[official] && PLURALS[last] && words.length > 1) name = [...words.slice(0, -1), PLURALS[last]].join('-');
    const hash = createHash('sha1').update(svg).digest('hex');
    if (seen.has(hash)) {
      const kept = seen.get(hash)!;
      // The portal's general glyphs reuse service artwork ("Browser" is Monitor's): don't name services after them.
      if (/^(general|menu)$/i.test(m[1])) continue;
      if (!set.meta[kept].category.includes(category)) set.meta[kept].category += `, ${category}`;
      addAlias(set, name, kept);
      addAlias(set, official, kept);
      continue;
    }
    const title = raw.replace(/-/g, ' ').replace(/\s+/g, ' ');
    if (!addIcon(set, name, svg, { title: /^Azure\b|^Microsoft\b/.test(title) ? title : `Azure ${title}`, category, kind: 'service' }, path)) continue;
    seen.set(hash, name);
    // "pubsub" is Web PubSub's file name, but people mean Google's Pub/Sub by it.
    if (official !== 'pubsub') {
      addAlias(set, official, name);
      addAlias(set, official.replace(/^azure-/, ''), name);
    }
    if (!official.startsWith('azure-')) addAlias(set, `azure-${name}`, name);
    addAlias(set, name.replace(/-/g, ''), name);
    if (words.length === 1 && PLURALS[name]) addAlias(set, PLURALS[name], name); // "bastions" → also "bastion"
  }
  for (const [name, aliases] of Object.entries(AZURE_ALIASES)) {
    const target = set.icons[name] ? name : set.aliases[name]?.parent;
    if (!target) {
      console.warn(`  azure: no icon ${name} for aliases ${aliases}`);
      continue;
    }
    for (const a of aliases) addAlias(set, a, target);
  }
  const KW: Record<string, string> = {
    functions: 'serverless function faas',
    'app-service': 'web app hosting paas',
    aks: 'kubernetes k8s containers cluster',
    'cosmos-db': 'nosql database documents',
    'sql-database': 'relational database sql',
    'storage-account': 'blob storage files queues tables',
    'key-vault': 'secrets keys certificates',
    'service-bus': 'queue messaging topics',
    'event-hub': 'kafka streaming events',
    'front-door': 'cdn edge waf',
    'application-gateway': 'load balancer waf ingress',
    'load-balancer': 'load balancer l4',
    'virtual-network': 'vnet network',
    'api-management': 'api gateway',
    monitor: 'monitoring metrics logs',
    'application-insights': 'apm monitoring telemetry',
    'container-registry': 'docker images acr',
    'cache-redis': 'redis cache',
    'openai': 'llm genai gpt',
  };
  for (const [n, kw] of Object.entries(KW)) {
    const t = set.icons[n] ? n : set.aliases[n]?.parent;
    if (t) set.meta[t].keywords = kw.split(' ');
  }
  return set;
}

// ---------------------------------------------------------------------------------------------------------------
// Google Cloud

/**
 * Google's 2025 icon system: core products have unique icons, every other product uses its category's icon. This
 * table is the guide's (google-cloud-product-icons.pdf, "Updated: May 2026") product → category list; each product
 * becomes an alias of its category icon, so `gcp:pub-sub` draws the Data Analytics icon, as Google's diagrams do.
 */
const GCP_PRODUCTS: Record<string, string[]> = {
  agents: ['AI Testing agent', 'Automotive AI agent', 'Code Documentation agent', 'Deep Research agent', 'Food ordering AI agent', 'Idea Generation agent', 'Customer Engagement Suite', 'Conversational Agents', 'Conversational Insights', 'Contact Center as a Service', 'Agent Builder', 'Agentspace'],
  'ai-machine-learning': ['Advanced Agent Modeling', 'Agent Assist', 'AI Hub', 'AI Platform', 'AI Platform Unified', 'AutoML', 'AutoML Natural Language', 'AutoML Tables', 'AutoML Translation', 'AutoML Video Intelligence', 'AutoML Vision', 'Cloud GPU', 'Cloud Healthcare API', 'Cloud Natural Language API', 'Cloud Optimization AI', 'Cloud Optimization AI Fleet Routing API', 'Cloud TPU', 'Cloud Translation API', 'Cloud Vision API', 'Customer Engagement Suite', 'Data Labeling', 'Dialogflow ES', 'Document AI', 'Genomics', 'Healthcare NLP API', 'Media Translation API', 'Recommendations AI', 'Speech to Text', 'Tensorflow Enterprise', 'Text To Speech', 'Visual Inspection AI', 'Gemini'],
  'business-intelligence': ['Looker Studio', 'Looker Studio Pro'],
  collaboration: ['Google Workspace'],
  compute: ['Batch', 'Container Optimized OS', 'GCE Systems Management', 'Migrate To Virtual Machines', 'OS Config Management', 'OS Inventory Management', 'OS Patch Management', 'VMware Engine', 'Bare Metal Solution'],
  containers: ['Backup for GKE', 'Knative serving', 'Migrate To Containers'],
  'data-analytics': ['Analytics Hub', 'BigLake', 'Cloud Composer', 'Cloud Data Fusion', 'Data Catalog', 'Data Layers', 'Data Loss Prevention API', 'Dataflow', 'Dataplex', 'Datapol', 'Dataprep', 'Dataproc', 'Dataproc Metastore', 'Datashare', 'Datastream', 'Pub/Sub'],
  databases: ['Database Center', 'Database Migration Service', 'Datastore', 'Firestore', 'Bigtable', 'Memorystore', 'SQL'],
  'developer-tools': ['Cloud Code', 'Cloud Deployment Manager', 'Cloud Scheduler', 'Cloud Shell', 'Cloud Tasks', 'Cloud Workstations', 'Runtime Config', 'Service Catalog', 'Tools For Powershell'],
  devops: ['Artifact Registry', 'Cloud Build', 'Cloud Deploy', 'Container Registry'],
  'hybrid-multicloud': [],
  'integration-services': ['Advanced API Security', 'API Analytics', 'Application Integration', 'Cloud API Gateway', 'Cloud APIs', 'Cloud Endpoints', 'Connectors', 'Developer Portal', 'Eventarc', 'Workflows'],
  'management-tools': ['Carbon Footprint', 'Producer Portal'],
  'maps-geospatial': ['Earth Engine', 'Google Earth', 'Google Maps Platform'],
  marketplace: ['Google Cloud Marketplace'],
  'media-services': [],
  migration: ['Migrate For Compute Engine', 'Transfer Appliance'],
  'mixed-reality': [],
  networking: ['Cloud Armor', 'Cloud CDN', 'Cloud DNS', 'Cloud Domains', 'Cloud Firewall Rules', 'Cloud IDS', 'Cloud Interconnect', 'Cloud Load Balancing', 'Cloud NAT', 'Cloud Network', 'Cloud Router', 'Cloud VPN', 'Connectivity Test', 'Data Transfer', 'Network Connectivity Center', 'Network Intelligence Center', 'Network Security', 'Network Tiers', 'Network Topology', 'Packet Mirroring', 'Partner Interconnect', 'Premium Network Tier', 'Private Connectivity', 'Private Service Connect', 'Routes', 'Service Mesh', 'Virtual Private Cloud'],
  observability: ['Cloud Audit Logs', 'Cloud Logging', 'Cloud Monitoring', 'Error Reporting', 'Google Cloud Observability', 'Profiler', 'Trace'],
  operations: ['App Hub', 'Backup and DR', 'Capacity Planner', 'Performance Dashboard', 'Personalized Service Health'],
  'security-identity': ['Access Context Manager', 'Asset Inventory', 'Assured Workloads', 'BeyondCorp', 'Binary Authorization', 'Certificate Authority Service', 'Certificate Manager', 'Cloud Asset Inventory', 'Cloud External Key Manager', 'Cloud HSM', 'Cloud Security Scanner', 'Identity and Access Management', 'Identity Aware Proxy', 'Identity Platform', 'Key Access Justifications', 'Key Management Service', 'Managed Service For Microsoft Active Directory', 'Phishing Protection', 'Policy Analyzer', 'Recaptcha Enterprise', 'Risk Manager', 'Secret Manager', 'Security Key Enforcement', 'Web Risk', 'Web Security Scanner', 'Workload Identity Federation'],
  'serverless-computing': ['App Engine', 'Cloud Functions'],
  storage: ['Filestore', 'Google Cloud Netapp Volumes', 'Local Ssd', 'Parallelstore', 'Persistent Disk', 'Storage Transfer Service'],
  web3: ['Blockchain Node engine', 'Blockchain RPC'],
  'web-mobile': ['Firebase'],
};
/** Folder names of the core product icons → canonical name, extra aliases. */
const GCP_CORE: Record<string, { name: string; title?: string; category: string; aliases?: string[]; keywords?: string }> = {
  'AI Hypercomputer': { name: 'ai-hypercomputer', category: 'AI / Machine Learning', keywords: 'gpu tpu training' },
  AlloyDB: { name: 'alloydb', category: 'Databases', aliases: ['alloydb-omni', 'alloy-db'], keywords: 'postgres postgresql database' },
  Anthos: { name: 'anthos', category: 'Hybrid & Multicloud' },
  Apigee: { name: 'apigee', category: 'Integration Services', aliases: ['apigee-api-management'], keywords: 'api gateway management' },
  BigQuery: { name: 'bigquery', category: 'Data Analytics', aliases: ['big-query', 'bigquery-functions', 'bigquery-omni', 'bq'], keywords: 'data warehouse sql analytics' },
  'Cloud Run': { name: 'cloud-run', category: 'Serverless Computing', aliases: ['run'], keywords: 'serverless containers' },
  'Cloud SQL': { name: 'cloud-sql', category: 'Databases', aliases: ['cloudsql'], keywords: 'relational database postgres mysql sql server' },
  'Cloud Spanner': { name: 'spanner', title: 'Spanner', category: 'Databases', aliases: ['cloud-spanner'], keywords: 'relational database distributed' },
  'Cloud Storage': { name: 'cloud-storage', category: 'Storage', aliases: ['gcs', 'google-cloud-storage', 'storage-bucket', 'bucket'], keywords: 'object storage bucket blob' },
  'Compute Engine': { name: 'compute-engine', category: 'Compute', aliases: ['gce', 'google-compute-engine', 'vm'], keywords: 'virtual machine vm server instance' },
  'Distributed Cloud': { name: 'distributed-cloud', title: 'Google Distributed Cloud', category: 'Hybrid & Multicloud', aliases: ['google-distributed-cloud', 'gdc'] },
  GKE: { name: 'gke', title: 'Google Kubernetes Engine', category: 'Containers', aliases: ['kubernetes-engine', 'google-kubernetes-engine'], keywords: 'kubernetes k8s containers cluster' },
  Hyperdisk: { name: 'hyperdisk', category: 'Storage', keywords: 'block storage disk' },
  Looker: { name: 'looker', category: 'Business Intelligence', keywords: 'bi dashboards' },
  Mandiant: { name: 'mandiant', category: 'Security & Identity' },
  'Security Command Center': { name: 'security-command-center', category: 'Security & Identity', aliases: ['scc'] },
  'Security Operations': { name: 'security-operations', title: 'Google Security Operations', category: 'Security & Identity', aliases: ['secops', 'google-security-operations', 'chronicle'] },
  'Threat Intelligence': { name: 'threat-intelligence', title: 'Google Threat Intelligence', category: 'Security & Identity', aliases: ['google-threat-intelligence'] },
  'Vertex AI': { name: 'vertex-ai', category: 'AI / Machine Learning', aliases: ['vertex', 'vertexai'], keywords: 'machine learning ml models genai gemini' },
};
/** Common names that aren't the guide's exact product names. */
const GCP_EXTRA: Record<string, string> = {
  'cloud-functions': 'functions',
  'pub-sub': 'pubsub',
  'cloud-load-balancing': 'load-balancing',
  'cloud-cdn': 'cdn',
  'cloud-dns': 'dns',
  'cloud-nat': 'nat',
  'cloud-armor': 'armor',
  'virtual-private-cloud': 'vpc',
  'identity-and-access-management': 'iam',
  'key-management-service': 'kms',
  'cloud-logging': 'logging',
  'cloud-monitoring': 'monitoring',
  'cloud-build': 'build',
  'artifact-registry': 'gar',
  'memorystore': 'redis',
  'identity-aware-proxy': 'iap',
  'cloud-scheduler': 'scheduler',
  'cloud-tasks': 'tasks',
  'cloud-composer': 'composer',
  'firestore': 'firebase-firestore',
};

async function buildGcp(): Promise<SetBuilder> {
  const set = newSet('gcp');
  const core = await unzip(GCP.core, 'gcp-core-products-icons.zip');
  for (const [path, svg] of core) {
    const m = /^Unique Icons\/([^/]+)\/SVG\/[^/]+\.svg$/.exec(path);
    if (!m) continue;
    const spec = GCP_CORE[m[1]];
    if (!spec) throw new Error(`gcp: new core product icon "${m[1]}"; add it to GCP_CORE`);
    addIcon(set, spec.name, svg, { title: spec.title ?? m[1], category: spec.category, kind: 'service', ...(spec.keywords ? { keywords: spec.keywords.split(' ') } : {}) }, path);
    addAlias(set, kebab(m[1]), spec.name);
    addAlias(set, `google-${spec.name}`, spec.name);
    for (const a of spec.aliases ?? []) addAlias(set, a, spec.name);
  }
  for (const k of Object.keys(GCP_CORE)) if (!set.icons[GCP_CORE[k].name]) throw new Error(`gcp: core icon "${k}" is gone from the download`);

  const cats = await unzip(GCP.categories, 'gcp-category-icons.zip');
  const CAT_NAME: Record<string, string> = { 'AI _ Machine Learning': 'AI / Machine Learning', 'Security Identity': 'Security & Identity', Agents: 'AI Applications & Agents' };
  for (const [path, svg] of cats) {
    const m = /^Category Icons\/([^/]+)\/SVG\/[^/]+\.svg$/.exec(path);
    if (!m) continue;
    const title = CAT_NAME[m[1]] ?? m[1];
    const key = kebab(m[1].replace(/ _ /g, ' ').replace(/&/g, ' '));
    const name = `category-${key}`;
    addIcon(set, name, svg, { title: `${title} (category)`, category: title, kind: 'category' }, path);
    addAlias(set, key, name);
  }
  for (const [cat, products] of Object.entries(GCP_PRODUCTS)) {
    const icon = `category-${cat}`;
    if (!set.icons[icon]) throw new Error(`gcp: no category icon ${icon}`);
    for (const p of products) {
      const k = kebab(p.replace(/\//g, ' '));
      const meta: IconMeta = { title: p, category: set.meta[icon].category, kind: 'product', icon: `gcp:${icon}` };
      // Short names point at the product's alias, so search shows the product's own name.
      if (addAlias(set, k, icon, meta)) {
        for (const short of [k.replace(/^(google-cloud|google|cloud)-/, ''), k.replace(/-api$/, ''), k.replace(/-/g, ''), GCP_EXTRA[k]])
          if (short && short !== k && short.length > 2) addAlias(set, short, k);
      }
    }
  }
  return set;
}

// ---------------------------------------------------------------------------------------------------------------
// Kubernetes

const K8S_ICONS: Array<{ file: string; name: string; title: string; category: string; aliases: string[]; keywords?: string }> = [
  { file: 'resources/unlabeled/pod', name: 'pod', title: 'Pod', category: 'Workloads', aliases: ['pods', 'po'] },
  { file: 'resources/unlabeled/deploy', name: 'deploy', title: 'Deployment', category: 'Workloads', aliases: ['deployment', 'deployments'] },
  { file: 'resources/unlabeled/rs', name: 'rs', title: 'ReplicaSet', category: 'Workloads', aliases: ['replicaset', 'replica-set'] },
  { file: 'resources/unlabeled/sts', name: 'sts', title: 'StatefulSet', category: 'Workloads', aliases: ['statefulset', 'stateful-set'] },
  { file: 'resources/unlabeled/ds', name: 'ds', title: 'DaemonSet', category: 'Workloads', aliases: ['daemonset', 'daemon-set'] },
  { file: 'resources/unlabeled/job', name: 'job', title: 'Job', category: 'Workloads', aliases: ['jobs'] },
  { file: 'resources/unlabeled/cronjob', name: 'cronjob', title: 'CronJob', category: 'Workloads', aliases: ['cron-job', 'cj'] },
  { file: 'resources/unlabeled/hpa', name: 'hpa', title: 'HorizontalPodAutoscaler', category: 'Workloads', aliases: ['horizontalpodautoscaler', 'horizontal-pod-autoscaler', 'autoscaler'] },
  { file: 'resources/unlabeled/vpa', name: 'vpa', title: 'VerticalPodAutoscaler', category: 'Workloads', aliases: ['verticalpodautoscaler', 'vertical-pod-autoscaler'] },
  { file: 'resources/unlabeled/svc', name: 'svc', title: 'Service', category: 'Networking', aliases: ['service', 'services'] },
  { file: 'resources/unlabeled/ing', name: 'ing', title: 'Ingress', category: 'Networking', aliases: ['ingress', 'ingresses'] },
  { file: 'resources/unlabeled/ep', name: 'ep', title: 'Endpoints', category: 'Networking', aliases: ['endpoints', 'endpoint', 'endpointslice'] },
  { file: 'resources/unlabeled/netpol', name: 'netpol', title: 'NetworkPolicy', category: 'Networking', aliases: ['networkpolicy', 'network-policy'] },
  { file: 'resources/unlabeled/cm', name: 'cm', title: 'ConfigMap', category: 'Config & storage', aliases: ['configmap', 'config-map'] },
  { file: 'resources/unlabeled/secret', name: 'secret', title: 'Secret', category: 'Config & storage', aliases: ['secrets'] },
  { file: 'resources/unlabeled/pvc', name: 'pvc', title: 'PersistentVolumeClaim', category: 'Config & storage', aliases: ['persistentvolumeclaim', 'persistent-volume-claim'] },
  { file: 'resources/unlabeled/pv', name: 'pv', title: 'PersistentVolume', category: 'Config & storage', aliases: ['persistentvolume', 'persistent-volume'] },
  { file: 'resources/unlabeled/sc', name: 'sc', title: 'StorageClass', category: 'Config & storage', aliases: ['storageclass', 'storage-class'] },
  { file: 'resources/unlabeled/vol', name: 'vol', title: 'Volume', category: 'Config & storage', aliases: ['volume'] },
  { file: 'resources/unlabeled/ns', name: 'ns', title: 'Namespace', category: 'Cluster', aliases: ['namespace', 'namespaces'] },
  { file: 'resources/unlabeled/quota', name: 'quota', title: 'ResourceQuota', category: 'Cluster', aliases: ['resourcequota', 'resource-quota'] },
  { file: 'resources/unlabeled/limits', name: 'limits', title: 'LimitRange', category: 'Cluster', aliases: ['limitrange', 'limit-range'] },
  { file: 'resources/unlabeled/crd', name: 'crd', title: 'CustomResourceDefinition', category: 'Cluster', aliases: ['customresourcedefinition', 'custom-resource-definition', 'custom-resource'] },
  { file: 'resources/unlabeled/psp', name: 'psp', title: 'PodSecurityPolicy', category: 'Access control', aliases: ['podsecuritypolicy', 'pod-security-policy'] },
  { file: 'resources/unlabeled/sa', name: 'sa', title: 'ServiceAccount', category: 'Access control', aliases: ['serviceaccount', 'service-account'] },
  { file: 'resources/unlabeled/role', name: 'role', title: 'Role', category: 'Access control', aliases: ['roles'] },
  { file: 'resources/unlabeled/c-role', name: 'c-role', title: 'ClusterRole', category: 'Access control', aliases: ['clusterrole', 'cluster-role'] },
  { file: 'resources/unlabeled/rb', name: 'rb', title: 'RoleBinding', category: 'Access control', aliases: ['rolebinding', 'role-binding'] },
  { file: 'resources/unlabeled/crb', name: 'crb', title: 'ClusterRoleBinding', category: 'Access control', aliases: ['clusterrolebinding', 'cluster-role-binding'] },
  { file: 'resources/unlabeled/user', name: 'user', title: 'User', category: 'Access control', aliases: ['users'] },
  { file: 'resources/unlabeled/group', name: 'group', title: 'Group', category: 'Access control', aliases: ['groups'] },
  { file: 'infrastructure_components/unlabeled/node', name: 'node', title: 'Node', category: 'Infrastructure', aliases: ['nodes', 'worker', 'worker-node'] },
  { file: 'infrastructure_components/unlabeled/control-plane', name: 'control-plane', title: 'Control plane', category: 'Infrastructure', aliases: ['master', 'control-plane-node'] },
  { file: 'infrastructure_components/unlabeled/etcd', name: 'etcd', title: 'etcd', category: 'Infrastructure', aliases: [] },
  { file: 'infrastructure_components/unlabeled/ca', name: 'ca', title: 'Certificate authority', category: 'Infrastructure', aliases: ['certificate-authority'] },
  { file: 'control_plane_components/labeled/api', name: 'api', title: 'kube-apiserver', category: 'Control plane', aliases: ['apiserver', 'api-server', 'kube-apiserver'] },
  { file: 'control_plane_components/labeled/c-c-m', name: 'c-c-m', title: 'cloud-controller-manager', category: 'Control plane', aliases: ['ccm', 'cloud-controller-manager'] },
  { file: 'control_plane_components/labeled/c-m', name: 'c-m', title: 'kube-controller-manager', category: 'Control plane', aliases: ['controller-manager', 'kube-controller-manager'] },
  { file: 'control_plane_components/labeled/k-proxy', name: 'k-proxy', title: 'kube-proxy', category: 'Control plane', aliases: ['kube-proxy', 'proxy'] },
  { file: 'control_plane_components/labeled/kubelet', name: 'kubelet', title: 'kubelet', category: 'Control plane', aliases: [] },
  { file: 'control_plane_components/labeled/sched', name: 'sched', title: 'kube-scheduler', category: 'Control plane', aliases: ['scheduler', 'kube-scheduler'] },
];

async function buildK8s(): Promise<SetBuilder> {
  const set = newSet('k8s');
  for (const ic of K8S_ICONS) {
    const url = `${K8S.raw}/${K8S.commit}/icons/svg/${ic.file}.svg`;
    // The labeled control-plane icons ask for Inkscape's "Sans"; name fonts every renderer has.
    const svg = (await download(url, `k8s-${K8S.commit.slice(0, 7)}-${ic.file.replace(/\//g, '_')}.svg`))
      .toString('utf8')
      .replace(/font-family:Sans\b/g, 'font-family:Arial, Helvetica, sans-serif')
      .replace(/font-family="Sans"/g, 'font-family="Arial, Helvetica, sans-serif"');
    addIcon(set, ic.name, svg, { title: ic.title, category: ic.category, kind: ic.file.startsWith('resources') ? 'resource' : 'component', keywords: ic.aliases.length ? [ic.title.toLowerCase()] : undefined }, `icons/svg/${ic.file}.svg`);
    for (const a of ic.aliases) addAlias(set, a, ic.name);
    // The upstream labeled variant, with the kind's short name drawn under the glyph (k8s:deploy-labeled).
    if (ic.file.includes('/unlabeled/')) {
      const file = ic.file.replace('/unlabeled/', '/labeled/');
      const labeled = (await download(`${K8S.raw}/${K8S.commit}/icons/svg/${file}.svg`, `k8s-${K8S.commit.slice(0, 7)}-${file.replace(/\//g, '_')}.svg`))
        .toString('utf8')
        .replace(/font-family:Sans\b/g, 'font-family:Arial, Helvetica, sans-serif')
        .replace(/font-family="Sans"/g, 'font-family="Arial, Helvetica, sans-serif"');
      addIcon(set, `${ic.name}-labeled`, labeled, { title: `${ic.title} (labeled)`, category: ic.category, kind: ic.file.startsWith('resources') ? 'resource' : 'component' }, `icons/svg/${file}.svg`);
    }
  }
  return set;
}

// ---------------------------------------------------------------------------------------------------------------
// Output

interface SetInfo {
  prefix: string;
  name: string;
  version: string;
  released: string;
  release: string;
  page: string;
  author: { name: string; url: string };
  license: { title: string; spdx?: string; url: string };
  description: string;
  samples: string[];
}

function write(set: SetBuilder, info: SetInfo) {
  const icons = Object.fromEntries(Object.keys(set.icons).sort().map((k) => [k, set.icons[k]]));
  const aliases = Object.fromEntries(Object.keys(set.aliases).sort().map((k) => [k, set.aliases[k]]));
  const json = {
    prefix: set.prefix,
    info: {
      name: info.name,
      total: Object.keys(icons).length,
      version: info.version,
      author: info.author,
      license: info.license,
      samples: info.samples,
      palette: true,
      category: 'Cloud architecture',
    },
    lastModified: Math.floor(Date.parse(info.released.length === 7 ? info.released + '-01' : info.released) / 1000),
    icons,
    aliases,
  };
  for (const s of info.samples) if (!icons[s]) throw new Error(`${set.prefix}: sample ${s} missing`);
  const meta = {
    prefix: set.prefix,
    name: info.name,
    version: info.version,
    released: info.released,
    release: info.release,
    source: info.page,
    icons: Object.fromEntries(Object.keys(set.meta).sort().map((k) => [k, set.meta[k]])),
  };
  const text = JSON.stringify(json);
  writeFileSync(join(OUT, `${set.prefix}.json`), text + '\n');
  writeFileSync(join(OUT, `${set.prefix}.meta.json`), JSON.stringify(meta) + '\n');
  console.log(
    `${set.prefix}: ${json.info.total} icons, ${Object.keys(aliases).length} aliases, ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB` +
      (set.skipped.length ? `; ${set.skipped.length} duplicates skipped` : ''),
  );
  if (args.has('--verbose')) for (const s of set.skipped) console.log(`  skipped ${s}`);
  return { ...info, total: json.info.total, aliases: Object.keys(aliases).length, bytes: Buffer.byteLength(text) + 1 };
}

async function checkSources() {
  const page = async (url: string) => (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } })).text();
  const aws = /https:\/\/d1\.awsstatic\.com\/[^"']*Icon-package_\d+[^"']*\.zip/.exec(await page(AWS.page))?.[0];
  console.log(aws === AWS.zip.url ? `AWS: up to date (${AWS.version})` : `AWS: the page links ${aws ?? 'no package'} (pinned ${AWS.zip.url})`);
  const az = /https:\/\/arch-center\.azureedge\.net\/icons\/Azure_Public_Service_Icons_V\d+\.zip/.exec(await page(AZURE.page))?.[0];
  console.log(az === AZURE.zip.url ? `Azure: up to date (${AZURE.version})` : `Azure: the page links ${az ?? 'no zip'} (pinned ${AZURE.zip.url})`);
  for (const z of [GCP.core, GCP.categories]) {
    const buf = Buffer.from(await (await fetch(z.url)).arrayBuffer());
    const sha = createHash('sha256').update(buf).digest('hex');
    console.log(sha === z.sha256 ? `Google Cloud: ${z.url.split('/').pop()} unchanged` : `Google Cloud: ${z.url} changed (sha256 ${sha})`);
  }
  // The pin is a commit of the whole repository, usually newer than the last change to icons/: compare the last
  // change to icons/ as of the pin with the last change on master.
  const lastIconsChange = async (ref?: string) => {
    const res = await fetch(`https://api.github.com/repos/kubernetes/community/commits?path=icons&per_page=1${ref ? `&sha=${ref}` : ''}`);
    return res.ok ? ((await res.json()) as Array<{ sha: string }>)[0]?.sha : undefined;
  };
  const [latest, pinned] = await Promise.all([lastIconsChange(), lastIconsChange(K8S.commit)]);
  console.log(
    !latest || !pinned
      ? 'Kubernetes: could not ask GitHub'
      : latest === pinned
        ? `Kubernetes: up to date (icons/ last changed in ${latest.slice(0, 7)}, pinned ${K8S.version})`
        : `Kubernetes: icons/ changed in ${latest} after the pinned ${K8S.commit}`,
  );
}

async function main() {
  if (args.has('--check')) return checkSources();
  mkdirSync(OUT, { recursive: true });
  const manifest = [
    write(await buildAws(), {
      prefix: 'aws',
      ...AWS,
      description: 'Official AWS Architecture Icons: service tiles (aws:lambda, aws:s3, aws:api-gateway), resources (aws:s3-bucket, aws:vpc-nat-gateway) and group icons for boundaries (aws:group-vpc, aws:group-region)',
      samples: ['lambda', 's3', 'dynamodb', 'api-gateway'],
    }),
    write(await buildAzure(), {
      prefix: 'azure',
      ...AZURE,
      description: 'Official Azure architecture icons: azure:functions, azure:app-service, azure:cosmos-db, azure:aks, azure:virtual-network',
      samples: ['functions', 'app-service', 'cosmos-db', 'aks'],
    }),
    write(await buildGcp(), {
      prefix: 'gcp',
      ...GCP,
      description: "Official Google Cloud icons: core products (gcp:cloud-run, gcp:bigquery, gcp:gke) and category icons that Google's other products use (gcp:pub-sub → Data Analytics)",
      samples: ['cloud-run', 'bigquery', 'gke', 'cloud-storage'],
    }),
    write(await buildK8s(), {
      prefix: 'k8s',
      ...K8S,
      description: 'Kubernetes community icons for resources and components: k8s:pod, k8s:deploy, k8s:svc, k8s:ing, k8s:node',
      samples: ['pod', 'deploy', 'svc', 'ing'],
    }),
  ].map(({ prefix, name, version, released, release, page, author, license, description, samples, total, aliases, bytes }) => ({
    prefix,
    name,
    version,
    released,
    release,
    source: page,
    author: author.name,
    license: license.title,
    licenseUrl: license.url,
    ...('spdx' in license ? { spdx: license.spdx } : {}),
    description,
    samples,
    total,
    aliases,
    bytes,
    file: `sets/${prefix}.json`,
    meta: `sets/${prefix}.meta.json`,
  }));
  writeFileSync(
    join(ROOT, 'index.js'),
    `// Generated by scripts/build.mts: the official sets in sets/*.json (Iconify JSON) and sets/*.meta.json.\n` +
      `export const OFFICIAL_ICON_SETS = ${JSON.stringify(manifest, null, 2)};\n\n` +
      `export const OFFICIAL_PREFIXES = OFFICIAL_ICON_SETS.map((s) => s.prefix);\n`,
  );
  const total = manifest.reduce((n, s) => n + s.bytes, 0);
  console.log(`total ${(total / 1024 / 1024).toFixed(2)} MB in sets/*.json`);
}

await main();
