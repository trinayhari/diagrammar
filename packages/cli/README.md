# diagrammar

Diagrams as code with a live editor, and an MCP server so AI agents draw and edit the same diagrams.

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
claude mcp add diagrammar -- npx -y diagrammar mcp --dir ./diagrams
```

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
| `search_icons` | Icon names by product or concept, several at once (`"lambda, dynamodb, s3"`) |
| `create_diagram` | Validate, save and render; returns diagnostics, summary, editor link and a PNG |
| `read_diagram` | Source with line numbers, version, last author, summary |
| `edit_diagram` | Structured edits that keep a person's layout, comments and formatting (preferred) |
| `update_diagram` | Replace the whole source; requires `baseVersion`, so a person's concurrent edits are never lost |
| `render_diagram` | PNG or SVG of a saved diagram or unsaved source |
| `import_diagram` | Turn Terraform, Kubernetes manifests, Helm charts, Docker Compose, Mermaid, DOT or draw.io (text or a file/folder) into a saved, rendered diagram, with notes on what was approximated |
| `export_diagram` | Write SVG / PNG / draw.io / Mermaid / Excalidraw to a file (only files with those extensions) |
| `list_diagrams`, `delete_diagram`, `diagram_history`, `restore_version` | Workspace and history |

Resources: `diagrammar://syntax`, `diagrammar://diagrams/{name}`. Prompt: `draw_diagram`.

## Workspace

A folder of `.dg` files (`--dir`, `DIAGRAMMAR_DIR`, default `./diagrams`). History snapshots live in
`.diagrammar/history/`. Changes from any process — the editor, an agent, a text editor, `git pull` — are
picked up and pushed to open editors over `/api/events`. See `docs/ARCHITECTURE.md` for the HTTP API.

## Icons

[Iconify](https://iconify.design) sets: `logos` (full-color product logos, ~65 AWS services), `lucide`
(generic line icons), `simple-icons` (monochrome brand logos, incl. GCP services) and `mdi`.

## Publishing

`diagrammar` depends on `@diagrammar/core` (`workspace:*` in the monorepo), so publish core first, then
this package, both with `pnpm publish`, which rewrites `workspace:*` to core's version. `prepack` builds
from scratch (so `dist/cli.js` and the bundled editor are always included) and refuses `npm pack` /
`npm publish`, which would ship the `workspace:*` range as is.
