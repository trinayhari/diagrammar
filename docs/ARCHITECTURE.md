# FlowDraft architecture

FlowDraft is "Overleaf for diagrams": a plain-text diagram language (`.fd`) is the source of truth,
a live preview renders it, and people can edit either side — type in the code editor, or drag,
rename, connect and delete in the canvas, which writes minimal edits back into the source. Agents
use the same files through an MCP server, so a human and an agent can work on one diagram at once.

```
packages/core   @flowdraft/core   language: parser, diagnostics, edit operations, ELK layout, SVG renderer, interop
packages/cli    flowdraft         workspace store, HTTP API + SSE, MCP server (stdio + HTTP), icons, PNG, CLI
apps/web        @flowdraft/web    the editor (Vite + React + CodeMirror 6), served by `flowdraft serve`
```

## Core (`@flowdraft/core`)
- `parse(source)` → `{ statements, diagram, lines }`. Never throws; problems are `diagram.diagnostics`
  (`{severity, line, col, message, hint}`), written so an agent can fix them unaided.
- `applyEdit(source, op)` / `applyEdits(source, ops)` — structured, comment- and format-preserving edits
  (`add_node`, `update_node`, `remove_node`, `rename_node`, `add_edge`, `update_edge`, `remove_edge`,
  `add_group`, `update_group`, `remove_group`, `set`, `move`, `unpin`). Throw `EditError(message, hint)`.
- `setNodePositions(source, {id: {x, y}})` — pins positions in the `layout { }` block (used on drag).
- `layoutDiagram(diagram)` (async, ELK layered) → `Layout` with absolute boxes for nodes and groups and
  polyline routes for edges; pinned nodes override ELK and their edges are re-routed.
- `renderSvg(diagram, layout, {icons, theme})` → SVG string. Every node/edge/group is a `<g>` with
  `data-fd-kind` (`node` | `edge` | `group`) and `data-fd-id`; hit areas carry `data-fd-hit`.
- `render(source, opts)` does all three; `describe(diagram)` gives an agent-friendly summary.
- `SYNTAX_GUIDE` and `EXAMPLES` are the language docs agents read (also served over MCP).
- Icons are resolved through an `IconResolver` (`name => {body, width, height}`) so core has no icon data.

### Interop (`packages/core/src/interop/`, isomorphic)
- Exports take a parsed `Diagram` (+ its `Layout` where positions matter) and return a string:
  `exportDrawio(diagram, layout, {icons?})` (`.drawio` XML; groups are containers, icons embedded as SVG
  data URIs when a resolver is given), `exportMermaid(diagram, {legacyShapes?, icons?})` (`flowchart` text),
  `exportExcalidraw(diagram, layout, {icons?, frames?})` (`.excalidraw` JSON).
- Imports return `{ source, warnings }` — formatted FlowDraft source (directives, top-level nodes, groups with
  members, edges, `layout`) plus notes on what was approximated or skipped. Never throw on bad input.
  `importMermaid(text)`, `importDot(text)`, `await importDrawio(xml, {page?, positions?})` (async: compressed
  pages use `DecompressionStream`; draw.io positions become a `layout` block),
  `importKubernetes(files | yaml)`, `importTerraform(files | hcl)`, `importDockerCompose(yaml)`, where
  `files` is `{ path, content }[]`. Helm charts: feed `helm template` output to `importKubernetes`.
- Importers only emit `logos:*` icons that exist in `@iconify-json/logos` (`knownImportIcons()` lists them).

## Workspace store (packages/cli)
A workspace is a folder of `.fd` files (default `./diagrams`, `--dir` or `FLOWDRAFT_DIR`). Diagram
names are paths without the extension (`payments/checkout`). Every write records a snapshot in
`.flowdraft/history/<name>/` for the history panel. File changes from any process (editor, MCP over
stdio in another process, a text editor, git) are picked up by a watcher and pushed to editors.

## HTTP API (served by `flowdraft serve`, default port 5178)
All JSON unless noted. `version` is an opaque string (content hash) used for optimistic concurrency.

| Method & path | Body / query | Response |
|---|---|---|
| `GET /api/diagrams` | | `{ diagrams: [{ name, title, updatedAt, nodeCount }] }` |
| `GET /api/diagrams/:name` | | `{ name, source, version, updatedAt }` (404 if missing) |
| `PUT /api/diagrams/:name` | `{ source, baseVersion?, author? }` | `{ name, version, updatedAt }`; 409 `{ error, current: {source, version} }` when `baseVersion` is stale |
| `POST /api/diagrams` | `{ name?, source?, template? }` | creates; 409 if it exists |
| `DELETE /api/diagrams/:name` | | `{ ok: true }` |
| `POST /api/diagrams/:name/rename` | `{ newName }` | `{ name }` |
| `GET /api/diagrams/:name/history` | | `{ entries: [{ id, at, author, summary }] }` |
| `GET /api/diagrams/:name/history/:id` | | `{ source }` |
| `GET /api/diagrams/:name/export.(svg\|png\|drawio\|mermaid)` | `?theme=` `?scale=` | file download |
| `POST /api/render.(svg\|png)` | `{ source, theme? }` | image (for previews of unsaved source) |
| `GET /api/icons/search?q=&limit=` | | `{ icons: [{ name, set }] }` |
| `GET /api/icons/:prefix/:name` | | `{ body, width, height }` (cached, immutable) |
| `GET /api/events` | | Server-Sent Events: `change` `{ name, version, author }`, `delete` `{ name }`, `rename` `{ from, to }` |
| `GET /api/info` | | `{ version, dir, mcpUrl }` |
| `POST /mcp` | | MCP Streamable HTTP endpoint |

`author` is `"user"`, `"agent"` or `"external"` (a change seen on disk). The editor shows who changed what.

## Editor (apps/web)
- Left: file tree of the workspace (new, rename, delete, templates). Center: CodeMirror with FlowDraft
  highlighting, inline diagnostics, autocomplete (attribute names/values, shapes, colors, node ids, icons).
  Right: live preview, re-rendered on every keystroke (layout runs in the browser via core).
- Canvas editing: select (click), drag to move (pins position), double-click to rename, connect handle to
  draw an edge, Delete key to remove, toolbar to add shapes, auto-layout (unpin all), zoom/fit, themes.
  Every canvas action is a core edit op applied to the source, so the code view stays the truth.
- Two-way sync: clicking a node highlights and scrolls to its line; moving the cursor in the code selects
  the node under it (like SyncTeX in Overleaf).
- Autosave (debounced) with `baseVersion`; agent changes arrive over SSE and are applied live when the
  local buffer is clean, or offered as a merge banner when it isn't.
- Export menu: SVG, PNG, draw.io, Mermaid, copy source, copy MCP config.
