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
| shape | rounded (default), rect, circle, ellipse, diamond, cylinder (database), person, cloud, hexagon, document, queue, note, parallelogram, stadium, text, icon, table (a node with a \`{ … }\` body of rows is one; see kind er) |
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
Edge attributes: style (solid | dashed | dotted), color, thickness (px), arrow (end head) and start (start head): arrow | open | diamond | circle | none, or the crow's-foot ends one | zero-or-one | many | one-or-many | zero-or-many (card sets both; see kind er).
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
    description: 'Sequence diagram: OAuth 2.0 / OIDC login with PKCE, a participant box, activations, a note and an alt frame',
    source: `kind sequence
title "Sign in with OAuth 2.0 (authorization code + PKCE)"
autonumber

user: User [shape: person]
browser: Browser [icon: lucide:globe]
group app "Our app" {
  web: Web app
  sessions: Session store [shape: cylinder]
}
idp: Identity provider [icon: logos:auth0-icon]

user -> browser: click "Sign in"
browser -> web: GET /login
web -> web: make state + PKCE verifier
web ..> browser: 302 to /authorize
browser -> idp: GET /authorize?client_id&state&code_challenge [activate]
idp ..> browser: login page
user -> browser: email + password
browser -> idp: POST credentials
alt "credentials ok" {
  idp ..> browser: 302 /callback?code&state [deactivate]
  browser -> web: GET /callback?code&state [activate]
  note over web, idp: back channel: the code is useless without the verifier
  web -> idp: POST /token (code, verifier)
  idp ..> web: id_token + access_token
  web -> sessions: create session
  web ..> browser: Set-Cookie, 302 / [deactivate]
} else "wrong password" {
  idp ..> browser: error, try again [deactivate]
}
`,
  },
  'sequence-checkout': {
    description: 'Sequence diagram: checkout with a card payment, a retry loop, alt/else on the result, async events and a self call',
    source: `kind sequence
title "Checkout with card payment"

shopper: Shopper [shape: person]
group shop "Shop backend" [color: blue] {
  api: Checkout API
  orders: Orders DB [shape: cylinder]
}
stripe: Stripe [icon: logos:stripe]
queue: Events [shape: queue]

shopper -> api: POST /checkout [activate]
api -> api: validate cart
api -> orders: insert order (pending)
orders ..> api: order id
loop "up to 3 tries on timeout" {
  api -> stripe: create PaymentIntent
  stripe ..> api: status
}
alt "payment succeeded" {
  api -> orders: mark paid
  api -> queue: OrderPaid [async]
  api ..> shopper: 200 receipt
} else "card declined" {
  api -> orders: mark failed
  api ..> shopper: 402 try another card
}
deactivate api
note right of queue: email + fulfillment consume this
`,
  },
  'er-blog': {
    description: 'ER diagram (kind er) imported from SQL migrations: a blog with posts, comments, a self reference and a tag join table',
    source: `kind er
title "Blog"
# Imported from SQL migrations: diagrammar import sql db/migrations (or import_diagram {from: "sql"})

users {
  id: bigserial [pk]
  email: varchar(255) [unique, note: "Login, stored lower-cased"]
  username: varchar(50) [unique]
  password_hash: text
  created_at: timestamp with time zone
  avatar_url: text [null]
}

posts {
  id: bigserial [pk]
  author_id: bigint [fk]
  title: text
  slug: text [unique]
  body: text
  status: varchar(16)
  published_at: timestamptz [null]
  created_at: timestamptz
}

comments {
  id: bigserial [pk]
  post_id: bigint [fk]
  author_id: bigint [fk, null]
  parent_id: bigint [fk, null]
  body: text
  created_at: timestamptz
}

tags {
  id: serial [pk]
  name: text [unique]
}

post_tags {
  post_id: bigint [pk, fk]
  tag_id: integer [pk, fk]
}

posts.author_id -> users.id
comments.post_id -> posts.id
comments.author_id -> users.id
comments.parent_id -> comments.id
post_tags.post_id -> posts.id
post_tags.tag_id -> tags.id
`,
  },
  'er-schema': {
    description: 'ER diagram (kind er): a SaaS billing schema with keys, nullable and one-to-one relationships',
    source: `kind er
title "SaaS billing"

organizations: Organizations {
  id: uuid [pk]
  name: text
  stripe_customer_id: text [unique, null]
  created_at: timestamptz
}
users: Users {
  id: uuid [pk]
  org_id: uuid [fk]
  email: citext [unique]
  role: text [note: "owner, admin or member"]
}
plans: Plans {
  id: text [pk, note: "e.g. pro-monthly"]
  name: text
  price_cents: int
  interval: text
}
subscriptions: Subscriptions {
  id: uuid [pk]
  org_id: uuid [fk, unique]
  plan_id: text [fk]
  status: text
  current_period_end: timestamptz
}
invoices: Invoices {
  id: uuid [pk]
  subscription_id: uuid [fk]
  amount_cents: int
  status: text
  paid_at: timestamptz [null]
}
invoice_lines: Invoice lines {
  id: uuid [pk]
  invoice_id: uuid [fk]
  description: text
  amount_cents: int
}
payments: Payments {
  id: uuid [pk]
  invoice_id: uuid [fk]
  method_id: uuid [fk, null]
  amount_cents: int
}
payment_methods: Payment methods {
  id: uuid [pk]
  org_id: uuid [fk]
  brand: text
  last4: char(4)
}

users.org_id -> organizations.id: belongs to
subscriptions.org_id -> organizations.id
subscriptions.plan_id -> plans.id
invoices.subscription_id -> subscriptions.id
invoice_lines.invoice_id -> invoices.id
payments.invoice_id -> invoices.id
payments.method_id -> payment_methods.id
payment_methods.org_id -> organizations.id
`,
  },
};

/**
 * The reference for each kind other than graph (whose reference is SYNTAX_GUIDE): its statements, layout notes and
 * tips. Every kind in DIAGRAM_KIND_INFO except graph has one. `examples` name entries of EXAMPLES.
 */
export const KIND_GUIDES: Record<string, { guide: string; examples: string[] }> = {
  er: {
    examples: ['er-schema', 'er-blog'],
    guide: `# ER diagrams (\`kind er\`)

Database schemas and data models: tables with their columns and keys, and the relationships between them, drawn
with crow's-foot cardinality. Put \`kind er\` on the first line. Every node is a table; a table lists its columns
in a \`{ … }\` body, and each relationship is an edge from a foreign-key row to the row it references.
To draw an existing database, import it instead of writing it: import_diagram with from: "sql" (a .sql file of
CREATE TABLE statements, or a folder of migrations) or from: "mermaid" (an erDiagram).

## Tables
\`\`\`
kind er
title "Billing"

users: Users {
  id: uuid [pk]
  email: text [unique, note: "lower-cased"]
  team_id: uuid [fk]
  deleted_at: timestamptz [null]
}
teams { id: uuid [pk]; name: text }      # a short table on one line: rows split by ";"
\`\`\`
- \`id: Label {\` opens a table (the label is optional: \`users {\`); each row on its own line; \`}\` on its own line
  closes it. Node attributes go before the brace: \`users: Users [color: blue, icon: lucide:user] {\`.
- A row is \`name: type [flags]\`. Write the type as the database spells it (\`varchar(255)\`, \`numeric(10, 2)\`,
  \`text[]\`); quote a name with spaces (\`"first name": text\`). The type is optional (\`id [pk]\`).
- Row flags: \`pk\` (primary key), \`fk\` (foreign key), \`unique\`, \`null\` (nullable; drawn as \`type?\`, and
  \`deleted_at: timestamptz?\` means the same), and
  \`note: "…"\` (a short comment drawn under the row). Flags combine: \`[pk, fk]\`, \`[fk, null]\`.
- Rows are drawn name left, type right, PK / FK / UK badges at the far right, the primary key in bold.
- A node with a body is a table in any diagram, so a graph can show a table too.

## Relationships
\`\`\`
users.team_id -> teams.id                # many users to one team (the default)
orders.user_id -> users.id: places       # labelled
profiles.user_id -> users.id             # user_id [pk, fk] (the whole key) or [unique]: one-to-one
orders.coupon_id -> coupons.id           # coupon_id [fk, null]: zero or one coupon
employees.manager_id -> employees.id     # self reference
post_tags.post_id -> posts.id            # a join table makes many-to-many
orders -> users                          # table to table, when no column says it
orders.user_id -> users.id [card: "1..n:1"]
\`\`\`
- Write the edge from the row holding the foreign key to the row it references (\`child.fk -> parent.pk\`). An end
  \`table.row\` attaches the line to that row; a plain table id attaches it to the table's header.
- Cardinality is drawn in crow's-foot notation, chosen from the rows: the referencing end is "zero or many", or
  "zero or one" when the FK row is \`unique\` (or the table's whole primary key); the referenced end is "exactly
  one", or "zero or one" when the FK row is \`null\`. \`a <-> b\` is many-to-many.
- \`card: "from:to"\` sets both ends: each side is \`1\` (exactly one), \`0..1\`, \`1..n\` or \`0..n\` (\`*\` and \`n\` also
  mean 0..n); or \`many-to-one\`, \`one-to-many\`, \`one-to-one\`, \`many-to-many\`. \`arrow\` and \`start\` set one end:
  \`one\`, \`zero-or-one\`, \`many\`, \`one-or-many\`, \`zero-or-many\` (these work in any diagram).
- A solid line is an identifying relationship; a dashed one (\`..\`, \`..>\`) non-identifying, as in Mermaid.
- Edge ids keep the rows: \`orders.user_id->users.id\`.

## Editing (edit_diagram)
add_row {table, name, type, pk, fk, unique, nullable, note, after}, update_row {table, name, newName, …} (a renamed
row's edges follow) and remove_row {table, name} (removes its edges too). add_edge takes \`table.column\` ends.
rename_node and remove_node carry a table's \`table.column\` edges with it.

## Layout
Tables flow left to right (\`direction right\`, the default), each relationship's line leaving and entering at its
rows; referencing tables sit left of the tables they reference. \`direction down\` stacks them top to bottom, the
lines running down their left sides. Groups work as in graphs (a schema, a service's
tables), and so do pinned positions (\`layout { }\`).

## Tips
- Show the columns that explain the model: keys, foreign keys and the few that matter; leave out audit columns
  unless asked. 4–15 tables per diagram reads best; split a big schema by area.
- Mark every FK row \`[fk]\` and give it an edge; mark nullable FKs \`[null]\` so the "zero or one" shows.
- Name tables as the database does (\`order_items\`); give a label only when it adds something.

## Example
\`\`\`
kind er
customers { id: uuid [pk]; email: text [unique] }
orders {
  id: bigint [pk]
  customer_id: uuid [fk]
  placed_at: timestamptz
}
order_items {
  order_id: bigint [pk, fk]
  product_id: uuid [pk, fk]
  quantity: int
}
products { id: uuid [pk]; name: text }
orders.customer_id -> customers.id: places
order_items.order_id -> orders.id
order_items.product_id -> products.id
\`\`\`
`,
  },
  sequence: {
    examples: ['sequence', 'sequence-checkout'],
    guide: `# Sequence diagrams (\`kind sequence\`)

Who calls whom, in what order: participants side by side, each with a lifeline running down, and messages as arrows
between lifelines, top to bottom in the order of their lines. Use it for a request's path through services, API call
chains, login/OAuth/payment handshakes, retries and timeouts. (For what connects to what without an order, use a graph.)

\`\`\`
kind sequence                       # first line
title "Checkout"
autonumber                          # optional: number the messages (autonumber 10 starts at 10)

user: Shopper [shape: person]       # participants, left to right in the order declared
group aws "AWS" {                   # a box around some participants (boxes don't nest)
  api: API
  db: Orders [shape: cylinder]
}
stripe: Stripe [icon: logos:stripe]

user -> api: POST /checkout         # a call: solid line, filled arrow
api -> api: validate cart           # a self call: drawn as a loop
api -> db: insert order [activate]  # [activate]: an activation bar starts on the receiver
db ..> api: order id [deactivate]   # a reply: dashed, open arrow; [deactivate] ends the sender's bar
api -> stripe: charge [async]       # async: solid line, open arrow
alt "card ok" {                     # frames: alt, opt, loop, par, break, critical
  stripe ..> api: paid
} else "declined" {                 # more sections: } else … { (alt), } and … { (par), } option … { (critical)
  api ..> user: 402
}
loop "every 5s, up to 3 times" {
  api -> stripe: poll
}
note over api, db: one transaction  # note over one or more participants
note right of user: waits           # or left of / right of one
\`\`\`

## Participants
- Declared like graph nodes (\`id: Label [attrs]\`), drawn as the head of a lifeline: any shape (\`person\` for people,
  \`cylinder\` for databases, \`queue\`), \`icon\`, \`color\`, \`sublabel\`. Left to right in declaration order; one first
  mentioned in a message without a declaration goes after the declared ones, so declare them all at the top.
- \`group id "Label" [color: …] { … }\` draws a box around the participants declared in it (an AWS account, a team, a
  trust boundary). Group kinds work (\`[kind: aws-cloud]\`).
- \`mirror on\` draws the heads again at the bottom (\`mirror off\` never; by default only long diagrams get them).

## Messages
| line | draws |
|---|---|
| \`a -> b: text\` | call: solid line, filled arrow |
| \`a ..> b: text\` | reply / return: dashed line, open arrow |
| \`a -> b: text [async]\` | async message: solid line, open arrow |
| \`a -- b: text\`, \`a .. b: text\` | solid or dashed line, no arrow |
| \`a -> a: text\` | self call: a loop on a's lifeline |
| \`a <- b: text\` | written the other way round: b to a |

- Order is line order: a message's row is where its line is. Ids are \`from->to\` (\`#2\`, \`#3\` for later messages
  between the same pair, counted in line order).
- Flags, alone in brackets and combinable with other attributes (\`[activate, color: red]\`):
  \`activate\` starts a bar on the receiver; \`deactivate\` ends the sender's latest bar (put it on the reply);
  \`async\` gives an open arrow; \`create\` draws the receiver's head where this message reaches it (the participant is
  created here); \`destroy\` ends the receiver's lifeline here with an ✕.
- Message attributes as on graph edges: \`color\`, \`style\` (solid | dashed | dotted), \`arrow\` (arrow | open | none …),
  \`thickness\`.
- \`activate x\` and \`deactivate x\` lines do the same as the flags, for bars that don't start or end on a message.
  Bars nest (a call into an active participant stacks a second bar).
- Keep labels short (an HTTP verb and path, a function call, "200 OK"); \`\\n\` breaks a line; long ones wrap at ~240 px.

## Frames
\`\`\`
alt "card ok" { … } else "declined" { … }    # alternatives (any number of } else sections)
opt "has coupon" { … }                       # optional
loop "every 5s" { … }                        # repeat
par "notify" { … } and "bill" { … }          # in parallel
break "out of stock" { … }                   # stop the flow here
critical "lock held" { … } option "timeout" { … }
\`\`\`
The quoted label is the guard (drawn as \`[card ok]\`). Frames nest. A frame's id is what you name it (\`loop retry "3 times" {\`)
or its operator and a count (\`alt1\`, \`loop2\`), in line order; describe lists them. \`[color: red]\` colors the frame.

## Notes
\`note over api: text\`, \`note over api, db: text\` (spans them), \`note left of api: text\`, \`note right of api: text\`,
optionally \`[color: amber]\`. Notes are ids \`note1\`, \`note2\`… in line order.

## Layout
Automatic: columns are spaced to fit the message labels and notes between them; rows follow the lines. There is no
\`direction\` and no \`layout { }\` block (both are ignored, with a warning). To move a participant, reorder its
declaration line; to move a message, move its line.

## Editing with edit_diagram
- \`add_edge\` takes a place: \`after\` / \`before\` (a message, frame or note id), \`index\` (the position it gets
  among the messages, from 0, as describe numbers them: \`[0]\`, \`[1]\`…), or \`in\` (a frame id; with \`section\`, 0-based, for an earlier section). Without one it goes at the end.
- \`move_edge {id, after|before|index|in}\` moves a message; \`reorder_node {id, before|after}\` moves a participant (or a
  box) left or right.
- \`add_frame {frame: "loop", label, around: [first, last]}\` wraps messages in a frame (or give a place for an empty
  one); \`update_frame {id, label, frame}\`; \`remove_frame {id}\` keeps the messages (\`keepMessages: false\` drops them);
  \`add_branch {frame, label, before}\` starts a new section (\`} else\`) at a message; \`remove_branch {frame, section}\` removes a section's divider (sections count from 0,
  so 1 is the first \`} else\`); its messages join the section before.
- \`add_note {participants, position, text}\` (+ a place), \`update_note {id, …}\`, \`remove_note {id}\`.
- Ops apply in order, and message ids are positions: \`a->b#2\` is the second a->b message by line, so adding or
  moving an a->b message renumbers the others. Each op sees the ids the ops before it left; take ids from the latest
  summary, and anchor on messages that aren't repeated where you can.
- \`update_edge {id, attrs: {activate: "true"}}\` sets a flag (\`null\` removes it); \`set {key: "autonumber", value: "on"}\`.

## Tips
- 3–8 participants and up to ~30 messages read well; split long flows into several diagrams (one per phase).
- Declare every participant at the top, in the order the flow first reaches them; put the caller (a person) first.
- Show replies (\`..>\`) where they carry something (a token, an error); a fire-and-forget event is \`[async]\`.
- Use alt for success vs failure, loop for retries and polling, par for fan-out, and a note for an invariant.
`,
  },
};

/** The reference an agent reads for a kind: SYNTAX_GUIDE for graph, else the kind's own guide. */
export function kindGuide(kind: string): string | undefined {
  if (kind === 'graph') return SYNTAX_GUIDE;
  return KIND_GUIDES[kind]?.guide;
}
