import { DIAGRAM_KIND_INFO } from './diagramKinds.js';

function kindTable(): string {
  return ['| kind | pick it for |', '|---|---|', ...DIAGRAM_KIND_INFO.map((k) => `| ${k.name} | ${k.when} |`)].join('\n');
}

export const SYNTAX_GUIDE = `# Diagrammar diagram syntax

Diagrammar is diagrams as code: a short text file (\`.dg\`) that renders to a laid-out diagram.
One statement per line. Lines starting with \`#\` or \`//\` are comments; a comment can also end a line after a space (\`db: Orders [shape: cylinder]  # primary\`). Quote a label or value that would read as one (\`a: "# of users"\`); \`Issue #42\`, \`C#\` and URLs need no quotes.

## Choosing a kind
Pick what the diagram is before writing it. A graph (no kind line) is the default; for any other kind, put
\`kind <name>\` on the first line and call diagram_syntax with \`kind: "<name>"\` for its statements.

${kindTable()}

## Directives (top of file)
\`\`\`
kind graph             # what the diagram draws (see Choosing a kind); leave it out for a graph
title "Checkout service"
direction right        # right (default) | down | left | up
theme default          # default | dark | mono | sketch (leave it out: the editor follows light/dark mode, exports are light)
spacing 1.2            # 1 = default; larger spreads nodes out
\`\`\`

## Nodes
\`\`\`
id                                   # label defaults to the id
id: Label text                       # label after a colon
api: API Gateway [icon: aws:api-gateway]
db: "Orders DB [primary]" [shape: cylinder, color: green]
\`\`\`
- Ids: letters, digits, \`_\`, \`-\`, \`.\`; start with a letter or \`_\` (e.g. \`order_db\`, \`api-gw\`).
- Quote labels that contain \`[\`, \`]\`, \`{\`, \`}\` or \`"\`. Use \`\\n\` for a line break.
- Nodes used in an edge but never declared are created automatically (label = id).

### Node attributes \`[key: value, ...]\`
| key | values |
|---|---|
| shape | rounded (default), rect, circle, ellipse, diamond, cylinder (database), person, cloud, hexagon, document, queue, note, parallelogram, stadium, text, icon |
| icon | an icon name such as \`aws:lambda\`, \`azure:functions\`, \`gcp:bigquery\`, \`k8s:pod\`, \`logos:postgresql\`, \`lucide:user\` (find names with search_icons). With no shape, the node is drawn as a 48 px icon tile with the label below. With a shape, a small icon sits beside the label. |
| sublabel | a smaller second line under the label: a version, a count, a resource kind (\`[sublabel: "ECS Fargate ×4"]\`) |
| color | blue, sky, cyan, teal, green, lime, yellow, amber, orange, red, pink, purple, indigo, gray, slate, black, white, or #hex |
| fill, stroke, text | colors for the fill, border and label |
| width, height | size in pixels |
| note | tooltip text; link: a URL |

### Icons
- \`aws:\`, \`azure:\`, \`gcp:\`, \`k8s:\` are the vendors' official architecture icons: \`aws:lambda\`, \`aws:api-gateway\`, \`aws:s3\`,
  \`aws:dynamodb\`; \`azure:functions\`, \`azure:app-service\`, \`azure:cosmos-db\`; \`gcp:cloud-run\`, \`gcp:bigquery\`, \`gcp:gke\`;
  \`k8s:pod\`, \`k8s:deploy\`, \`k8s:svc\`, \`k8s:ing\`. Use them for cloud services; AWS's are colored tiles already, so leave
  the node's shape out (logos and \`lucide:\` glyphs are put on a tile of their own). AWS resources are \`aws:<service>-<resource>\` (\`aws:s3-bucket\`, \`aws:vpc-nat-gateway\`). A Google
  Cloud product without an icon of its own (\`gcp:pub-sub\`) draws its category's icon, as Google's own diagrams do.
- \`logos:\` (product logos: \`logos:postgresql\`, \`logos:redis\`, \`logos:kafka-icon\`), \`devicon:\` (languages and
  frameworks), \`simple-icons:\` (monochrome brands), \`lucide:\` and \`mdi:\` (generic: \`lucide:user\`, \`lucide:database\`)
  cover everything else. \`logos:aws-*\` names still work and draw the official AWS icons.

## Edges
\`\`\`
a -> b                     # arrow
a -> b: label              # labelled
a -> b -> c                # chain
a -> b & c                 # fan out (a->b, a->c)
a <- b    a <-> b    a -- b    # reverse, both ways, no arrow
a ..> b   a .. b             # dashed arrow / dashed line
a => b    a == b             # thick arrow / thick line
a -> b: async [style: dotted, color: red, arrow: open]
\`\`\`
Edge attributes: style (solid | dashed | dotted), color, thickness (px), arrow (end head) and start (start head): arrow | open | diamond | circle | none.
Edge ids are \`from->to\` (\`from->to#2\` for a second edge between the same pair).
Edges may point at groups too: \`users -> backend\`.

## Groups (clusters, boundaries, regions)
\`\`\`
group vpc "AWS VPC" [color: orange] {
  group private "Private subnet" {
    app: App server
    db: Postgres [shape: cylinder]
  }
  lb: Load balancer
}
\`\`\`
Groups nest. \`}\` closes a group on its own line. Group attributes: kind, color, fill, stroke, and icon (drawn at
the left of the group's title, e.g. \`aws:group-account\`).

### Cloud boundaries: \`kind\`
\`kind\` draws a group as the vendor's own boundary (its line, fill, corner icon and title color), the way AWS and
Kubernetes diagrams are drawn. Nest them as the real thing nests:
\`\`\`
group aws "AWS Cloud" [kind: aws-cloud] {
  group region "us-east-1" [kind: region] {
    group vpc "VPC 10.0.0.0/16" [kind: vpc] {
      group app "Private subnet" [kind: private-subnet] {
        fn: Checkout [icon: aws:lambda]
      }
    }
  }
}
\`\`\`
| kind | draws |
|---|---|
| aws-cloud | AWS Cloud: solid dark line, AWS logo in the corner |
| region | AWS Region: dashed teal line, Region icon |
| az | Availability Zone: dashed teal line |
| vpc | VPC: purple line, VPC icon; a CIDR at the end of the title is drawn in mono |
| public-subnet, private-subnet | Subnets: green or teal line and fill, lock icon |
| security-group | Security group: red line |
| k8s-cluster | Kubernetes cluster: blue panel, Kubernetes logo |
| namespace | Kubernetes namespace: dashed blue box with an "ns" chip |
| azure-rg | Azure resource group: dashed grey box, blue cube |
| gcp-project | Google Cloud project: grey panel |

A kind brings its official icon; \`icon\` replaces it, and color, fill and stroke still override the kind's.

## Layout
Layout is automatic. When someone drags a node in the editor, its position is pinned in a
\`layout\` block at the end of the file (x, y of the top-left corner). Leave this block alone unless
asked; remove an entry (or the block) to return a node to automatic layout.
\`\`\`
layout {
  api: 240, 80
}
\`\`\`

## Tips for clean diagrams
- 5–25 nodes per diagram reads best; split bigger systems into several diagrams.
- Declare nodes first (grouped by tier), then edges; keep labels short (2–4 words).
- Use groups for boundaries (VPC, cluster, team, region), with a \`kind\` for cloud ones, and colors for meaning, not decoration.
- direction right for pipelines/request flows, down for hierarchies and org charts.
- Use [shape: cylinder] for datastores, [shape: queue] for queues/streams, [shape: person] for actors, [shape: diamond] for decisions.
`;

export const EXAMPLES: Record<string, { description: string; source: string }> = {
  'web-app': {
    description: 'Three-tier web application with a cache and a queue',
    source: `title "Web application"
direction right

user: Customer [shape: person]
cdn: CDN [icon: logos:cloudflare-icon]

group app "Application tier" [color: blue] {
  web: Web frontend
  api: API server
  worker: Background worker
}

group data "Data tier" [color: green] {
  db: Postgres [shape: cylinder]
  cache: Redis [shape: cylinder, color: red]
  jobs: Job queue [shape: queue]
}

user -> cdn: HTTPS
cdn -> web
web -> api: REST
api -> db: SQL
api -> cache: reads
api ..> jobs: enqueue
jobs -> worker
worker -> db
`,
  },
  'aws-serverless': {
    description: 'AWS serverless API drawn with the official AWS architecture icons and boundaries (kind: aws-cloud, region)',
    source: `title "Serverless API on AWS"
direction right

client: Mobile app [icon: lucide:smartphone]
group aws "AWS Cloud" [kind: aws-cloud] {
  group region "us-east-1" [kind: region] {
    apigw: API Gateway [icon: aws:api-gateway]
    fn: Lambda [icon: aws:lambda]
    table: DynamoDB [icon: aws:dynamodb]
    bucket: S3 uploads [icon: aws:s3]
  }
}
client -> apigw: HTTPS
apigw -> fn
fn -> table
fn -> bucket: presigned URL
`,
  },
  'aws-web-app': {
    description: 'Three-tier web app on AWS: AWS Cloud › Region › VPC › public and private subnets, with sublabels',
    source: `title "Web app on AWS — three tiers, one Region"
direction right

users: Users [shape: person]

group aws "AWS Cloud" [kind: aws-cloud] {
  dns: Route 53 [icon: aws:route-53, sublabel: DNS]
  cdn: CloudFront [icon: aws:cloudfront]
  waf: AWS WAF [icon: aws:waf, sublabel: rate limits]
  group region "us-east-1" [kind: region] {
    group vpc "VPC 10.0.0.0/16" [kind: vpc] {
      group public "Public subnet" [kind: public-subnet] {
        alb: Application LB [icon: aws:elb, sublabel: "HTTPS :443"]
        nat: NAT gateway [icon: aws:vpc-nat-gateway, sublabel: to internet]
      }
      group app "Private subnet · app" [kind: private-subnet] {
        api: api [icon: aws:fargate, sublabel: "ECS Fargate ×4"]
        worker: worker [icon: aws:fargate, sublabel: "ECS Fargate ×2"]
      }
      group data "Private subnet · data" [kind: private-subnet] {
        cache: ElastiCache [icon: aws:elasticache, sublabel: Redis 7]
        writer: Aurora writer [icon: aws:aurora, sublabel: PostgreSQL 16]
        reader: Aurora reader [icon: aws:aurora, sublabel: read replica]
      }
    }
    s3: S3 [icon: aws:s3, sublabel: static assets]
    watch: CloudWatch [icon: aws:cloudwatch]
    sqs: SQS [icon: aws:sqs, sublabel: jobs]
  }
}

users -> cdn: HTTPS
users ..> dns: DNS
waf -> cdn: filters [style: dotted]
cdn -> alb
cdn -> s3: /static/*
alb -> api: /api/*
api -> cache: GET / SET
api -> writer: SQL
writer ..> reader: replication
writer -> watch: metrics [style: dotted]
api ..> sqs: enqueue
sqs -> worker: jobs
worker -> nat: egress
`,
  },
  'azure-web-app': {
    description: 'Azure web app with Functions, Cosmos DB and Key Vault, using the official Azure icons',
    source: `title "Web app on Azure"
direction right

users: Users [shape: person]
group rg "shop-prod" [kind: azure-rg] {
  fd: Front Door [icon: azure:front-door]
  web: App Service [icon: azure:app-service]
  fn: Functions [icon: azure:functions]
  db: Cosmos DB [icon: azure:cosmos-db]
  bus: Service Bus [icon: azure:service-bus]
  kv: Key Vault [icon: azure:key-vault]
}
users -> fd: HTTPS
fd -> web
web -> db
web ..> bus: orders
bus -> fn
fn -> db
web ..> kv: secrets
`,
  },
  'gcp-data-pipeline': {
    description: 'Google Cloud event pipeline into BigQuery, using the official Google Cloud icons',
    source: `title "Event pipeline on Google Cloud"
direction right

app: Mobile app [icon: lucide:smartphone]
group project "analytics" [kind: gcp-project] {
  run: Ingest API [icon: gcp:cloud-run]
  topic: Events topic [icon: gcp:pub-sub]
  flow: Dataflow job [icon: gcp:dataflow]
  lake: Raw events [icon: gcp:cloud-storage]
  bq: BigQuery [icon: gcp:bigquery]
  bi: Looker [icon: gcp:looker]
}
app -> run: HTTPS
run -> topic
topic -> flow
flow -> lake
flow -> bq
bq -> bi
`,
  },
  flowchart: {
    description: 'Decision flowchart: a refund request, with decisions, a note and coloured outcomes',
    source: `title "Refund request — decision flow"
direction down

start: Refund requested [shape: stadium, color: green]
lookup: Look up order
within: Within 30 days? [shape: diamond]
policy: "Policy: unopened, 30 days" [shape: note]
returned: Item returned? [shape: diamond]
label: Email return label
scan: Wait for carrier scan
refund: Refund to card [color: blue]
offer: Offer store credit [color: amber]
accepts: Accepts credit? [shape: diamond]
escalate: Escalate to support [color: red]
credit: Issue store credit [color: amber]
receipt: Email receipt [shape: document]
done: Done [shape: stadium, color: slate]

start -> lookup -> within
policy -- within [style: dotted]
within -> returned: yes
within -> offer: no
returned -> refund: yes
returned -> label: no
label -> scan
scan -> refund: scanned
offer -> accepts
accepts -> credit: yes
accepts -> escalate: no
refund -> receipt
credit -> receipt
receipt -> done
`,
  },
  kubernetes: {
    description: 'Shop on Kubernetes: a cluster with namespaces (kind: k8s-cluster, namespace), the Kubernetes community icons and kinds as sublabels',
    source: `title "Shop on Kubernetes — production"
direction right

shoppers: Shoppers [shape: person]

group cluster "prod-eks · Kubernetes 1.31" [kind: k8s-cluster] {
  group ingress_nginx "ingress-nginx" [kind: namespace] {
    ingress: shop-ingress [icon: k8s:ing-labeled, sublabel: Ingress]
    certs: cert-manager [icon: k8s:crd-labeled, sublabel: Certificate]
  }
  group shop "shop" [kind: namespace] {
    web_svc: storefront [icon: k8s:svc-labeled, sublabel: Service]
    web: storefront [icon: k8s:deploy-labeled, sublabel: "Deployment ×3"]
    api_svc: orders-api [icon: k8s:svc-labeled, sublabel: Service]
    api: orders-api [icon: k8s:deploy-labeled, sublabel: "Deployment ×4"]
    hpa: orders-api [icon: k8s:hpa-labeled, sublabel: "HPA 4–12"]
  }
  group data "data" [kind: namespace] {
    postgres: postgres [icon: k8s:sts-labeled, sublabel: "StatefulSet ×3"]
    redis: redis [icon: k8s:sts-labeled, sublabel: StatefulSet]
  }
  group monitoring "monitoring" [kind: namespace] {
    prometheus: prometheus [icon: logos:prometheus]
    grafana: grafana [icon: logos:grafana]
  }
}

shoppers -> ingress: HTTPS
certs ..> ingress: TLS [style: dotted]
ingress -> web_svc: /
ingress -> api_svc: /api
web_svc -> web
api_svc -> api
web -> api_svc: REST
api -> postgres: SQL
api -> redis: cache · jobs
postgres -- prometheus: scrape [style: dotted]
prometheus -- grafana: PromQL
hpa ..> api: scales [style: dotted]
`,
  },
  'event-driven': {
    description: 'Event-driven microservices around a message bus',
    source: `title "Order events"
direction right

orders: Order service
bus: Kafka [shape: queue, color: purple]
billing: Billing
shipping: Shipping
email: Email notifier
ledger: Ledger DB [shape: cylinder]

orders -> bus: OrderPlaced
bus -> billing & shipping & email
billing -> ledger
shipping ..> orders: status updates
`,
  },
  sequence: {
    description: 'Request flow drawn as a numbered pipeline',
    source: `title "Login flow"
direction right

browser: Browser [shape: person]
app: Web app
idp: Identity provider [color: purple]
session: Session store [shape: cylinder]

browser -> app: 1. GET /login
app -> idp: 2. redirect (OIDC)
idp -> app: 3. auth code
app -> session: 4. create session
app -> browser: 5. Set-Cookie
`,
  },
};

/**
 * The reference for each kind other than graph (whose reference is SYNTAX_GUIDE): its statements, layout notes and
 * tips. Every kind in DIAGRAM_KIND_INFO except graph has one. `examples` name entries of EXAMPLES.
 */
export const KIND_GUIDES: Record<string, { guide: string; examples: string[] }> = {};

/** The reference an agent reads for a kind: SYNTAX_GUIDE for graph, else the kind's own guide. */
export function kindGuide(kind: string): string | undefined {
  if (kind === 'graph') return SYNTAX_GUIDE;
  return KIND_GUIDES[kind]?.guide;
}
