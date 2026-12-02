# Diagrammar design

The look of the editor and of diagrams: a calm engineering tool. This is the implementation spec the editor
(`apps/web`, sections A–C and E) and the renderer (`packages/core`, section D) follow. The design itself (8 artboards,
light and dark) lives in Blob; the screenshots in `docs/images/` and `apps/web/screenshots/` show the built editor.

**Artboards:**
- Editor — light
- Editor — dark
- Connect an agent (shown in dark)
- Import (shown in light)
- Diagram style sheet
- Example · AWS architecture
- Example · Kubernetes deployment
- Example · Decision flowchart

**Look:** a calm engineering tool. Geist for the UI and for diagrams, Geist Mono for code, cool-neutral chrome, one indigo-blue accent for the person's actions, and violet only for agent activity. On the canvas, AWS diagrams follow the official group and tile style.

**Decisions this design needed (see the PRs that implement it):**
- **New syntax.** The source in the code pane uses a group attribute that doesn't exist yet: `[kind: aws-cloud | region | az | vpc | public-subnet | private-subnet | security-group | k8s-cluster | namespace | azure-rg]`. It needs `kind` added to `GROUP_ATTRS` in `packages/core/src/parser.ts`. Everything else in the source is valid today.
- **New icon sets.** The source also uses new icon prefixes (`aws:lambda`, `aws:cloudfront`, …). These need new offline sets bundled from the providers' official icons: `aws:` (AWS Architecture Icons 2023+), `azure:` (Azure Architecture Icons), `gcp:` (Google Cloud icons) and `k8s:` (CNCF Kubernetes icons).
- **Keep old names working.** `logos:aws-*` should resolve to `aws:*`.
- **Sample content.** The checkout, Kubernetes and refund-flow examples are made up.
- **Not drawn:** the mono and sketch diagram themes.

---

# Implementation spec

## A. Fonts and icons
- **UI font:** `Geist` 400/500/600, then system-ui. Code: `Geist Mono` 400/500, then ui-monospace. Both are on Google Fonts; self-host the woff2 files.
- **Diagram font:** `Geist`. Bundle the static TTFs (Geist-Regular, Geist-Medium, Geist-SemiBold, OFL) in `packages/cli/fonts` in place of Inter, so PNG export matches the canvas. SVG font-family is `Geist, Inter, system-ui, sans-serif`.
- **UI icons:** current Lucide (`lucide-react` 1.x), 16 px, stroke 1.75. Use it everywhere; drop the custom glyphs in `glyphs.tsx`.
  - Top bar: `panel-left`, `code-xml`, `columns-2`, `shapes`, `palette`, `file-input`, `download`, `sun`/`moon`, `plug`.
  - Toolbar: `mouse-pointer-2`, `square`, `cylinder`, `user-round`, `diamond`, `shapes`, `spline`, `type`, `blocks`, `undo-2`.
  - Sidebar: `search`, `folder`/`folder-open`, `file-code-2`, `book-open`, `settings`.
  - Inspector: `ellipsis`, `x`, `chevrons-up-down`, `lock`, `arrow-up-right`, `arrow-down-left`, `text-cursor`.
  - Agent: `sparkles`.
- **Generic diagram icons:** `lucide:`, drawn on a `#F1F2F4` tile with a `#3A3D44` glyph.

## B. App UI tokens (light / dark)
| token | light | dark |
|---|---|---|
| bg (top bar, code pane, panels) | #FFFFFF | #111113 |
| sidebar bg | #F9F9FB | #0E0E10 |
| canvas bg / dot (1 px every 20 px) | #F7F7F9 / #D3D5DB | #0B0B0D / #25262B |
| floating surface (inspector, toolbar, toast, dialog) | #FFFFFF | #18191B |
| border | #E6E7EB | #232428 (chrome), #2A2B30 (floating) |
| hairline inside panes | #EEEFF2 | #1F2024 |
| input border | #E1E2E7 | #2C2E33 |
| text | #1C1D21 | #E6E7EA (strong #EDEEF0) |
| text-secondary | #3A3D44 | #C4C6CC |
| text-muted | #62656E | #9A9DA5 |
| text-faint (≥ 4.5:1) | #6F727B | #6F727B |
| decorative only (line numbers, counts) | #A3A6AE / #B4B7BF | #4A4D55 |
| accent (buttons, selection) | #3E63DD, hover #3557C9 | #3E63DD buttons; #6E8BFA selection |
| accent soft / accent text | #EDF1FD (border #BFCCF6) / #3451B2 | #1C2340 (border #34437A) / #9EB1FF |
| agent | #8E4EC6 | #A875E0 (avatar #9A62D8) |
| agent soft / agent text | #F7F2FD / #7A3BB0 | #1D1626 / #CDA8F5 |
| success | #2A9D68 (pill #E9F6EF, text #1F7A55) | #3DD68C (pill rgba(61,214,140,.12), text #5FD49B) |
| warning | #D97706 (box #FFF8EB, border #F3DDB3, text #8A4B00) | #F1A10D |
| danger | #E5484D | #FF6369 |
| segmented track | #F1F2F4 | #1C1D20 (active #2A2B30) |
| active tree row | #E9EBF0 | #1F2024 |

- **Shadows:**
  - sm: `0 1px 2px rgba(16,17,20,.05)`.
  - floating: `0 6px 20px rgba(16,17,20,.08), 0 1px 2px rgba(16,17,20,.05)`.
  - inspector: `0 8px 28px rgba(16,17,20,.08)`.
  - dialog: `0 24px 64px rgba(16,17,20,.22), 0 0 0 1px rgba(16,17,20,.06)`.
  - dark: `0 8px 24px rgba(0,0,0,.45)`; dark dialog: `0 28px 80px rgba(0,0,0,.6)`.
- **Radii:** buttons and inputs 7, segmented items 6, tree rows 6, cards and status box 10, inspector and toolbar 12, dialog 14, pills 999.
- **Type scale (UI):** 11 / 11.5 / 12 / 12.5 / 13 (base) / 14 (wordmark, 600, −0.01em) / 16 (dialog title, 600, −0.01em).
- **Code:** 12 px Geist Mono, line-height 20.
- **Spacing scale:** 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24.

**Syntax colours (light / dark):**
- keyword (title, direction, group, layout): #B5367F / #F075B5
- id: #2F5CD4 / #7EA2FF
- string: #1F7A3A / #7FD18B
- attribute key: #8A5A00 / #E8B45A
- attribute value: #0F7B6C / #4CC9B0
- operator (`-> ..> =>`): #C4431B / #FF8B62
- punctuation: #9095A0 / #6F727B
- comment (italic): #8D909A / #6F727B
- label text: plain text colour

## C. App components (what changes vs the current screenshots)
1. **Top bar** (48 tall, padding 0 10 0 8, 1 px bottom border). Left to right:
   - sidebar toggle (28 icon button, radius 7)
   - logo mark: 22 px tile, #3E63DD, radius 6, white Lucide `workflow` 14
   - "Diagrammar" 14/600
   - 1 px divider
   - folder breadcrumb `infra /` in text-faint, then the file name 13/500
   - saved state: 6 px green dot + "Saved" 12 faint
   - Centre: view toggle as a segmented control (track #F1F2F4, padding 2, radius 8). Items are 26 tall, padding 0 10, icon 14 + label 12.5/500: Code, Split, Canvas. The active item is white with shadow `0 1px 2px rgba(16,17,20,.08), 0 0 0 1px rgba(16,17,20,.05)`.
   - Right:
     - presence avatars: 24 px circles with a 2 px bg-colour ring, overlapping −6. The agent avatar is violet with `sparkles`; the user has initials.
     - theme menu: `palette` icon + "Default" + chevron
     - "Import" and "Export ▾" as ghost buttons (30 tall, padding 0 9, icon 15 muted)
     - light/dark icon button
     - divider
     - "Connect an agent" primary: 30 tall, padding 0 12, #3E63DD, white 13/500, `plug` 15, shadow `inset 0 1px 0 rgba(255,255,255,.14), 0 1px 2px rgba(30,40,90,.24)`
   - Dropped: the separate "Auto" theme pill with emoji-style icons.
2. **File sidebar** (new, 216 wide, bg #F9F9FB, padding 10 8, gap 12):
   - Search field: 30 tall, radius 7, white, `search` 14, placeholder "Search diagrams", `⌘K` keycap (Geist Mono 10.5, 1 px border, radius 4, 18 tall).
   - Section header "Workspace" (11.5/500 faint) with `file-plus-2` and `folder-plus` icon buttons.
   - Tree rows: 28 tall, radius 6, gap 7, icon 15 faint. Folders 13/500 with a chevron 12 and a muted file count on the right. Files indent 27.
   - Active file: bg #E9EBF0, text #1C1D21 500, accent-coloured icon. A file an agent is editing shows a 16 px violet circle with `sparkles` 9 on the right.
   - Bottom card "MCP server" (white, 1 px border, radius 10, padding 10): a green "Live" pill (18 tall), a row with the agent avatar and "Claude Code is editing", and `127.0.0.1:5178/mcp` in mono 11 faint.
   - Then "Syntax reference" and "Settings" rows.
3. **Code pane** (468 wide):
   - Header 36: file tab (`file-code-2` + name 12.5/500), "31 lines" 11.5 faint, 26 px icon buttons Format (`wand-sparkles`) and Copy.
   - Editor: Geist Mono 12/20. Gutter 36 wide, right-aligned 11 px numbers, padding-right 12.
   - Selected node's line: bg #F2F5FE, accent number.
   - Lines an agent changed: bg #F7F2FD, a 2 px inset left bar #8E4EC6, violet number. Clear them when the person reviews.
   - Problems strip at the bottom, 30 tall, 1 px top hairline, 12 px:
     - no problems: `circle-check` green + "No problems"
     - with problems: `triangle-alert` amber + "1 warning" 500 amber + the first message ("Line 30 · …") ellipsised
     - right side always: `Ln 15, Col 9` in mono 11 faint
4. **Canvas:**
   - Dot-grid background.
   - **Floating toolbar:** bottom-centre, 16 from the bottom. 42 tall, radius 12, padding 0 5, gap 2, floating shadow. Tools are 32×32, radius 8, icon 17 #4B4F58; the active tool is filled #3E63DD with a white icon. 1 px × 20 separators. Groups: select | rounded, cylinder, person, diamond, more shapes | connector (`spline`), text, icon picker (`blocks`) | undo. It replaces the old vertical left toolbar.
   - **Zoom:** bottom-right, 34 tall, radius 9: −, value 12/500 tabular 40 wide, +, divider, fit (`scan`).
   - **"Changed by agent" toast:** top-left 16/14, 36 tall, radius 10, floating shadow. Contents: 20 px violet avatar, "**Claude Code** added **Receipts** and 1 edge" 12.5, "12s ago" faint, divider, "Review" in agent-violet text, "Undo". On the nodes and edges themselves, see section E.
   - **Inspector:** a floating card top-right 12/12, 264 wide, radius 12.
     - Header: 28 px icon tile + label 13/600 + `id · node` mono 11 faint + more / close (padding 12 8 12 14, hairline below).
     - Sections: padding 14, gap 14; field labels 11.5/500 muted, with a faint hint on the right.
     - **Label:** 30 px input, radius 7.
     - **Icon:** input showing an 18 px tile, `aws:lambda` in mono 12, and a "Replace" link 12/500 accent.
     - **Shape:** a 6×2 grid of 32×30 buttons, radius 6, icon 15. Selected: bg #EDF1FD, border #BFCCF6, icon #3451B2. Order: icon tile, rounded, rect, circle, cylinder, person, diamond, hexagon, cloud, document, note, text.
     - **Color:** 18 px swatches, gap 6. "Auto" comes first and shows selected with a 2 px white + 1.5 px accent ring; then blue, sky, teal, green, amber, orange, red, pink, purple.
     - **Group:** a select with the group's kind icon, plus a breadcrumb path 11.5 faint ("AWS Cloud › us-east-1 › VPC").
     - **Connections:** count, then 26-tall rows: direction icon 13, peer id in mono 12, edge label as an outline pill (11, 18 tall, 1 px border).
     - **Footer** (hairline above, padding 10 14): "Line 15 in source" + "Reveal".
5. **Connect an agent dialog** (604 wide, radius 14, scrim rgba(17,18,22,.34); dark: rgba(0,0,0,.58)):
   - Header: padding 20 16 0 22. Title 16/600; description 13/20 muted: "Agents read and edit your diagrams through Diagrammar's MCP server. Their changes show up here live, marked with the agent's name, and you can undo any of them."
   - Body: padding 18 22 20, gap 18. Three numbered steps (18 px number circle, #F1F2F4).
     1. **Pick your agent:** a 3-column grid of 44-tall client cards (radius 9, 24 px logo tile radius 6 + name 13/500): Claude Code, Codex, Cursor, Claude Desktop, VS Code, Any client (HTTP). Selected card: 1 px accent border plus a 1 px accent ring, bg #F5F7FE, `circle-check` on the right.
     2. **Add the server, in your project's folder:** a command block, 42 tall, radius 9, bg #F7F8FA (dark #111113), mono 12, a faint `$` prompt, copy icon button. It shows the selected client's command (`claude mcp add diagrammar -- npx -y diagrammar mcp --dir ./diagrams`).
     3. **Ask for a diagram:** the same block in Geist 13 with the prompt text.
   - Status box (radius 10, padding 12 12 12 14):
     - first line: 8 px green pulse dot (3 px 18% halo), "Claude Code connected", then muted "· 2 min ago · 14 tool calls" and a "Disconnect" ghost button
     - second line: "Last: `edit_diagram` on `infra/checkout-serverless.dg` · 12s ago"
     - before anything connects it reads "Waiting for an agent…"
   - Footer: bg #FBFBFC, padding 12 16 12 22, hairline above. `server` icon + `http://127.0.0.1:5178/mcp` mono; on the right, "Syntax reference" outline button and "Done" primary. This replaces the tabs and text-only layout.
6. **Import dialog** (1008×660):
   - Header: "Import a diagram" + "Mermaid, draw.io, Graphviz DOT, Kubernetes, Compose or Terraform. Converted in your browser; nothing leaves this machine."
   - Two columns, gap 20, padding 16 22 18.
   - **Left column (440 wide):**
     - Source segmented control: Paste / Files / Folder (`clipboard-paste`, `file-up`, `folder-up`).
     - Source box (radius 10): a 34-tall header ("pasted text · 12 lines" on the left; on the right the detected-format chip — 22 tall, green #E9F6EF / #1F7A55 with a check, "Mermaid flowchart" — and a "Change ▾" link that opens the format override).
     - Code with line numbers, syntax-coloured.
     - Drop zone footer: 40 tall, 1 px dashed #D5D7DD top border, bg #FBFBFC: "Drop **.mmd .drawio .dot .yaml .tf** files, or a Terraform folder". Dragging over turns the whole box accent-dashed.
   - **Right column:**
     - "Preview" + "6 nodes · 5 edges · 1 group" muted.
     - Live preview box, 236 tall, radius 10, dot grid 16 px, drawn with the new diagram style.
     - Conversion notes box (amber: #FFF8EB, border #F3DDB3, radius 10, padding 10 12): a title with the alert icon "2 notes on the conversion"; each note has a mono line ref 70 wide in #8A4B00 and the text in #5C4320.
     - Collapsible "› Diagrammar source · 17 lines".
   - Footer: Name input "warehouse-flow" with a faint ".dg" suffix, "in" folder select, then Cancel and "Create diagram" (`file-plus-2`) on the right.

## D. Diagram tokens (`render.ts` THEME_DEFS, default / dark)
- **Background:** #FFFFFF / #111113.
- **Title:** 18/600, −0.01em, text colour, 40 px band.
- **Text:** #1C1D21 / #E6E7EA. Sublabel 11/400 #62656E / #9A9DA5.
- **Node:**
  - Fill #FFFFFF / #1A1B1E; stroke #C9CCD3 / #3A3C42 at 1.25.
  - Radius 10 (rect 2, stadium and circle h/2).
  - Padding 10×14, min 96×40. Label 13/500, line-height 18, wrap at 180 px, at most 2 lines.
- **Shapes** (geometry drawn on the style sheet):
  - document: wave amplitude 8
  - cylinder: lid 10
  - queue: horizontal cylinder, end cap 12
  - hexagon: inset 22
  - parallelogram: skew 16
  - diamond: label box × 1.6
  - cloud: label box × 1.4
  - person: 48 px figure with the label below
  - note: fill #FFFBEB, stroke #E3C766, fold 12
  - text: no box
- **Icon node (no shape):**
  - Tile 48, radius 10, glyph 28 white, on the category colour.
  - Label 12.5/500, line-height 16, 8 px below. Optional sublabel 11/400, 1 px below that.
  - Node box = tile + label; edges attach to the box.
  - Change `ICON_SIZE` to 48 and `FONT_SIZE` to 13.
- **Inline icon (with a shape):** 20 tile, radius 5, glyph 13, gap 8 (`INLINE_ICON` 20, `INLINE_ICON_GAP` 8).
- **Brand logos:** white tile with a 1 px #E6E7EB border, logo in its own colours.
- **Kubernetes icons:** CNCF heptagon, #326CE5, white glyph; the resource kind goes in the sublabel.
- **Azure and GCP icons:** drawn as-is at 40 px, no tile.
- **AWS category colours:**
  - Compute / Containers #ED7100
  - Database #C925D1
  - Networking / CDN / Analytics #8C4FFF
  - App Integration / Management #E7157B
  - Storage #7AA116
  - Security / Front-end #DD344C
  - AI/ML #01A88D
- **Groups (generic):**
  - Fill #F8F9FA / #141517; stroke 1 #DCDEE3 / #2E3035; radius 12.
  - Header 32 tall, title 12/600 at x 12 in #3A3D44.
  - `GROUP_PAD` = top 44, sides 20, bottom 20; at least 14 between nested borders.
- **Coloured group:** fill = palette fill, stroke = palette stroke at 55% alpha, title in the palette label colour.
- **Provider groups:** square corners, 1 px lines. The icon is a 24 px tile flush in the top-left corner (glyph 15 white) with the title 12/500 at x 32. The table below gives the light value, with dark in brackets.

| kind | stroke | fill | icon | title colour |
|---|---|---|---|---|
| aws-cloud | #232F3E solid (#8F96A3) | none | AWS logo on #232F3E (#3B4452) | #232F3E (#C9CED6) |
| region | #00A4A6 dashed 4 3 (#1FB5B7) | none | flag glyph in teal, no tile | #00797B (#4CC7C9) |
| az | #00A4A6 dashed | none | none, title at x 12 | #00797B |
| vpc | #8C4FFF solid (#9A6BFF) | none | VPC tile #8C4FFF | #6B33E0 (#B596FF), CIDR in mono 11 |
| public-subnet | #7AA116 solid | #F2F6E8 (rgba(122,161,22,.09)) | open-lock tile | #4F6B0C |
| private-subnet | #00A4A6 solid | #E6F6F7 (rgba(0,164,166,.09)) | lock tile | #00797B |
| security-group | #DD344C solid | none | none | #C32B3F |
| k8s-cluster | #326CE5 1.25, radius 12 | #F5F8FE | wheel tile 22, radius 6, inset 10/9 | #1E4FB8 600 |
| namespace | #7EA2EE dashed, radius 10 | #FFFFFF | "ns" chip (mono 10.5, #EAF0FD, radius 4) | #1E4FB8 600 |
| azure-rg | #8A8886 dashed, radius 4 | none | cube tile #0078D4, 20, inset 10 | #005BA1 |

- **Edges:**
  - Stroke 1.5 #8B8E98 / #70737D; thick 2.5.
  - Dashed `6 4`; dotted: width 2, dasharray `0 4.5`, round caps.
  - Orthogonal routing with corner radius 8; parallel edges 12 apart.
  - Arrowhead: filled triangle 8 long × 8 wide, tip on the node border, line ending 1 px inside the base. Thick edges use 10×10.
  - Other heads: open = two 1.5 strokes, 8 long, 45°; diamond 10×7; circle r 3.5, hollow, filled with the background colour.
  - Palette `color` tints the line and the head only.
- **Edge label pill:**
  - Height 20, padding 0 7, radius 10, 1 px border #E3E4E8 / #2C2E33, fill #FFFFFF / #18191C.
  - Text 11/500 #5B5E66 / #A9ACB4.
  - Centred on the longest straight segment, at least 12 px from a corner.
- **Palette** (stroke · fill · label, light | dark):

| name | light stroke | light fill | light label | dark stroke | dark fill | dark label |
|---|---|---|---|---|---|---|
| blue | #3B82F6 | #EFF5FF | #1D4ED8 | #60A5FA | #15233D | #93C5FD |
| sky | #0EA5E9 | #EEF8FD | #0369A1 | #38BDF8 | #0F2533 | #7DD3FC |
| cyan | #06B6D4 | #ECFBFD | #0E7490 | #22D3EE | #0E2A30 | #67E8F9 |
| teal | #14B8A6 | #EDFAF8 | #0F766E | #2DD4BF | #0F2A27 | #5EEAD4 |
| green | #22C55E | #EEFBF3 | #15803D | #4ADE80 | #12291B | #86EFAC |
| lime | #84CC16 | #F4FBE8 | #4D7C0F | #A3E635 | #1F2912 | #BEF264 |
| yellow | #EAB308 | #FEF9E7 | #A16207 | #FACC15 | #2B2610 | #FDE047 |
| amber | #F59E0B | #FEF6E7 | #B45309 | #FBBF24 | #2D2210 | #FCD34D |
| orange | #F97316 | #FFF3EC | #C2410C | #FB923C | #2F1D12 | #FDBA74 |
| red | #EF4444 | #FEF1F1 | #B91C1C | #F87171 | #301617 | #FCA5A5 |
| pink | #EC4899 | #FDF0F7 | #BE185D | #F472B6 | #2E1523 | #F9A8D4 |
| purple | #A855F7 | #F7F0FE | #7E22CE | #C084FC | #24173A | #D8B4FE |
| indigo | #6366F1 | #F0F0FE | #4338CA | #818CF8 | #1A1B3A | #A5B4FC |
| gray | #6B7280 | #F5F6F7 | #374151 | #9CA3AF | #1F2125 | #D1D5DB |
| slate | #64748B | #F4F6F9 | #334155 | #94A3B8 | #1C2129 | #CBD5E1 |
| black | #18181B | #F2F2F3 | #18181B | #E4E4E7 | #0A0A0B | #F4F4F5 |
| white | #D4D4D8 | #FFFFFF | #3F3F46 | #52525B | #27272A | #E4E4E7 |

A coloured node uses the stroke and fill; its label stays neutral. This replaces `PALETTE` in `colors.ts`, which needs a fourth field for `label` in each mode.

## E. Canvas states (editor only, never exported)
- **Hover:** stroke turns accent, fill gets 3% accent, and four connect ports appear at the mid-sides (8 px white circles, 1.5 accent border).
- **Selected:** a 1.5 px accent ring 4 px outside the node (radius node + 4), with the ports on the ring; the source line highlights.
- **Multi-select:** a marquee with a 1 px accent border on a 6% fill, radius 4; each selected node gets the ring.
- **Connecting:** a dashed accent preview line (4 3); the target gets an accent stroke and a 3 px halo at 22% accent.
- **Changed by agent:** a 1.5 px violet ring plus a 5% violet fill, with a name badge (18 tall, violet, white 10.5/600, `sparkles` 11) for 8 s. After that a violet dot stays until the person looks. Edges the agent added draw in violet, and their pills get the violet border and #F7F2FD fill.
- **Problem:** dashed #E5484D stroke, a `?` glyph in place of the missing icon, and a red message pill below (#FEF1F1, border #F5C2C4, text #B42318).
- **Dragging:** lift shadow `0 8px 20px rgba(16,17,20,.14)` and 1 px #EC4899 snap guides. A pinned node shows a `pin` 13 faint icon.

## F. Remaining changes vs today's renders
- **Groups:** the "Production VPC" tinted boxes with tiny bold labels become official-style boundaries with corner icon tiles and readable 12 px titles.
- **Icons:** old gradient `logos:aws-*` icons become flat 2023+ category tiles; non-AWS logos (Next, Node, Go) become tiles or inline icons.
- **Edge labels:** tiny grey text becomes pills.
- **Arrowheads:** 8×8 filled, with 8 px rounded corners on the routes.
