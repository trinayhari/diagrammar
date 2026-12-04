<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/lockup-horizontal-dark.svg">
    <img src="brand/lockup-horizontal.svg" alt="Diagrammar" height="56">
  </picture>
</h1>

**Diagrams as code, drawn live. Like Overleaf, for architecture diagrams: a small text language, a live editor where
you can type or drag, and an MCP server so your AI agent edits the same diagrams with you.**

![The Diagrammar editor: source on the left, the live diagram on the right](docs/images/editor.png)

A diagram is a short `.dg` text file that sits in your repo. Diagrammar lays it out (ELK), draws it with real
product icons, and keeps it editable from both sides. Type in the code and the canvas updates as you type. Drag,
rename, connect or regroup on the canvas, and Diagrammar writes small edits back into the source, keeping your
comments and formatting. Agents get the same files through MCP, with structured edits, version checks and
history, so a person and an agent can work on one diagram at once without losing each other's changes.

## Gallery

Rendered with `diagrammar render` (sources in [docs/images](docs/images)).

| | |
|---|---|
| ![A three-tier web app on AWS](docs/images/aws-web-app.png) | ![A shop on Kubernetes](docs/images/k8s-shop.png) |
| **AWS, three tiers.** `kind` boundaries (AWS Cloud › Region › VPC › public and private subnets), the official AWS icons, sublabels, labelled edges. | **Kubernetes.** A cluster and its namespaces (`kind: k8s-cluster`, `namespace`), the Kubernetes icons, kinds as sublabels. |
| ![Refund decision flowchart](docs/images/refund-decision.png) | ![Terraform import, dark theme](docs/images/terraform-import.png) |
| **Flowchart**, `direction down`: decisions, a note, coloured outcomes. | **Imported from Terraform**, `--theme dark`: VPC and subnet nesting, security groups, IAM, made by `diagrammar import terraform`. |
| ![Serverless photo sharing on AWS](docs/images/aws-photo-sharing.png) | ![Flowchart, sketch theme](docs/images/flowchart-sketch.png) |
| **AWS, serverless.** Nested groups, dashed async edges, fan-out (`api -> upload & feed`). | **Sketch theme**, `--theme sketch`: loops and edge labels. |

<details>
<summary>More screenshots: dark mode, connecting an agent</summary>

![The AWS web app in the dark theme](docs/images/aws-web-app-dark.png)
![The editor in dark mode](docs/images/editor-dark.png)
![The Connect an agent dialog](docs/images/connect-agent.png)

</details>

## Quick start

Needs Node.js 20 or newer. Nothing else at run time: no Python, no Graphviz, no native build.

```bash
npx diagrammar serve --open          # editor on http://127.0.0.1:5178, diagrams in ./diagrams (created if missing)
```

Or install it (`npm install -g diagrammar`) to get a `diagrammar` command. Other commands:

```bash
npx diagrammar init                                  # ./diagrams/example.dg, plus MCP configs for your agents
npx diagrammar render diagrams/example.dg -o example.svg    # .png .svg .drawio .mmd .excalidraw; --theme dark
npx diagrammar check diagrams                        # file:line:col diagnostics, exit 1 on errors (handy in CI)
npx diagrammar import terraform ./infra -o diagrams/infra.dg
npx diagrammar --help
```

**AWS and Google Cloud icons are downloaded on first use.** Their terms allow using the icons in diagrams but not
redistributing them, so they aren't in the npm package: the first diagram that uses an `aws:` or `gcp:` icon
downloads the vendor's own release (about 13 MB from AWS, 1 MB from Google; checked against a pinned SHA-256) and
caches it in `~/.cache/diagrammar/icons`. Until then, and offline, those icons draw as placeholder tiles with their
names. `npx diagrammar icons install` downloads them ahead of time, and `icons status` shows where each set comes
from; `DIAGRAMMAR_ICONS_DIR` points at a folder with the vendors' zips for machines without internet. Azure and
Kubernetes icons ship with the package.

The editor also works without the server: served as static files (the build of `apps/web`), it keeps diagrams in
the browser (AWS and Google Cloud icons then draw as placeholders, since only the server has them).

### From source

Building needs [pnpm](https://pnpm.io) (`corepack enable` turns on the version the repo asks for, or
`npm install -g pnpm`):

```bash
git clone https://github.com/trinayhari/diagrammar && cd diagrammar
pnpm install && pnpm -r build
node packages/cli/dist/cli.js serve --dir ./diagrams --open
cd packages/cli && npm link && cd ../..     # optional: a `diagrammar` command that runs this checkout
```

AWS's and Google's terms don't allow redistributing their icons, so they aren't in the repository: a checkout
downloads them on first use like the published CLI, or ahead of time with `pnpm icons:fetch` (the tests and the
landing page need them; `pnpm test` runs it for you).

## Use with your agent

`diagrammar mcp` is an MCP server over stdio. It also starts the editor in the same process, so every tool result
includes a link (`http://127.0.0.1:5178/d/<name>`) where you watch the agent's changes arrive and make your own.
Run it in your project, or pass `--dir`.

The configs below use `npx -y diagrammar`. From a clone, start it with
`node /absolute/path/to/diagrammar/packages/cli/dist/cli.js mcp` instead (desktop apps such as Claude Desktop may
not see your shell's PATH, so prefer the full path there). Easiest: run `npx diagrammar init` (or `node …/cli.js
init`) in your project; it prints every config below with the command that starts the copy you ran.

**Claude Code**

```bash
claude mcp add diagrammar -- npx -y diagrammar mcp --dir ./diagrams
```

**Claude Desktop** (Settings › Developer › Edit Config) and **Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "diagrammar": {
      "command": "npx",
      "args": ["-y", "diagrammar", "mcp", "--dir", "/absolute/path/to/diagrams"]
    }
  }
}
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.diagrammar]
command = "npx"
args = ["-y", "diagrammar", "mcp", "--dir", "/absolute/path/to/diagrams"]
```

**Any client over HTTP.** While `diagrammar serve` runs, the same server answers at `http://127.0.0.1:5178/mcp`
(Streamable HTTP):

```bash
claude mcp add --transport http diagrammar http://127.0.0.1:5178/mcp
```

Then ask for a diagram: *"Draw our checkout flow as a Diagrammar diagram"* or *"Diagram the Terraform in ./infra"*.
The [diagramming skill](skills/diagramming/SKILL.md) teaches an agent the workflow (plan, create, look at the
picture, refine with structured edits) and what makes a diagram read well.

`import_diagram` and `export_diagram` only touch files inside the folder the server runs in, the workspace and
folders you add with `--allow-read` / `--allow-write`, and never hidden folders such as `~/.ssh`, so a
prompt-injected model can't pull secrets into a diagram or overwrite your code.

### MCP tools

| Tool | What it does |
|---|---|
| `diagram_syntax` | The language reference and the examples (`example: "aws-serverless"` returns one's source) |
| `search_icons` | Icon names by product or concept, several at once (`"lambda, dynamodb, s3"`) |
| `create_diagram` | Validate, save and render a new diagram; returns diagnostics with line numbers and hints, a summary, the editor link and a PNG |
| `edit_diagram` | Structured edits (`add_node`, `update_node`, `add_edge`, `add_group`, `move`, …) that keep a person's layout, comments and formatting |
| `read_diagram` | Source with line numbers, its version, the last author and a summary |
| `update_diagram` | Replace the whole source; needs `baseVersion`, so a person's concurrent edits are never overwritten |
| `import_diagram` | Terraform, Kubernetes, Helm, Compose, Mermaid, DOT or draw.io (text, a file or a folder) into a saved, rendered diagram, with notes on what was approximated |
| `render_diagram` | PNG or SVG of a saved diagram, or of unsaved source |
| `export_diagram` | Write SVG, PNG, draw.io, Mermaid or Excalidraw to a file |
| `list_diagrams`, `delete_diagram` | The workspace (deleting keeps history) |
| `diagram_history`, `restore_version` | Every change with its author (`user`, `agent`, `external`), and restoring any of them |

Resources: `diagrammar://syntax`, `diagrammar://diagrams/{name}`. Prompt: `draw_diagram`.

## The language in 20 lines

```
title "Checkout"
direction right

user: Shopper [shape: person]
# groups are boundaries: accounts, VPCs, clusters, teams; they nest
group aws "AWS Cloud" [icon: aws:group-cloud-logo] {
  api: API Gateway [icon: aws:api-gateway]
  fn: Checkout [icon: aws:lambda]
  db: Orders [shape: cylinder, color: green]
}
stripe: Stripe [icon: logos:stripe]

# -> arrow, => thick, ..> dashed, <-> both ways, -- plain line
user => api: HTTPS
api -> fn
fn -> db: write
fn ..> stripe: charge
# fan out; nodes used but not declared are created
fn -> audit & metrics
# dragging in the editor adds a layout { } block with positions
```

![The diagram above, rendered](docs/images/checkout.png)

Shapes: `rounded`, `rect`, `circle`, `diamond`, `cylinder`, `person`, `cloud`, `hexagon`, `document`, `queue`,
`note`, `stadium`, … Colors: a palette name or `#hex`. Themes: `theme dark`, `mono`, `sketch` (with none, the
editor follows light/dark mode and exports are light). The full reference, the same one agents read, is
[docs/SYNTAX.md](docs/SYNTAX.md).

Icons: the vendors' own, current architecture icons —
[AWS Architecture Icons](https://aws.amazon.com/architecture/icons/) (July 2026 package: `aws:lambda`,
`aws:s3`, resources such as `aws:s3-bucket`, and group icons such as `aws:group-vpc` for boundaries),
[Azure architecture icons](https://learn.microsoft.com/azure/architecture/icons/) (V25: `azure:functions`,
`azure:cosmos-db`), [Google Cloud icons](https://cloud.google.com/icons) (2025 system: `gcp:cloud-run`,
`gcp:bigquery`) and the [Kubernetes icons](https://github.com/kubernetes/community/tree/master/icons)
(`k8s:pod`, `k8s:deploy`) — plus Iconify's `logos`, `devicon`, `simple-icons`, `lucide` and `mdi` for everything
else. `logos:aws-*` names from older diagrams draw the current AWS icons. Azure and Kubernetes icons ship with the
package; AWS and Google Cloud icons are downloaded from the vendors on first use (see [Quick start](#quick-start)).
Versions and terms: [packages/icons](packages/icons/README.md).

## Import and export

| Format | Import | Export | Notes |
|---|:-:|:-:|---|
| Terraform (`.tf`, `.tf.json`) | ✓ | | Folders and local modules; VPC/subnet nesting; ids are Terraform addresses |
| Kubernetes manifests (YAML/JSON) | ✓ | | Files, folders or `kubectl get -o yaml`; namespaces as groups; Services fold into workloads with `foldServices` |
| Helm charts | ✓ | | Runs `helm template` on a local chart folder or `.tgz` (needs `helm` installed), then imports as Kubernetes |
| Docker Compose | ✓ | | `compose.yaml` / `docker-compose.yml`: services with image logos, networks as groups, `depends_on`, volumes |
| Mermaid flowchart (`.mmd`) | ✓ | ✓ | `flowchart` / `graph`: shapes, subgraphs, edge types |
| Graphviz DOT (`.dot`, `.gv`) | ✓ | | Clusters, shapes, edge styles |
| draw.io (`.drawio`) | ✓ | ✓ | Import keeps positions (also compressed files); export keeps groups as containers and embeds icons |
| Excalidraw (`.excalidraw`) | | ✓ | Icons as images, groups as rectangles (or frames) |
| SVG / PNG | | ✓ | PNGs use bundled Geist fonts, so they look the same on any machine |

Imports and exports work from the CLI (`diagrammar import`, `diagrammar render`), MCP (`import_diagram`,
`export_diagram`), the HTTP API (`POST /api/import`, `GET /api/diagrams/:name/export.svg`, …) and the editor
(Import dialog with a live preview, Export menu). Helm imports need the CLI or MCP, which can run `helm`.

## How it compares

[andrewmoshu/diagram-mcp-server](https://github.com/andrewmoshu/diagram-mcp-server) (Infrastructure Diagram MCP
Server) is a good MCP server for one-shot cloud diagrams, built on the Python
[diagrams](https://diagrams.mingrammer.com/) package. The two make different trade-offs:

| | Diagrammar | diagram-mcp-server |
|---|---|---|
| What the agent writes | A small declarative text language (`.dg`) | Python code using the `diagrams` DSL |
| How it's rendered | Parsed and laid out in-process (ELK); no code runs | The server `exec()`s the generated Python (after a bandit scan) |
| Install | `npx diagrammar` (Node 20+) | `uvx` plus Graphviz with development headers (Docker image available) |
| Live editor | ✓ Code + canvas side by side; edits from either side sync live | – (PNG inline in the chat, `.drawio` to edit in draw.io) |
| Source of truth | The `.dg` file you commit and review in diffs | The generated PNG and `.drawio` (the Python isn't saved by the server) |
| Changing a diagram | Structured edits (`edit_diagram`) that keep a person's layout and comments | Regenerate from new code |
| Person + agent at once | Version checks, conflict handling, history with authors and restore | – |
| IaC input | Terraform, Kubernetes, Helm, Compose straight to a diagram | Terraform, Kubernetes and Helm parsed to structured data the model turns into code; Helm has a fallback without the `helm` binary |
| Other inputs | Mermaid, Graphviz DOT, draw.io | – |
| Outputs | SVG, PNG, draw.io, Mermaid, Excalidraw | PNG, draw.io |
| Icons | The current official AWS (850+ incl. resources and group icons), Azure (600+), Google Cloud and Kubernetes icon sets, plus thousands of product/brand logos and generic icons | The `diagrams` package's 2000+ AWS, GCP, Azure, Kubernetes and on-prem icons |
| Diagram kinds | Architecture, infrastructure, flowcharts, data flows | Infrastructure, plus what the `diagrams` package can draw |
| License | MIT | Apache-2.0 |

Pick diagram-mcp-server when you need on-prem and SaaS icon sets Diagrammar doesn't have, in a picture you won't
edit again. Pick Diagrammar when the diagram should live in the repo, keep being edited by people and agents,
or start from your existing Terraform, Kubernetes or other diagrams.

## Architecture

```
packages/core   @diagrammar/core   the language: parser, diagnostics, structured edits, ELK layout, SVG renderer, import/export
packages/cli    diagrammar         workspace store + history, HTTP API + SSE, MCP server (stdio and HTTP), icons, PNG, CLI (the npm package)
packages/icons  @diagrammar/icons  the official AWS, Azure, Google Cloud and Kubernetes icon sets, and the converter that builds them
apps/web        @diagrammar/web    the editor: Vite + React + CodeMirror 6, served by `diagrammar serve`
apps/site       @diagrammar/site   the landing page (static, Vite), deployed to GitHub Pages by hand
brand/                             the logo, app icons, imagery and the brand spec
skills/         diagramming        an agent skill for drawing good diagrams with the MCP server
```

Core is isomorphic (it runs in the browser and in Node), so the editor parses, lays out and renders locally on
every keystroke, and every canvas gesture is a core edit applied to the source. A workspace is a folder of `.dg`
files; every write records a snapshot in `.diagrammar/history/`, and a file watcher pushes changes from any process
(an agent, your text editor, `git pull`) to open editors. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) is the
contract between the packages: the HTTP API, events, MCP behaviour and core exports.

## Development

```bash
pnpm install
pnpm icons:fetch                       # once: the AWS and Google Cloud icons (not committed), into ~/.cache/diagrammar/icons
pnpm -r build                          # core, editor, then the CLI (which bundles the editor)
pnpm dev                               # editor dev server on :5173 (proxies /api and /mcp to :5178)
pnpm --filter @diagrammar/site dev     # the landing page on :5173 (apps/site)
node packages/cli/dist/cli.js serve    # the real server, for the dev editor or on its own
pnpm -r typecheck && pnpm test        # vitest across packages (fetches the icons first if needed)
pnpm --filter @diagrammar/web e2e      # Playwright: real server + Chrome + an MCP agent (after a build)
pnpm --filter @diagrammar/core gen-docs  # regenerate docs/SYNTAX.md after changing the guide
```

Only `diagrammar` (packages/cli) is published to npm: it bundles core and the icon converter, so nothing under
`@diagrammar/` is published. Releases go out from the Release workflow (a `v*` tag or a manual run); see
[packages/cli/README.md](packages/cli/README.md#publishing).

See [AGENTS.md](AGENTS.md) for conventions (isomorphic core, errors with hints, focused commits).

Coming from the project's working name, FlowDraft? `.fd` files, `.flowdraft/` history and `FLOWDRAFT_*`
variables still work; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#names-from-before-the-rename-flowdraft).

## Brand

The logo, app icons and favicons (SVG, plus PNGs at 512 and 1024 px) are in [brand/](brand), with how to use
them; [brand/BRAND-SPEC.md](brand/BRAND-SPEC.md) specifies the look of the site, the editor and the diagram
theme. The landing page is [apps/site](apps/site).

## License

[MIT](LICENSE) © Trinayaan Hariharan. The bundled Geist fonts are under the SIL Open Font License 1.1
([packages/cli/fonts/OFL.txt](packages/cli/fonts/OFL.txt)). The npm package ships Azure's icons (Microsoft allows
copying and distributing them for architecture diagrams) and the Kubernetes icons (Apache-2.0); AWS and Google Cloud
icons aren't redistributed, here or on npm: the CLI downloads them from the vendors, under the vendors' terms, on
first use (see [packages/cli/NOTICE](packages/cli/NOTICE) and [packages/icons/NOTICE](packages/icons/NOTICE)). The
other icons and the logos in `brand/logos` come from their Iconify sets under their own licenses ([NOTICE](NOTICE)).
