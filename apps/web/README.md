# @diagrammar/web: the Diagrammar editor

Code on the left, the live diagram on the right. Edit either side: every canvas action (drag, rename,
connect, delete, restyle) is a core edit op applied to the `.dg` source, so the code stays the truth.

![Editor](../../docs/images/editor.png)

```bash
pnpm --filter @diagrammar/web dev        # http://localhost:5173 (proxies /api and /mcp to :5178)
pnpm --filter @diagrammar/web build      # static site in dist/
pnpm --filter @diagrammar/web test       # vitest: backends (ApiBackend against the real server), sync/merge, canvas → edit ops
pnpm --filter @diagrammar/web e2e        # Playwright smoke test: real `diagrammar serve` + Chrome + an MCP agent (after `pnpm -r build`)
```

## Storage
On startup the editor asks `GET /api/info`. When `diagrammar serve` answers, it uses **ApiBackend** (the
HTTP API and SSE in `docs/ARCHITECTURE.md`). Otherwise, or with `?backend=local`, it uses
**LocalBackend**: diagrams in localStorage, the last 50 snapshots per diagram in IndexedDB, live updates
between tabs over BroadcastChannel, and icons from the public Iconify API. Set `DIAGRAMMAR_API` to point the
dev proxy elsewhere.

## How it fits together
| Piece | File |
|---|---|
| Render pipeline: parse → ELK (Web Worker, cached by structure) → pins → `renderSvg` | `src/lib/engine.ts`, `src/lib/layout.worker.ts` |
| Canvas gestures → core edit ops | `src/lib/canvasOps.ts` |
| Import: format detection, core importers, file and folder drops | `src/lib/importers.ts`, `src/components/ImportDialog.tsx` |
| Keyboard selection on the canvas | `src/lib/keynav.ts` |
| Autosave, `baseVersion`, 409s, live remote changes, three-way merge | `src/lib/session.ts`, `src/lib/diff.ts` |
| Selection ↔ source lines (two-way sync) | `src/lib/model.ts` |
| One undo history for both panes | `src/lib/undo.ts` |
| CodeMirror language, autocomplete, lint, color chips | `src/lib/cm/` |
| Backends | `src/lib/backend/` |

ELK runs without pinned positions and its result is cached by the layout-relevant structure (ids, labels,
shapes, sizes, groups, edges, direction, spacing). Dragging, recoloring and re-pinning therefore never
re-run ELK: `applyPinned` moves the pinned nodes and re-routes their edges, which is also what runs on
every frame of a drag.

## Screenshots
Current ones are in `docs/images/`: `editor.png` (light), `editor-dark.png` (dark mode: dark canvas, and a diagram
with no `theme` drawn dark), `connect-agent.png` (MCP config snippets). Older ones here, from before the rename
(they still say FlowDraft in the top bar):
- `screenshots/selection-sync.png`: a node selected in the canvas, its line highlighted in the code, the inspector
- `screenshots/new-diagram.png`: new diagram from a template
- `screenshots/import-mermaid.png`, `import-drawio.png`, `import-kubernetes.png`: the import dialog (paste or files, detected format, live preview, warnings)
- `screenshots/drag-into-group.png`: dragging a group onto another group (drop target highlight)
- `screenshots/keyboard-selection.png`: a node selected with Alt+arrow keys
- `screenshots/conflict-banner.png`: an agent's change while you had unsaved edits, with the new history panel
- `screenshots/history.png`: history with one line per change and author chips
- `screenshots/export-menu.png`: SVG, PNG, draw.io, Excalidraw, Mermaid
