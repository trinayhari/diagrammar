// Group kinds: boundaries drawn in a vendor's own style (AWS Cloud, Region, VPC, subnets; a Kubernetes cluster and
// its namespaces; an Azure resource group). `group vpc "VPC 10.0.0.0/16" [kind: vpc] {`. A kind sets the line,
// fill, corner, header icon and title color; `icon`, `color`, `fill` and `stroke` still override it.

export const GROUP_KINDS = [
  'aws-cloud',
  'region',
  'az',
  'vpc',
  'public-subnet',
  'private-subnet',
  'security-group',
  'k8s-cluster',
  'namespace',
  'azure-rg',
  'gcp-project',
  'system-boundary',
  'container-boundary',
  'enterprise-boundary',
] as const;

export type GroupKind = (typeof GROUP_KINDS)[number];

/** What a kind means, for docs and the editor's completion. */
export const GROUP_KIND_INFO: Record<GroupKind, string> = {
  'aws-cloud': 'AWS Cloud: solid Squid Ink line, AWS logo in the corner',
  region: 'AWS Region: dashed teal line, Region icon',
  az: 'Availability Zone: dashed teal line, no icon',
  vpc: 'VPC: solid purple line, VPC icon, a CIDR in the title drawn in mono',
  'public-subnet': 'Public subnet: green line and fill, Public subnet icon',
  'private-subnet': 'Private subnet: teal line and fill, Private subnet icon',
  'security-group': 'Security group: solid red line, red title',
  'k8s-cluster': 'Kubernetes cluster: blue rounded panel, Kubernetes logo',
  namespace: 'Kubernetes namespace: dashed blue rounded box, "ns" chip',
  'azure-rg': 'Azure resource group: dashed grey box, blue cube tile',
  'gcp-project': 'Google Cloud project: grey panel',
  'system-boundary': 'C4 software system boundary: dashed grey line, bold title (the containers of one system)',
  'container-boundary': 'C4 container boundary: dashed grey line, bold title (the components of one container)',
  'enterprise-boundary': 'C4 enterprise boundary: heavier dashed line (the systems one organization owns)',
};

export type KindHeader =
  /** The official group icon, 24 px, flush in the top-left corner; the title at x 32. */
  | { type: 'flush'; icon: string }
  /** No icon; the title at x 12. */
  | { type: 'none' }
  /** An icon inset from the corner (the Kubernetes logo). */
  | { type: 'inset'; icon: string; size: number; x: number; y: number }
  /** A small mono chip before the title ("ns"). */
  | { type: 'chip'; text: string }
  /** A coloured tile with a white cube (Azure resource groups). */
  | { type: 'cube'; color: string };

export interface KindStyle {
  /** Line color, light and dark. */
  stroke: [string, string];
  strokeWidth: number;
  dash?: string;
  /** Fill, light and dark; none when left out. */
  fill?: [string, string];
  radius: number;
  header: KindHeader;
  title: [string, string];
  titleWeight: number;
}

export const KIND_STYLES: Record<GroupKind, KindStyle> = {
  'aws-cloud': {
    stroke: ['#232f3e', '#8f96a3'],
    strokeWidth: 1,
    radius: 0,
    header: { type: 'flush', icon: 'aws:group-cloud-logo' },
    title: ['#232f3e', '#c9ced6'],
    titleWeight: 500,
  },
  region: {
    stroke: ['#00a4a6', '#1fb5b7'],
    strokeWidth: 1,
    dash: '4 3',
    radius: 0,
    header: { type: 'flush', icon: 'aws:group-region' },
    title: ['#00797b', '#4cc7c9'],
    titleWeight: 500,
  },
  az: {
    stroke: ['#00a4a6', '#1fb5b7'],
    strokeWidth: 1,
    dash: '4 3',
    radius: 0,
    header: { type: 'none' },
    title: ['#00797b', '#4cc7c9'],
    titleWeight: 500,
  },
  vpc: {
    stroke: ['#8c4fff', '#9a6bff'],
    strokeWidth: 1,
    radius: 0,
    header: { type: 'flush', icon: 'aws:group-vpc' },
    title: ['#6b33e0', '#b596ff'],
    titleWeight: 500,
  },
  'public-subnet': {
    stroke: ['#7aa116', '#7aa116'],
    strokeWidth: 1,
    fill: ['#f2f6e8', '#7aa11617'],
    radius: 0,
    header: { type: 'flush', icon: 'aws:group-public-subnet' },
    title: ['#4f6b0c', '#a6c94a'],
    titleWeight: 500,
  },
  'private-subnet': {
    stroke: ['#00a4a6', '#00a4a6'],
    strokeWidth: 1,
    fill: ['#e6f6f7', '#00a4a617'],
    radius: 0,
    header: { type: 'flush', icon: 'aws:group-private-subnet' },
    title: ['#00797b', '#4cc7c9'],
    titleWeight: 500,
  },
  'security-group': {
    stroke: ['#dd344c', '#e8576b'],
    strokeWidth: 1,
    radius: 0,
    header: { type: 'none' },
    title: ['#c32b3f', '#f47a8b'],
    titleWeight: 500,
  },
  'k8s-cluster': {
    stroke: ['#326ce5', '#4a7fea'],
    strokeWidth: 1.25,
    fill: ['#f5f8fe', '#111a2c'],
    radius: 12,
    header: { type: 'inset', icon: 'logos:kubernetes', size: 22, x: 10, y: 10 },
    title: ['#1e4fb8', '#8fb0f5'],
    titleWeight: 600,
  },
  namespace: {
    stroke: ['#7ea2ee', '#3e5c99'],
    strokeWidth: 1,
    dash: '4 3',
    fill: ['#ffffff', '#131418'],
    radius: 10,
    header: { type: 'chip', text: 'ns' },
    title: ['#1e4fb8', '#8fb0f5'],
    titleWeight: 600,
  },
  'azure-rg': {
    stroke: ['#8a8886', '#8a8886'],
    strokeWidth: 1,
    dash: '4 3',
    radius: 4,
    header: { type: 'cube', color: '#0078d4' },
    title: ['#005ba1', '#4ba3e8'],
    titleWeight: 500,
  },
  'gcp-project': {
    stroke: ['#dadce0', '#3c4043'],
    strokeWidth: 1,
    fill: ['#f8f9fa', '#17181a'],
    radius: 4,
    header: { type: 'none' },
    title: ['#5f6368', '#bdc1c6'],
    titleWeight: 500,
  },
  // C4 boundaries, as C4-PlantUML and Structurizr draw them: a dashed grey line around the elements, no fill.
  'system-boundary': {
    stroke: ['#8a8a8a', '#7a7a7a'],
    strokeWidth: 1.25,
    dash: '7 4',
    radius: 8,
    header: { type: 'none' },
    title: ['#444444', '#c9c9c9'],
    titleWeight: 600,
  },
  'container-boundary': {
    stroke: ['#8a8a8a', '#7a7a7a'],
    strokeWidth: 1.25,
    dash: '7 4',
    radius: 8,
    header: { type: 'none' },
    title: ['#444444', '#c9c9c9'],
    titleWeight: 600,
  },
  'enterprise-boundary': {
    stroke: ['#5c5c5c', '#9a9a9a'],
    strokeWidth: 1.75,
    dash: '9 5',
    radius: 8,
    header: { type: 'none' },
    title: ['#333333', '#dedede'],
    titleWeight: 700,
  },
};

/** Group icons that imply a kind, so `[icon: aws:group-vpc]` (older diagrams, other importers) draws as a VPC. */
const KIND_BY_ICON: Record<string, GroupKind> = {
  'aws:group-cloud': 'aws-cloud',
  'aws:group-cloud-logo': 'aws-cloud',
  'logos:aws-group-cloud': 'aws-cloud',
  'aws:group-region': 'region',
  'aws:group-vpc': 'vpc',
  'aws:group-public-subnet': 'public-subnet',
  'aws:group-private-subnet': 'private-subnet',
  'k8s:ns': 'namespace',
  'azure:resource-group': 'azure-rg',
  'azure:resource-groups': 'azure-rg',
};

export function isGroupKind(v: string | undefined): v is GroupKind {
  return !!v && (GROUP_KINDS as readonly string[]).includes(v);
}

/** The kind a group is drawn as: its `kind`, else the one its header icon implies, else none (a generic group). */
export function groupKind(g: { kind?: string; icon?: string }): GroupKind | undefined {
  if (isGroupKind(g.kind)) return g.kind;
  return g.icon ? KIND_BY_ICON[g.icon.trim().toLowerCase()] : undefined;
}

/** A kind's official header icon, when it has one (what `kind` implies unless `icon` overrides it). */
export function kindIcon(kind: GroupKind): string | undefined {
  const h = KIND_STYLES[kind].header;
  return h.type === 'flush' || h.type === 'inset' ? h.icon : undefined;
}
