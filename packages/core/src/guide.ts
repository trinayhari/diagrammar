import { DIAGRAM_KIND_INFO } from './diagramKinds.js';
import { C4_TYPES, C4_TYPE_INFO } from './c4/model.js';
import { ACTIVITY_EXAMPLES, ACTIVITY_GUIDE } from './activity/guide.js';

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

A flowchart of who does what (groups named after roles, teams or systems, with steps and decisions inside) is an
activity diagram: \`kind activity\` draws each group as a swimlane across the whole drawing, which reads far better
than boxes placed wherever the layout puts them.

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
- A process where roles or teams take turns (approvals, hand-offs) is clearer as \`kind activity\`, with a lane per role.
- Use [shape: cylinder] for datastores, [shape: queue] for queues/streams, [shape: person] for actors, [shape: diamond] for decisions.
- "Where does each piece run?" (a deployment view): nest groups as the environments nest (cloud › cluster › node
  pool), put each app or pod in the group it runs in, managed services in their own group, and say the instance
  type or replica count in a sublabel. See example: "deployment".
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
  'class-payments': {
    description: 'Class diagram (kind class): a payments domain model with an interface, implementations, composition, aggregation, an enum and a value object',
    source: `kind class
title "Payments domain model"

Customer {
  +id: CustomerId
  +email: string
  +defaultMethod(): PaymentMethod
}
PaymentMethod [interface] {
  +authorize(amount: Money): Authorization
  +refund(charge: Charge, amount: Money): Refund
}
Card {
  -last4: string
  -expiry: YearMonth
  +authorize(amount: Money): Authorization
  +refund(charge: Charge, amount: Money): Refund
}
BankAccount {
  -iban: string
  +authorize(amount: Money): Authorization
  +refund(charge: Charge, amount: Money): Refund
}
Payment {
  +id: PaymentId
  +amount: Money
  +status: PaymentStatus
  +capture(): Charge
  +cancel(reason: string): void
}
Charge {
  +amount: Money
  +capturedAt: Instant
}
Refund {
  +amount: Money
  +reason: string
}
PaymentStatus [enum] { PENDING; AUTHORIZED; CAPTURED; FAILED; REFUNDED }
Money [stereotype: value] {
  +amount: Decimal
  +currency: Currency
  +static of(amount: Decimal, currency: Currency): Money
}

Card -> PaymentMethod [rel: implements]
BankAccount -> PaymentMethod [rel: implements]
Customer -> PaymentMethod: pays with [rel: aggregates, from: "1", to: "1..*"]
Customer -> Payment: makes [from: "1", to: "0..*"]
Payment -> Charge [rel: composes, from: "1", to: "0..*"]
Charge -> Refund [rel: composes, from: "1", to: "0..*"]
Payment -> PaymentMethod: charged to [to: "1"]
Payment -> PaymentStatus [rel: depends]
Payment -> Money [rel: depends]
`,
  },
  'class-observer': {
    description: 'Class diagram (kind class): the Observer design pattern, interfaces and their implementations',
    source: `kind class
title "Observer pattern"

Subject [interface] {
  +attach(o: Observer): void
  +detach(o: Observer): void
  +notify(): void
}
Observer [interface] {
  +update(subject: Subject): void
}
WeatherStation {
  -observers: List<Observer>
  -temperature: number
  +attach(o: Observer): void
  +detach(o: Observer): void
  +notify(): void
  +setTemperature(t: number): void
}
PhoneDisplay {
  +update(subject: Subject): void
}
WindowDisplay {
  -lastReading: number
  +update(subject: Subject): void
}

WeatherStation -> Subject [rel: implements]
PhoneDisplay -> Observer [rel: implements]
WindowDisplay -> Observer [rel: implements]
Subject -> Observer: notifies [rel: aggregates, from: "1", to: "0..*"]
`,
  },
  'state-order': {
    description: 'State machine (kind state): an order lifecycle with a choice, guards, an entry action and a composite fulfilment state',
    source: `kind state
title "Order lifecycle"

[*] -> cart
cart -> checkout: checkout
checkout -> cart: back
checkout -> payment_check: submit
payment_check: "Payment OK?" [choice]
payment_check -> paid: [authorized]
payment_check -> payment_failed: [declined]
payment_failed: Payment failed {
  entry / email customer
}
payment_failed -> checkout: retry [attempts < 3]
payment_failed -> cancelled: give up

group fulfilment "Fulfilment" {
  [*] -> picking
  picking -> packed: all items picked
  packed -> shipped: carrier pickup
  shipped -> delivered: delivered scan
  delivered -> [*]
}
paid -> fulfilment
fulfilment -> completed
paid -> cancelled: cancel / refund
cancelled -> [*]
completed -> [*]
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
  deployment: {
    description: 'Deployment view (where each piece runs): a CDN in front of a Kubernetes cluster with node pools and pods, and a managed database, as nested groups',
    source: `title "Shop — production deployment"
direction right

users: Shoppers [shape: person]
cdn: CloudFront CDN [icon: aws:cloudfront, sublabel: edge caches]

group aws "AWS · eu-west-1" [kind: aws-cloud] {
  group eks "EKS cluster prod-eu" [kind: k8s-cluster] {
    group web_pool "Node pool web · m7g.large ×3" {
      ingress: ingress-nginx [icon: k8s:pod, sublabel: "Pod ×2"]
      storefront: storefront [icon: k8s:pod, sublabel: "Pod ×3 · Next.js"]
    }
    group app_pool "Node pool app · c7g.xlarge ×4" {
      orders: orders-api [icon: k8s:pod, sublabel: "Pod ×4 · Go"]
      worker: fulfilment-worker [icon: k8s:pod, sublabel: "Pod ×2"]
    }
  }
  group data "Managed services" {
    rds: Orders DB [icon: aws:rds, sublabel: "RDS PostgreSQL 16 · Multi-AZ"]
    cache: Sessions [icon: aws:elasticache, sublabel: Redis 7]
    queue: Jobs [icon: aws:sqs, sublabel: SQS]
  }
}

users -> cdn: HTTPS
cdn -> ingress: origin
ingress -> storefront
storefront -> orders: REST
orders -> rds: SQL
storefront -> cache
orders ..> queue: enqueue
queue -> worker
`,
  },
  'c4-context': {
    description: 'C4 system context: an internet banking system, the people who use it and the systems around it (kind c4)',
    source: `kind c4
title "Internet banking — system context"

customer: Personal Banking Customer [c4: person, description: "A customer of the bank, with personal bank accounts"]
staff: Customer Service Staff [c4: person, description: "Answers customers' questions"]
group bank "Big Bank plc" [kind: enterprise-boundary] {
  ibs: Internet Banking System [c4: system, description: "Lets customers see their accounts and make payments"]
  mainframe: Mainframe Banking System [c4: system, external: true, description: "Core banking: customers, accounts, transactions"]
  email: E-mail System [c4: system, external: true, description: "The internal Microsoft Exchange system"]
}

customer -> ibs: Views account balances, makes payments
ibs -> mainframe: Gets account details from, makes payments using
ibs -> email: Sends e-mail using
email -> customer: Sends e-mails to
customer -> staff: Asks questions to [tech: Telephone]
staff -> mainframe: Uses
`,
  },
  'c4-containers': {
    description: 'C4 container diagram: the apps, API, database and queue inside the internet banking system (kind c4)',
    source: `kind c4
title "Internet banking — containers"

customer: Personal Banking Customer [c4: person, description: "A customer of the bank, with personal bank accounts"]
group ibs "Internet Banking System" [kind: system-boundary] {
  web: Web Application [c4: container, tech: "Java, Spring MVC", description: "Serves the static content and the single-page app"]
  spa: Single-Page App [c4: container, tech: "TypeScript, React", description: "All of the banking functionality in the browser"]
  mobile: Mobile App [c4: container, tech: "Kotlin, Swift", description: "A subset of the banking functionality"]
  api: API Application [c4: container, tech: "Java, Spring", description: "Banking functionality over a JSON/HTTPS API"]
  db: Database [c4: container-db, tech: PostgreSQL, description: "Users, hashed credentials, access logs"]
  events: Audit events [c4: container-queue, tech: Kafka]
}
mainframe: Mainframe Banking System [c4: system, external: true, description: "Core banking: customers, accounts, transactions"]
email: E-mail System [c4: system, external: true, description: "Microsoft Exchange"]

customer -> web: Visits bigbank.com [tech: HTTPS]
customer -> spa: Views balances, makes payments
customer -> mobile: Views balances, makes payments
web -> spa: Delivers to the browser
spa -> api: Makes API calls to [tech: JSON/HTTPS]
mobile -> api: Makes API calls to [tech: JSON/HTTPS]
api -> db: Reads from and writes to [tech: JDBC]
api -> events: Publishes audit events to [tech: Kafka]
api -> mainframe: Uses [tech: XML/HTTPS]
api -> email: Sends e-mail using [tech: SMTP]
`,
  },
  'mindmap-launch': {
    description: 'Mind map: a product launch plan broken down by team (kind mindmap)',
    source: `kind mindmap
title "Product launch plan"

Launch v2.0
  Marketing
    Blog post
    Launch video
    Press kit [icon: lucide:newspaper]
  Engineering
    Feature freeze
    Load test
      10k rps target
      Overnight soak
    Rollback plan
  Sales
    Pricing page
    Partner briefings
  Support
    Help center articles
    On-call rota
  Legal
    Terms update
    Privacy review
`,
  },
  'mindmap-study': {
    description: 'Mind map: study notes on the cell, an outline for revision (kind mindmap)',
    source: `kind mindmap
title "Biology revision — the cell"

The cell
  Organelles
    Nucleus
      DNA and chromosomes
      Nucleolus
    Mitochondria
      Respiration
    Ribosomes
      Protein synthesis
  Membrane
    Phospholipid bilayer
    Transport
      Diffusion
      Osmosis
      Active transport
  Cell types
    Prokaryotic
    Eukaryotic
      Plant [color: green]
      Animal
  Division
    Mitosis
    Meiosis
`,
  },
  ...ACTIVITY_EXAMPLES,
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
  class: {
    examples: ['class-payments', 'class-observer'],
    guide: `# Class diagrams (\`kind class\`)

Object-oriented and domain models in UML: classes, interfaces and enums with their fields and methods, and how they
relate (inheritance, implementation, composition, aggregation, dependency, association) with multiplicities. Put
\`kind class\` on the first line: every node is then a class box with a name compartment, its fields, then its
methods. To draw an existing model, import it instead: import_diagram with from: "mermaid" (a classDiagram).

## Classes
\`\`\`
kind class
title "Shapes"

Shape [abstract] {
  #name: string
  +area(): number
  +static count: int
}
Circle {
  -radius: number
  +area(): number
}
Drawable [interface] { +draw(ctx: Canvas): void }
Color [enum] { RED; GREEN; BLUE }          # one-line body: members split by ";"
Repo: Repo<T> [interface] {               # generics go in the label
  +find(id: string): T
}
Money [stereotype: value]                  # a class with no members yet
\`\`\`
- \`Name {\` opens a class, one member per line, \`}\` on its own line closes it; \`Name { a; b }\` is a one-line body;
  \`Name\` alone is a class with no members. Attributes go before the brace: \`Order [color: blue] {\`.
- \`[interface]\`, \`[enum]\` and \`[abstract]\` stand alone; \`[stereotype: entity]\` sets any other stereotype. The
  stereotype is drawn «…» above the name; an abstract class's name is in italics. \`interface Drawable {\`,
  \`enum Color {\`, \`abstract class Shape {\` and \`class Circle {\` are read the same way.
- Generic classes keep a plain id and put the type parameters in the label: \`Repo: Repo<T>\`, \`Page: Page<T, K>\`.

## Members
- A field is \`[visibility] name: type\`; a method is \`[visibility] name(params): returnType\` (\`()\` makes it a
  method; the return type is optional). Enum values are bare names (\`RED\`).
- Visibility: \`+\` public, \`-\` private, \`#\` protected, \`~\` package. In a class body \`#name\` is a protected member,
  not a comment (a comment there needs a space: \`# note\`).
- \`static\` and \`abstract\` go before the name: \`+static of(amount: Decimal): Money\`, \`+abstract area(): number\`.
  Static members are drawn underlined, abstract ones in italics. Flags after the member also work:
  \`+count: int [static, note: "cached"]\`; \`note: "…"\` draws a short comment under the member.
- Write types the way the language does (\`List<Order>\`, \`string[]\`, \`Map<K, V>\`, \`Promise<void>\`).

## Relationships
\`\`\`
Circle -> Shape [rel: extends]                 # inheritance: hollow triangle at the parent
Circle -> Drawable [rel: implements]           # realization: dashed, hollow triangle
Order -> OrderLine [rel: composes, from: "1", to: "1..*"]   # composition: filled diamond at the whole
Team -> Player [rel: aggregates, to: "0..*"]   # aggregation: hollow diamond at the whole
Order -> Clock [rel: depends]                  # dependency: dashed, open arrow
Customer -> Order: places [from: "1", to: "0..*"]          # association: open arrow (the default)
Student -- Course [from: "*", to: "*"]         # association without direction
\`\`\`
- Write every relationship from the child, the whole or the user to the parent, the part or the thing used:
  \`Child -> Parent [rel: extends]\`, \`Whole -> Part [rel: composes]\`. The diagram draws the UML heads.
- \`rel\` is one of extends, implements, composes, aggregates, depends, associates (the default for an edge without
  one). \`from\` and \`to\` put a multiplicity or a role name by each end ("1", "0..1", "*", "1..*", "items").
- An edge label (\`: places\`) is the association's name. \`arrow\`, \`start\` and \`style\` still override the heads
  (\`[arrow: triangle]\`, \`[start: hollow-diamond]\`; these heads work in any diagram).

## Packages
Group classes into packages with groups:
\`\`\`
group billing "billing" {
  Invoice { +total: Money }
  Payment
}
\`\`\`

## Editing (edit_diagram)
Members are a class's rows: add_row {table: "Circle", name: "radius", type: "number", visibility: "-"},
add_row {table: "Circle", name: "area", params: "", type: "number", visibility: "+"} (params makes it a method;
static, abstract, note, after also work), update_row {table, name, newName, type, params, visibility, static, …}
and remove_row {table, name}. Set a stereotype with update_node {id, attrs: {interface: "true"}} or
{stereotype: "entity"}; relationships are add_edge {from, to, attrs: {rel: "extends"}}.

## Layout
Class diagrams read top down (\`direction down\` is the default): parents and interfaces sit above what extends or
implements them, wholes above their parts. Groups and pinned positions (\`layout { }\`) work as in graphs.

## Tips
- Show the members that explain the design (the public API, the fields that carry the model); leave out getters,
  setters and boilerplate. 4–12 classes per diagram reads best; split a big model by package.
- Put the abstraction (interface, base class) in the diagram whenever implementations share one, and use
  \`[rel: implements]\` / \`[rel: extends]\` rather than labelled plain lines.
- Use composes when the part can't exist without the whole (an order's lines), aggregates when it can (a team's
  players), and a plain association otherwise.

## Example
\`\`\`
kind class
Animal [abstract] {
  +name: string
  +abstract speak(): string
}
Dog { +speak(): string }
Cat { +speak(): string }
Owner { +pets: List<Animal> }
Dog -> Animal [rel: extends]
Cat -> Animal [rel: extends]
Owner -> Animal: owns [rel: aggregates, from: "1", to: "0..*"]
\`\`\`
`,
  },
  state: {
    examples: ['state-order'],
    guide: `# State machines (\`kind state\`)

The states something moves through and the events that move it: an order's or a job's lifecycle, a subscription,
a ticket, UI and protocol states. Put \`kind state\` on the first line: every node is a state (a rounded box), every
edge a transition. To draw an existing machine, import it instead: import_diagram with from: "stepfunctions" (AWS
Step Functions: Amazon States Language JSON, or a SAM / CloudFormation template) or from: "mermaid" (a
stateDiagram).

## States and transitions
\`\`\`
kind state
title "Job"

[*] -> queued                          # [*] as a source: the start
queued -> running: start
running -> running: tick / count++     # a self-transition
running -> failed: error [retries >= 3] / page on-call
running -> succeeded: done
failed -> queued: retry
succeeded -> [*]                       # [*] as a target: a final state
failed -> [*]

running: Running {                     # activities, drawn under the name
  entry / start timer
  do / poll worker
  exit / stop timer
}
\`\`\`
- A state is declared like any node (\`queued\`, \`running: Running [color: blue]\`) or just used in a transition.
- A transition's label is \`event [guard] / action\`, all three optional: \`submit\`, \`[total > 100]\`,
  \`timeout / retry++\`. Brackets in a label are its guard; attributes go last: \`a -> b: error [n > 3] [color: red]\`.
- \`[*]\` is the start when it's a transition's source and a final state when it's its target. Inside a composite
  state (a group) it's that composite's own start and end.
- A state's \`{ … }\` body lists its activities, one per line: \`entry / …\`, \`do / …\`, \`exit / …\` or any text.

## Pseudo-states
\`\`\`
check [choice]                 # a small diamond; its transitions carry the guards
check -> approved: [score > 700]
check -> rejected: [else]
split [fork]                   # a bar: one transition in, several out
merge [join]                   # a bar: several in, one out
resume [history]               # H (deep-history: H*)
\`\`\`
\`[choice]\`, \`[fork]\`, \`[join]\`, \`[history]\` and \`[deep-history]\` stand alone (or \`[shape: choice]\`). A choice's
label, when it isn't its id, is drawn under the diamond: \`check: "Credit OK?" [choice]\`.

## Composite states and concurrent regions
\`\`\`
group active "Active" {
  [*] -> browsing
  browsing -> checkout: buy
}
idle -> active: login          # into the composite (to its [*])
active -> idle: logout         # out of it, from any state inside
group printing "Printing" {    # two or more groups inside a composite are concurrent regions (dashed)
  group paper "Paper" {
    [*] -> feeding
  }
  group ink "Ink" {
    [*] -> heating
  }
}
\`\`\`
A group is a composite state, drawn as a state with its own states inside; an edge to or from the group is a
transition into or out of the composite.

## Notes
A note is a node of its own with a dotted line: \`oncall: "pages on-call" [shape: note]\` then \`oncall .. failed\`.

## Editing (edit_diagram)
add_edge {from: "[*]", to: "queued"} adds a start transition (pass group: "active" to put it inside a composite);
edge ids keep \`[*]\` as written: \`[*]->queued\`, \`failed->[*]\`. Activities are rows: add_row {table: "running",
name: "entry / start timer"}, remove_row {table, name}. Turn a state into a choice with update_node {id, attrs:
{choice: "true"}}. The start and final nodes are \`_start\` / \`_end\` (\`active._start\` inside group active).

## Layout
States flow top down (\`direction down\`, the default); \`direction right\` reads like a timeline. Self-transitions
loop beside the state. Pinned positions (\`layout { }\`) work as in graphs.

## Tips
- Name states as statuses (\`pending\`, \`paid\`, \`shipped\`), transitions as events (\`pay\`, \`ship\`, \`cancel\`).
- Show the failure and cancel paths; they're usually what the reader is after.
- Use a composite state for a phase with its own sub-steps, and a choice where one event can lead to different
  states depending on data.

## Example
\`\`\`
kind state
[*] -> draft
draft -> review: submit
review -> check: decide
check [choice]
check -> published: [approved]
check -> draft: [changes requested] / notify author
published -> archived: archive
archived -> [*]
\`\`\`
`,
  },
  c4: {
    guide: `# C4 diagrams (\`kind c4\`)

Software architecture as the C4 model draws it, at one zoom level per diagram: a **system context** (the people
and software systems around one system), the **containers** inside one system (apps, services, databases, queues),
or the **components** inside one container. Every element says what it is, its technology, and in one line what it
does. Everything else (groups, edges, comments, title, themes) is the graph language.

\`\`\`
kind c4
title "Internet banking — containers"

customer: Personal Banking Customer [c4: person, description: "A customer of the bank"]
group ibs "Internet Banking System" [kind: system-boundary] {
  spa: Single-Page App [c4: container, tech: "TypeScript, React", description: "Banking UI in the browser"]
  api: API Application [c4: container, tech: "Java, Spring", description: "Banking over a JSON/HTTPS API"]
  db: Database [c4: container-db, tech: PostgreSQL, description: "Accounts, access logs"]
}
mainframe: Mainframe Banking System [c4: system, external: true, description: "Core banking records"]

customer -> spa: Views balances, makes payments
spa -> api: Makes API calls to [tech: JSON/HTTPS]
api -> db: Reads from and writes to [tech: JDBC]
api -> mainframe: Uses [tech: XML/HTTPS]
\`\`\`

## Elements: \`id: Name [c4: <type>, tech: ..., description: ...]\`
| c4 | draws |
|---|---|
${C4_TYPES.map((t) => `| ${t} | ${C4_TYPE_INFO[t]} |`).join('\n')}

- \`tech\`: the technology ("Java, Spring", PostgreSQL, Kafka), drawn as "[Container: Java, Spring]" under the name.
- \`description\`: what it does, in one line; it wraps under the type line (keep it under ~15 words).
- \`external: true\` (or a type ending in \`-ext\`, e.g. \`c4: system-ext\`): outside the system you describe, drawn grey.
- A node without \`c4\` is a plain graph node (shapes, colors and icons work), for notes or legends.
- \`color\`, \`fill\`, \`stroke\` and \`text\` override the C4 colors; \`icon\`, \`shape\` and \`sublabel\` don't apply to a C4 element.

## Boundaries: groups with a C4 kind
\`\`\`
group ibs "Internet Banking System" [kind: system-boundary] {     # the containers of one system
group api_c "API Application" [kind: container-boundary] {       # the components of one container
group bank "Big Bank plc" [kind: enterprise-boundary] {           # the systems one organization owns
\`\`\`
Boundaries are dashed grey boxes with a bold title. Nest them as the real thing nests.

## Relationships
\`a -> b: Verb phrase [tech: Protocol]\`: the label says what happens ("Reads from and writes to", "Sends e-mail
using"), \`tech\` the protocol or technology, drawn as "[JDBC]" under it. \`<->\` for both ways, \`..>\` for asynchronous
(events, messages). Edge ids are \`from->to\`, as in graphs.

## Layout
Top-down by default (people at the top, the systems they use below, datastores at the bottom); \`direction right\`
for wide diagrams. Element sizes follow their text.

## Edits
The graph edit operations work: add_node / update_node with \`attrs: {c4: "container", tech: "Go", description: "..."}\`,
add_edge with \`attrs: {tech: "gRPC"}\`, add_group with \`attrs: {kind: "system-boundary"}\`.

## Tips
- One zoom level per diagram: don't mix components into a context diagram. Make a context diagram first, then a
  container diagram per system worth opening up.
- 5–20 elements. Every element gets a \`c4\` type and a description; containers and components get a \`tech\`.
- Name the people by role ("Customer", "Back-office staff"), systems by what they are called in the organization.
- Label every relationship with a verb phrase in the direction of the arrow.
- Mermaid C4Context / C4Container / C4Component diagrams import with import_diagram (from: mermaid) and export with
  export_diagram (format: mermaid).
`,
    examples: ['c4-context', 'c4-containers'],
  },
  mindmap: {
    guide: `# Mind maps (\`kind mindmap\`)

Ideas around one central topic, written as an indented outline: one topic per line, each indented under the topic
it belongs to. The first (least indented) line is the central topic. It's drawn as a classic two-sided mind map:
the central topic in the middle, its branches shared out to the right and the left, each branch in its own color.

\`\`\`
kind mindmap
title "Product launch"
Launch plan
  Marketing [color: purple]
    Blog post
    Launch video
  Engineering
    Feature freeze
    Load test
  Sales
\`\`\`

## Topics
- One topic per line after the kind line (and any title, theme or spacing lines above the central topic).
- Indent with spaces (or tabs); a line goes under the nearest line above it that is indented less. Siblings should
  be indented alike. There is exactly one central topic.
- Optional id, lowercase: \`mkt: Marketing\`. Without one, a topic's id comes from its text: \`Blog post\` → \`blog_post\`
  (\`_2\`, \`_3\` for repeats). Edits and the editor refer to topics by id. A capitalized word before a colon is
  text (\`Cost: $5\`, \`Q1: plan\`); quote lowercase text with a colon (\`"todo: write tests"\`) or it names an id.
- Quote text that contains \`[\` or \`]\`. \`\\n\` breaks a line.

### Topic attributes \`[key: value, ...]\`
| key | values |
|---|---|
| color | a palette name or #hex: the topic's branch color, for it and everything under it |
| icon | an icon drawn before the text, e.g. \`lucide:rocket\`, \`mdi:calendar\` (find names with search_icons) |
| shape | draws the topic as a graph shape instead (rect, rounded, circle, hexagon, cloud, …), as Mermaid's [ ] ( ) (( )) {{ }} do |
| fill, stroke, text | colors for a boxed topic's fill and border, and its text |
| note, link | tooltip text, a URL |

## Layout
Automatic and two-sided; branches go clockwise from the top right. \`spacing\` spreads it out. There are no edges,
groups or layout block: a topic's place comes from the outline.

## Edits (edit_diagram)
- \`{"op":"add_node","id":"press","label":"Press kit","parent":"marketing"}\` adds a line under the parent topic (at the
  end of its subtopics); without parent it becomes a branch of the central topic.
- \`{"op":"update_node","id":"press","parent":"sales"}\` moves the topic and its subtopics under another topic; label
  and attrs change its text and look (its id is kept, written out when the new text would give another one).
- \`{"op":"remove_node","id":"marketing"}\` removes the topic and everything under it (the central topic can only be
  removed once it has no branches).
- rename_node changes an id (topic ids are lowercase). Edits never change other topics' ids: topics that share
  text get their ids written out when an edit would renumber them. Edges, groups and move don't apply to mind maps.

## Tips
- 3–7 branches, 2–5 subtopics each, 1–4 words per topic; go a level deeper rather than writing sentences.
- Mind maps are for ideas, not processes: for steps, flows or systems use a graph.
- Color a branch only to make it stand out; every branch gets its own color anyway.
- Mermaid \`mindmap\` diagrams import with import_diagram (from: mermaid) and export with export_diagram (format: mermaid).
`,
    examples: ['mindmap-launch', 'mindmap-study'],
  },
  activity: { guide: ACTIVITY_GUIDE, examples: Object.keys(ACTIVITY_EXAMPLES) },
};

/** The reference an agent reads for a kind: SYNTAX_GUIDE for graph, else the kind's own guide. */
export function kindGuide(kind: string): string | undefined {
  if (kind === 'graph') return SYNTAX_GUIDE;
  return KIND_GUIDES[kind]?.guide;
}
