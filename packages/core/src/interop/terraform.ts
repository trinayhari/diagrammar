/**
 * Terraform import: `.tf` files → Diagrammar source. Resources become nodes (ids are their Terraform
 * addresses, e.g. `aws_instance.web`), references become edges, and VPCs / subnets / resource groups /
 * modules / providers become groups when that can be told from the code.
 */
import type { Direction } from '../types.js';
import { SourceBuilder, own, safely, type ImportResult, type SourceFile } from './common.js';
import { HclError, attr, bodyRefs, parseHcl, type HclAttr, type HclItem } from './hcl.js';
import { GENERIC_ICONS, groupIconForTerraformType, groupKindAttrs, iconForTerraformType } from './icons.js';

export interface TerraformImportOptions {
  title?: string;
  direction?: Direction;
  /** Keep glue resources (associations, attachments, policies, subnet groups, …) as nodes. Default false. */
  keepGlue?: boolean;
}

interface Res {
  addr: string;
  type: string;
  name: string;
  module: string | null;
  body: HclItem[];
  refs: { path: string; ref: string }[];
  dependsOn: string[];
  file: string;
}
interface ModCall {
  name: string;
  addr: string;
  source: string;
  parentModule: string | null;
  refs: { path: string; ref: string }[];
  dependsOn: string[];
  local: boolean;
  file: string;
  dir?: string;
  /** References made by each input (`vpc_id = aws_vpc.main.id`), so `var.vpc_id` inside the module resolves. */
  inputs: Map<string, string[]>;
}

const VPC_TYPES = new Set(['aws_vpc', 'google_compute_network', 'azurerm_virtual_network']);
const SUBNET_TYPES = new Set(['aws_subnet', 'google_compute_subnetwork', 'azurerm_subnet']);
const RG_TYPES = new Set(['azurerm_resource_group']);
const SUBNET_GROUP = /_subnet_group$/;
const GLUE =
  /(_association|_attachment|_event_source_mapping|_route_propagation)$|^aws_network_acl_rule$|^aws_security_group_rule$|^aws_vpc_security_group_(ingress|egress)_rule$|_subnet_group$|^aws_route$|^aws_iam_role_policy$|^aws_iam_policy_document$|^aws_lambda_permission$|^aws_s3_bucket_(versioning|acl|policy|public_access_block|server_side_encryption_configuration|ownership_controls|lifecycle_configuration|cors_configuration|website_configuration|logging|notification)$|^(random|time|tls|null|local)_|^terraform_data$/;

/** Supporting resources drawn as small boxes rather than big service icons. */
const SECONDARY = /(^|_)iam_|_role$|_policy$|_listener(_rule)?$|_target_group$|_task_definition$|_launch_(template|configuration)$|^aws_eip$|_log_group$|_record$|_key$|_alias$|_parameter$|_secret_version$|_route_table$|_ecr_repository$/;

const PROVIDER_NAMES: Record<string, string> = {
  aws: 'AWS',
  google: 'Google Cloud',
  azurerm: 'Azure',
  azuread: 'Azure AD',
  kubernetes: 'Kubernetes',
  helm: 'Helm',
  digitalocean: 'DigitalOcean',
  cloudflare: 'Cloudflare',
  alicloud: 'Alibaba Cloud',
  oci: 'Oracle Cloud',
  ibm: 'IBM Cloud',
  openstack: 'OpenStack',
  docker: 'Docker',
};

const TYPE_NAMES: Record<string, string> = {
  aws_instance: 'EC2 instance',
  aws_db_instance: 'RDS instance',
  aws_rds_cluster: 'Aurora cluster',
  aws_s3_bucket: 'S3 bucket',
  aws_lambda_function: 'Lambda function',
  aws_security_group: 'security group',
  aws_iam_role: 'IAM role',
  aws_iam_policy: 'IAM policy',
  aws_lb: 'load balancer',
  aws_alb: 'load balancer',
  aws_elb: 'classic load balancer',
  aws_lb_target_group: 'target group',
  aws_lb_listener: 'listener',
  aws_internet_gateway: 'internet gateway',
  aws_nat_gateway: 'NAT gateway',
  aws_eip: 'elastic IP',
  aws_route_table: 'route table',
  aws_dynamodb_table: 'DynamoDB table',
  aws_sqs_queue: 'SQS queue',
  aws_sns_topic: 'SNS topic',
  aws_cloudfront_distribution: 'CloudFront',
  aws_api_gateway_rest_api: 'API Gateway',
  aws_apigatewayv2_api: 'API Gateway',
  aws_ecs_cluster: 'ECS cluster',
  aws_ecs_service: 'ECS service',
  aws_ecs_task_definition: 'task definition',
  aws_eks_cluster: 'EKS cluster',
  aws_eks_node_group: 'EKS node group',
  aws_elasticache_cluster: 'ElastiCache',
  aws_elasticache_replication_group: 'ElastiCache',
  aws_route53_zone: 'Route 53 zone',
  aws_route53_record: 'DNS record',
  aws_kms_key: 'KMS key',
  aws_secretsmanager_secret: 'secret',
  aws_cloudwatch_log_group: 'log group',
  aws_autoscaling_group: 'auto scaling group',
  aws_launch_template: 'launch template',
  aws_ecr_repository: 'ECR repository',
  aws_kinesis_stream: 'Kinesis stream',
  aws_sfn_state_machine: 'Step Functions',
  aws_cognito_user_pool: 'Cognito user pool',
  google_compute_instance: 'Compute Engine VM',
  google_container_cluster: 'GKE cluster',
  google_sql_database_instance: 'Cloud SQL',
  google_storage_bucket: 'Cloud Storage bucket',
  google_cloud_run_service: 'Cloud Run',
  google_cloud_run_v2_service: 'Cloud Run',
  google_cloudfunctions_function: 'Cloud Function',
  google_cloudfunctions2_function: 'Cloud Function',
  google_pubsub_topic: 'Pub/Sub topic',
  google_pubsub_subscription: 'Pub/Sub subscription',
  google_bigquery_dataset: 'BigQuery dataset',
  azurerm_linux_virtual_machine: 'Linux VM',
  azurerm_windows_virtual_machine: 'Windows VM',
  azurerm_kubernetes_cluster: 'AKS cluster',
  azurerm_storage_account: 'storage account',
  azurerm_mssql_database: 'SQL database',
  azurerm_postgresql_flexible_server: 'PostgreSQL server',
  azurerm_app_service: 'App Service',
  azurerm_linux_web_app: 'web app',
  azurerm_function_app: 'Function App',
  azurerm_linux_function_app: 'Function App',
  azurerm_network_security_group: 'NSG',
  azurerm_public_ip: 'public IP',
  azurerm_network_interface: 'NIC',
  azurerm_key_vault: 'Key Vault',
};

const ACRONYMS = new Set(['dhcp', 'acl', 'vpn', 'eip', 'cidr', 'ipv4', 'ipv6', 'az', 'sg', 'ami', 'ssh', 'oidc', 'saml', 'sso', 'ec2', 's3', 'rds', 'iam', 'vpc', 'lb', 'alb', 'nlb', 'sqs', 'sns', 'ecs', 'eks', 'ecr', 'kms', 'acm', 'waf', 'api', 'dns', 'nat', 'db', 'ebs', 'efs', 'cdn', 'gke', 'aks', 'vm', 'ip', 'sql', 'ssm', 'url', 'http', 'https', 'tls', 'ssl', 'nsg', 'nic']);

/** "aws_db_instance" → "DB instance". */
export function prettyTerraformType(type: string): string {
  const known = own(TYPE_NAMES, type);
  if (known) return known;
  const rest = type.replace(/^[a-z0-9]+_/, '');
  const words = rest.split('_').map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w));
  const s = words.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function providerOf(type: string) {
  return type.split('_')[0];
}

function dirname(p: string) {
  const s = p.replace(/\\/g, '/');
  const i = s.lastIndexOf('/');
  return i < 0 ? '.' : s.slice(0, i) || '/';
}

function joinPath(dir: string, rel: string) {
  const parts = (dir === '.' ? [] : dir.split('/')).concat(rel.split('/'));
  const out: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') {
      if (!out.length && part === '' && dir.startsWith('/')) out.push('');
      continue;
    }
    if (part === '..' && out.length && out[out.length - 1] !== '..' && out[out.length - 1] !== '') out.pop();
    else out.push(part);
  }
  return out.join('/') || '.';
}

/** Region per provider, from `provider "aws" { region = ... }` (following `var.x` to its default). */
function providerRegions(files: HclItem[][]): Map<string, string> {
  const vars = new Map<string, string>();
  for (const items of files)
    for (const it of items) {
      if (it.kind === 'block' && it.type === 'variable' && it.labels[0]) {
        const d = attr(it.body, 'default')?.literal;
        if (d) vars.set(it.labels[0], d);
      }
    }
  const out = new Map<string, string>();
  for (const items of files)
    for (const it of items) {
      if (it.kind !== 'block' || it.type !== 'provider' || !it.labels[0] || out.has(it.labels[0])) continue;
      if (attr(it.body, 'alias')) continue;
      const a = attr(it.body, 'region') ?? attr(it.body, 'location');
      if (!a) continue;
      const v = a.literal ?? (/^var\.([A-Za-z0-9_-]+)$/.exec(a.raw) ? vars.get(a.raw.slice(4)) : undefined);
      if (v) out.set(it.labels[0], v);
    }
  return out;
}

/**
 * A module source short enough for a label: "terraform-google-modules/project-factory/google//modules/project_services"
 * → "project-factory › project_services", "git::https://github.com/org/repo.git//vpc?ref=v1" → "repo › vpc".
 */
function shortModuleSource(source: string): string {
  if (!source) return 'module';
  if (/^\.{1,2}\//.test(source)) return source;
  const forced = /^[a-z0-9]+::/i.test(source) || /^[a-z]+:\/\//i.test(source.replace(/^[a-z0-9]+::/i, ''));
  const s = source.replace(/^[a-z0-9]+::/i, '').replace(/^[a-z]+:\/\//i, '').replace(/\?.*$/, '');
  const [main, ...rest] = s.split('//');
  const segs = main.replace(/\.git$/, '').split('/').filter(Boolean);
  // registry "namespace/name/provider", or "host/namespace/name/provider": the name is the part before the provider
  const registry = !forced && ((segs.length === 3 && !segs[0].includes('.')) || (segs.length === 4 && segs[0].includes('.')));
  const name = (registry ? segs[segs.length - 2] : segs[segs.length - 1]) ?? main;
  const leaf = rest.join('/').split('/').filter(Boolean).pop();
  return leaf ? `${name} › ${leaf}` : name;
}

/** The conventional names that carry no meaning (`resource "aws_vpc" "this"`). */
function generic(name: string) {
  return /^(this|main|default|primary|self|it|resource|example)$/i.test(name);
}

/**
 * How many instances `count` / `for_each` make, as a short suffix: " ×3" for a literal, " (optional)" for the
 * `cond ? 1 : 0` toggle every reusable module uses, " ×N" for other expressions and " (each)" for for_each.
 */
function multiplicity(body: HclItem[]): string {
  const count = attr(body, 'count');
  if (count) {
    if (count.literal) return count.literal === '1' ? '' : ` ×${count.literal}`;
    if (/\?\s*1\s*:\s*0\s*$|\?\s*0\s*:\s*1\s*$/.test(count.raw)) return ' (optional)';
    return ' ×N';
  }
  return attr(body, 'for_each') ? ' (each)' : '';
}

function literalOf(body: HclItem[], name: string): string | undefined {
  return attr(body, name)?.literal;
}

function tagName(body: HclItem[]): string | undefined {
  const tags = attr(body, 'tags');
  const m = tags && /\bName\s*=\s*"([^"$]*)"/.exec(tags.raw);
  return m?.[1];
}

/** Import Terraform configuration files (`.tf`) as Diagrammar source. */
export function importTerraform(files: SourceFile[] | string, opts: TerraformImportOptions = {}): ImportResult {
  return safely('Terraform', () => importTerraformUnsafe(files, opts));
}

function importTerraformUnsafe(files: SourceFile[] | string, opts: TerraformImportOptions): ImportResult {
  const list: SourceFile[] = typeof files === 'string' ? [{ path: 'main.tf', content: files }] : files;
  const warnings: string[] = [];
  const parsed: { file: SourceFile; items: HclItem[] }[] = [];
  for (const f of list) {
    if (f.path.endsWith('.tf.json')) {
      warnings.push(`${f.path}: JSON-syntax Terraform isn't supported; skipped it.`);
      continue;
    }
    if (!/\.tf$/.test(f.path) && list.length > 1) continue;
    try {
      parsed.push({ file: f, items: parseHcl(f.content) });
    } catch (e) {
      const line = e instanceof HclError ? ` (line ${e.line})` : '';
      warnings.push(`${f.path}${line}: ${(e as Error).message}; skipped the file.`);
    }
  }

  // Module calls, and which directory each local module lives in.
  const calls: ModCall[] = [];
  const dirModule = new Map<string, string | null>(); // dir → module address
  const rootDirs = new Set(parsed.map((p) => dirname(p.file.path)));
  const fileDirs = [...rootDirs];
  const collectCalls = (items: HclItem[], file: string, parentModule: string | null) => {
    for (const it of items) {
      if (it.kind !== 'block' || it.type !== 'module' || !it.labels[0]) continue;
      const source = literalOf(it.body, 'source') ?? '';
      const local = /^\.{1,2}\//.test(source);
      const addr = (parentModule ? parentModule + '.' : '') + `module.${it.labels[0]}`;
      const call: ModCall = {
        name: it.labels[0],
        addr,
        source,
        parentModule,
        refs: bodyRefs(it.body.filter((x) => !(x.kind === 'attr' && (x.name === 'source' || x.name === 'version' || x.name === 'depends_on')))),
        dependsOn: attr(it.body, 'depends_on')?.refs ?? [],
        local,
        file,
        inputs: new Map(it.body.filter((x): x is HclAttr => x.kind === 'attr').map((x) => [x.name, x.refs])),
      };
      if (local) call.dir = joinPath(dirname(file), source.replace(/\/+$/, ''));
      calls.push(call);
    }
  };
  // Root files first (dirs not targeted by any local module source), then nested modules.
  for (const p of parsed) collectCalls(p.items, p.file.path, null);
  const targeted = new Set(calls.filter((c) => c.dir).map((c) => c.dir!));
  for (const d of fileDirs) if (!targeted.has(d)) dirModule.set(d, null);
  // Resolve module dirs (one level of nesting is resolved through repeated passes).
  for (let pass = 0; pass < 4; pass++) {
    for (const c of calls) {
      if (!c.dir || dirModule.has(c.dir) || !fileDirs.includes(c.dir)) continue;
      const parentKnown = dirModule.has(dirname(c.file));
      if (!parentKnown) continue;
      const parentModule = dirModule.get(dirname(c.file)) ?? null;
      c.parentModule = parentModule;
      c.addr = (parentModule ? parentModule + '.' : '') + `module.${c.name}`;
      dirModule.set(c.dir, c.addr);
      if (calls.filter((x) => x.dir === c.dir).length > 1) warnings.push(`Module source ${c.source} is used by several module blocks; drew its resources once, under ${c.addr}.`);
    }
  }
  // Re-key calls by their final address (a call inside a module file gets that module's prefix).
  const callsByAddr = new Map<string, ModCall>();
  for (const c of calls) {
    const fileModule = dirModule.get(dirname(c.file));
    if (fileModule === undefined) continue;
    c.parentModule = fileModule;
    c.addr = (fileModule ? fileModule + '.' : '') + `module.${c.name}`;
    callsByAddr.set(c.addr, c);
  }

  // Resources
  const resources: Res[] = [];
  for (const p of parsed) {
    const module = dirModule.get(dirname(p.file.path));
    if (module === undefined) continue;
    for (const it of p.items) {
      if (it.kind !== 'block') continue;
      if (it.type !== 'resource' || it.labels.length < 2) continue;
      const [type, name] = it.labels;
      const refs = bodyRefs(it.body.filter((x) => !(x.kind === 'attr' && x.name === 'depends_on')));
      resources.push({
        addr: (module ? module + '.' : '') + `${type}.${name}`,
        type,
        name,
        module,
        body: it.body,
        refs,
        dependsOn: attr(it.body, 'depends_on')?.refs ?? [],
        file: p.file.path,
      });
    }
  }
  if (!resources.length && !callsByAddr.size) {
    warnings.push('No resource or module blocks found.');
    return { source: new SourceBuilder().toString(), warnings };
  }

  const byAddr = new Map(resources.map((r) => [r.addr, r]));
  // Module outputs, so `module.network.vpc_id` resolves to the resource behind it.
  const outputs = new Map<string, Map<string, string[]>>();
  for (const p of parsed) {
    const module = dirModule.get(dirname(p.file.path));
    if (!module) continue;
    for (const it of p.items) {
      if (it.kind !== 'block' || it.type !== 'output' || !it.labels[0]) continue;
      if (!outputs.has(module)) outputs.set(module, new Map());
      outputs.get(module)!.set(it.labels[0], attr(it.body, 'value')?.refs ?? []);
    }
  }
  // Locals per module ('' for the root): terraform-aws-modules and most real code route ids through them
  // (`vpc_id = local.vpc_id`, `local.vpc_id = try(aws_vpc.this[0].id, "")`).
  const locals = new Map<string, Map<string, string[]>>();
  for (const p of parsed) {
    const module = dirModule.get(dirname(p.file.path));
    if (module === undefined) continue;
    for (const it of p.items) {
      if (it.kind !== 'block' || it.type !== 'locals') continue;
      if (!locals.has(module ?? '')) locals.set(module ?? '', new Map());
      for (const a of it.body) if (a.kind === 'attr') locals.get(module ?? '')!.set(a.name, a.refs);
    }
  }
  /** Resolve a reference made inside `module` to a resource or module call address. */
  const resolve = (ref: string, module: string | null, depth = 0): string | undefined => {
    const prefix = module ? module + '.' : '';
    if (depth > 8) return undefined;
    if (ref.startsWith('local.') || ref.startsWith('var.')) {
      const name = ref.slice(ref.indexOf('.') + 1);
      // a local's references; an input variable's are the module call's argument, made in the parent module
      const via = ref.startsWith('local.') ? { refs: locals.get(module ?? '')?.get(name), module } : { refs: module ? callsByAddr.get(module)?.inputs.get(name) : undefined, module: module ? callsByAddr.get(module)?.parentModule ?? null : null };
      // `try(aws_vpc_ipv4_cidr_block_association.this[0].vpc_id, aws_vpc.this[0].id)`: prefer a real resource
      // over a glue one that only passes the value through
      const hits = (via.refs ?? []).map((r) => resolve(r, via.module, depth + 1)).filter((h): h is string => !!h);
      return hits.find((h) => !GLUE.test(byAddr.get(h)?.type ?? '')) ?? hits[0];
    }
    if (ref.startsWith('module.')) {
      const [, name, out] = ref.split('.');
      const call = `${prefix}module.${name}`;
      const outRefs = out ? outputs.get(call)?.get(out) : undefined;
      if (outRefs && depth < 8) for (const r of outRefs) {
        const hit = resolve(r, call, depth + 1);
        if (hit) return hit;
      }
      return callsByAddr.has(call) ? call : undefined;
    }
    const scoped = prefix + ref;
    return byAddr.has(scoped) ? scoped : undefined;
  };

  const isGlue = (r: Res) => !opts.keepGlue && GLUE.test(r.type);
  const isContainerType = (t: string) => VPC_TYPES.has(t) || SUBNET_TYPES.has(t) || RG_TYPES.has(t);

  // Placement: the container (subnet, VPC, resource group) each resource or module lives in.
  const placementCache = new Map<string, string | null>();
  const placement = (addr: string, guard = new Set<string>()): string | null => {
    if (placementCache.has(addr)) return placementCache.get(addr)!;
    if (guard.has(addr)) return null;
    guard.add(addr);
    const r = byAddr.get(addr);
    const c = callsByAddr.get(addr);
    const refs = r ? r.refs : c ? c.refs : [];
    const module = r ? r.module : c ? c.parentModule : null;
    const targets = refs.map((x) => ({ path: x.path, addr: resolve(x.ref, module) })).filter((x): x is { path: string; addr: string } => !!x.addr && x.addr !== addr);
    const typeOf = (a: string) => byAddr.get(a)?.type ?? '';
    let result: string | null = null;
    const selfType = r?.type ?? '';
    if (SUBNET_TYPES.has(selfType)) {
      result = targets.find((t) => VPC_TYPES.has(typeOf(t.addr)))?.addr ?? targets.find((t) => RG_TYPES.has(typeOf(t.addr)))?.addr ?? null;
    } else if (VPC_TYPES.has(selfType)) {
      result = targets.find((t) => RG_TYPES.has(typeOf(t.addr)))?.addr ?? null;
    } else if (!RG_TYPES.has(selfType)) {
      const subnets = [...new Set(targets.filter((t) => SUBNET_TYPES.has(typeOf(t.addr))).map((t) => t.addr))];
      if (subnets.length === 1) result = subnets[0];
      else if (subnets.length > 1) {
        const vpcs = new Set(subnets.map((s) => placement(s, guard)));
        result = vpcs.size === 1 ? [...vpcs][0] : null;
      }
      if (!result) {
        const groups = targets.filter((t) => SUBNET_GROUP.test(typeOf(t.addr)));
        for (const g of groups) {
          result = placement(g.addr, guard);
          if (result) break;
        }
      }
      if (!result) result = targets.find((t) => VPC_TYPES.has(typeOf(t.addr)))?.addr ?? null;
      if (!result) result = targets.find((t) => RG_TYPES.has(typeOf(t.addr)))?.addr ?? null;
    }
    placementCache.set(addr, result);
    return result;
  };

  // -- Build
  const b = new SourceBuilder();
  b.title = opts.title ?? 'Terraform infrastructure';
  b.direction = opts.direction ?? 'right';
  const providers = [...new Set(resources.map((r) => providerOf(r.type)))];
  const multiProvider = providers.length > 1;
  // Cloud providers get a boundary group ("AWS us-east-1"), as architecture diagrams usually draw them.
  const CLOUDS = new Set(['aws', 'google', 'azurerm']);
  const wrap = (prov: string) => multiProvider || CLOUDS.has(prov);
  const regions = providerRegions(parsed.map((p) => p.items));
  for (const r of resources) b.reserve(r.addr);
  const providerGroup = (prov: string) => {
    const id = `provider.${prov}`;
    // AWS's boundary is drawn as the AWS Cloud group (its logo in the corner).
    if (!b.groups.has(id)) b.group(id, [own(PROVIDER_NAMES, prov) ?? prov, regions.get(prov)].filter(Boolean).join(' '), prov === 'aws' ? { kind: 'aws-cloud' } : {}, null);
    return id;
  };
  const soleProvider = providers.length === 1 && wrap(providers[0]) ? providers[0] : null;
  const moduleGroups = new Set<string>();
  const moduleGroupId = (m: string) => m; // "module.vpc"
  // Module calls: local ones become groups, remote ones nodes.
  for (const c of callsByAddr.values()) {
    if (c.local && [...dirModule.values()].includes(c.addr)) moduleGroups.add(c.addr);
  }

  const containerOf = (addr: string): string | null => {
    const r = byAddr.get(addr);
    const c = callsByAddr.get(addr);
    const p = placement(addr);
    if (p) return p;
    const module = r ? r.module : c ? c.parentModule : null;
    if (module && moduleGroups.has(module)) return moduleGroupId(module);
    if (r && wrap(providerOf(r.type))) return providerGroup(providerOf(r.type));
    if (!r && soleProvider) return providerGroup(soleProvider);
    return null;
  };
  // Group for a module: its placement (e.g. a VPC passed in), else its parent module group.
  const moduleParent = (m: string): string | null => {
    const c = callsByAddr.get(m)!;
    const p = placement(m);
    if (p) return p;
    if (c.parentModule && moduleGroups.has(c.parentModule)) return c.parentModule;
    return soleProvider ? providerGroup(soleProvider) : null;
  };

  // Declare groups: containers first (in dependency order), then module groups.
  const declared = new Set<string>();
  const declareGroup = (addr: string, guard = 0) => {
    if (declared.has(addr) || b.groups.has(addr) || guard > 20) return;
    declared.add(addr);
    if (moduleGroups.has(addr)) {
      const parent = moduleParent(addr);
      if (parent) declareGroup(parent, guard + 1);
      const c = callsByAddr.get(addr)!;
      b.group(addr, `module.${c.name}`, { color: 'purple' }, parent);
      return;
    }
    const r = byAddr.get(addr)!;
    const parent = containerOf(addr);
    if (parent) declareGroup(parent, guard + 1);
    const cidr = literalOf(r.body, 'cidr_block') ?? literalOf(r.body, 'ip_cidr_range');
    const kind = VPC_TYPES.has(r.type) ? (r.type === 'azurerm_virtual_network' ? 'VNet' : 'VPC') : SUBNET_TYPES.has(r.type) ? 'Subnet' : 'Resource group';
    const display = tagName(r.body) ?? literalOf(r.body, 'name') ?? r.name;
    const mult = multiplicity(r.body);
    // VPCs, subnets and resource groups with a kind are drawn in the vendor's style: AWS's purple VPC, green
    // public and teal private subnets, Azure's dashed resource group. The kind's title shows a CIDR in mono.
    const icon = groupIconForTerraformType(r.type, /public/i.test(r.name + display) || String(literalOf(r.body, 'map_public_ip_on_launch')) === 'true');
    const kinded = groupKindAttrs(icon);
    const label = `${kind} ${generic(display) ? '' : display}${mult}${cidr ? (kinded.kind ? ` ${cidr}` : ` (${cidr})`) : ''}`.replace(/  +/g, ' ').trim();
    const color = VPC_TYPES.has(r.type) ? 'orange' : SUBNET_TYPES.has(r.type) ? (/public/i.test(r.name + display) ? 'green' : /private/i.test(r.name + display) ? 'blue' : 'teal') : 'slate';
    b.group(addr, label, kinded.kind ? kinded : icon ? { color, icon } : { color }, parent && b.groups.has(parent) ? parent : parent ? (declareGroup(parent), parent) : null);
  };
  for (const r of resources) if (isContainerType(r.type)) declareGroup(r.addr);
  for (const m of moduleGroups) declareGroup(m);

  // Nodes
  for (const r of resources) {
    if (isContainerType(r.type) || isGlue(r)) continue;
    const display = tagName(r.body) ?? r.name;
    const mult = multiplicity(r.body);
    const type = prettyTerraformType(r.type);
    // `this` / `main` / `default` say nothing: "aws_lb.this" reads better as just its type
    // The resource type goes in the sublabel, drawn smaller and muted under the name.
    const label = generic(display) ? `${type.charAt(0).toUpperCase() + type.slice(1)}${mult}` : `${display}${mult}`;
    const icon = iconForTerraformType(r.type);
    const attrs: Record<string, string> = {};
    if (icon) attrs.icon = icon;
    if (!generic(display)) attrs.sublabel = type;
    if (icon && GENERIC_ICONS.has(icon)) attrs.shape = 'rounded';
    if (/security_group|firewall|network_security_group/.test(r.type)) {
      attrs.shape = 'rounded';
      attrs.color = 'red';
    } else if (SECONDARY.test(r.type)) {
      // supporting resources: a small box with the logo beside the label, so the main services stand out
      attrs.shape = 'rounded';
      attrs.color = 'slate';
    }
    const parent = containerOf(r.addr);
    if (parent && !b.groups.has(parent)) declareGroup(parent);
    b.node(r.addr, label, attrs, parent);
  }
  for (const c of callsByAddr.values()) {
    if (moduleGroups.has(c.addr)) continue;
    const parent = containerOf(c.addr);
    if (parent && !b.groups.has(parent)) declareGroup(parent);
    b.node(c.addr, `module.${c.name}`, { icon: 'logos:terraform-icon', sublabel: shortModuleSource(c.source), shape: 'rounded', color: 'purple' }, parent);
  }

  // Edges
  const inDiagram = (a: string) => b.nodes.has(a) || b.groups.has(a);
  const glueEdges: [string, string, '->' | '..'][] = [];
  const addEdges = (from: string, refs: { path: string; ref: string }[], module: string | null, dependsOn: string[]) => {
    const ancestors = new Set(b.ancestors(from));
    const seen = new Set<string>();
    for (const { ref } of refs) {
      const to = resolve(ref, module);
      if (!to || !inDiagram(to)) continue;
      if (to === from || ancestors.has(to) || seen.has(to)) continue;
      if (b.groups.has(to) && b.ancestors(to).includes(from)) continue;
      seen.add(to);
      b.edge(from, to, { dedupe: true });
    }
    for (const d of dependsOn) {
      const to = resolve(d, module);
      if (!to || !inDiagram(to) || to === from || ancestors.has(to) || seen.has(to)) continue;
      seen.add(to);
      b.edge(from, to, { op: '..>', label: 'depends on', dedupe: true });
    }
  };
  for (const r of resources) {
    if (isContainerType(r.type)) {
      // containers only get edges to things outside their own nesting (e.g. VPC peering)
      continue;
    }
    if (isGlue(r)) {
      const targets = [...new Set(r.refs.map((x) => resolve(x.ref, r.module)).filter((a): a is string => !!a && inDiagram(a) && !b.groups.has(a)))];
      if (targets.length >= 2) glueEdges.push([targets[0], targets[1], /_event_source_mapping$/.test(r.type) ? '->' : '..']);
      continue;
    }
    addEdges(r.addr, r.refs, r.module, r.dependsOn);
  }
  for (const c of callsByAddr.values()) if (inDiagram(c.addr)) addEdges(c.addr, c.refs, c.parentModule, c.dependsOn);
  for (const [a, c, op] of glueEdges) if (!b.hasEdge(a, c)) b.edge(a, c, { op, dedupe: true });

  // Keep empty VPCs/subnets and module groups (they're real things); drop empty provider groups.
  b.pruneEmptyGroups(new Set([...moduleGroups, ...resources.filter((r) => isContainerType(r.type)).map((r) => r.addr)]));
  const glue = resources.filter(isGlue).length;
  if (glue) warnings.push(`Left out ${glue} glue resource${glue > 1 ? 's' : ''} (associations, attachments, rules, subnet groups, …); pass { keepGlue: true } to draw them.`);
  const unexpanded = [...callsByAddr.values()].filter((c) => !moduleGroups.has(c.addr));
  const remote = unexpanded.filter((c) => !c.local);
  const missingLocal = unexpanded.filter((c) => c.local);
  const callList = (ms: ModCall[]) => ms.map((m) => `${m.addr} = ${m.source || '?'}`).join(', ');
  if (remote.length)
    warnings.push(
      `Drew ${remote.length > 1 ? `${remote.length} registry/remote modules as single nodes` : 'a registry/remote module as a single node'} (${callList(remote)}): ${remote.length > 1 ? 'their' : 'its'} resources aren't in these files. Relabel ${remote.length > 1 ? 'them' : 'it'} for the reader, e.g. by what ${remote.length > 1 ? 'they create' : 'it creates'}.`,
    );
  if (missingLocal.length)
    warnings.push(
      `Drew ${missingLocal.length > 1 ? `${missingLocal.length} local modules as single nodes` : 'a local module as a single node'} (${callList(missingLocal)}): ${missingLocal.length > 1 ? 'their folders weren\'t' : 'its folder wasn\'t'} in the input. Import the folder that holds both the root and the module's .tf files to expand ${missingLocal.length > 1 ? 'them' : 'it'}.`,
    );
  const provNote = providers.map((p) => own(PROVIDER_NAMES, p) ?? p).join(', ');
  b.comments.push(`Imported from Terraform (${parsed.length} file${parsed.length === 1 ? '' : 's'}, ${resources.length} resources; providers: ${provNote}). Ids are Terraform addresses.`);
  return { source: b.toString(), warnings };
}
