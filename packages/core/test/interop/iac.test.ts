import { describe, expect, it } from 'vitest';
import { iconForImage, importDockerCompose, importKubernetes, importTerraform, knownImportIcons, parseHcl, prettyTerraformType } from '../../src/index.js';
import { edgeIds, fixture, fixtureFiles, iconExists, parentOf, parseClean } from './helpers.js';

describe('importKubernetes', () => {
  it('imports the reference repo manifest (Deployment, Service, ConfigMap, Secret, PVC, Ingress)', () => {
    const { source, warnings } = importKubernetes(fixtureFiles('k8s'));
    expect(warnings).toEqual([]);
    const d = parseClean(source);
    expect(d.title).toBe('Kubernetes: production');
    expect(d.groups.map((g) => [g.id, g.label, g.kind])).toEqual([['ns.production', 'production', 'namespace']]);
    expect(d.nodes.map((n) => n.id).sort()).toEqual(['cm.web-config', 'deploy.web-app', 'ing.web-ingress', 'pvc.web-pvc', 'secret.web-secrets', 'svc.web-service']);
    for (const n of d.nodes) expect(n.parent).toBe('ns.production');
    expect(edgeIds(d)).toEqual(
      ['ing.web-ingress->svc.web-service', 'svc.web-service->deploy.web-app', 'deploy.web-app->cm.web-config', 'deploy.web-app->secret.web-secrets', 'deploy.web-app->pvc.web-pvc'].sort(),
    );
    const n = (id: string) => d.nodes.find((x) => x.id === id)!;
    // every kind is drawn as its Kubernetes community icon
    expect(n('deploy.web-app')).toMatchObject({ icon: 'k8s:deploy', shape: 'icon', label: 'web-app', sublabel: 'Deployment ×3' });
    expect(n('pvc.web-pvc').icon).toBe('k8s:pvc');
    expect(n('svc.web-service').icon).toBe('k8s:svc');
    expect(n('ing.web-ingress').icon).toBe('k8s:ing');
    expect(n('cm.web-config').icon).toBe('k8s:cm');
    expect(n('secret.web-secrets').icon).toBe('k8s:secret');
    expect(d.groups[0].icon).toBeUndefined(); // a namespace's kind draws its "ns" chip
    expect(n('svc.web-service')).toMatchObject({ label: 'web-service', sublabel: 'ClusterIP :80' });
    expect(d.edges.find((e) => e.to === 'cm.web-config')!.style).toBe('dashed');
  });

  it('groups several namespaces and follows env refs, HPA, StatefulSet claims, CronJobs and service accounts', () => {
    const { source, warnings } = importKubernetes(fixtureFiles('k8s-multi'));
    const d = parseClean(source);
    expect(d.groups.map((g) => g.id).sort()).toEqual(['ns.data', 'ns.monitoring', 'ns.shop']);
    expect(parentOf(d, 'sts.postgres')).toBe('ns.data');
    const ids = edgeIds(d);
    expect(ids).toEqual(
      expect.arrayContaining([
        'ing.shop->svc.frontend',
        'ing.shop->svc.api',
        'svc.frontend->deploy.frontend',
        'svc.api->deploy.api',
        'deploy.api->secret.db-credentials',
        'deploy.api->cm.flags',
        'hpa.api->deploy.api',
        'cronjob.nightly-report->secret.db-credentials',
        'svc.postgres->sts.postgres',
        'sts.postgres->pvc.pgdata-postgres',
      ]),
    );
    expect(d.edges.find((e) => e.id === 'ing.shop->svc.api')!.label).toBe('/api');
    expect(d.edges.find((e) => e.id === 'hpa.api->deploy.api')!.label).toBe('scales');
    const n = (id: string) => d.nodes.find((x) => x.id === id)!;
    expect(n('cronjob.nightly-report')).toMatchObject({ label: 'nightly-report', sublabel: 'CronJob 0 3 * * *' });
    expect(n('ds.node-exporter').icon).toBe('k8s:ds');
    expect(n('sts.postgres').icon).toBe('k8s:sts');
    expect(n('deploy.api').icon).toBe('k8s:deploy');
    expect(n('cronjob.nightly-report').icon).toBe('k8s:cronjob');
    expect(n('hpa.api').icon).toBe('k8s:hpa');
    expect(n('pvc.pgdata-postgres').icon).toBe('k8s:pvc');
    expect(n('deploy.api').note).toMatch(/image: /); // the image is kept in the note
    expect(n('hpa.api')).toMatchObject({ label: 'api', sublabel: 'HPA 3–12' });
    // a ServiceAccount only one workload uses is noted on it rather than drawn
    expect(d.nodes.some((x) => x.id === 'sa.api')).toBe(false);
    expect(n('deploy.api').note).toMatch(/serviceAccount: api/);
    expect(d.nodes.some((x) => x.id.includes('reader'))).toBe(false);
    expect(warnings.join(' ')).toMatch(/RBAC/);
    expect(importKubernetes(fixtureFiles('k8s-multi'), { rbac: true }).source).toContain('reader');
  });

  it('accepts a YAML string and List kinds, and points Helm templates at helm template', () => {
    const list = importKubernetes('apiVersion: v1\nkind: List\nitems:\n  - apiVersion: v1\n    kind: ConfigMap\n    metadata: { name: a }\n');
    expect(parseClean(list.source).nodes.map((n) => n.id)).toEqual(['cm.a']);
    expect(parseClean(list.source).groups).toEqual([]); // only the default namespace: no group
    const helm = importKubernetes([{ path: 'templates/deploy.yaml', content: 'metadata:\n  name: {{ .Release.Name }}' }]);
    expect(helm.warnings[0]).toMatch(/helm template/);
    const bad = importKubernetes('kind: [');
    expect(bad.warnings[0]).toMatch(/YAML error/);
  });

  it('draws calls to Services named in env values', () => {
    const svc = (name: string, app: string) => `---\napiVersion: v1\nkind: Service\nmetadata: {name: ${name}, namespace: shop}\nspec: {selector: {app: ${app}}, ports: [{port: 80}]}\n`;
    const dep = (name: string, env: Record<string, string>) =>
      `---\napiVersion: apps/v1\nkind: Deployment\nmetadata: {name: ${name}, namespace: shop}\nspec:\n  template:\n    metadata: {labels: {app: ${name}}}\n    spec:\n      containers:\n      - name: c\n        image: x\n        env:\n${Object.entries(env)
        .map(([k, v]) => `        - {name: ${k}, value: "${v}"}`)
        .join('\n')}\n`;
    const yaml =
      svc('frontend', 'frontend') +
      svc('cart', 'cart') +
      svc('catalog', 'catalog') +
      svc('redis', 'redis') +
      dep('frontend', { CART_ADDR: 'cart:7070', CATALOG_URL: 'http://catalog.shop.svc.cluster.local/v1', SELF: 'frontend:80', MODE: 'redis' }) +
      dep('cart', { REDIS_HOST: 'redis', GREETING: 'cart' }) +
      dep('catalog', {}) +
      dep('redis', {});
    const d = parseClean(importKubernetes(yaml).source);
    const calls = edgeIds(d).filter((e) => e.startsWith('deploy.'));
    // MODE=redis isn't an address variable; GREETING=cart neither; SELF points at its own Service
    expect(calls).toEqual(['deploy.cart->svc.redis', 'deploy.frontend->svc.cart', 'deploy.frontend->svc.catalog']);
    // container args, and NetworkPolicies point at the workloads they select
    const more = importKubernetes(
      yaml.replace('image: x\n        env:\n', 'image: x\n        args: ["--cache=redis:6379", "--verbose"]\n        env:\n') +
        '---\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata: {name: lock, namespace: shop}\nspec: {podSelector: {matchLabels: {app: redis}}}\n',
    );
    const ids = edgeIds(parseClean(more.source));
    expect(ids).toContain('deploy.frontend->svc.redis');
    expect(ids).toContain('netpol.lock->deploy.redis');

    // foldServices: each ClusterIP Service is drawn as its workload, calls go workload → workload
    const plain = importKubernetes(yaml);
    expect(plain.warnings.join('\n')).toMatch(/4 ClusterIP Services each front one workload; pass \{ foldServices: true \}/);
    const folded = importKubernetes(
      yaml + '---\napiVersion: v1\nkind: Service\nmetadata: {name: public, namespace: shop}\nspec: {type: LoadBalancer, selector: {app: frontend}, ports: [{port: 443, targetPort: 80}]}\n',
      { foldServices: true },
    );
    const fd = parseClean(folded.source);
    expect(fd.nodes.map((n) => n.id).sort()).toEqual(['deploy.cart', 'deploy.catalog', 'deploy.frontend', 'deploy.redis', 'svc.public']);
    expect(edgeIds(fd)).toEqual(['deploy.cart->deploy.redis', 'deploy.frontend->deploy.cart', 'deploy.frontend->deploy.catalog', 'svc.public->deploy.frontend']);
    expect(fd.nodes.find((n) => n.id === 'deploy.cart')).toMatchObject({ label: 'cart', sublabel: 'Deployment :80' });
    expect(folded.warnings.join('\n')).toMatch(/Drew 4 ClusterIP Services as part of the workloads/);
  });

  it('skips kustomize files and non-manifests in one note each, and draws objects defined twice once', () => {
    const dep = 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: web}\nspec: {template: {metadata: {labels: {app: web}}, spec: {containers: [{name: c, image: nginx}]}}}\n';
    const { source, warnings } = importKubernetes([
      { path: 'k8s/web.yaml', content: dep },
      { path: 'k8s/kustomization.yaml', content: 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources: [web.yaml]\n' },
      { path: 'release/all.yaml', content: dep },
      { path: 'package.json', content: '{"name": "x"}' },
      { path: 'cloudbuild.yaml', content: 'steps: []\n' },
    ]);
    expect(parseClean(source).nodes.map((n) => n.id)).toEqual(['deploy.web']);
    expect(warnings).toEqual([
      "Skipped 2 files that aren't Kubernetes manifests (no kind/apiVersion): package.json, cloudbuild.yaml.",
      'Left out k8s/kustomization.yaml: kustomize build files, not Kubernetes objects. To draw what an overlay deploys, render it (kubectl kustomize <folder>) and import that output.',
      'An object is defined more than once; drew each once, from the first file: Deployment web (k8s/web.yaml, release/all.yaml). The folder likely holds copies or overlays of the same app: import just one of them (a sub-folder or a file).',
    ]);
  });

  it('imports a kubectl dump: folds owned ReplicaSets and Pods, reads typed Lists, ignores {{ }} in data', () => {
    const { source, warnings } = importKubernetes(fixtureFiles('k8s-dump'));
    const d = parseClean(source);
    expect(d.nodes.map((n) => n.id).sort()).toEqual(['cm.cart-alerts', 'deploy.cart', 'pod.debug', 'svc.cart']);
    expect(edgeIds(d)).toEqual(['deploy.cart->cm.cart-alerts', 'svc.cart->deploy.cart']);
    expect(warnings).toEqual(['Folded 1 ReplicaSet and 2 Pods into the workloads that own them (ownerReferences).']);
    // Go-template text that isn't Helm (Prometheus/Alertmanager templates) doesn't make the file a "Helm template"
    const prom = importKubernetes('apiVersion: v1\nkind: ConfigMap\nmetadata: {name: am}\ndata:\n  t: |\n    {{ define "slack.title" }}{{ range .Alerts }}{{ .Labels.alertname }}{{ end }}{{ end }}\n');
    expect(prom.warnings).toEqual([]);
    expect(parseClean(prom.source).nodes.map((n) => n.id)).toEqual(['cm.am']);
    // an unquoted template that breaks YAML gets the Helm hint with the YAML error
    const raw = importKubernetes([{ path: 'templates/svc.yaml', content: 'kind: Service\nmetadata:\n  labels:\n    {{- include "x.labels" . | nindent 4 }}\n' }]);
    expect(raw.warnings[0]).toMatch(/YAML error.*helm template/);
  });
});

describe('importTerraform', () => {
  it('imports the reference repo main.tf with VPC/subnet grouping and reference edges', () => {
    const { source, warnings } = importTerraform(fixtureFiles('terraform'));
    const d = parseClean(source);
    expect(d.groups.map((g) => [g.id, g.label, g.parent])).toEqual([
      ['provider.aws', 'AWS us-east-1', null],
      ['aws_vpc.main', 'VPC main-vpc 10.0.0.0/16', 'provider.aws'],
      ['aws_subnet.public', 'Subnet public-subnet 10.0.1.0/24', 'aws_vpc.main'],
    ]);
    expect(parentOf(d, 'aws_instance.web')).toBe('aws_subnet.public');
    expect(parentOf(d, 'aws_db_instance.main')).toBe('aws_subnet.public'); // via aws_db_subnet_group
    expect(parentOf(d, 'aws_security_group.web')).toBe('aws_vpc.main');
    expect(parentOf(d, 'aws_s3_bucket.data')).toBe('provider.aws');
    expect(parentOf(d, 'module.vpc_endpoints')).toBe('aws_vpc.main'); // its vpc_id input
    expect(edgeIds(d)).toEqual(
      ['aws_instance.web->aws_security_group.web', 'aws_db_instance.main->aws_security_group.db', 'aws_security_group.db->aws_security_group.web', 'aws_lambda_function.processor->aws_iam_role.lambda'].sort(),
    );
    const n = (id: string) => d.nodes.find((x) => x.id === id)!;
    expect(n('aws_instance.web')).toMatchObject({ icon: 'aws:ec2', label: 'web-server', sublabel: 'EC2 instance' });
    expect(n('aws_lambda_function.processor').icon).toBe('aws:lambda');
    expect(n('aws_db_instance.main').icon).toBe('aws:rds');
    expect(n('aws_s3_bucket.data').icon).toBe('aws:s3');
    // VPCs and subnets are drawn as AWS's boundaries, by their kind (which implies the group icon)
    const g = (id: string) => d.groups.find((x) => x.id === id)!;
    expect([g('aws_vpc.main').kind, g('aws_vpc.main').icon]).toEqual(['vpc', undefined]);
    expect([g('aws_subnet.public').kind, g('aws_subnet.public').icon]).toEqual(['public-subnet', undefined]);
    expect(d.nodes.some((x) => x.id === 'aws_db_subnet_group.main')).toBe(false);
    expect(warnings.join(' ')).toMatch(/glue/);
    expect(warnings.join(' ')).toMatch(/module\.vpc_endpoints/);
  });

  it('expands local modules, resolves module outputs, follows interpolation and heredocs', () => {
    const { source } = importTerraform(fixtureFiles('terraform-modules'));
    const d = parseClean(source);
    expect(parentOf(d, 'module.network')).toBe('provider.aws');
    expect(parentOf(d, 'module.network.aws_vpc.this')).toBe('module.network');
    expect(d.groups.find((g) => g.id === 'module.network.aws_subnet.public')!.label).toBe('Subnet public ×2');
    expect(d.groups.some((g) => g.id === 'module.network.aws_subnet.private')).toBe(true); // empty, kept
    // module.network.public_subnet_ids → aws_subnet.public, so the ALB sits in the public subnets
    expect(parentOf(d, 'aws_lb.web')).toBe('module.network.aws_subnet.public');
    expect(parentOf(d, 'aws_security_group.alb')).toBe('module.network.aws_vpc.this');
    const ids = edgeIds(d);
    expect(ids).toEqual(
      expect.arrayContaining([
        'aws_ecs_task_definition.api->aws_ecr_repository.api', // "${aws_ecr_repository.api.repository_url}:latest"
        'aws_ecs_task_definition.api->aws_sqs_queue.jobs', // inside jsonencode()
        'aws_lambda_function.worker->aws_dynamodb_table.results', // nested block
        'aws_sqs_queue.jobs->aws_lambda_function.worker', // event source mapping became an edge
        'aws_lb.web->module.s3_logs', // remote module
        'aws_lb_listener.https->aws_lb.web',
      ]),
    );
    expect(ids.some((e) => e.includes('aws_s3_bucket.nope'))).toBe(false); // references in comments are ignored
    expect(d.nodes.some((n) => n.id.includes('policy_attachment'))).toBe(false);
    expect(d.nodes.find((n) => n.id === 'aws_lb_listener.https')!.shape).toBe('rounded'); // supporting resource
  });

  it('labels registry and git modules by their name and says why they are single nodes', () => {
    const { source, warnings } = importTerraform([
      {
        path: 'main.tf',
        content:
          'module "apis" {\n  source = "terraform-google-modules/project-factory/google//modules/project_services"\n}\nmodule "vpc" {\n  source = "git::https://github.com/org/infra.git//vpc?ref=v1"\n}\nmodule "net" {\n  source = "./modules/net"\n}\n',
      },
    ]);
    const d = parseClean(source);
    // The name, and the sublabel under it on a line of its own.
    const label = (id: string) => [d.nodes.find((n) => n.id === id)!.label, d.nodes.find((n) => n.id === id)!.sublabel].filter(Boolean).join('\n');
    expect(label('module.apis')).toBe('module.apis\nproject-factory › project_services');
    expect(label('module.vpc')).toBe('module.vpc\ninfra › vpc');
    expect(label('module.net')).toBe('module.net\n./modules/net');
    expect(warnings).toEqual([
      expect.stringMatching(/^Drew 2 registry\/remote modules as single nodes \(module\.apis = terraform-google-modules\/.*, module\.vpc = git::.*\): their resources aren't in these files/),
      expect.stringMatching(/^Drew a local module as a single node \(module\.net = \.\/modules\/net\): its folder wasn't in the input/),
    ]);
  });

  it('groups by provider when there are several', () => {
    const { source } = importTerraform(`resource "aws_s3_bucket" "a" {}\nresource "google_storage_bucket" "b" {}\nresource "azurerm_resource_group" "rg" { location = "westeurope" }\nresource "azurerm_storage_account" "c" { resource_group_name = azurerm_resource_group.rg.name }`);
    const d = parseClean(source);
    expect(parentOf(d, 'aws_s3_bucket.a')).toBe('provider.aws');
    expect(parentOf(d, 'google_storage_bucket.b')).toBe('provider.google');
    expect(parentOf(d, 'azurerm_storage_account.c')).toBe('azurerm_resource_group.rg');
    expect(parentOf(d, 'azurerm_resource_group.rg')).toBe('provider.azurerm');
  });

  it('reports HCL errors with the file and line', () => {
    const r = importTerraform([{ path: 'bad.tf', content: 'resource "aws_s3_bucket" "x" {\n  bucket = "a"\n' }]);
    expect(r.warnings[0]).toMatch(/^bad\.tf \(line \d+\)/);
  });

  it('parses HCL: blocks, attributes, literals and references', () => {
    const items = parseHcl(`
      # comment
      resource "aws_instance" "web" {
        ami   = "ami-1"
        count = 2
        tags  = { Name = "web-\${var.env}" }
        subnet_id = aws_subnet.a[0].id
        user_data = <<EOF
          echo \${aws_s3_bucket.cfg.bucket}
        EOF
        network_interface { subnet = module.net.subnet }
      }`);
    const res = items[0];
    expect(res).toMatchObject({ kind: 'block', type: 'resource', labels: ['aws_instance', 'web'] });
    if (res.kind !== 'block') throw new Error();
    const attr = (n: string) => res.body.find((x) => x.kind === 'attr' && x.name === n) as { literal?: string; refs: string[] };
    expect(attr('ami').literal).toBe('ami-1');
    expect(attr('count').literal).toBe('2');
    expect(attr('subnet_id').refs).toEqual(['aws_subnet.a']);
    expect(attr('user_data').refs).toEqual(['aws_s3_bucket.cfg']);
    expect(attr('tags').refs).toEqual(['var.env']);
    const nested = res.body.find((x) => x.kind === 'block');
    expect(nested && nested.kind === 'block' && nested.body[0]).toMatchObject({ name: 'subnet', refs: ['module.net.subnet'] });
  });

  it('follows locals and module inputs, and labels count/for_each and generic names readably', () => {
    const { source } = importTerraform([
      {
        path: 'main.tf',
        content: `
resource "aws_vpc" "main" { cidr_block = "10.0.0.0/16" }
module "net" {
  source = "./net"
  vpc_id = aws_vpc.main.id
}`,
      },
      {
        path: 'net/main.tf',
        content: `
variable "vpc_id" {}
locals {
  vpc_id = try(aws_vpc_ipv4_cidr_block_association.this[0].vpc_id, var.vpc_id, "")
  create = var.vpc_id != ""
}
resource "aws_vpc_ipv4_cidr_block_association" "this" { vpc_id = var.vpc_id }
resource "aws_subnet" "this" {
  count  = local.create ? 1 : 0
  vpc_id = local.vpc_id
}
resource "aws_lb" "this" {
  count   = 3
  subnets = aws_subnet.this[*].id
}
resource "aws_instance" "web" {
  for_each  = toset(["a", "b"])
  subnet_id = aws_subnet.this[0].id
}`,
      },
    ]);
    const d = parseClean(source);
    // local.vpc_id → (skipping the glue association) var.vpc_id → the module argument → aws_vpc.main
    expect(parentOf(d, 'module.net.aws_subnet.this')).toBe('aws_vpc.main');
    expect(parentOf(d, 'module.net.aws_lb.this')).toBe('module.net.aws_subnet.this');
    const label = (id: string) => {
      const x = d.nodes.find((n) => n.id === id);
      return x ? [x.label, x.sublabel].filter(Boolean).join('\n') : d.groups.find((g) => g.id === id)!.label;
    };
    expect(label('module.net.aws_subnet.this')).toBe('Subnet (optional)');
    expect(label('module.net.aws_lb.this')).toBe('Load balancer ×3');
    expect(label('module.net.aws_instance.web')).toBe('web (each)\nEC2 instance');
  });

  it('names resource types readably', () => {
    expect(prettyTerraformType('aws_db_instance')).toBe('RDS instance');
    expect(prettyTerraformType('aws_vpc_endpoint')).toBe('VPC endpoint');
    expect(prettyTerraformType('google_compute_firewall')).toBe('Compute firewall');
  });
});

describe('importDockerCompose', () => {
  it('imports services, depends_on, networks, volumes, secrets and ports', () => {
    const { source, warnings } = importDockerCompose(fixture('compose/docker-compose.yml'));
    const d = parseClean(source);
    expect(d.title).toBe('acme-shop');
    expect(d.groups.map((g) => [g.id, g.label])).toEqual([
      ['net.frontend', 'network frontend'],
      ['net.backend', 'network backend'],
    ]);
    expect(parentOf(d, 'proxy')).toBe('net.frontend');
    expect(parentOf(d, 'db')).toBe('net.backend');
    expect(parentOf(d, 'api')).toBe(null); // on two networks
    expect(parentOf(d, 'vol.pgdata')).toBe('net.backend');
    const n = (id: string) => d.nodes.find((x) => x.id === id)!;
    expect(n('proxy')).toMatchObject({ icon: 'logos:traefik-proxy-icon', label: 'proxy', sublabel: 'traefik:v3.1 · :80→80, :443→443' });
    expect(n('api')).toMatchObject({ label: 'api ×2', sublabel: 'build ./api · :8080→8080' });
    expect(n('db').icon).toBe('logos:postgresql');
    expect(n('cache').icon).toBe('logos:redis');
    expect(n('queue').icon).toBe('logos:rabbitmq-icon');
    expect(n('worker')).toMatchObject({ label: 'worker', sublabel: 'acme/worker:1.4' });
    expect(n('vol.pgdata').shape).toBe('cylinder');
    expect(n('secret.db_password').shape).toBe('document');
    expect(edgeIds(d)).toEqual(
      ['proxy->web', 'proxy->api', 'api->db', 'api->cache', 'api->secret.db_password', 'worker->db', 'worker->queue', 'db->vol.pgdata', 'db->secret.db_password', 'queue->vol.mq'].sort(),
    );
    expect(d.edges.find((e) => e.id === 'api->db')!.label).toBe('healthy');
    expect(warnings.join(' ')).toMatch(/api \(frontend, backend\)/);
  });

  it('leaves out implied depends_on edges and bundles services that share all their edges', () => {
    const worker = (n: string) => `  worker-${n}:\n    <<: *defaults\n    command: run ${n}`;
    const { source, warnings } = importDockerCompose(`
x-defaults: &defaults
  image: acme/app
  depends_on:
    api: {condition: service_healthy}
    db: {condition: service_healthy}
    cache: {condition: service_started}
services:
  db: {image: postgres}
  cache: {image: redis}
  api:
    image: acme/api
    depends_on: [db]
${['a', 'b', 'c'].map(worker).join('\n')}
  web:
    image: nginx
    depends_on: [api, db]
`);
    const d = parseClean(source);
    // worker → db and web → db are implied by → api → db
    expect(warnings).toEqual(['Left out 4 depends_on edges already implied by others (A → B → C makes A → C redundant).']);
    expect(d.groups.map((g) => [g.id, g.label])).toEqual([['worker.shared', 'worker-* (3 services)']]);
    expect(['worker-a', 'worker-b', 'worker-c'].map((id) => parentOf(d, id))).toEqual(['worker.shared', 'worker.shared', 'worker.shared']);
    expect(edgeIds(d)).toEqual(['api->db', 'web->api', 'worker.shared->api', 'worker.shared->cache'].sort());
    expect(d.edges.find((e) => e.id === 'worker.shared->api')!.label).toBe('healthy');
  });

  it('handles minimal files and bad input', () => {
    const { source } = importDockerCompose('services:\n  app:\n    image: node:22\n  db:\n    image: mysql:8\n    links: ["app"]\n');
    const d = parseClean(source);
    expect(d.groups).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'app')!.icon).toBe('logos:nodejs-icon');
    expect(edgeIds(d)).toEqual(['db->app']);
    expect(importDockerCompose('version: "3"').warnings[0]).toMatch(/No "services:"/);
    expect(importDockerCompose('services: [').warnings[0]).toMatch(/Could not parse/);
  });
});

describe('icons', () => {
  it('every icon the importers can emit exists (logos or the official aws/azure/gcp/k8s sets)', () => {
    const missing = knownImportIcons().filter((i) => !iconExists(i));
    expect(missing).toEqual([]);
  });

  it('every icon in the fixture imports exists', () => {
    const sources = [
      importKubernetes(fixtureFiles('k8s')).source,
      importKubernetes(fixtureFiles('k8s-multi')).source,
      importTerraform(fixtureFiles('terraform')).source,
      importTerraform(fixtureFiles('terraform-modules')).source,
      importDockerCompose(fixture('compose/docker-compose.yml')).source,
    ];
    const used = new Set(sources.flatMap((s) => [...s.matchAll(/icon: ((?:logos|aws|azure|gcp|k8s):[a-z0-9-]+)/g)].map((m) => m[1])));
    expect(used.size).toBeGreaterThan(10);
    for (const i of used) expect(iconExists(i), i).toBe(true);
  });

  it('picks logos from image references', () => {
    expect(iconForImage('docker.io/library/postgres:16')).toBe('logos:postgresql');
    expect(iconForImage('bitnami/redis:7.2')).toBe('logos:redis');
    expect(iconForImage('ghcr.io/acme/api:1')).toBeUndefined();
    expect(iconForImage('quay.io/prometheus/node-exporter')).toBe('logos:prometheus');
  });
});
