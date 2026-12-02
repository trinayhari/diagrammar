/**
 * Docker Compose import: services become nodes (with a logo picked from the image), depends_on and
 * links become edges, networks become groups, named volumes become cylinders, secrets and configs
 * become documents, and published ports are noted in the labels.
 */
import { parse as parseYaml } from 'yaml';
import type { Direction } from '../types.js';
import { SourceBuilder, YAML_OPTIONS, safely, type ImportResult } from './common.js';
import { iconForImage } from './icons.js';

export interface ComposeImportOptions {
  title?: string;
  direction?: Direction;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Obj = Record<string, any>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);

/** "8080:80", "127.0.0.1:8080:80/tcp", 80, {published, target} → "8080→80". */
function portText(p: unknown): string | undefined {
  if (typeof p === 'number') return String(p);
  if (typeof p === 'string') {
    const s = p.replace(/\/(tcp|udp)$/, '');
    const parts = s.split(':');
    if (parts.length === 1) return parts[0];
    const target = parts[parts.length - 1];
    const published = parts[parts.length - 2];
    return published ? `${published}→${target}` : target;
  }
  if (isObj(p) && p.target !== undefined) return p.published !== undefined ? `${p.published}→${p.target}` : String(p.target);
  return undefined;
}

function shortImage(image: string): string {
  // drop registry host and digest; keep repo:tag
  return image.replace(/@sha256:.*$/, '').replace(/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?\//, '');
}

function commonPrefix(names: string[]): string {
  let p = names[0] ?? '';
  for (const n of names) while (p && !n.startsWith(p)) p = p.slice(0, -1);
  return p;
}

/** Import a docker-compose / compose.yaml file as Diagrammar source. */
export function importDockerCompose(text: string, opts: ComposeImportOptions = {}): ImportResult {
  return safely('Docker Compose', () => importComposeUnsafe(text, opts));
}

function importComposeUnsafe(text: string, opts: ComposeImportOptions): ImportResult {
  const warnings: string[] = [];
  let doc: unknown;
  try {
    doc = parseYaml(text, { ...YAML_OPTIONS, uniqueKeys: false });
  } catch (e) {
    return { source: '', warnings: [`Could not parse the compose file: ${(e as Error).message.split('\n')[0]}`] };
  }
  if (!isObj(doc) || !isObj(doc.services)) return { source: '', warnings: ['No "services:" section found: is this a Docker Compose file?'] };
  const services = doc.services as Obj;
  const b = new SourceBuilder();
  b.title = opts.title ?? (typeof doc.name === 'string' ? doc.name : 'Docker Compose');
  b.direction = opts.direction ?? 'right';

  const svcNames = Object.keys(services).filter((k) => !k.startsWith('x-'));
  const svcId = new Map<string, string>();
  for (const s of svcNames) svcId.set(s, b.uniqueId(s, 'svc'));

  // Networks: a service on exactly one (non-default) network is drawn inside that network's group.
  const declaredNetworks = isObj(doc.networks) ? Object.keys(doc.networks) : [];
  const netsOf = (svc: Obj): string[] => {
    const n = svc.networks;
    const list = Array.isArray(n) ? n.map(String) : isObj(n) ? Object.keys(n) : [];
    return list.filter((x) => x !== 'default');
  };
  const usedNetworks = new Set<string>();
  for (const s of svcNames) for (const n of netsOf(services[s] ?? {})) usedNetworks.add(n);
  const netGroup = new Map<string, string>();
  const orderedNets = [...declaredNetworks.filter((n) => usedNetworks.has(n)), ...[...usedNetworks].filter((n) => !declaredNetworks.includes(n))];
  const multi: string[] = [];
  const placement = new Map<string, string | null>();
  for (const s of svcNames) {
    const nets = netsOf(services[s] ?? {});
    if (nets.length === 1) placement.set(s, nets[0]);
    else {
      placement.set(s, null);
      if (nets.length > 1) multi.push(`${s} (${nets.join(', ')})`);
    }
  }
  if (orderedNets.length) {
    for (const n of orderedNets) {
      if (![...placement.values()].includes(n)) continue;
      const id = b.uniqueId(`net.${n}`, 'net');
      netGroup.set(n, id);
      const cfg = isObj(doc.networks) ? doc.networks[n] : undefined;
      const ext = isObj(cfg) && cfg.external ? ' (external)' : '';
      b.group(id, `network ${n}${ext}`, {}, null);
    }
  }
  if (multi.length) warnings.push(`Services on several networks are drawn outside the network groups: ${multi.join('; ')}.`);

  // Services
  for (const s of svcNames) {
    const svc: Obj = isObj(services[s]) ? services[s] : {};
    const image: string | undefined = typeof svc.image === 'string' ? svc.image : undefined;
    const build = svc.build;
    const lines = [s];
    if (image) lines.push(shortImage(image));
    else if (build) lines.push(`build ${typeof build === 'string' ? build : build.context ?? '.'}`);
    const ports = (Array.isArray(svc.ports) ? svc.ports : []).map(portText).filter((p): p is string => !!p);
    if (ports.length) lines.push(':' + ports.slice(0, 3).join(', :') + (ports.length > 3 ? ' …' : ''));
    const replicas = svc.deploy?.replicas ?? svc.scale;
    if (typeof replicas === 'number' && replicas > 1) lines[0] += ` ×${replicas}`;
    const icon = iconForImage(image) ?? (image || build ? 'logos:docker-icon' : undefined);
    const attrs: Record<string, string> = { shape: 'rounded' };
    if (icon) attrs.icon = icon;
    if (ports.length) attrs.color = 'blue';
    if (svc.profiles) attrs.note = `profiles: ${[].concat(svc.profiles).join(', ')}`;
    if (lines.length > 1) attrs.sublabel = lines.slice(1).join(' · ');
    const net = placement.get(s);
    b.node(svcId.get(s)!, lines[0], attrs, net ? netGroup.get(net) ?? null : null);
  }

  // Volumes, secrets, configs
  const topVolumes = isObj(doc.volumes) ? Object.keys(doc.volumes) : [];
  const volUsers = new Map<string, { svc: string; target?: string }[]>();
  for (const s of svcNames) {
    const svc: Obj = isObj(services[s]) ? services[s] : {};
    for (const v of Array.isArray(svc.volumes) ? svc.volumes : []) {
      let source: string | undefined;
      let target: string | undefined;
      if (typeof v === 'string') {
        const parts = v.split(':');
        if (parts.length >= 2) [source, target] = parts;
        else target = parts[0];
      } else if (isObj(v)) {
        if (v.type && v.type !== 'volume') continue;
        source = v.source;
        target = v.target;
      }
      if (!source || /^[./~$]/.test(source) || source.includes('/')) continue; // bind mounts and anonymous volumes
      volUsers.set(source, [...(volUsers.get(source) ?? []), { svc: s, target }]);
    }
  }
  const undeclared = [...volUsers.keys()].filter((v) => !topVolumes.includes(v));
  if (undeclared.length) warnings.push(`Volumes used but not declared under "volumes:": ${undeclared.join(', ')}.`);
  const volId = new Map<string, string>();
  for (const v of [...topVolumes, ...undeclared]) {
    const users = volUsers.get(v) ?? [];
    const groups = new Set(users.map((u) => placement.get(u.svc) ?? null));
    const parent = groups.size === 1 ? [...groups][0] : null;
    const id = b.uniqueId(`vol.${v}`, 'vol');
    volId.set(v, id);
    b.node(id, v, { shape: 'cylinder', color: 'teal', sublabel: 'volume' }, parent ? netGroup.get(parent) ?? null : null);
  }
  const extras: [string, string, string][] = []; // [kind, name, id]
  for (const kind of ['secrets', 'configs'] as const) {
    if (!isObj(doc[kind])) continue;
    for (const name of Object.keys(doc[kind])) {
      const id = b.uniqueId(`${kind === 'secrets' ? 'secret' : 'config'}.${name}`, kind);
      extras.push([kind, name, id]);
      b.node(id, name, { shape: 'document', color: kind === 'secrets' ? 'amber' : 'gray', sublabel: kind === 'secrets' ? 'secret' : 'config' }, null);
    }
  }

  // Edges
  const depsOf = (s: string): string[] => {
    const svc: Obj = isObj(services[s]) ? services[s] : {};
    return Array.isArray(svc.depends_on) ? svc.depends_on.map(String) : isObj(svc.depends_on) ? Object.keys(svc.depends_on) : [];
  };
  // depends_on is transitive (start order), and files that share defaults through anchors make every service
  // depend on the same five (Sentry's: 248 edges for 69 services). Leave out a dependency another one implies.
  const reaches = new Map<string, Set<string>>();
  const reach = (s: string, stack = new Set<string>()): Set<string> => {
    const hit = reaches.get(s);
    if (hit) return hit;
    const out = new Set<string>();
    if (stack.has(s)) return out; // a cycle: Compose refuses it, we just stop
    stack.add(s);
    for (const d of depsOf(s)) {
      if (!svcId.has(d)) continue;
      out.add(d);
      for (const x of reach(d, stack)) out.add(x);
    }
    stack.delete(s);
    reaches.set(s, out);
    return out;
  };
  let implied = 0;
  type Out = { to: string; op?: '..>'; label?: string };
  const outs = new Map<string, Out[]>();
  for (const s of svcNames) {
    const svc: Obj = isObj(services[s]) ? services[s] : {};
    const deps = depsOf(s);
    const list: Out[] = [];
    const add = (o: Out) => {
      if (!list.some((x) => x.to === o.to && x.op === o.op && x.label === o.label)) list.push(o);
    };
    for (const d of deps) {
      if (!svcId.has(d)) {
        warnings.push(`${s} depends on unknown service "${d}".`);
        continue;
      }
      if (deps.some((o) => o !== d && svcId.has(o) && reach(o).has(d))) {
        implied++;
        continue;
      }
      const cond = isObj(svc.depends_on) ? svc.depends_on[d]?.condition : undefined;
      add({ to: svcId.get(d)!, label: cond === 'service_healthy' ? 'healthy' : cond === 'service_completed_successfully' ? 'completed' : undefined });
    }
    for (const l of Array.isArray(svc.links) ? svc.links : []) {
      const target = String(l).split(':')[0];
      if (svcId.has(target) && !deps.includes(target)) add({ to: svcId.get(target)! });
    }
    const nm = typeof svc.network_mode === 'string' ? /^service:(.+)$/.exec(svc.network_mode) : null;
    if (nm && svcId.has(nm[1])) add({ to: svcId.get(nm[1])!, op: '..>', label: 'network' });
    for (const u of volUsers.entries()) for (const x of u[1]) if (x.svc === s && volId.has(u[0])) add({ to: volId.get(u[0])! });
    for (const [kind, name, id] of extras) {
      const refs = Array.isArray(svc[kind]) ? svc[kind].map((x: unknown) => (isObj(x) ? x.source : String(x))) : [];
      if (refs.includes(name)) add({ to: id, op: '..>' });
    }
    outs.set(s, list);
  }
  // Services that share all their edges (workers built from one `<<: *defaults` anchor) go in a group whose
  // edges are drawn once: 18 Sentry workers × 9 dependencies is otherwise 162 crossing arrows.
  const bySig = new Map<string, string[]>();
  for (const s of svcNames) {
    const list = outs.get(s)!;
    if (list.length < 2) continue;
    const sig = `${placement.get(s) ?? ''}\u0001` + list.map((o) => `${o.to}\u0000${o.op ?? ''}\u0000${o.label ?? ''}`).sort().join('\u0001');
    bySig.set(sig, [...(bySig.get(sig) ?? []), s]);
  }
  const bundled = new Set<string>();
  for (const members of bySig.values()) {
    if (members.length < 3) continue;
    const ids = new Set(members.map((m) => svcId.get(m)!));
    if (outs.get(members[0])!.some((o) => ids.has(o.to))) continue; // edges among the members: keep them apart
    const prefix = commonPrefix(members).replace(/[-_.]+$/, '');
    const gid = b.uniqueId(`${prefix.length >= 3 ? prefix : 'services'}.shared`, 'g');
    const net = placement.get(members[0]);
    b.group(gid, prefix.length >= 3 ? `${prefix}-* (${members.length} services)` : `${members.length} services with the same dependencies`, {}, net ? netGroup.get(net) ?? null : null);
    for (const m of members) {
      b.nodes.get(svcId.get(m)!)!.parent = gid;
      bundled.add(m);
    }
    for (const o of outs.get(members[0])!) b.edge(gid, o.to, { op: o.op, label: o.label, dedupe: true });
  }
  for (const s of svcNames) if (!bundled.has(s)) for (const o of outs.get(s)!) b.edge(svcId.get(s)!, o.to, { op: o.op, label: o.label, dedupe: true });
  if (implied) warnings.push(`Left out ${implied} depends_on edge${implied > 1 ? 's' : ''} already implied by others (A → B → C makes A → C redundant).`);
  b.pruneEmptyGroups();
  return { source: b.toString(), warnings };
}
