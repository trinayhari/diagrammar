import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parse } from '@diagrammar/core';
import { createApp } from '../src/http.js';
import { defaultReadRoots, findHelm, readImportPath, splitHelmOutput, suggestName } from '../src/importing.js';
import { createMcpServer } from '../src/mcp.js';
import { DiagramStore } from '../src/store.js';
import { tempDir } from './helpers.js';

const FIXTURES = resolve(fileURLToPath(new URL('../../core/test/interop/fixtures', import.meta.url)));
const fixture = (p: string) => join(FIXTURES, p);

let dir: string;
let cleanup: () => Promise<void>;
let store: DiagramStore;
let client: Client;

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir());
  store = new DiagramStore(join(dir, 'diagrams'));
  const server = createMcpServer(store, { editorUrl: 'http://127.0.0.1:5178', cwd: dir, allowRead: [FIXTURES] });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterAll(async () => {
  await client.close();
  await cleanup();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = res.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text).join('\n');
  const images = res.content.filter((c) => c.type === 'image') as Array<{ data: string; mimeType: string }>;
  return { text, images, isError: !!res.isError };
}

function expectPng(images: Array<{ data: string; mimeType: string }>) {
  expect(images).toHaveLength(1);
  expect(images[0].mimeType).toBe('image/png');
  expect(Buffer.from(images[0].data, 'base64').subarray(1, 4).toString()).toBe('PNG');
}

async function saved(name: string) {
  const file = await store.read(name);
  const { diagram } = parse(file.source);
  expect(diagram.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { file, diagram };
}

describe('import_diagram', () => {
  it('is listed with a description that says what it reads', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'import_diagram')!;
    expect(tool.description).toMatch(/Terraform/);
    expect(Object.keys(tool.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(['from', 'name', 'source', 'path', 'values', 'releaseName', 'overwrite']));
  });

  it('imports a Terraform folder with modules, saving as the agent with the full report', async () => {
    const r = await call('import_diagram', { from: 'terraform', path: fixture('terraform-modules'), name: 'infra/tf' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Imported "infra\/tf" from the Terraform folder .*terraform-modules\/ \(2 files\) — \d+ nodes/);
    expect(r.text).toContain('Editor: http://127.0.0.1:5178/d/infra/tf');
    expect(r.text).toContain('Importer notes');
    expect(r.text).toContain('Diagnostics: none');
    expect(r.text).toContain('Structure:');
    expect(r.text).toContain('edit_diagram');
    expectPng(r.images);
    const { file, diagram } = await saved('infra/tf');
    expect(file.lastAuthor).toBe('agent');
    expect(diagram.groups.some((g) => g.id === 'module.network')).toBe(true);
    // and the history says the agent made it
    expect((await store.history('infra/tf'))[0].author).toBe('agent');
  });

  it('imports a single .tf file and inline HCL', async () => {
    let r = await call('import_diagram', { from: 'terraform', path: fixture('terraform/main.tf'), name: 'tf-file' });
    expect(r.isError).toBe(false);
    expect((await saved('tf-file')).diagram.nodes.length).toBeGreaterThan(2);
    const hcl = await readFile(fixture('terraform/main.tf'), 'utf8');
    r = await call('import_diagram', { from: 'terraform', source: hcl, name: 'tf-inline', title: 'Prod' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('from the Terraform source');
    expect((await saved('tf-inline')).diagram.title).toBe('Prod');
  });

  it('imports Kubernetes folders and files', async () => {
    let r = await call('import_diagram', { from: 'kubernetes', path: fixture('k8s-multi'), name: 'k8s/multi' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('(2 files)');
    expect((await saved('k8s/multi')).diagram.groups.map((g) => g.id)).toEqual(expect.arrayContaining(['ns.shop', 'ns.data']));
    r = await call('import_diagram', { from: 'kubernetes', path: fixture('k8s/deployment.yaml') });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Imported "deployment"/); // default name from the file
    expectPng(r.images);
  });

  it('folds Services into their workloads when asked, and suggests it in the notes', async () => {
    const svc = (n: string) => `---\napiVersion: v1\nkind: Service\nmetadata: {name: ${n}}\nspec: {selector: {app: ${n}}, ports: [{port: 80}]}\n`;
    const dep = (n: string, env = '') => `---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: ${n}}\nspec: {template: {metadata: {labels: {app: ${n}}}, spec: {containers: [{name: c, image: x${env}}]}}}\n`;
    const source = svc('web') + svc('api') + svc('db') + dep('web', ', env: [{name: API_ADDR, value: "api:80"}]') + dep('api', ', env: [{name: DB_HOST, value: "db"}]') + dep('db');
    let r = await call('import_diagram', { from: 'kubernetes', source, name: 'fold/off' });
    expect(r.text).toContain('pass foldServices: true to draw each as part of its workload');
    r = await call('import_diagram', { from: 'kubernetes', source, name: 'fold/on', foldServices: true });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/— 3 nodes, 2 edges/);
    expect(r.text).toContain('deploy.web->deploy.api');
    r = await call('import_diagram', { from: 'terraform', source: 'x', foldServices: true });
    expect(r.text).toMatch(/foldServices is for from: "kubernetes" or "helm"/);
  });

  it('imports Docker Compose from a folder, Mermaid, DOT and draw.io files', async () => {
    let r = await call('import_diagram', { from: 'compose', path: fixture('compose'), name: 'compose' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('docker-compose.yml');
    expect((await saved('compose')).diagram.title).toBe('acme-shop');

    r = await call('import_diagram', { from: 'mermaid', path: fixture('mermaid/subgraphs.mmd'), name: 'mmd', direction: 'down' });
    expect(r.isError).toBe(false);
    expect((await saved('mmd')).diagram.direction).toBe('down');

    r = await call('import_diagram', { from: 'dot', path: fixture('dot/pipeline.dot'), name: 'dot' });
    expect(r.isError).toBe(false);
    expect((await saved('dot')).diagram.groups.length).toBeGreaterThan(0);

    r = await call('import_diagram', { from: 'drawio', path: fixture('drawio/handmade.drawio'), name: 'drawio' });
    expect(r.isError).toBe(false);
    expectPng(r.images);
    expect((await saved('drawio')).file.source).toContain('layout {');

    r = await call('import_diagram', { from: 'mermaid', source: 'flowchart LR\n  a[Shop] --> b[(DB)]', name: 'mmd-inline' });
    expect(r.isError).toBe(false);
    expect((await saved('mmd-inline')).diagram.nodes.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('refuses to replace an existing diagram unless overwrite is true', async () => {
    await call('import_diagram', { from: 'mermaid', source: 'flowchart LR\n  a --> b', name: 'dup' });
    let r = await call('import_diagram', { from: 'mermaid', source: 'flowchart LR\n  x --> y', name: 'dup' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/already exists.*Nothing was saved[\s\S]*overwrite: true/);
    r = await call('import_diagram', { from: 'mermaid', source: 'flowchart LR\n  x --> y', name: 'dup', overwrite: true });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Replaced "dup"/);
    expect((await store.read('dup')).source).toContain('x -> y');
  });

  it('explains bad arguments and empty input without saving', async () => {
    let r = await call('import_diagram', { from: 'mermaid', name: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/exactly one of source .* or path/);
    r = await call('import_diagram', { from: 'mermaid', source: 'a', path: 'b', name: 'x' });
    expect(r.isError).toBe(true);
    r = await call('import_diagram', { from: 'kubernetes', source: 'foo: bar', name: 'empty' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Nothing was imported .*nothing to draw[\s\S]*kind\/apiVersion/);
    expect(await store.exists('empty')).toBe(false);
    r = await call('import_diagram', { from: 'terraform', path: 'nope/missing', name: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/doesn't exist[\s\S]*Hint: Paths are relative to/);
    r = await call('import_diagram', { from: 'mermaid', path: fixture('dot'), name: 'x' });
    expect(r.text).toMatch(/is a folder/);
    r = await call('import_diagram', { from: 'kubernetes', source: 'a', values: ['v.yaml'] });
    expect(r.text).toMatch(/for from: "helm" only/);
  });

  it('only reads files of the format and never Diagrammar\'s history folder', async () => {
    await writeFile(join(dir, '.env'), 'SECRET=1');
    await writeFile(join(dir, 'id_rsa'), 'KEY');
    await writeFile(join(dir, 'notes.txt'), 'x');
    let r = await call('import_diagram', { from: 'mermaid', path: '.env', name: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/hidden file/);
    r = await call('import_diagram', { from: 'mermaid', path: 'notes.txt', name: 'x' });
    expect(r.text).toMatch(/isn't a Mermaid file[\s\S]*\.mmd or \.mermaid/);
    r = await call('import_diagram', { from: 'kubernetes', path: 'id_rsa', name: 'x' });
    expect(r.isError).toBe(true);
    // a file named like a manifest that links to a key file
    await symlink(join(dir, 'id_rsa'), join(dir, 'k8s.yaml'));
    r = await call('import_diagram', { from: 'kubernetes', path: 'k8s.yaml', name: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/isn't a Kubernetes file/);
    expect(r.text).not.toContain('KEY');

    await call('import_diagram', { from: 'mermaid', source: 'flowchart LR\n  a --> b', name: 'hist' });
    r = await call('import_diagram', { from: 'kubernetes', path: 'diagrams/.diagrammar', name: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/history folder/);
    r = await call('import_diagram', { from: 'kubernetes', path: 'diagrams/../diagrams/.diagrammar/history/hist', name: 'x' });
    expect(r.text).toMatch(/history folder/);
    // through a symlink too
    await symlink(join(dir, 'diagrams', '.diagrammar'), join(dir, 'sneaky'));
    r = await call('import_diagram', { from: 'kubernetes', path: 'sneaky', name: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/history folder/);
    // and the pre-rename .flowdraft folder
    await mkdir(join(dir, 'diagrams', '.flowdraft', 'history'), { recursive: true });
    r = await call('import_diagram', { from: 'kubernetes', path: 'diagrams/.flowdraft/history', name: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/history folder/);
  });
});

describe('import_diagram only reads inside its folders', () => {
  it('refuses paths outside cwd, the workspace and --allow-read folders, also through symlinks', async () => {
    const { dir: outside, cleanup: done } = await tempDir();
    try {
      await writeFile(join(outside, 'main.tf'), 'resource "aws_s3_bucket" "b" {}');
      await mkdir(join(outside, '.aws'), { recursive: true });
      await writeFile(join(outside, '.aws', 'creds.json'), '{"secret": "SHHH"}');
      let r = await call('import_diagram', { from: 'terraform', path: join(outside, 'main.tf'), name: 'x' });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/outside the folders this server may read[\s\S]*pass its text as source[\s\S]*--allow-read/);
      r = await call('import_diagram', { from: 'terraform', path: '../' + outside.split('/').pop() + '/main.tf', name: 'x' });
      expect(r.text).toMatch(/outside the folders/);
      await symlink(outside, join(dir, 'elsewhere'));
      r = await call('import_diagram', { from: 'terraform', path: 'elsewhere', name: 'x' });
      expect(r.text).toMatch(/outside the folders/);
      r = await call('import_diagram', { from: 'helm', path: 'elsewhere', name: 'x' });
      expect(r.isError).toBe(true);

      // with the folder allowed, its files are read, but hidden ones still aren't
      const s2 = new DiagramStore(join(dir, 'diagrams2'));
      const server = createMcpServer(s2, { cwd: dir, allowRead: [outside] });
      const [a, b] = InMemoryTransport.createLinkedPair();
      const c2 = new Client({ name: 'test', version: '1.0.0' });
      await Promise.all([server.connect(a), c2.connect(b)]);
      const call2 = async (args: Record<string, unknown>) => {
        const res = (await c2.callTool({ name: 'import_diagram', arguments: args })) as CallToolResult;
        return res.content.filter((x) => x.type === 'text').map((x) => (x as { text: string }).text).join('\n');
      };
      expect(await call2({ from: 'terraform', path: join(outside, 'main.tf'), name: 'ok' })).toMatch(/^Imported "ok"/);
      expect(await call2({ from: 'kubernetes', path: join(outside, '.aws', 'creds.json'), name: 'x' })).toMatch(/hidden folder \(\.aws\)/);
      const tools = await c2.listTools();
      expect(tools.tools.find((t) => t.name === 'import_diagram')!.description).toContain(outside);
      await c2.close();
    } finally {
      await done();
    }
  });

  it('leaves the working directory out when it is / or the home folder', () => {
    expect(defaultReadRoots('/', '/srv/diagrams')).toEqual(['/srv/diagrams']);
    expect(defaultReadRoots(homedir(), join(homedir(), 'diagrams'))).toEqual([join(homedir(), 'diagrams')]);
    expect(defaultReadRoots('/work/app', '/work/app/diagrams', ['../infra'])).toEqual(['/work/app', '/work/app/diagrams', '/work/infra']);
  });

  it('stops a walk of a huge tree after maxEntries', async () => {
    const root = join(dir, 'wide');
    await mkdir(root, { recursive: true });
    for (let i = 0; i < 30; i++) await writeFile(join(root, `f${String(i).padStart(2, '0')}.tf`), `resource "aws_s3_bucket" "b${i}" {}\n`);
    await mkdir(join(root, 'zz'), { recursive: true });
    await writeFile(join(root, 'zz', 'late.tf'), 'resource "aws_s3_bucket" "late" {}');
    const res = await readImportPath('terraform', 'wide', { cwd: dir, limits: { maxEntries: 31 } });
    expect(res.files).toHaveLength(30);
    expect(res.notes.join('\n')).toMatch(/Stopped searching after 31 folder entries/);
  });
});

describe('reading import paths', () => {
  it('limits file count, file size and depth, skipping dot-folders and outside symlinks', async () => {
    const root = join(dir, 'many');
    await mkdir(join(root, '.terraform', 'modules'), { recursive: true });
    await mkdir(join(root, 'a', 'b', 'c'), { recursive: true });
    for (let i = 0; i < 5; i++) await writeFile(join(root, `r${i}.tf`), `resource "aws_s3_bucket" "b${i}" {}\n`);
    await writeFile(join(root, '.terraform', 'modules', 'x.tf'), 'resource "aws_s3_bucket" "hidden" {}');
    await writeFile(join(root, 'a', 'b', 'c', 'deep.tf'), 'resource "aws_s3_bucket" "deep" {}');
    await writeFile(join(root, 'big.tf'), `# ${'x'.repeat(2000)}\n`);
    await writeFile(join(root, 'notes.md'), 'ignored');
    await writeFile(join(dir, 'outside.tf'), 'resource "aws_s3_bucket" "outside" {}');
    await symlink(join(dir, 'outside.tf'), join(root, 'link.tf'));

    const res = await readImportPath('terraform', 'many', { cwd: dir, limits: { maxFiles: 3, maxFileBytes: 1000, maxDepth: 1 } });
    expect(res.isDir).toBe(true);
    expect(res.files.map((f) => f.path)).toEqual(['r0.tf', 'r1.tf', 'r2.tf']);
    const notes = res.notes.join('\n');
    expect(notes).toMatch(/big\.tf: .* over the 1 KB limit per file/);
    expect(notes).toMatch(/link\.tf: a symbolic link to outside the folder/);
    expect(notes).toMatch(/first 3 files; \d+ more were skipped/);
    expect(notes).toMatch(/more than 1 levels deep/);
    expect(res.files.some((f) => f.path.includes('.terraform'))).toBe(false);

    const all = await readImportPath('terraform', 'many', { cwd: dir, limits: { maxTotalBytes: 150 } });
    expect(all.notes.join('\n')).toMatch(/limit in total/);
  });

  it('leaves Helm charts out of a Kubernetes import and points at helm', async () => {
    const root = join(dir, 'kdeploy');
    const chart = join(root, 'charts', 'kchart');
    await mkdir(join(chart, 'templates'), { recursive: true });
    await writeFile(join(chart, 'Chart.yaml'), 'apiVersion: v2\nname: kchart\nversion: 0.1.0\n');
    await writeFile(join(chart, 'values.yaml'), 'x: 1\n');
    await writeFile(join(chart, 'templates', 'cm.yaml'), 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: {{ .Release.Name }}\n');
    await writeFile(join(root, 'cm.yaml'), 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: plain\n');
    const res = await readImportPath('kubernetes', 'kdeploy', { cwd: dir });
    expect(res.files.map((f) => f.path)).toEqual(['cm.yaml']);
    expect(res.notes.join('\n')).toMatch(/Left out a Helm chart \(kdeploy\/charts\/kchart\).*from: "helm" and path: "kdeploy\/charts\/kchart"/);
    await expect(readImportPath('kubernetes', chart, { cwd: dir })).rejects.toMatchObject({ message: expect.stringMatching(/is a Helm chart/), hint: expect.stringMatching(/from: "helm"/) });
    await expect(readImportPath('kubernetes', join(root, 'charts'), { cwd: dir })).rejects.toMatchObject({ hint: expect.stringMatching(/only holds Helm charts/) });
  });

  it('names imports after the file, folder or chart', () => {
    expect(suggestName('terraform', '/x/infra/main.tf')).toBe('x/infra');
    expect(suggestName('terraform', '/x/network')).toBe('network');
    expect(suggestName('compose', '/x/shop/docker-compose.yml')).toBe('shop');
    expect(suggestName('kubernetes', '/x/My Deploy.yaml')).toBe('my-deploy');
    expect(suggestName('helm', '/x/c', 'nginx')).toBe('nginx');
    expect(suggestName('mermaid')).toBe('imported-mermaid');
    // generic folder names get the project in front, so two projects' "terraform" don't clash
    expect(suggestName('terraform', '/src/microservices-demo/terraform')).toBe('microservices-demo/terraform');
    expect(suggestName('terraform', '/src/shop/infra/main.tf')).toBe('shop/infra');
    expect(suggestName('kubernetes', '/src/shop/kubernetes-manifests')).toBe('shop/kubernetes-manifests');
    expect(suggestName('kubernetes', '/src/shop/k8s/deploy.yaml')).toBe('deploy');
  });

  it('splits helm template output per template', () => {
    const files = splitHelmOutput('---\n# Source: demo/templates/a.yaml\nkind: A\n---\n# Source: demo/templates/b.yaml\nkind: B\n---\n# Source: demo/templates/a.yaml\nkind: A2\n');
    expect(files.map((f) => f.path)).toEqual(['demo/templates/a.yaml', 'demo/templates/b.yaml']);
    expect(files[0].content).toContain('A2');
  });
});

// --- helm ---------------------------------------------------------------------

async function writeChart(root: string) {
  await mkdir(join(root, 'templates'), { recursive: true });
  await writeFile(join(root, 'Chart.yaml'), 'apiVersion: v2\nname: shop\nversion: 0.1.0\n');
  await writeFile(join(root, 'values.yaml'), 'replicas: 1\ningress:\n  enabled: false\n');
  await writeFile(
    join(root, 'templates', 'app.yaml'),
    `apiVersion: apps/v1
kind: Deployment
metadata:
  name: {{ .Release.Name }}-web
spec:
  replicas: {{ .Values.replicas }}
  selector: { matchLabels: { app: web } }
  template:
    metadata: { labels: { app: web } }
    spec:
      containers:
        - name: web
          image: nginx:1.27
          ports: [{ containerPort: 80 }]
---
apiVersion: v1
kind: Service
metadata:
  name: {{ .Release.Name }}-web
spec:
  selector: { app: web }
  ports: [{ port: 80 }]
{{- if .Values.ingress.enabled }}
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: {{ .Release.Name }}-web
spec:
  rules:
    - host: shop.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend: { service: { name: {{ .Release.Name }}-web, port: { number: 80 } } }
{{- end }}
`,
  );
  await writeFile(join(root, 'values-prod.yaml'), 'replicas: 3\n');
}

const localHelm = join(homedir(), '.local', 'bin', 'helm');
const helmBin = process.env.DIAGRAMMAR_HELM || (await findHelm()) || (existsSync(localHelm) ? localHelm : undefined);

describe('import_diagram from: helm', () => {
  const envHelm = process.env.DIAGRAMMAR_HELM;
  afterEach(() => {
    if (envHelm === undefined) delete process.env.DIAGRAMMAR_HELM;
    else process.env.DIAGRAMMAR_HELM = envHelm;
  });

  it('says how to proceed when helm is not installed', async () => {
    await writeChart(join(dir, 'chart-nohelm'));
    process.env.DIAGRAMMAR_HELM = join(dir, 'no-such-helm');
    const r = await call('import_diagram', { from: 'helm', path: 'chart-nohelm', name: 'h' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/helm command, and it isn't installed/);
    expect(r.text).toMatch(/Install helm .*helm template <release> <chart> > rendered\.yaml.*from: "kubernetes"/);
    expect(await store.exists('h')).toBe(false);
  });

  it('wants a chart on disk, not source', async () => {
    const r = await call('import_diagram', { from: 'helm', source: 'x', name: 'h' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/pass path/);
  });

  it('runs helm without plugins and passes only values files', async () => {
    // A stand-in helm that prints its plugin setting and arguments as a ConfigMap.
    const fake = join(dir, 'fake-helm.sh');
    await writeFile(fake, '#!/bin/sh\necho "# Source: c/templates/x.yaml"\necho "apiVersion: v1"\necho "kind: ConfigMap"\necho "metadata:"\necho "  name: plugins-off-$HELM_NO_PLUGINS"\n', { mode: 0o755 });
    process.env.DIAGRAMMAR_HELM = fake;
    await writeChart(join(dir, 'chart-fake'));
    let r = await call('import_diagram', { from: 'helm', path: 'chart-fake', name: 'fake' });
    expect(r.isError).toBe(false);
    expect((await store.read('fake')).source).toContain('plugins-off-1');
    await writeFile(join(dir, 'id_ed25519'), 'KEY');
    r = await call('import_diagram', { from: 'helm', path: 'chart-fake', values: ['id_ed25519'], name: 'fake2' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/isn't a values file/);
  });

  it('refuses a chart with a symlink that leaves it (helm would render the linked file)', async () => {
    process.env.DIAGRAMMAR_HELM = helmBin ?? join(dir, 'fake-helm.sh');
    await writeChart(join(dir, 'chart-link'));
    await writeFile(join(dir, 'secret.txt'), 'TOPSECRET');
    await mkdir(join(dir, 'chart-link', 'files'), { recursive: true });
    await symlink(join(dir, 'secret.txt'), join(dir, 'chart-link', 'files', 'key'));
    await writeFile(join(dir, 'chart-link', 'templates', 'leak.yaml'), 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: {{ .Files.Get "files/key" | trim | lower }}\n');
    const r = await call('import_diagram', { from: 'helm', path: 'chart-link', name: 'leak' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/symbolic link that leaves the chart \(files\/key\)/);
    expect(r.text.toLowerCase()).not.toContain('topsecret');
    expect(await store.exists('leak')).toBe(false);
  });

  it.skipIf(!helmBin)('renders a chart with helm template, values and a release name', async () => {
    process.env.DIAGRAMMAR_HELM = helmBin!;
    await writeChart(join(dir, 'chart'));
    let r = await call('import_diagram', {
      from: 'helm',
      path: 'chart',
      values: ['chart/values-prod.yaml'],
      valuesYaml: 'ingress:\n  enabled: true\n',
      releaseName: 'prod',
      namespace: 'shop',
    });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Imported "shop" from the Helm chart chart \(helm template, release "prod": 1 template rendered\)/);
    expect(r.text).toContain('Title: shop (Helm chart)');
    expectPng(r.images);
    const { file, diagram } = await saved('shop');
    expect(file.source).toContain('prod-web');
    expect(diagram.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['deploy.prod-web', 'svc.prod-web', 'ing.prod-web']));
    expect(file.source).toMatch(/×3|3 replicas|replicas/);

    // helm's own errors come back with a hint
    await writeFile(join(dir, 'chart', 'templates', 'bad.yaml'), '{{ .Values.nope.missing }}\n');
    r = await call('import_diagram', { from: 'helm', path: 'chart', name: 'bad' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/helm template failed:[\s\S]*nil pointer|helm template failed/);
    r = await call('import_diagram', { from: 'helm', path: 'chart', releaseName: '--post-renderer=/bin/sh', name: 'bad' });
    expect(r.text).toMatch(/Invalid release name/);
    r = await call('import_diagram', { from: 'helm', path: dir, name: 'bad' });
    expect(r.text).toMatch(/has no Chart\.yaml/);

    // default release name: the chart's, so objects are named "shop-web", not "release-shop-web"
    await writeFile(join(dir, 'chart', 'templates', 'bad.yaml'), '');
    await writeFile(join(dir, 'chart', 'templates', 'tests.yaml'), 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: probe\n  annotations: { "helm.sh/hook": test }\nspec: { containers: [{ name: t, image: busybox }] }\n');
    r = await call('import_diagram', { from: 'helm', path: 'chart', name: 'shop2' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('release "shop"');
    const shop2 = (await store.read('shop2')).source;
    expect(shop2).toContain('shop-web');
    expect(shop2).not.toContain('probe'); // helm test hooks are skipped
  });
});

// --- HTTP ---------------------------------------------------------------------

describe('POST /api/import', () => {
  it('creates a diagram from text and reports warnings', async () => {
    const app = createApp({ store, webDir: join(dir, 'noweb') });
    const post = (json: unknown) => app.request('/api/import', { method: 'POST', body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } });
    let res = await post({ from: 'compose', source: await readFile(fixture('compose/docker-compose.yml'), 'utf8') });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ name: 'imported-compose', version: expect.any(String), warnings: expect.any(Array), errors: 0 });
    expect((await store.read('imported-compose')).lastAuthor).toBe('user');
    res = await post({ from: 'compose', source: await readFile(fixture('compose/docker-compose.yml'), 'utf8') });
    expect((await res.json()).name).toBe('imported-compose-2');

    // a body over the limit is refused while it streams in
    const huge = await app.request('/api/import', { method: 'POST', body: JSON.stringify({ from: 'mermaid', source: 'x'.repeat(11 * 1024 * 1024) }), headers: { 'Content-Type': 'application/json' } });
    expect(huge.status).toBe(413);
    expect(await huge.json()).toMatchObject({ code: 'too_large', hint: expect.stringMatching(/at most 5 MB/) });

    res = await post({ from: 'k8s', source: await readFile(fixture('k8s/deployment.yaml'), 'utf8'), name: 'web/k8s' });
    expect(res.status).toBe(201);
    expect((await res.json()).name).toBe('web/k8s');
    res = await post({ from: 'drawio', source: await readFile(fixture('drawio/handmade.drawio'), 'utf8'), name: 'web/k8s' });
    expect(res.status).toBe(409);
    res = await post({ from: 'drawio', source: await readFile(fixture('drawio/handmade.drawio'), 'utf8'), name: 'web/k8s', overwrite: true });
    expect(res.status).toBe(201);

    res = await post({ from: 'helm', source: 'x' });
    expect(res.status).toBe(400);
    expect((await res.json()).hint).toMatch(/kubernetes/);
    res = await post({ from: 'visio', source: 'x' });
    expect(res.status).toBe(400);
    expect((await res.json()).hint).toMatch(/mermaid, dot, drawio/);
    res = await post({ from: 'kubernetes', source: 'foo: 1' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'empty_import' });
    res = await post({ from: 'mermaid' });
    expect(res.status).toBe(400);
  });

  it('takes rbac, foldServices and keepGlue like import_diagram', async () => {
    const app = createApp({ store, webDir: join(dir, 'noweb') });
    const post = (json: unknown) => app.request('/api/import', { method: 'POST', body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } });
    const nodes = async (res: Response) => {
      expect(res.status).toBe(201);
      return parse((await store.read((await res.json()).name)).source).diagram.nodes.length;
    };
    const rbac =
      'apiVersion: v1\nkind: ServiceAccount\nmetadata: {name: app}\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata: {name: reader}\nrules: []\n---\n' +
      'apiVersion: rbac.authorization.k8s.io/v1\nkind: RoleBinding\nmetadata: {name: app-reader}\nroleRef: {kind: Role, name: reader, apiGroup: rbac.authorization.k8s.io}\nsubjects: [{kind: ServiceAccount, name: app}]\n---\n' +
      'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: web}\nspec: {template: {metadata: {labels: {app: web}}, spec: {serviceAccountName: app, containers: [{name: c, image: x}]}}}\n';
    expect(await nodes(await post({ from: 'kubernetes', source: rbac, name: 'flags/rbac-off' }))).toBe(1);
    expect(await nodes(await post({ from: 'kubernetes', source: rbac, name: 'flags/rbac-on', rbac: true }))).toBe(4);

    const svc = (n: string) => `---\napiVersion: v1\nkind: Service\nmetadata: {name: ${n}}\nspec: {selector: {app: ${n}}, ports: [{port: 80}]}\n`;
    const dep = (n: string) => `---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: ${n}}\nspec: {template: {metadata: {labels: {app: ${n}}}, spec: {containers: [{name: c, image: x}]}}}\n`;
    const k8s = svc('web') + svc('api') + dep('web') + dep('api');
    expect(await nodes(await post({ from: 'k8s', source: k8s, name: 'flags/fold-off' }))).toBe(4);
    expect(await nodes(await post({ from: 'k8s', source: k8s, name: 'flags/fold-on', foldServices: true }))).toBe(2);

    const tf = 'resource "aws_iam_role" "r" { name = "r" }\nresource "aws_lambda_function" "f" { role = aws_iam_role.r.arn }\nresource "aws_iam_role_policy_attachment" "a" {\n  role = aws_iam_role.r.name\n  policy_arn = "arn:aws:iam::aws:policy/x"\n}\n';
    expect(await nodes(await post({ from: 'terraform', source: tf, name: 'flags/glue-off' }))).toBe(2);
    expect(await nodes(await post({ from: 'tf', source: tf, name: 'flags/glue-on', keepGlue: true }))).toBe(3);

    let res = await post({ from: 'terraform', source: tf, rbac: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/rbac is for from: "kubernetes"; from is "terraform"/);
    res = await post({ from: 'kubernetes', source: k8s, keepGlue: true });
    expect(res.status).toBe(400);
    res = await post({ from: 'kubernetes', source: k8s, foldServices: 'yes' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/"foldServices" must be true or false/);
  });
});

describe('import sql', () => {
  it('import_diagram reads a migrations folder in file-name order into an ER diagram, skipping down migrations', async () => {
    const r = await call('import_diagram', { from: 'sql', path: fixture('sql-migrations'), name: 'db/blog' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Imported "db\/blog" from the SQL folder .*sql-migrations\/ \(4 files\)/);
    expect(r.text).toMatch(/Skipped 1 down migration/);
    expectPng(r.images);
    const { diagram } = await saved('db/blog');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.kind).toBe('er');
    expect(diagram.nodes.map((n) => n.id)).toEqual(['users', 'posts', 'comments', 'tags', 'post_tags']);
    expect(diagram.nodes[0].rows!.map((r) => r.name)).toEqual(['id', 'email', 'username', 'password_hash', 'created_at', 'avatar_url']);
    expect(diagram.edges.map((e) => `${e.from}.${e.fromRow}->${e.to}.${e.toRow}`)).toContain('post_tags.tag_id->tags.id');
  });

  it('import_diagram takes SQL source and lists sql as a format', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'import_diagram')!;
    expect(tool.description).toContain('SQL DDL (CREATE TABLE) or a folder of migrations → an ER diagram');
    const r = await call('import_diagram', { from: 'sql', source: 'CREATE TABLE a (id int primary key); CREATE TABLE b (a_id int references a);', name: 'sql-inline' });
    expect(r.isError).toBe(false);
    expect((await saved('sql-inline')).file.source).toBe('kind er\n\na {\n  id: int [pk]\n}\n\nb {\n  a_id: int [fk, null]\n}\n\nb.a_id -> a.id\n');
    const empty = await call('import_diagram', { from: 'sql', source: 'SELECT 1;' });
    expect(empty.isError).toBe(true);
    expect(empty.text).toMatch(/No CREATE TABLE statements found/);
  });

  it('reads only .sql files, and names the diagram after the folder', async () => {
    const res = await readImportPath('sql', fixture('sql-migrations'), { cwd: dir });
    expect(res.files.map((f) => f.path)).toEqual(['001_create_users.down.sql', '001_create_users.up.sql', '002_create_posts_comments.up.sql', '010_tags.up.sql']);
    await expect(readImportPath('sql', fixture('sql-migrations/README.md'), { cwd: dir })).rejects.toMatchObject({ hint: expect.stringMatching(/\.sql files \(or a folder of them\)/) });
    expect(suggestName('sql', '/src/blog')).toBe('blog');
    expect(suggestName('sql', '/src/shop/db/schema.sql')).toBe('schema');
    expect(suggestName('sql', '/src/shop/migrations')).toBe('shop/migrations');
  });

  it('POST /api/import takes from: "sql" (and aliases such as postgres)', async () => {
    const app = createApp({ store, webDir: join(dir, 'noweb') });
    const post = (json: unknown) => app.request('/api/import', { method: 'POST', body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } });
    let res = await post({ from: 'sql', source: 'CREATE TABLE users (id serial primary key, email text not null unique);', name: 'sql-http' });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ name: 'sql-http', errors: 0 });
    expect((await store.read('sql-http')).source).toContain('email: text [unique]');
    res = await post({ from: 'postgres', source: 'CREATE TABLE t (id int);', name: 'sql-alias' });
    expect(res.status).toBe(201);
    res = await post({ from: 'sql', source: 'CREATE INDEX i ON t (a);' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'empty_import', hint: expect.stringMatching(/No CREATE TABLE/) });
  });
});

describe('import stepfunctions', () => {
  it('import_diagram reads an Amazon States Language file into a state machine', async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'import_diagram')!;
    expect(tool.description).toContain('AWS Step Functions');
    expect(JSON.stringify(tool.inputSchema)).toContain('stepfunctions');
    const r = await call('import_diagram', { from: 'stepfunctions', path: fixture('stepfunctions/order-processing.asl.json'), name: 'flows/order' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/^Imported "flows\/order" from the Step Functions .*order-processing\.asl\.json/);
    expectPng(r.images);
    const { diagram } = await saved('flows/order');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.kind).toBe('state');
    expect(diagram.groups.map((g) => g.id)).toEqual(['fulfill_order', 'fulfill_order_b1', 'fulfill_order_b2', 'ship_items']);
    expect(diagram.nodes.find((n) => n.id === 'check_amount')!.shape).toBe('choice');
    // The example id in its "Next:" note is a real state, never a [*] node no edit takes.
    expect(r.text).not.toMatch(/e\.g\. "[^"]*_(start|end)"/);
  });

  it('import_diagram takes a SAM template as source, and the sfn alias', async () => {
    const r = await call('import_diagram', { from: 'stepfunctions', source: await readFile(fixture('stepfunctions/sam-template.yaml'), 'utf8'), name: 'flows/report' });
    expect(r.isError).toBe(false);
    expect((await saved('flows/report')).file.source).toContain('build_report: BuildReport [icon: aws:lambda, sublabel: Lambda: ReportFunction · retry\u00a0×2]');
    const empty = await call('import_diagram', { from: 'stepfunctions', source: '{"hello": 1}' });
    expect(empty.isError).toBe(true);
    expect(empty.text).toMatch(/No Step Functions state machine found/);
  });

  it('reads .json and .yaml files only, and names the diagram after the file', async () => {
    const res = await readImportPath('stepfunctions', fixture('stepfunctions/order-processing.asl.json'), { cwd: dir });
    expect(res.files.map((f) => f.path)).toEqual(['order-processing.asl.json']);
    await expect(readImportPath('stepfunctions', fixture('sql-migrations/README.md'), { cwd: dir })).rejects.toMatchObject({ hint: expect.stringMatching(/\.asl\.json/) });
    await expect(readImportPath('stepfunctions', fixture('stepfunctions'), { cwd: dir })).rejects.toMatchObject({ message: expect.stringMatching(/is a folder/) });
    expect(suggestName('stepfunctions', '/src/shop/statemachine/order.asl.json')).toBe('order');
    expect(suggestName('stepfunctions', '/src/shop/statemachine')).toBe('shop/statemachine');
  });

  it('POST /api/import takes from: "stepfunctions" (and aliases such as sfn and asl)', async () => {
    const app = createApp({ store, webDir: join(dir, 'noweb') });
    const post = (json: unknown) => app.request('/api/import', { method: 'POST', body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } });
    const def = JSON.stringify({ StartAt: 'Hello', States: { Hello: { Type: 'Pass', End: true } } });
    let res = await post({ from: 'stepfunctions', source: def, name: 'sfn-http' });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ name: 'sfn-http', errors: 0 });
    expect((await store.read('sfn-http')).source).toContain('[*] -> hello');
    for (const alias of ['sfn', 'asl', 'step-functions']) {
      res = await post({ from: alias, source: def, name: `sfn-${alias}` });
      expect(res.status).toBe(201);
    }
    res = await post({ from: 'stepfunctions', source: 'Resources: {}' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'empty_import', hint: expect.stringMatching(/No Step Functions state machine/) });
  });
});
