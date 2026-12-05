# Diagrammar architecture

Diagrammar is "Overleaf for diagrams": a plain-text diagram language (`.dg`) is the source of truth,
a live preview renders it, and people can edit either side — type in the code editor, or drag,
rename, connect and delete in the canvas, which writes minimal edits back into the source. Agents
use the same files through an MCP server, so a human and an agent can work on one diagram at once.

```
packages/core   @diagrammar/core   language: parser, diagnostics, edit operations, ELK layout, SVG renderer, interop
packages/cli    diagrammar         workspace store, HTTP API + SSE, MCP server (stdio + HTTP), icons, PNG, CLI; the one npm package
packages/icons  @diagrammar/icons  the official AWS, Azure, Google Cloud and Kubernetes icon sets (Iconify JSON) and their converter
apps/web        @diagrammar/web    the editor (Vite + React + CodeMirror 6), served by `diagrammar serve`
```

## Core (`@diagrammar/core`)
- `parse(source)` → `{ statements, diagram, lines }`. Never throws; problems are `diagram.diagnostics`
  (`{severity, line, col, message, hint}`), written so an agent can fix them unaided.
- `stripTrailingComment(line)` — a line (without its indent) up to its trailing `#`/`//` comment; the parser, the
  editor's highlighter and completion share it so they agree on where code ends.
- `applyEdit(source, op)` / `applyEdits(source, ops)` — structured, comment- and format-preserving edits
  (`add_node`, `update_node`, `remove_node`, `rename_node`, `add_edge`, `update_edge`, `remove_edge`,
  `add_group`, `update_group`, `remove_group`, `add_row`, `update_row`, `remove_row`, `add_lane`, `update_lane`,
  `remove_lane`, `set`, `move`, `unpin`; for
  sequence diagrams also `move_edge`, `reorder_node`, `add_frame`, `update_frame`, `remove_frame`, `add_branch`,
  `remove_branch`, `add_note`, `update_note`, `remove_note`, and `add_edge`'s place: `after`/`before` a message, frame
  or note id, `index`, or `in` a frame with an optional `section`). In class diagrams `add_row`/`update_row` also take a member's
  `visibility`, `params` (a method), `static` and `abstract` (add_row's `name` may be a whole member,
  `+area(): number`); in state diagrams `add_edge` takes `group` to write a `[*]` transition inside a composite. Throw `EditError(message, hint)`. Mind maps take `parent` on
  `add_node`/`update_node`; `add_group` with members that share a group nests the new group there unless `parent` is
  given. Row ops edit a
  table's body in place (a one-line body stays one line while short); `rename_node`/`remove_node`/`update_row
  {newName}` carry `table.row` edge ends along. The lane ops (and `lane` on `add_node`/`update_node`) are the group
  ops for an activity diagram's lanes; group ops there write `lane` blocks; `move` is refused (activity layout has no
  pins).
- `setNodePositions(source, {id: {x, y}})` — pins positions in the `layout { }` block (used on drag). Ids that
  aren't nodes (say one an agent just removed) are skipped, never thrown on.
- `layoutDiagram(diagram)` (async, ELK layered; ELK is loaded with a dynamic `import()` on first use, so bundles that
  never lay out, such as the editor's main thread, don't include it) → `Layout` with absolute boxes for nodes and groups and
  polyline routes for edges; pinned nodes override ELK and their edges are re-routed. `width`/`height` cover what
  is drawn, pins included (`applyPinned` updates them); take the origin from `layoutBounds(layout)`.
- `renderSvg(diagram, layout, {icons, theme})` → SVG string. Every node/edge/group is a `<g>` with
  `data-fd-kind` (`node` | `edge` | `group`) and `data-fd-id`; hit areas carry `data-fd-hit`. A table's node also
  has `data-fd-shape="table"`, and each of its rows is a `<g data-fd-kind="row" data-fd-id="table.row"
  data-fd-table data-fd-row>` inside it. A class's node has `data-fd-shape="class"` and its members are
  rows the same way (as are a state's activity lines); pseudo-states carry `data-fd-shape` `start`, `final`, `bar`,
  `history`, `deep-history`. Multiplicity/role labels by an edge's ends are `data-fd-kind="end-label"`.
- Diagram kinds (`diagramKinds.ts`): `DIAGRAM_KIND_INFO` (`{name, title, when}`) lists what a file can draw, chosen
  with `kind <name>` on its first line (`Diagram.kind`, default `graph`; `kindSet` when written). `KIND_GUIDES[kind]`
  (`guide.ts`) is each other kind's reference (`kindGuide(kind)`; written to `docs/kinds/<kind>.md` by gen-docs).
  - `er` (database schemas): every node is a table. Tables (`table.ts`) are nodes with a `{ … }` body of rows
    (`shape: 'table'`, `DiagramNode.rows: TableRow[]` `{name, type?, pk?, fk?, unique?, nullable?, note?, line}`), in
    any kind. An edge end `table.row` resolves to that row (an exact node id wins) and sets `DiagramEdge.fromRow` /
    `toRow`; edge ids keep the ends as written (`orders.user_id->users.id`). `ArrowHead` includes the crow's-foot
    ends `one`, `zero-or-one`, `many`, `one-or-many`, `zero-or-many`; the edge attribute `card: "0..n:1"` sets both
    (`parseCardinality`/`printCardinality`), and in `kind er` they default from the rows (FK → many-to-one, nullable
    → zero-or-one, unique → one-to-one). `tableGeometry(node)` sizes a table and places its rows (layout, render and
    exporters share it). Layout gives a table one ELK port per row on each side (and one at the header for edges to
    the table itself), so edges attach at their rows; ends at tables are not snapped or straightened.
- `render(source, opts)` does all three; `describe(diagram)` gives an agent-friendly summary.
- `SYNTAX_GUIDE` and `EXAMPLES` are the language docs agents read (also served over MCP); `KIND_GUIDES[kind]` is
  each other kind's reference (`diagram_syntax {kind}`), written to `docs/kinds/<kind>.md` by `gen-docs`.

### Kinds other than graph
A `kind <name>` line (DIAGRAM_KIND_INFO) switches the file to another kind. Each keeps nodes, edges and groups for
what they are (so selection, rename, delete and the exporters keep working) and adds what it needs:
- **sequence** (`src/sequence/`): participants are nodes, left to right in `diagram.sequence.participants` order
  (declaration or first mention, each group's members together); messages are edges, ordered by line; groups are
  participant boxes. After `kind sequence`, the parser also reads frames (`alt|opt|loop|par|break|critical [id]
  "guard" {`, sections split by `} else|and|option "guard" {`), notes (`note over a, b: text`, `note left of|right
  of a: text`), `activate x` / `deactivate x`, `autonumber [n]`, `mirror on|off|auto`, and message flags written
  alone (`[activate]`, `[deactivate]`, `[async]`, `[create]`, `[destroy]`). `Diagram.sequence` (`SequenceModel`)
  holds the steps in order (message, note, activate/deactivate, frame start, section, end), frames (ids: written,
  else `alt1`, `loop2`…) and notes (`note1`…). Its own layouter (`layoutSequence`, no ELK; `layoutDiagram` branches
  to it) sizes columns to the labels and notes between them and gives each step a row; `layout { }` and `direction`
  are ignored with a warning, and `applyPinned` leaves sequence layouts alone. `describe()` lists the flow with every
  id an edit needs. `sequenceNudge(diagram)` is a hint for graphs whose edges are numbered steps (MCP adds it).
- **class** (`src/class.ts`): every node is a class (`shape: 'class'`, `rows` are its members: `TableRow` with
  `visibility?`, `params?` (set for a method), `static?`, `abstract?`; `parseMember`/`printMember`), with
  `DiagramNode.stereotype` from the bare flags `[interface]` `[enum]` `[abstract]` or `[stereotype: x]` (also the
  keyword lines `interface X`, `abstract class X`, `enum X`, `class X`). `classGeometry(node)` sizes the name,
  fields and methods compartments. Edges take `rel` (extends, implements, composes, aggregates, depends,
  associates: `relHeads` sets heads and style; `DiagramEdge.rel`) and, in any kind, `from` / `to` end labels
  (`DiagramEdge.fromLabel` / `toLabel`). New heads, usable on any edge: `triangle` (hollow) and `hollow-diamond`.
  Default direction down; extends/implements edges are given to ELK reversed so parents sit above.
- **state** (`src/state.ts`): `[*]` is an edge end (the parser reads it after `kind state`): the start as a source,
  a final state as a target, of the group the edge is written in, as nodes `_start` / `_end` (`<group>._start` …;
  edge ids keep `[*]`). Transition labels keep guards (`error [n > 3] / retry`); attributes start at a `[` whose first
  key is an edge attribute. Bare flags `[choice]` `[fork]` `[join]` `[history]` `[deep-history]` give the shapes
  `choice`, `bar`, `history`, `deep-history` (also usable as `shape:` in any kind, with `start` and `final`). A
  state's body holds activity lines (rows with only `name`). Groups are composite states; a group whose parent's
  children are all groups (two or more) is a concurrent region (`isRegion`, drawn dashed). Default direction down.
- `Layout.extras` (`LayoutExtras`, kind-neutral and optional; graphs have none): `lines` (lifelines, dashed;
  `end: 'cross'` for a destroyed participant), `bars` (activations), `frames` (box, tab, guard, dashed dividers),
  `notes`, `copies` (a node drawn again, the heads at the bottom), `badges` (numbers). `layoutBounds` covers them;
  `renderSvg` draws them (lifelines `data-fd-kind="lifeline"`, bars `activation`, frames `frame` and notes `note`
  with `data-fd-id`, copies as nodes with `data-fd-copy="1"`; lifelines and bars carry `data-fd-owner`); the
  draw.io and Excalidraw exporters draw them too, with messages as free arrows at their rows.
- Icons are resolved through an `IconResolver` (`name => {body, width, height}`) so core has no icon data. Nodes and
  groups take `icon`; a group's is drawn at the left of its title (`group vpc "VPC" [icon: aws:group-vpc] {`), and an
  unknown one is reported on the group's line like a node's. In a dark theme `renderSvg` first asks the resolver
  for `darkIconVariant(name)` (`aws:user` → `aws:user-dark`, AWS's white variants of its Squid Ink glyphs) and
  falls back to the icon itself; the editor gets each variant with its icon (`/api/icons/...`'s `dark`, or from the
  official set in browser-only mode).
- The look (`style.ts`): `THEME_DEFS` (default, dark, mono, sketch) hold the tokens, `PALETTE` (`colors.ts`) each
  named color's `{stroke, fill, label}` for light and dark (`accent` is the light stroke), and `nodeColors`,
  `groupStyle`, `groupHeader` and `edgeColor` say how each item is drawn; the draw.io, Excalidraw and Mermaid exporters
  use the same functions. Diagrams are drawn in Geist (`font-family="Geist, Inter, system-ui, sans-serif"`); core's
  text metrics (`measure.ts`) are Geist Medium's advance widths, so the editor must load Geist for the canvas to
  match exports. Icon nodes are a 48 px tile with the label 8 px below (official `aws:`/`k8s:` icons as shipped,
  Azure and Google at 40, logos on a white tile, `lucide:`-style glyphs on a soft one); a node's `sublabel` is a
  smaller second line. Edge labels are pills placed on the longest straight segment of the final route.
- Groups take `kind` (`GROUP_KINDS` in `kinds.ts`: `aws-cloud`, `region`, `az`, `vpc`, `public-subnet`,
  `private-subnet`, `security-group`, `k8s-cluster`, `namespace`, `azure-rg`, `gcp-project`), drawn as the vendor's
  boundary (line, fill, corner, header icon or chip, title color; `KIND_STYLES`). A kind implies its official icon
  unless `icon` overrides it, and a group with only an AWS group icon (`[icon: aws:group-vpc]`) is drawn as that kind.
  Group SVGs carry `data-fd-group-kind`; edge label pills `data-fd-kind="edge-label"`.
  C4 boundaries are kinds too: `system-boundary`, `container-boundary`, `enterprise-boundary` (dashed grey).

### Diagram kinds
`Diagram.kind` comes from the `kind` line (`DIAGRAM_KIND_INFO` in `diagramKinds.ts`; `KIND_GUIDES` in `guide.ts` is
each kind's reference, written to `docs/kinds/<kind>.md` by gen-docs).
- `c4` (`src/c4/`): the parser reads `c4`, `tech`, `description`, `external` on nodes into `DiagramNode.c4`
  (`C4Element {type, external, tech?, description?}`, `c4Element(attrs)`; types in `C4_TYPES`) and `tech` on edges
  into `DiagramEdge.tech`, only in a c4 diagram; the default direction is down. Layout is ELK: `nodeGeometry` sizes an
  element from `c4Geometry` (name, "[Container: tech]" line, wrapped description), and `edgeLabelText(edge)` (label
  plus "[tech]") is what edges' pills hold everywhere. `renderC4Node` draws the element (`data-fd-c4="<type>[ external]"`).
- `mindmap` (`src/mindmap/`): after `kind mindmap`, `parseStatements` reads every later line (but directives above the
  central topic, comments and a layout block) as a topic of an indented outline: `NodeStmt.topic = {parent,
  implicitId, width}`; ids not written come from the text (`topicSlug`, `_2` for repeats). `DiagramNode.topic =
  {parent, depth, branch}`, and the parser adds an edge `parent->child` per topic (arrowless; not selectable in the
  SVG, which draws them as `data-fd-kind="branch"` paths). `layoutDiagram` uses `layoutMindmap` (no ELK: a two-sided
  tidy tree, routes are sampled cubic curves) and ignores pins; `setNodePositions` returns the source unchanged.
  Edits: `add_node {parent?}` inserts a line under the parent's subtree, `update_node {parent}` moves a topic with
  its subtopics (re-indented), `update_node {label}` keeps the id (written out when the new text would give
  another), `remove_node` removes the subtree (the central topic only once it has no branches); edge, group and
  `move` ops throw `EditError`. Topics render as a central pill, boxed first-level branches and underlined subtopics,
  in `BRANCH_COLORS` (`mindmap/style.ts`); a topic with `shape` is drawn as that graph shape.
- Mermaid: `importMermaid` routes `mindmap` and `C4Context|C4Container|C4Component|C4Dynamic|C4Deployment` to
  `interop/mermaid-mindmap.ts` / `interop/mermaid-c4.ts`; `exportMermaid` writes a `mindmap` or a
  `C4Context|C4Container|C4Component` (by the deepest level present) for those kinds. draw.io and Excalidraw exports
  draw C4 elements in their colors with name, type line and description, and mind map topics and curved branches.
- Editor: the code pane highlights outline lines as topic text and completes c4 attributes; on the canvas, dragging a
  topic onto another moves it under that topic (anywhere else it snaps back), the connect handle adds a subtopic,
  and Format re-indents an outline by depth.
- `kind activity` (`src/activity/`): `lane id "Title" { … }` blocks (`GroupStmt.keyword: 'lane'`, `DiagramGroup.lane`)
  are the top-level groups, one swimlane per role. Its start, final and fork/join bar are the state machine's
  pseudo-state shapes (`start`, `final` (alias `end`), `bar` (aliases `fork`, `join`)): the same UML marks, laid out
  and drawn by the same code (`renderPseudo`, the exporters' pseudo-state branches); `send` and `receive` are its own.
  The parser's `SHAPE_KINDS` says which kinds take each such shape, and the "Unknown shape" hint names them;
  `set kind` away from activity turns markers and signals into circles and boxes so the diagram stays valid. The parser warns about steps outside every lane (with a
  did-you-mean for edge typos), edges to lanes, decisions without guards, and ignores a `layout` block.
  `layoutDiagram` hands activity diagrams to `layoutActivity` (`activity/layout.ts`), which doesn't use ELK: ELK's
  partitions order nodes *along* the flow and compound lanes get placed side by side, while swimlanes must be bands
  *parallel* to the flow. So it is a small Sugiyama-style layout of its own: cycles broken by DFS from the start nodes
  in source order, layers by longest path (sources pulled next to what they lead to, notes in the layer of what they
  annotate, and in its lane), each lane a stack of rows shared by all layers (barycenter sweeps order steps inside a
  lane cell), so the gaps between rows and lanes are free along the whole drawing. Edges are routed orthogonally,
  forward edges first: each gets the cheapest of its candidate routes that pass no step (straight; a decision's
  branch out of its top or bottom corner; one bend in the channel between two layers; along any free gap; for back
  edges, over or under through a gap between the ends or around both), scored by crossings with lines already
  routed, ports already used (one line per corner of a decision), a small bias per kind of route, bends and length.
  Stretches sharing a channel or gap get their own tracks, and a second pass widens channels and gaps to fit them and
  guard labels. Fork bars stretch across the steps they connect, sharing a layer's room with other bars. Guards (and
  other labels) go just after where their line leaves its step, inside one lane, when there's room. Flow `left`/`up` mirror the steps; lane titles stay in a header column (flow across) or header row (flow
  down), `laneHeader(diagram)` gives its size to the renderer and exporters. Pills then go through the same
  `labelsOnLines` as graphs. `applyPinned` keeps lane bands fixed while a step is dragged. Lane SVGs carry
  `data-fd-lane="1"`.

### Interop (`packages/core/src/interop/`, isomorphic)
- Exports take a parsed `Diagram` (+ its `Layout` where positions matter) and return a string:
  `exportDrawio(diagram, layout, {icons?})` (`.drawio` XML; groups are containers, icons embedded as SVG
  data URIs when a resolver is given; tables are draw.io's ER table shape with a cell per row, and row edges attach
  to the row cells with draw.io's ER ends), `exportMermaid(diagram, {legacyShapes?, icons?})` (`flowchart` text;
  per-kind exporters in `MERMAID_KIND_EXPORTERS`: `er` (and any diagram of only tables) as `erDiagram`, in
  `mermaid-er.ts`),
  `exportExcalidraw(diagram, layout, {icons?, frames?})` (`.excalidraw` JSON; with a resolver, icon nodes become images and
  shaped nodes get a small icon beside their label, grouped with the shape; a table is one group of outline, header,
  title and row texts).
- `exportMermaid` hands kinds with an exporter in `MERMAID_KIND_EXPORTERS` to it (sequence → `sequenceDiagram`,
  `interop/mermaid-sequence.ts`), and `importMermaid` routes other Mermaid headers through `MERMAID_KIND_IMPORTERS`
  (`classDiagram` → `kind class`, `interop/mermaid-class.ts`; `stateDiagram`/`stateDiagram-v2` → `kind state`,
  `interop/mermaid-state.ts`; exporters for both kinds too; `sequenceDiagram` → `kind sequence`: participants/actors, boxes, every arrow, `+`/`-` and activate lines,
  frames, notes, autonumber, create/destroy).
- Imports return `{ source, warnings }` — formatted Diagrammar source (directives, top-level nodes, groups with
  members, edges, `layout`) plus notes on what was approximated or skipped. Never throw on bad input.
  `importMermaid(text)` (`flowchart`/`graph`; other types by header via `MERMAID_KIND_IMPORTERS`: `erDiagram` → `kind er`), `importDot(text)`, `await importDrawio(xml, {page?, positions?})` (async: compressed
  pages use `DecompressionStream`; draw.io positions become a `layout` block),
  `importKubernetes(files | yaml)`, `importTerraform(files | hcl)`, `importDockerCompose(yaml)`,
  `importSql(files | ddl, {title?, direction?})` (`sql.ts`: CREATE/ALTER/DROP TABLE in Postgres, MySQL and SQLite
  dialects, a folder of migrations applied in file-name order, `*.down.sql` skipped → a `kind er` source), `importStepFunctions(text)` (AWS Step Functions: ASL JSON, a `definition` wrapper, or SAM /
  CloudFormation templates in JSON or YAML → a `kind state` source; Task resources become `aws:` icons and
  sublabels, Choice rules guards, Parallel branches region groups, Map a composite group, Retry a sublabel note,
  Catch dashed edges; `looksLikeStepFunctions` sniffs it), where
  `files` is `{ path, content }[]`. Helm charts: feed `helm template` output to `importKubernetes`.
  `toActivity(result)` turns an imported flowchart into `kind activity` (top-level groups become lanes, nested ones
  are unwrapped, start/end circles become markers): the `kind: "activity"` import option for Mermaid, DOT and draw.io.
  Diagrammar's own exports come back as activity diagrams without it: Mermaid by the `%% diagrammar: kind activity`
  comment the exporter writes, draw.io by its swimlanes' `fdLane=1` (markers' default ink carries `fdInk=1`, so it
  isn't read back as a fill).
- Activity diagrams export to Mermaid as a flowchart with a subgraph per lane (`sm-circ`, `fr-circ`, `fork`, `odd`
  for the markers and accept events, read back as such only when importing as an activity diagram:
  `importMermaid(text, {activity})` or our own export's comment; a graph import reads them as circles and boxes), to draw.io with its `swimlane` shape (`horizontal=0` header column when the
  flow runs across, `fdLane=1`) and UML markers, and to Excalidraw as bands with a header cell.
- Importers emit the official icons for cloud services (`aws:*`, `azure:*`, `gcp:*`, `k8s:*`: Terraform types,
  Kubernetes kinds, draw.io aws4/Kubernetes/Azure/GCP shapes) and `logos:*` for
  container images and other products; every name exists in those sets (`knownImportIcons()` lists them, a test
  checks them). Boundaries become group kinds: Terraform VPCs and subnets (`vpc`, `public-subnet`,
  `private-subnet`, the AWS provider group `aws-cloud`), Azure resource groups (`azure-rg`), Kubernetes namespaces
  (`namespace`), draw.io's aws4 group boxes (`groupKindAttrs(icon)` maps a group icon to its kind).

## Icons (`@diagrammar/icons`, packages/icons)
- `sets/<prefix>.json` (Iconify JSON: `{prefix, info, icons: {name: {body, width, height}}, aliases}`) and
  `sets/<prefix>.meta.json` (`{icons: {name: {title, category, kind, keywords?, color?, dark?, icon?}}}`) for `aws`,
  `azure`, `gcp`, `k8s`. `index.js` exports `OFFICIAL_ICON_SETS`, the manifest (prefix, name, vendor version and
  release date, license, file paths, sizes), and holds no icon data.
- Generated by `scripts/build.mts` from pinned official downloads (`src/sources.ts`) with `src/convert.ts`, and
  committed, so builds don't need the network; `check-sources` reports newer releases. Ids in bodies are prefixed
  with the icon's name. The manifest gives each set's `sha256` (the conversion reproduces it byte for byte),
  `redistributable` and `downloadBytes`.
- Not published. The `diagrammar` package bundles its manifest and converter, and ships only the redistributable
  sets (Azure, Kubernetes) in `dist/icons/`, plus `<prefix>.names.json` (names and aliases, no artwork) and
  `<prefix>.meta.json` for AWS and Google Cloud, whose terms grant no redistribution right (see "Official icons on
  this machine" below).
- Aliases may point at aliases (Google Cloud products → their category icon). `logos:aws-<name>` resolves to
  `aws:<name>` when AWS's set has it (server and editor), so older diagrams draw the current icons.

## Official icons on this machine (packages/cli, `official-icons.ts`)
`OfficialIconStore` says where each official set's Iconify JSON is: `$DIAGRAMMAR_ICONS_DIR` (`<prefix>.json` or
`<prefix>-<version>.json`), the package's `dist/icons`, a source checkout's `packages/icons/sets` (resolved through
the workspace link; `DIAGRAMMAR_ICONS_CHECKOUT=0` skips it), then the cache, `<cache>/<prefix>-<version>.json` with
`<cache>` = `$DIAGRAMMAR_ICON_CACHE`, else `$XDG_CACHE_HOME/diagrammar/icons`, else `~/.cache/diagrammar/icons`.
In the published package, and in a checkout (where their artwork isn't committed; `pnpm icons:fetch` fills the cache
the same way), AWS and Google Cloud are found only in the cache (or the folder) until downloaded:
- `IconRegistry` loads such a set as a stub of its names (`dist/icons/<prefix>.names.json`), so search, "did you
  mean" and describe work, and its icons resolve to core's `placeholderIcon(name, notice)`: a neutral 48 px tile
  with the vendor and the name, carrying a one-line notice (`placeholderName`/`placeholderNotice` read them back).
  `logos:aws-*` draw the logos set's own icons until AWS's arrive. Resolving and searching never download.
- Downloads start from renders: `renderDiagram(source, {iconWait})` notes which sets drew placeholders, calls
  `ensureSets` (start the downloads, wait up to `iconWait` ms: `Infinity` for the CLI's `render`/`export`/`import
  -r`, 20 s for MCP tools (`McpOptions.iconWaitMs`), 120 s for `export_diagram` and the HTTP exports, 60 s for
  `/api/render.*`; `false` for `check` and `read_diagram`), renders again when they're here, and returns
  `notices` (one line per set still drawn as placeholders) beside the usual result. `GET /api/icons/aws/:name`
  waits up to 4 minutes. A download is one per set at a time, retried at most once a minute after a failure, and
  off on first use with `DIAGRAMMAR_ICONS_DOWNLOAD=0` (`diagrammar icons install` still downloads).
- `icon-download.ts` (loaded only then, with SVGO) fetches the pinned zips (or reads them, by file name, from
  `$DIAGRAMMAR_ICONS_DIR`), refuses any whose SHA-256 isn't the pinned one, unzips and converts them with
  `@diagrammar/icons/convert`, and the store writes the JSON to the cache atomically (a warning, not a failure,
  when its hash differs from the manifest's). Notices: "AWS icons are downloading (first run, ~13 MB from
  aws.amazon.com)…", or after a failure, the reason plus `diagrammar icons install aws` and `DIAGRAMMAR_ICONS_DIR`.
- `diagrammar icons status|install|clear [aws|gcp]` show, fetch (`--force` again) and delete the cached sets.
- The editor's build ships only Azure and Kubernetes (`officialSets.ts`); in browser-only mode `aws:`/`gcp:` icons
  are placeholders whose note says to run `diagrammar serve`. With a server, the server's placeholder (and its
  notice) arrives like an icon, and `viewDiagnostics` shows the notice once per diagram as a warning.

## Workspace store (packages/cli)
A workspace is a folder of `.dg` files (default `./diagrams`, `--dir` or `DIAGRAMMAR_DIR`). Diagram
names are paths without the extension (`payments/checkout`). Every write records a snapshot in
`.diagrammar/history/<name>/` for the history panel. File changes from any process (editor, MCP over
stdio in another process, a text editor, git) are picked up by a watcher and pushed to editors.

History snapshots are `.diagrammar/history/<name>/<timestamp>-<author>.dg` (e.g.
`20261201T185502123Z-user.dg`; the file name without `.dg` is the entry's `id`). A person's rapid saves
(author `user` or `external`) update one snapshot per 30 s; every agent save is its own snapshot; at
most 200 are kept per diagram. Deleting a diagram keeps its history, so restoring an entry brings it back.

### Names from before the rename (FlowDraft)
The project was called FlowDraft before it became Diagrammar, and workspaces made then keep working:
- `.fd` files are read, listed, watched and checked like `.dg` files, and saved in place (a rename or a new
  diagram is always `.dg`). When both `x.dg` and `x.fd` exist, `x.dg` is the diagram.
- A `.flowdraft/` folder is renamed to `.diagrammar/` when a store opens the workspace and no `.diagrammar/` exists;
  `.fd` snapshots in it are read like `.dg` ones. Imports and exports refuse both folders.
- Every `DIAGRAMMAR_*` variable falls back to its `FLOWDRAFT_*` name (`packages/cli/src/names.ts`).
- The editor moves `flowdraft:*` localStorage keys to `diagrammar:*` and the `flowdraft` IndexedDB history into
  `diagrammar` once (`apps/web/src/lib/migrate.ts`), and imports `.fd` files.
- `diagrammar mcp` reuses an editor whose `/api/info` says `app: "flowdraft"` too.

### Deleting and restoring
Deleting (`DELETE /api/diagrams/:name`, `delete_diagram`, the editor's delete) removes only the `.dg` file. Its history
folder stays, and its newest entry is the source that was deleted (a change made on disk that wasn't recorded yet is
snapshotted, as `external`, before the file goes). Listing no longer shows the name, but history still answers for it:
- MCP: `delete_diagram`'s result names the entry to restore; `diagram_history {name}` lists the entries and
  `restore_version {name, id}` writes one back, recreating the diagram (author `agent`).
- HTTP: `GET /api/diagrams/:name/history` and `GET /api/diagrams/:name/history/:id` work after the delete, and
  `PUT /api/diagrams/:name {source}` (no `baseVersion`) creates the diagram again, recorded as a new snapshot.
- Events: the delete is an SSE `delete` `{ name }`; bringing it back is a `change` like any other write.
Renaming moves the history along with the file. Snapshots are only ever dropped by the 200-per-diagram limit.

## HTTP API (served by `diagrammar serve`, default port 5178)
All JSON unless noted. `version` is an opaque string (content hash) used for optimistic concurrency.
Diagram names contain `/`; send them raw (`/api/diagrams/payments/checkout`) or as one encoded segment
(`/api/diagrams/payments%2Fcheckout`). A trailing `/history`, `/rename` or `/export.*` is always the
route, so the editor should encode names with `encodeURIComponent`.

| Method & path | Body / query | Response |
|---|---|---|
| `GET /api/diagrams` | | `{ diagrams: [{ name, title, updatedAt, nodeCount }] }` |
| `GET /api/diagrams/:name` | | `{ name, source, version, updatedAt, lastAuthor? }` (404 if missing) |
| `PUT /api/diagrams/:name` | `{ source, baseVersion?, author? }` | `{ name, version, updatedAt }` (creates when missing); 409 `{ error, current: {source, version} }` when `baseVersion` is stale |
| `POST /api/diagrams` | `{ name?, source?, template? }` | 201 `{ name, version, updatedAt }` (no source: read it back when it came from a template or the starter); 409 if it exists. No name: `untitled`, `untitled-2`… (or the template's name) |
| `DELETE /api/diagrams/:name` | | `{ ok: true }`; history is kept, so it can be restored (see Deleting and restoring) |
| `POST /api/diagrams/:name/rename` | `{ newName }` | `{ name }` |
| `GET /api/diagrams/:name/history` | | `{ entries: [{ id, at, author, summary }] }` |
| `GET /api/diagrams/:name/history/:id` | | `{ source }` |
| `GET /api/diagrams/:name/export.(svg\|png\|drawio\|mermaid\|excalidraw)` | `?theme=` `?scale=` `?download=0` | file download (`download=0` drops `Content-Disposition`, for `<img>`); files are named `<name>.svg`, `.png`, `.drawio`, `.mmd`, `.excalidraw` |
| `POST /api/import` | `{ from, source, name?, title?, direction?, kind?, overwrite?, author?, rbac?, foldServices?, keepGlue? }` | 201 `{ name, version, updatedAt, warnings, errors }` — converts `source` (text) with core's importer and creates the diagram (author default `user`). `from`: `mermaid`, `dot`, `drawio`, `kubernetes` (`k8s`), `terraform` (`tf`), `compose`, `sql` (`ddl`, `postgres`, `mysql`, `sqlite`, `migrations`), `stepfunctions` (`sfn`, `asl`, `states`, `step-functions`, `stepfunction`); `helm` is refused (send `helm template` output as `kubernetes`). No name: `imported-<from>`, `-2`…; 409 if it exists unless `overwrite`; 400 `empty_import` (with `warnings`) when nothing could be drawn; `source` ≤ 5 MB. `warnings` are the importer's notes, `errors` counts parse errors in the result (normally 0). `rbac` and `foldServices` (kubernetes) and `keepGlue` (terraform) are booleans that work as in `import_diagram`; given for another format, 400. `kind: "activity"` (mermaid, dot, drawio) imports as an activity diagram, subgraphs as lanes; for another format, 400 |
| `POST /api/render.(svg\|png)` | `{ source, theme?, scale? }` | image (for previews of unsaved source); `X-Diagrammar-Errors` header counts errors; `X-Diagrammar-Notice` (URI-encoded) when icons were drawn as placeholders |
| `GET /api/icons/search?q=&limit=` | | `{ icons: [{ name, set, title? }] }`, `name` being the full `prefix:name` (`aws:lambda`), `set` its prefix, `title` what an official icon shows (`AWS Lambda`); an official alias is listed once, as its icon |
| `GET /api/icons/sets` | | `{ sets: [{ prefix, name, total, license, description, version?, official?, status? }] }`; `status` (official sets) is `ready`, `missing`, `downloading` or `failed` (AWS and Google Cloud before their first-use download) |
| `GET /api/icons/:prefix/:name` | | `{ body, width, height, dark? }` (cached, immutable), `dark` being the icon's variant for dark backgrounds where the set has one (`aws:user` → `aws:user-dark`'s `{ body, width, height }`); 404 with `suggestions`. An AWS or Google Cloud icon not downloaded yet waits for the download (up to 4 min); if it still isn't here, `{ body, width, height, placeholder: true, notice }` (core's placeholder tile), `Cache-Control: no-store` |
| `GET /api/events` | | Server-Sent Events: `change` `{ name, version, author }`, `delete` `{ name }`, `rename` `{ from, to }`, `agent` `{ agents }` (agent presence, as in `/api/info`) |
| `GET /api/info` | | `{ app: "diagrammar", version, dir, mcpUrl, editorUrl, launch: { command, args }, user, agents }`; `user` is the OS account name (for the editor's avatar); `launch` starts this same Diagrammar (`npx -y diagrammar`, or `node <checkout>/packages/cli/dist/cli.js` from a source checkout), for agent configs. `agents` lists the MCP clients seen in the last 30 minutes, most recent first: `{ client, transport, connectedAt, lastSeenAt, toolCalls, lastTool?: { name, diagram?, at } }` (`client` is the name the client gave at MCP `initialize`; stateless HTTP calls are credited to the client that initialized last; `diagram` is named as the editor names diagrams, without `.dg`; at most 16 agents are kept) |
| `POST /api/agent-activity` | `{ client, tool?, args? }` | `{ agents }`; how a `diagrammar mcp` process that reuses this editor reports its agent's calls (presence only, in memory). Like every write, refused (403) with a foreign `Origin` or `Host`, so a web page can't fake an agent |
| `POST /mcp` | | MCP Streamable HTTP endpoint (stateless: no session id) |

`author` is `"user"`, `"agent"` or `"external"` (a change seen on disk; when another Diagrammar process
on the same folder made it, its snapshot's author is used instead). The editor shows who changed what.
Request bodies are capped before they're buffered: 2 MB on every `/api/*` route that reads one (diagram writes, create,
rename, render previews; a diagram's source is at most about 1 MB), 10 MB on `POST /api/import` and `POST /mcp`; over the cap
is 413 `too_large` with a hint. Errors are `{ error, hint, code }` with a 4xx/5xx status (`invalid_name`, `not_found`, `exists`, `conflict`,
`not_implemented`, …). The server only answers loopback host names (DNS-rebinding protection; `--host`
adds one) and refuses writes whose `Origin` isn't on localhost; CORS allows any localhost origin, so a
Vite dev server can call the API directly. Other `GET`s serve the built editor, with `index.html` for `/`
and `/d/*` (or a plain fallback page listing diagrams when the editor isn't built).

## MCP server (packages/cli)
`diagrammar mcp` speaks MCP over stdio and also starts the editor on port 5178 in the same process (if a
Diagrammar for the same folder already listens there, its URL is reused, and the process starts its own
editor when that one stops; a different folder moves to the next port). It watches the folder even with
`--no-editor`, so edits by other programs get history snapshots. `diagrammar serve` exposes the same server at `/mcp`. Tools: `diagram_syntax`, `search_icons`,
`create_diagram`, `import_diagram`, `read_diagram`, `edit_diagram` (core edit ops; preferred for changes), `update_diagram`,
`render_diagram`, `export_diagram`, `list_diagrams`, `delete_diagram`, `diagram_history`, `restore_version`.
Results that change a diagram carry diagnostics with line numbers and hints (and, for a graph whose edges are numbered
steps, a hint to make it `kind sequence`), a `describe()` summary, the
editor link and a PNG (longest side ≤ 1568 px). `export_diagram` only writes files with an export
extension matching the format (`.svg`, `.png`, `.drawio`, `.mmd`, `.excalidraw`; none given → the format's is added), never
through a symlink or into `.diagrammar/`, so a model's arguments can't overwrite sources or other files. The file must also land,
after symlinks, inside the folders `import_diagram` may read (the server's cwd unless it's `/` or the home folder, the workspace,
`--allow-read` folders) or a `--allow-write <dir>` / `$DIAGRAMMAR_ALLOW_WRITE` folder, and not in a hidden folder below one
(`.git`, `.ssh`…); anything else is refused with the allowed folders listed. The CLI's `diagrammar export` is not restricted.

`import_diagram {from, source? | path?, name?, overwrite?, title?, direction?, kind?, rbac?, foldServices?, keepGlue?, values?, valuesYaml?,
releaseName?, namespace?}` converts with core's importers and saves like `create_diagram` (author `agent`; its result adds the
importer's notes). `path` (relative to the server's cwd) must resolve, after symlinks, inside the server's cwd (left out when
it's `/` or the home folder), the workspace or a `--allow-read <dir>` / `$DIAGRAMMAR_ALLOW_READ` folder, with no hidden segment
(`.ssh`, `.aws`, `.env`…) below that folder; anything else is refused with a hint to pass the text as `source`. It is a file or a folder: `kubernetes` reads `*.yaml|*.yml|*.json` and
`terraform` `*.tf|*.tf.json` recursively (skipping dot-folders, `node_modules`, folders more than 8 levels down and symlinks that
leave the folder), `compose` finds `compose.yaml`/`docker-compose.yml`; single files must carry the format's extension (so a
path can't pull a key into a diagram; a symlink's target must carry it too), nothing inside a `.diagrammar/` folder is read (also
through symlinks), and reads stop at 500 files, 5 MB per file, 20 MB in total and 20,000 folder entries searched (each skip is
reported). Inline `source` is capped at 5 MB, and `POST /api/import` bodies at 10 MB (413). `helm` runs `helm template <release> <chart>
--skip-tests [--values f]… [--namespace ns]` on a local chart folder or `.tgz` (never a repository; release defaults to the
chart's name) with a 30 s timeout, `HELM_NO_PLUGINS=1` and output capped at 20 MB, and feeds the output to `importKubernetes`.
Values files must be `.yaml|.yml|.json`, and a chart folder with a symlink pointing outside it is refused (helm follows links,
so a template could print the linked file); the binary is `$DIAGRAMMAR_HELM` or `helm` on
`PATH`, and without one the error says to install helm or import rendered YAML as `kubernetes`. The CLI's
`diagrammar import <from> <path|-> [-o file.dg | --name n --dir ws]` shares this code (`src/importing.ts`). Resources: `diagrammar://syntax`,
`diagrammar://diagrams/{+name}`. Prompt: `draw_diagram`.
Icons: the official `aws`, `azure`, `gcp` and `k8s` sets (each read the first time it's used; AWS and Google Cloud
downloaded on first use in the published package, with results carrying an `Icons:` line while they're placeholders),
then the `logos`, `lucide`, `simple-icons`, `devicon` and `mdi` Iconify sets. Search ranks the official sets first
for cloud services, a vendor word in the query (`aws lambda`, `k8s service`) picks that vendor's set, and brand or
generic names (`redis`, `users`) stay with `logos`/`lucide`; `search_icons` shows each result's title and set, and
"did you mean" hints search the named set, then all sets. PNGs use bundled Geist fonts so text
renders on machines with no fonts installed.

## Editor (apps/web)
- Left: file tree of the workspace (new, rename, delete, templates). Center: CodeMirror with Diagrammar
  highlighting, inline diagnostics, autocomplete (attribute names/values, shapes, colors, node ids, icons).
  Right: live preview, re-rendered on every keystroke (layout runs in the browser via core).
- Canvas editing: select (click), drag to move (pins position), double-click to rename, connect handle to
  draw an edge, Delete key to remove, toolbar to add shapes, auto-layout (unpin all), zoom/fit, themes.
- Activity diagrams on the canvas: nothing is pinned (`canvasOps.unpinned`: moves, nudges and new nodes add no
  `move`); the toolbar adds a step to the selected step's lane, or the first lane (`defaultLane`); deleting a lane
  deletes its steps; a lane has no "Ungroup". Dragging a step onto another lane writes `update_node {group}` (its line moves into that lane block); a
  drop elsewhere leaves it where it was; lanes are selected, not dragged; "Group" in the inspector reads "Lane", and
  grouping a selection adds a lane. Completion offers `lane` (not `group`) at the line start. The Import dialog's
  "Subgraphs as swimlanes" option imports Mermaid/DOT/draw.io as `kind activity`.
- Appearance: the canvas follows the app's light/dark mode. A diagram with no `theme` directive (core's
  `diagram.themeSet` unset) is drawn in `dark` in dark mode and `default` in light mode — on the canvas, in history
  previews, template thumbnails and the import preview. Exports (editor and server) use the diagram's own theme, so
  `default` unless it names one. The theme menu's "Auto" removes the directive; "Light" writes `theme default`.
  Dragging nodes or groups onto another group (highlighted while dragging) or out of theirs writes
  `update_node {group}` / `update_group {parent}`; the drop position is pinned when the layout is hand-placed
  (every other node pinned), otherwise auto-layout places them in their new group.
  Every canvas action is a core edit op applied to the source, so the code view stays the truth.
  Sequence diagrams are never pinned (`move` ops are dropped): dragging a participant or a box sideways writes
  `reorder_node` (dropped within a box's width it joins that box), dragging a message up or down writes `move_edge`,
  with a guide where it lands; arrow keys step the selected participant or message one place.
- Keyboard on the focused canvas: Tab / Shift+Tab step through nodes in source order (focus leaves past the
  ends), Alt+arrows select the nearest node in that direction, Enter renames, Escape clears, arrows nudge.
- Two-way sync: clicking a node highlights and scrolls to its line; moving the cursor in the code selects
  the node under it (like SyncTeX in Overleaf).
- Autosave (debounced) with `baseVersion`; agent changes arrive over SSE and are applied live when the
  local buffer is clean, or offered as a merge banner when it isn't.
  The banner names who changed it (the SSE event's `author`, or `lastAuthor` from `GET` after a 409).
- History panel: one short line per change in a snapshot's summary, an author chip, relative times. Deleting
  offers Undo; in server mode a deleted diagram's URL offers to restore its last snapshot.
- Export menu: SVG, PNG, draw.io, Excalidraw, Mermaid (core's exporters, icons from the editor's icon cache),
  copy source, copy SVG.
- Import dialog (sidebar, top bar, or drop a file anywhere): Mermaid, draw.io (page picker), DOT, Kubernetes or
  Compose YAML (detected by name and content), Terraform (several files or a dropped folder), `.dg`. Runs core's
  importers in the browser, so it works with `diagrammar serve` and in browser-only mode; previews the result
  live with the importer's warnings, then creates the diagram through the backend.
- Icons: through `diagrammar serve`, `/api/icons/:prefix/:name`. In browser-only mode (no server) the official sets
  are static assets of the editor's build (`apps/web/src/lib/backend/officialSets.ts`), each fetched the first time a
  diagram or a search needs it; other prefixes come from the public Iconify API.
- Built by `pnpm -r build` before the CLI (the CLI has a workspace devDependency on `@diagrammar/web`, so
  the order is core → web → cli); the CLI's build copies `apps/web/dist` to `dist/web`. In the monorepo
  the server serves whichever of the two is newer.
- `pnpm --filter @diagrammar/web e2e` runs a Playwright smoke test against the real `diagrammar serve` and
  an MCP client (after `pnpm -r build`; needs Chrome).
