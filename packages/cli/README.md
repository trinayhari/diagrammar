# diagrammar

**Overleaf for diagrams**: a small text language for architecture diagrams, a live editor where you type or
drag, and an MCP server so your AI agent edits the same diagrams with you. Node 20+, no Python or Graphviz.

![The Diagrammar editor](https://raw.githubusercontent.com/trinayhari/diagrammar/main/docs/images/editor.png)

Source, docs and screenshots: [github.com/trinayhari/diagrammar](https://github.com/trinayhari/diagrammar).

```bash
npx diagrammar init                 # creates ./diagrams/example.dg and prints MCP config snippets
npx diagrammar serve --open         # editor + HTTP API on http://127.0.0.1:5178 (MCP at /mcp)
npx diagrammar render diagrams/example.dg -o example.svg
npx diagrammar check diagrams       # exit 1 on errors; file:line:col diagnostics

# bring in what exists: terraform, kubernetes (k8s), helm, compose, mermaid, dot, drawio
npx diagrammar import terraform ./infra -o diagrams/infra.dg
npx diagrammar import helm ./charts/web -f values-prod.yaml --name k8s/web   # needs helm on PATH
kubectl get deploy,svc,ing -o yaml | npx diagrammar import k8s - -o diagrams/cluster.dg
npx diagrammar export diagrams/infra.dg -o infra.excalidraw                   # .svg .png .drawio .mmd .excalidraw
```

## Connect an agent

```bash
claude mcp add diagrammar -- npx -y diagrammar mcp --dir ./diagrams        # Claude Code
claude mcp add --transport http diagrammar http://127.0.0.1:5178/mcp       # over HTTP, while `diagrammar serve` runs
```

Claude Desktop (`claude_desktop_config.json`) and Cursor (`.cursor/mcp.json`):

```json
{ "mcpServers": { "diagrammar": { "command": "npx", "args": ["-y", "diagrammar", "mcp", "--dir", "/absolute/path/to/diagrams"] } } }
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.diagrammar]
command = "npx"
args = ["-y", "diagrammar", "mcp", "--dir", "/absolute/path/to/diagrams"]
```

`diagrammar init` prints all of these for your folder.

`diagrammar mcp` runs the MCP server over stdio and starts the editor in the same process, so tool
results link straight to `http://127.0.0.1:5178/d/<name>`. Pass `--no-editor` to skip it. Any client
that speaks Streamable HTTP can instead use `http://127.0.0.1:5178/mcp` while `diagrammar serve` runs.

`import_diagram` reads files only inside the folder the server was started in (unless that's `/` or your
home folder), the workspace, and folders you add with `--allow-read <dir>` (repeatable, or
`$DIAGRAMMAR_ALLOW_READ`), and never hidden files or folders, so a prompt-injected model can't import
`~/.ssh` or `~/.aws` into a diagram. For other files the agent can pass their text as `source`.
`export_diagram` writes in the same folders (plus any `--allow-write <dir>` / `$DIAGRAMMAR_ALLOW_WRITE`), never in a
hidden folder below them, and only export files (`.svg`, `.png`, `.drawio`, `.mmd`, `.excalidraw`). `diagrammar export`
at a shell writes wherever you point it.

| Tool | What it does |
|---|---|
| `diagram_syntax` | The language reference and examples (`example: "aws-serverless"`) |
| `search_icons` | Icon names by product or concept, several at once (`"lambda, cosmos db, bigquery"`), with each icon's name and set |
| `create_diagram` | Validate, save and render; returns diagnostics, summary, editor link and a PNG |
| `read_diagram` | Source with line numbers, version, last author, summary |
| `edit_diagram` | Structured edits that keep a person's layout, comments and formatting (preferred) |
| `update_diagram` | Replace the whole source; requires `baseVersion`, so a person's concurrent edits are never lost |
| `render_diagram` | PNG or SVG of a saved diagram or unsaved source |
| `import_diagram` | Turn Terraform, Kubernetes manifests, Helm charts, Docker Compose, Mermaid, DOT or draw.io (text or a file/folder) into a saved, rendered diagram, with notes on what was approximated |
| `export_diagram` | Write SVG / PNG / draw.io / Mermaid / Excalidraw to a file (only files with those extensions) |
| `list_diagrams`, `delete_diagram`, `diagram_history`, `restore_version` | Workspace and history |

Resources: `diagrammar://syntax`, `diagrammar://diagrams/{name}`. Prompt: `draw_diagram`.

## The language

```
title "Checkout"
direction right

user: Shopper [shape: person]
group aws "AWS Cloud" [icon: aws:group-cloud-logo] {
  api: API Gateway [icon: aws:api-gateway]
  fn: Checkout [icon: aws:lambda]
  db: Orders [shape: cylinder, color: green]
}
user => api: HTTPS
api -> fn
fn -> db: write
```

Full reference: [docs/SYNTAX.md](https://github.com/trinayhari/diagrammar/blob/main/docs/SYNTAX.md) (agents get
it from `diagram_syntax`).

## Import and export

Import Terraform, Kubernetes manifests, Helm charts (runs `helm template`; needs `helm`), Docker Compose,
Mermaid flowcharts, Graphviz DOT and draw.io. Export SVG, PNG (bundled Geist fonts), draw.io, Mermaid and
Excalidraw. Both from the CLI, MCP, the HTTP API and the editor.

## Workspace

A folder of `.dg` files (`--dir`, `DIAGRAMMAR_DIR`, default `./diagrams`). History snapshots live in
`.diagrammar/history/`. Changes from any process — the editor, an agent, a text editor, `git pull` — are
picked up and pushed to open editors over `/api/events`. See
[docs/ARCHITECTURE.md](https://github.com/trinayhari/diagrammar/blob/main/docs/ARCHITECTURE.md) for the HTTP API.

Workspaces from the project's working name, FlowDraft, keep working: `.fd` files are read and saved in place,
`.flowdraft/` history moves to `.diagrammar/`, and `FLOWDRAFT_*` variables are read when the `DIAGRAMMAR_*` ones
aren't set.

## Icons

The vendors' official architecture icons, bundled through `@diagrammar/icons` and read lazily per set: `aws`
(AWS Architecture Icons, July 2026 package: services, resources, `aws:group-*` boundary icons), `azure` (Azure
architecture icons V25), `gcp` (Google Cloud core product and category icons) and `k8s` (Kubernetes community
icons). Search ranks them first for cloud services (`"lambda"` → `aws:lambda`, `"cosmos"` → `azure:cosmos-db`,
`"k8s deployment"` → `k8s:deploy`). Everything else comes from [Iconify](https://iconify.design) sets: `logos`
(full-color product logos), `devicon` (languages and frameworks), `simple-icons` (monochrome brand logos),
`lucide` (generic line icons) and `mdi`. `logos:aws-*` names draw the official AWS icons. Versions and licenses:
[packages/icons](https://github.com/trinayhari/diagrammar/tree/main/packages/icons).

## Publishing

`diagrammar` depends on `@diagrammar/core` and `@diagrammar/icons` (`workspace:*` in the monorepo), so publish
those first, then this package, all with `pnpm publish`, which rewrites `workspace:*` to their versions. `prepack` builds
from scratch (so `dist/cli.js` and the bundled editor are always included) and refuses `npm pack` /
`npm publish`, which would ship the `workspace:*` range as is.

## License

MIT © Trinayaan Hariharan. Bundled Geist fonts: SIL Open Font License 1.1 (`fonts/OFL.txt`).
