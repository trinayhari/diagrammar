/**
 * Kubernetes import: YAML (multi-document) or JSON manifests → Diagrammar source, grouped by namespace,
 * with Ingress → Service → workload edges (selector matching) and workload → ConfigMap / Secret /
 * PVC / ServiceAccount edges. Helm charts: render them with `helm template` and import the output.
 */
import { parseAllDocuments } from 'yaml';
import type { Attrs, Direction } from '../types.js';
import { SourceBuilder, YAML_OPTIONS, own, safely, type ImportResult, type SourceFile } from './common.js';
import { K8S_KIND_ICONS } from './icons.js';

export interface KubernetesImportOptions {
  title?: string;
  direction?: Direction;
  /** Also draw RBAC objects (Role, RoleBinding, ClusterRole, ClusterRoleBinding). Default false. */
  rbac?: boolean;
  /**
   * Draw a ClusterIP (or headless) Service that fronts exactly one workload as part of that workload: its
   * ports go on the workload's label and calls to it point at the workload. Halves the nodes of a typical
   * microservices app. LoadBalancer / NodePort Services stay, as entry points. Default false.
   */
  foldServices?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;

interface K8sRes {
  kind: string;
  name: string;
  namespace: string | null;
  doc: Obj;
  id?: string;
}

const WORKLOADS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Pod', 'Job', 'CronJob', 'ReplicationController', 'DeploymentConfig', 'Rollout']);
const CLUSTER_SCOPED = new Set(['Namespace', 'Node', 'PersistentVolume', 'StorageClass', 'ClusterRole', 'ClusterRoleBinding', 'CustomResourceDefinition', 'IngressClass', 'PriorityClass', 'MutatingWebhookConfiguration', 'ValidatingWebhookConfiguration', 'APIService', 'GatewayClass']);
const RBAC = new Set(['Role', 'RoleBinding', 'ClusterRole', 'ClusterRoleBinding']);
const ABBR: Record<string, string> = {
  Deployment: 'deploy',
  StatefulSet: 'sts',
  DaemonSet: 'ds',
  ReplicaSet: 'rs',
  Pod: 'pod',
  Job: 'job',
  CronJob: 'cronjob',
  Service: 'svc',
  Ingress: 'ing',
  ConfigMap: 'cm',
  Secret: 'secret',
  PersistentVolumeClaim: 'pvc',
  PersistentVolume: 'pv',
  StorageClass: 'sc',
  ServiceAccount: 'sa',
  HorizontalPodAutoscaler: 'hpa',
  NetworkPolicy: 'netpol',
  Gateway: 'gw',
  HTTPRoute: 'route',
  PodDisruptionBudget: 'pdb',
};

const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const arr = (x: unknown): Obj[] => (Array.isArray(x) ? x.filter(isObj) : []);

function podSpec(r: K8sRes): Obj | undefined {
  const spec = r.doc.spec;
  if (!isObj(spec)) return undefined;
  if (r.kind === 'Pod') return spec;
  if (r.kind === 'CronJob') return spec.jobTemplate?.spec?.template?.spec;
  return isObj(spec.template) ? spec.template.spec : undefined;
}

function podLabels(r: K8sRes): Record<string, string> {
  if (r.kind === 'Pod') return r.doc.metadata?.labels ?? {};
  if (r.kind === 'CronJob') return r.doc.spec?.jobTemplate?.spec?.template?.metadata?.labels ?? {};
  return r.doc.spec?.template?.metadata?.labels ?? r.doc.metadata?.labels ?? {};
}

/**
 * A Go-template action that reads Helm's built-in objects. A bare `{{` is not enough: rendered manifests carry
 * `{{ $labels.pod }}`, `{{ range .Alerts }}` or `{{ template "slack.title" . }}` in PrometheusRules, Grafana
 * dashboards, Argo workflows and Alertmanager configs. Other templates show up as YAML errors (see below).
 */
const HELM_ACTION = /\{\{-?[^}]*\.(?:Values|Release|Chart|Capabilities|Files)\b/;

function matches(selector: Record<string, unknown>, labels: Record<string, unknown>) {
  const keys = Object.keys(selector);
  return keys.length > 0 && keys.every((k) => String(labels[k]) === String(selector[k]));
}

/** Env var names that hold an address (so a bare "redis" value is taken as a Service name). */
const ADDRESS_VAR = /(ADDR|ADDRESS|HOST|HOSTNAME|URL|URI|ENDPOINT|SERVICE|SERVER|DSN|BROKERS?|UPSTREAM|BACKEND)S?$/i;

/**
 * Services named by an env value: "cartservice:7070", "redis-cart", "http://api.shop.svc.cluster.local/v1",
 * "postgres://u@db:5432/app", "a:1,b:2". Returns candidate {name, namespace} pairs (the caller checks they exist).
 */
function serviceRefs(name: string, value: string, ns: string | null): { name: string; namespace: string | null }[] {
  const out: { name: string; namespace: string | null }[] = [];
  if (value.length > 2000) return out;
  for (const raw of value.split(/[\s,;]+/)) {
    const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
    const hostPort = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^[^@/]*@/, '').split('/')[0];
    const m = /^([a-z0-9]([-a-z0-9]*[a-z0-9])?)(?:\.([a-z0-9]([-a-z0-9]*[a-z0-9])?))?(?:\.svc(?:\.cluster\.local)?)?(?::(\d{1,5}))?$/.exec(hostPort);
    if (!m) continue;
    const qualified = m[3] !== undefined;
    if (!(scheme || m[5] || qualified || ADDRESS_VAR.test(name))) continue;
    out.push({ name: m[1], namespace: qualified ? m[3] : ns });
    if (qualified) out.push({ name: m[1], namespace: ns }); // "redis.cache" may also be a dotted name in ns
  }
  return out;
}

/** Import Kubernetes manifests. Accepts a list of files or a single YAML string. */
export function importKubernetes(files: SourceFile[] | string, opts: KubernetesImportOptions = {}): ImportResult {
  return safely('Kubernetes', () => importKubernetesUnsafe(files, opts));
}

function importKubernetesUnsafe(files: SourceFile[] | string, opts: KubernetesImportOptions): ImportResult {
  const list: SourceFile[] = typeof files === 'string' ? [{ path: 'manifest.yaml', content: files }] : files;
  const warnings: string[] = [];
  const resources: K8sRes[] = [];
  const notManifests = new Set<string>();
  const kustomize = new Set<string>();
  const firstSeen = new Map<string, string>(); // kind/ns/name → file
  const duplicates: string[] = [];
  const add = (doc: unknown, path: string) => {
    if (!isObj(doc)) return;
    // List, and typed lists such as ConfigMapList or DeploymentList (what `kubectl get … -o yaml` prints)
    if (Array.isArray(doc.items) && (!doc.kind || (typeof doc.kind === 'string' && /List$/.test(doc.kind)))) {
      for (const it of arr(doc.items)) add(it, path);
      return;
    }
    if (typeof doc.kind !== 'string' || !doc.apiVersion) {
      notManifests.add(path);
      return;
    }
    // kustomization.yaml / Component: build instructions for kustomize, not objects in the cluster
    if (typeof doc.apiVersion === 'string' && doc.apiVersion.startsWith('kustomize.config.k8s.io/')) {
      kustomize.add(path);
      return;
    }
    const meta = isObj(doc.metadata) ? doc.metadata : {};
    const scoped = CLUSTER_SCOPED.has(doc.kind);
    const res: K8sRes = { kind: doc.kind, name: String(meta.name ?? meta.generateName ?? 'unnamed'), namespace: scoped ? null : String(meta.namespace ?? 'default'), doc };
    // The same object twice (a folder holding both the manifests and a release bundle, or overlays): draw it once.
    const k = `${res.kind}\u0000${res.namespace ?? ''}\u0000${res.name}`;
    const first = firstSeen.get(k);
    if (first !== undefined) {
      duplicates.push(`${res.kind} ${res.name} (${first}, ${path})`);
      return;
    }
    firstSeen.set(k, path);
    resources.push(res);
  };
  for (const f of list) {
    if (HELM_ACTION.test(f.content)) {
      warnings.push(`${f.path} looks like a Helm template. Render the chart first (helm template <release> <chart> > out.yaml) and import the rendered YAML.`);
      continue;
    }
    if (/\.json$/i.test(f.path)) {
      try {
        add(JSON.parse(f.content), f.path);
      } catch (e) {
        warnings.push(`${f.path}: invalid JSON (${(e as Error).message}).`);
      }
      continue;
    }
    for (const d of parseAllDocuments(f.content, { merge: YAML_OPTIONS.merge })) {
      if (d.errors.length) {
        const helm = /\{\{/.test(f.content) ? ' If this is a Helm template, render the chart first (helm template <release> <chart>).' : '';
        warnings.push(`${f.path}: YAML error: ${d.errors[0].message.split('\n')[0]}${helm}`);
        continue;
      }
      try {
        add(d.toJS({ maxAliasCount: YAML_OPTIONS.maxAliasCount }), f.path);
      } catch (e) {
        warnings.push(`${f.path}: skipped a document: ${(e as Error).message}`);
      }
    }
  }
  const sample = (xs: string[], n = 5) => `${xs.slice(0, n).join(', ')}${xs.length > n ? `, … ${xs.length - n} more` : ''}`;
  if (notManifests.size) warnings.push(`Skipped ${notManifests.size === 1 ? 'a file' : `${notManifests.size} files`} that ${notManifests.size === 1 ? "isn't a Kubernetes manifest" : "aren't Kubernetes manifests"} (no kind/apiVersion): ${sample([...notManifests])}.`);
  if (kustomize.size)
    warnings.push(`Left out ${sample([...kustomize])}: kustomize build files, not Kubernetes objects. To draw what an overlay deploys, render it (kubectl kustomize <folder>) and import that output.`);
  if (duplicates.length)
    warnings.push(
      `${duplicates.length === 1 ? 'An object is' : `${duplicates.length} objects are`} defined more than once; drew each once, from the first file: ${sample(duplicates, 3)}. The folder likely holds copies or overlays of the same app: import just one of them (a sub-folder or a file).`,
    );
  if (!resources.length) {
    warnings.push('No Kubernetes resources found.');
    return { source: new SourceBuilder().toString(), warnings };
  }

  // Live-cluster dumps (`kubectl get all -o yaml`) list each Deployment's ReplicaSets and Pods too: fold objects
  // whose owner (by ownerReferences, transitively) is in the input into that owner instead of drawing them all.
  const key = (kind: string, name: string, ns: string | null) => `${kind}\u0000${ns ?? ''}\u0000${name}`;
  const byKey = new Map(resources.map((r) => [key(r.kind, r.name, r.namespace), r]));
  const ownerOf = (r: K8sRes): K8sRes | undefined => {
    for (const o of arr(r.doc.metadata?.ownerReferences)) {
      if (typeof o.kind !== 'string' || typeof o.name !== 'string') continue;
      const hit = byKey.get(key(o.kind, o.name, CLUSTER_SCOPED.has(o.kind) ? null : r.namespace));
      if (hit && hit !== r) return hit;
    }
    return undefined;
  };
  const folded = new Map<string, number>(); // kind → count
  const owned = new Set<K8sRes>();
  for (const r of resources) {
    if (!WORKLOADS.has(r.kind)) continue;
    const owner = ownerOf(r);
    if (owner && WORKLOADS.has(owner.kind)) {
      owned.add(r);
      folded.set(r.kind, (folded.get(r.kind) ?? 0) + 1);
    }
  }
  const shown = resources.filter((r) => r.kind !== 'Namespace' && !owned.has(r) && (opts.rbac || !RBAC.has(r.kind)) && r.kind !== 'CustomResourceDefinition');
  const skippedRbac = resources.filter((r) => !opts.rbac && RBAC.has(r.kind)).length;
  const namespaces = [...new Set(resources.map((r) => r.namespace).filter((n): n is string => !!n))];
  for (const r of resources) if (r.kind === 'Namespace' && !namespaces.includes(r.name)) namespaces.push(r.name);
  const grouped = namespaces.length > 1 || (namespaces.length === 1 && namespaces[0] !== 'default');

  const b = new SourceBuilder();
  b.title = opts.title ?? (namespaces.length === 1 && namespaces[0] !== 'default' ? `Kubernetes: ${namespaces[0]}` : 'Kubernetes');
  b.direction = opts.direction ?? 'right';
  const nsGroup = new Map<string, string>();
  if (grouped) for (const ns of namespaces) nsGroup.set(ns, b.uniqueId(`ns.${ns}`, 'ns'));
  for (const [ns, id] of nsGroup) b.group(id, ns, { kind: 'namespace' }, null);

  const find = (kind: string, name: string, ns: string | null) => shown.find((r) => r.kind === kind && r.name === name && r.namespace === ns);
  const missing = new Set<string>();

  // A ServiceAccount used by one workload and nothing else (no RBAC drawn) is a detail of that workload:
  // most charts make one per Deployment, which doubles the node count. Note it on the workload instead.
  const saOf = (w: K8sRes): string | undefined => {
    const ps = podSpec(w);
    const sa = ps?.serviceAccountName ?? ps?.serviceAccount;
    return typeof sa === 'string' ? sa : undefined;
  };
  const saUsers = new Map<string, number>();
  for (const w of shown) if (WORKLOADS.has(w.kind) && saOf(w)) saUsers.set(`${w.namespace}/${saOf(w)}`, (saUsers.get(`${w.namespace}/${saOf(w)}`) ?? 0) + 1);
  const boundSa = new Set<string>();
  if (opts.rbac) for (const r of shown) if (r.kind.endsWith('RoleBinding')) for (const x of arr(r.doc.subjects)) if (x.kind === 'ServiceAccount') boundSa.add(`${x.namespace ?? r.namespace}/${x.name}`);
  const foldedSa = new Set(shown.filter((r) => r.kind === 'ServiceAccount' && saUsers.get(`${r.namespace}/${r.name}`) === 1 && !boundSa.has(`${r.namespace}/${r.name}`)));

  // ClusterIP Services that front exactly one workload (see foldServices).
  const svcTargets = (svc: K8sRes) => {
    const sel = svc.doc.spec?.selector;
    if (!isObj(sel) || !Object.keys(sel).length) return [];
    const targets = shown.filter((w) => WORKLOADS.has(w.kind) && w.namespace === svc.namespace && matches(sel, podLabels(w)));
    const controllers = targets.filter((t) => t.kind !== 'Pod' && t.kind !== 'ReplicaSet');
    return controllers.length ? controllers : targets;
  };
  const svcPorts = (svc: K8sRes) =>
    arr(svc.doc.spec?.ports)
      .map((p) => (p.targetPort !== undefined && String(p.targetPort) !== String(p.port) ? `${p.port}→${p.targetPort}` : String(p.port ?? '')))
      .filter(Boolean);
  const foldable = new Map<K8sRes, K8sRes>(); // Service → its one workload
  for (const s of shown) {
    if (s.kind !== 'Service' || !['ClusterIP', undefined].includes(s.doc.spec?.type)) continue;
    const t = svcTargets(s);
    if (t.length === 1) foldable.set(s, t[0]);
  }
  const foldedSvc = opts.foldServices ? foldable : new Map<K8sRes, K8sRes>();
  const foldedPorts = new Map<K8sRes, string[]>();
  for (const [s, w] of foldedSvc) foldedPorts.set(w, [...(foldedPorts.get(w) ?? []), ...svcPorts(s)]);

  for (const r of shown) {
    if (foldedSa.has(r) || foldedSvc.has(r)) continue;
    r.id = b.uniqueId(`${own(ABBR, r.kind) ?? r.kind.toLowerCase()}.${r.name}`, 'r');
    const spec = isObj(r.doc.spec) ? r.doc.spec : {};
    const attrs: Attrs = {};
    let detail = r.kind;
    if (WORKLOADS.has(r.kind)) {
      const containers = arr(podSpec(r)?.containers);
      const replicas = spec.replicas;
      if (r.kind === 'CronJob' && spec.schedule) detail = `CronJob ${spec.schedule}`;
      else if (typeof replicas === 'number' && replicas !== 1) detail = `${r.kind} ×${replicas}`;
      const notes: string[] = [];
      if (containers[0]?.image) notes.push(`image: ${containers.map((c) => c.image).join(', ')}`);
      const sa = saOf(r);
      if (sa && [...foldedSa].some((x) => x.name === sa && x.namespace === r.namespace)) notes.push(`serviceAccount: ${sa}`);
      if (notes.length) attrs.note = notes.join('; ');
      const ports = [...new Set(foldedPorts.get(r) ?? [])];
      if (ports.length) detail += ` :${ports.slice(0, 3).join(', ')}`;
    } else if (r.kind === 'Service') {
      attrs.shape = 'stadium';
      attrs.color = 'indigo';
      const ports = arr(spec.ports)
        .map((p) => (p.targetPort !== undefined && String(p.targetPort) !== String(p.port) ? `${p.port}→${p.targetPort}` : String(p.port ?? '')))
        .filter(Boolean);
      detail = `${spec.type ?? 'ClusterIP'}${ports.length ? ' :' + ports.slice(0, 3).join(', ') : ''}`;
    } else if (r.kind === 'Ingress' || r.kind === 'Gateway' || r.kind === 'HTTPRoute') {
      attrs.shape = 'hexagon';
      attrs.color = 'purple';
      const hosts = r.kind === 'Ingress' ? arr(spec.rules).map((x) => x.host).filter(Boolean) : (spec.hostnames ?? []);
      if (hosts.length) detail = `${r.kind} ${hosts.slice(0, 2).join(', ')}`;
    } else if (r.kind === 'ConfigMap') {
      attrs.shape = 'document';
      attrs.color = 'gray';
    } else if (r.kind === 'Secret') {
      attrs.shape = 'document';
      attrs.color = 'amber';
    } else if (r.kind === 'PersistentVolumeClaim' || r.kind === 'PersistentVolume') {
      attrs.shape = 'cylinder';
      attrs.color = 'teal';
      const size = spec.resources?.requests?.storage ?? spec.capacity?.storage;
      if (size) detail = `${r.kind === 'PersistentVolumeClaim' ? 'PVC' : 'PV'} ${size}`;
    } else if (r.kind === 'HorizontalPodAutoscaler') {
      attrs.shape = 'circle';
      attrs.color = 'pink';
      detail = `HPA ${spec.minReplicas ?? 1}–${spec.maxReplicas ?? '?'}`;
    } else if (r.kind === 'NetworkPolicy' || r.kind === 'PodDisruptionBudget') {
      attrs.shape = 'note';
      attrs.color = 'gray';
    } else if (r.kind === 'ServiceAccount') {
      attrs.shape = 'person';
      attrs.color = 'slate';
    } else {
      attrs.color = 'gray';
    }
    // Kinds with a Kubernetes community icon are drawn as that icon, the way Kubernetes diagrams look.
    const kindIcon = own(K8S_KIND_ICONS, r.kind);
    if (kindIcon) {
      attrs.icon = kindIcon;
      delete attrs.shape;
      delete attrs.color;
    }
    attrs.sublabel = detail;
    b.node(r.id, r.name, attrs, r.namespace && nsGroup.has(r.namespace) ? nsGroup.get(r.namespace)! : null);

    // StatefulSet volumeClaimTemplates: one cylinder per template
    if (r.kind === 'StatefulSet') {
      for (const t of arr(spec.volumeClaimTemplates)) {
        const name = t.metadata?.name;
        if (!name) continue;
        const vid = b.uniqueId(`pvc.${name}-${r.name}`, 'pvc');
        const size = t.spec?.resources?.requests?.storage;
        b.node(vid, name, { icon: 'k8s:pvc', sublabel: `per-pod PVC${size ? ' ' + size : ''}` }, r.namespace && nsGroup.has(r.namespace) ? nsGroup.get(r.namespace)! : null);
        b.edge(r.id, vid, { dedupe: true });
      }
    }
  }

  // A folded Service is drawn as its workload: edges to it go to the workload.
  for (const [s, w] of foldedSvc) s.id = w.id;

  const link = (from: K8sRes, kind: string, name: string | undefined, op: '->' | '..>', label?: string) => {
    if (!name) return;
    const to = find(kind, name, from.namespace);
    if (!to?.id) {
      missing.add(`${kind}/${name}`);
      return;
    }
    b.edge(from.id!, to.id, { op, label, dedupe: true });
  };

  const selects = (svc: K8sRes, w: K8sRes) => isObj(svc.doc.spec?.selector) && svc.namespace === w.namespace && matches(svc.doc.spec.selector, podLabels(w));
  let calls = 0;
  for (const r of shown) {
    const spec = isObj(r.doc.spec) ? r.doc.spec : {};
    if (r.kind === 'Ingress') {
      const paths: [string, string][] = [];
      for (const rule of arr(spec.rules)) for (const p of arr(rule.http?.paths)) paths.push([p.backend?.service?.name ?? p.backend?.serviceName, p.path ?? '']);
      const def = spec.defaultBackend ?? spec.backend;
      if (def) paths.push([def.service?.name ?? def.serviceName, '']);
      const bySvc = new Map<string, string[]>();
      for (const [svc, path] of paths) if (svc) bySvc.set(svc, [...(bySvc.get(svc) ?? []), path]);
      for (const [svc, ps] of bySvc) {
        const label = ps.filter((p) => p && p !== '/').slice(0, 2).join(', ');
        link(r, 'Service', svc, '->', label || undefined);
      }
    }
    if (r.kind === 'HTTPRoute') {
      for (const p of arr(spec.parentRefs)) {
        const gw = find('Gateway', p.name, p.namespace ?? r.namespace);
        if (gw?.id) b.edge(gw.id, r.id!, { dedupe: true });
      }
      for (const rule of arr(spec.rules)) for (const be of arr(rule.backendRefs)) link(r, 'Service', be.name, '->');
    }
    if (r.kind === 'Service' && isObj(spec.selector) && !foldedSvc.has(r)) {
      // Controllers rather than bare Pods they own (a Deployment and its Pods share labels).
      for (const t of svcTargets(r)) b.edge(r.id!, t.id!, { dedupe: true });
    }
    if (WORKLOADS.has(r.kind)) {
      const ps = podSpec(r) ?? {};
      for (const v of arr(ps.volumes)) {
        if (v.configMap?.name) link(r, 'ConfigMap', v.configMap.name, '..>');
        if (v.secret?.secretName) link(r, 'Secret', v.secret.secretName, '..>');
        if (v.persistentVolumeClaim?.claimName) link(r, 'PersistentVolumeClaim', v.persistentVolumeClaim.claimName, '->');
        for (const src of arr(v.projected?.sources)) {
          if (src.configMap?.name) link(r, 'ConfigMap', src.configMap.name, '..>');
          if (src.secret?.name) link(r, 'Secret', src.secret.name, '..>');
        }
      }
      for (const c of [...arr(ps.containers), ...arr(ps.initContainers)]) {
        for (const ef of arr(c.envFrom)) {
          if (ef.configMapRef?.name) link(r, 'ConfigMap', ef.configMapRef.name, '..>');
          if (ef.secretRef?.name) link(r, 'Secret', ef.secretRef.name, '..>');
        }
        for (const e of arr(c.env)) {
          if (e.valueFrom?.configMapKeyRef?.name) link(r, 'ConfigMap', e.valueFrom.configMapKeyRef.name, '..>');
          if (e.valueFrom?.secretKeyRef?.name) link(r, 'Secret', e.valueFrom.secretKeyRef.name, '..>');
        }
      }
      for (const s of arr(ps.imagePullSecrets)) if (find('Secret', s.name, r.namespace)) link(r, 'Secret', s.name, '..>');
      const sa = saOf(r);
      const saRes = sa ? find('ServiceAccount', sa, r.namespace) : undefined;
      if (sa && saRes && !foldedSa.has(saRes)) link(r, 'ServiceAccount', sa, '..>');
      // Calls to other Services, read from env values ("cartservice:7070", "http://api.shop.svc:80/v1")
      for (const c of [...arr(ps.containers), ...arr(ps.initContainers)]) {
        const words: [string, string][] = arr(c.env).filter((e) => typeof e.value === 'string' && typeof e.name === 'string').map((e) => [e.name, e.value]);
        // and args such as ["--redis", "argocd-redis:6379"] or "--repo-server=argocd-repo-server:8081"
        for (const a of [...(Array.isArray(c.args) ? c.args : []), ...(Array.isArray(c.command) ? c.command : [])]) if (typeof a === 'string') words.push(['', a.replace(/^--?[\w.-]+=/, '')]);
        for (const [name, value] of words) {
          for (const target of serviceRefs(name, value, r.namespace)) {
            const svc = find('Service', target.name, target.namespace);
            if (!svc?.id || selects(svc, r)) continue; // not its own Service
            b.edge(r.id!, svc.id, { dedupe: true });
            calls++;
          }
        }
      }
    }
    if (r.kind === 'HorizontalPodAutoscaler' && spec.scaleTargetRef?.name) link(r, spec.scaleTargetRef.kind ?? 'Deployment', spec.scaleTargetRef.name, '..>', 'scales');
    if (r.kind === 'NetworkPolicy' && isObj(spec.podSelector?.matchLabels)) {
      for (const w of shown) if (WORKLOADS.has(w.kind) && w.namespace === r.namespace && matches(spec.podSelector.matchLabels, podLabels(w))) b.edge(r.id!, w.id!, { op: '..>', label: 'policy', dedupe: true });
    }
    if (r.kind === 'PodDisruptionBudget' && isObj(spec.selector?.matchLabels)) {
      for (const w of shown) if (WORKLOADS.has(w.kind) && w.kind !== 'Pod' && w.namespace === r.namespace && matches(spec.selector.matchLabels, podLabels(w))) b.edge(r.id!, w.id!, { op: '..>', dedupe: true });
    }
    if (opts.rbac && r.kind.endsWith('RoleBinding')) {
      const role = r.doc.roleRef;
      if (role?.name) {
        const target = shown.find((x) => x.kind === role.kind && x.name === role.name);
        if (target?.id) b.edge(r.id!, target.id, { dedupe: true });
      }
      for (const s of arr(r.doc.subjects)) if (s.kind === 'ServiceAccount') link({ ...r, namespace: s.namespace ?? r.namespace }, 'ServiceAccount', s.name, '..>');
    }
  }

  if (calls) b.comments.push(`Workload → ${foldedSvc.size ? 'workload' : 'Service'} edges without labels come from env values that name the Service (${calls}).`);
  if (folded.size)
    warnings.push(`Folded ${[...folded].map(([k, n]) => `${n} ${k}${n > 1 ? 's' : ''}`).join(' and ')} into the workloads that own them (ownerReferences).`);
  if (missing.size) warnings.push(`Referenced but not in the manifests (no node drawn): ${[...missing].slice(0, 10).join(', ')}${missing.size > 10 ? ', …' : ''}.`);
  if (foldedSvc.size) warnings.push(`Drew ${foldedSvc.size} ClusterIP Service${foldedSvc.size > 1 ? 's' : ''} as part of the workload${foldedSvc.size > 1 ? 's' : ''} behind ${foldedSvc.size > 1 ? 'them' : 'it'} (ports on the workload's label).`);
  else if (foldable.size >= 3)
    warnings.push(`${foldable.size} ClusterIP Services each front one workload; pass { foldServices: true } to draw each as part of its workload (${foldable.size} fewer nodes, calls then go workload → workload).`);
  if (skippedRbac) warnings.push(`Left out ${skippedRbac} RBAC object${skippedRbac > 1 ? 's' : ''}; pass { rbac: true } to draw them.`);
  b.pruneEmptyGroups();
  b.comments.push(`Imported from ${resources.length} Kubernetes resource${resources.length === 1 ? '' : 's'}${grouped ? ', grouped by namespace' : ''}.`);
  return { source: b.toString(), warnings };
}
