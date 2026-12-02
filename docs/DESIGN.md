# Diagrammar design

The look of the editor and of diagrams. This is the implementation spec the editor (`apps/web`, sections A–C and E)
and the renderer (`packages/core`, section D) follow. The first design (8 artboards, light and dark) and the brand
design that re-skinned it ("Diagrammar — brand, site & editor", whose build spec is BRAND-SPEC) live in Blob; the
screenshots in `docs/images/` and `apps/web/screenshots/` show the built editor.

**Artboards:**
- Editor — light
- Editor — dark
- Connect an agent (shown in dark)
- Import (shown in light)
- Diagram style sheet
- Example · AWS architecture
- Example · Kubernetes deployment
- Example · Decision flowchart

**Look (the brand, December 2026):** off-white paper, warm near-black ink, pill everything (buttons, segmented
controls, tabs, toasts, chips, search), a faint 24 px square grid on the canvas, Geist Light for display type (dialog
titles), Geist for the UI and for diagrams, Geist Mono for code. One sky accent (#46A5D8, strong #1A84AE) for the
person's actions and pink (#C4519A) only for agent activity. Soft pastel diagram palette. On the canvas, AWS diagrams
follow the official group and tile style (unchanged by the brand).

**Logo:** the "Elbow" mark: a rounded square node, an orthogonal connector with the renderer's 8 px corner radius, and a
circle node (64 grid: node `rect 6,6 24×24 r6` ink; edge `M30 18H38A8 8 0 0 1 46 26V34`, stroke 5; circle `46,46 r12`
sky). The top bar inlines it with `currentColor` for the ink parts and `var(--accent)` for the circle, followed by the
lowercase wordmark "diagrammar" (Geist 400, 16 px, −3%). Favicon and app icons: `apps/web/public/`.

**Decisions this design needed (see the PRs that implement it):**
- **New syntax.** The source in the code pane uses a group attribute that doesn't exist yet: `[kind: aws-cloud | region | az | vpc | public-subnet | private-subnet | security-group | k8s-cluster | namespace | azure-rg]`. It needs `kind` added to `GROUP_ATTRS` in `packages/core/src/parser.ts`. Everything else in the source is valid today.
- **New icon sets.** The source also uses new icon prefixes (`aws:lambda`, `aws:cloudfront`, …). These need new offline sets bundled from the providers' official icons: `aws:` (AWS Architecture Icons 2023+), `azure:` (Azure Architecture Icons), `gcp:` (Google Cloud icons) and `k8s:` (CNCF Kubernetes icons).
- **Keep old names working.** `logos:aws-*` should resolve to `aws:*`.
- **Sample content.** The checkout, Kubernetes and refund-flow examples are made up.
- **Not drawn:** the mono and sketch diagram themes.

---

# Implementation spec

## A. Fonts and icons
- **UI font:** `Geist` 300 (display: dialog titles), 400/500/600, then system-ui. Code: `Geist Mono` 400/500, then ui-monospace. Both are on Google Fonts; self-hosted from `@fontsource`.
- **Diagram font:** `Geist`. Bundle the static TTFs (Geist-Regular, Geist-Medium, Geist-SemiBold, OFL) in `packages/cli/fonts` in place of Inter, so PNG export matches the canvas. SVG font-family is `Geist, Inter, system-ui, sans-serif`.
- **UI icons:** current Lucide (`lucide-react` 1.x), 16 px, stroke 1.75. Use it everywhere; drop the custom glyphs in `glyphs.tsx`.
  - Top bar: `panel-left`, `code-xml`, `columns-2`, `shapes`, `palette`, `file-input`, `download`, `sun`/`moon`, `plug`.
  - Toolbar: `mouse-pointer-2`, `square`, `cylinder`, `user-round`, `diamond`, `shapes`, `spline`, `type`, `blocks`, `undo-2`.
  - Sidebar: `search`, `folder`/`folder-open`, `file-code-2`, `book-open`, `settings`.
  - Inspector: `ellipsis`, `x`, `chevrons-up-down`, `lock`, `arrow-up-right`, `arrow-down-left`, `text-cursor`.
  - Agent: `sparkles`.
- **Generic diagram icons:** `lucide:`, drawn on a `#F0EFEF` tile with a `#373737` glyph.

## B. App UI tokens (light / dark)
From BRAND-SPEC §4.1. Warning and danger are unchanged from the first design.

| token | light | dark |
|---|---|---|
| app bg (top bar, sidebar) | #FAFAFA | #151314 |
| panel (code pane, inputs, cards) | #FFFFFF | #1A1819 |
| canvas bg / grid line (1 px every 24 px, square grid) | #FAFAFA / #EFEEEE | #100F0F / #1D1B1C |
| floating surface (inspector, toolbar, toast, menus, dialog) | #FFFFFF | #1E1C1D |
| border (chrome + floating) | #ECEAEB | #2A2728 |
| hairline in panes | #F1F0F0 | #242122 |
| input border | #E3E1E2 | #332F30 |
| text | #1A1718 | #EDEBEC |
| text-secondary | #373737 | #CFCACC |
| text-muted | #6B6768 (5.3:1 on paper) | #A19C9D |
| text-faint (≥ 4.5:1; also line numbers and counts) | #757172 | #8E898A |
| segmented track / active | #F0EFEF / #FFFFFF | #232021 / #363233 |
| active tree row | #FFFFFF + 1 px border ring | #262324 + ring |
| primary button | #1A1718, text #FAFAFA, 6 px sky dot after the label; hover #373737 | #FAFAFA, text #1A1718, sky dot |
| secondary button | 1 px #1A1718 outline, transparent; hover white | outline #C9C4C6 |
| accent (selection, ports, focus, links) | #46A5D8 (strong #1A84AE: the active tool, checks, focus ring) | #85C9EE (strong #46A5D8) |
| accent text / soft / border | #16759B / #E7F7FF / #C8E9FA | #A2D2EC / #13283A / #1F4A63 |
| agent | #C4519A | #E58BC7 |
| agent text / soft / border | #A23D80 / #FDF0F9 / #F1B8DF | #EDC6E1 / #2A1A25 / #5A2E4C |
| agent name badge | #B8478E, white text (the spec's #C4519A is 4.2:1 with white) | #E58BC7, #1A1718 text |
| success / text / soft | #3D9C70 / #2B7653 (spec #2E7D59 is 4.45:1 on the pill) / #E6F5EE | #5FC79A / #7ED3AC / rgba(95,199,154,.12) |
| success box (Connect status) | #F2FBF7, border #CDEBDD | rgba(95,199,154,.08), border rgba(95,199,154,.28) |
| user avatar | seafoam #B6F1E9, ink initials | same |
| warning | #D97706 (box #FFF8EB, border #F3DDB3, text #8A4B00) | #F1A10D |
| danger | #E5484D | #FF6369 |
| edge label pill bg / border / text (canvas) | #FFFFFF / #E8E6E7 / #5E5A5B | #1C1A1B / #332F30 / #B5B0B1 |

- **Shadows:**
  - floating (inspector, toolbar, zoom, toasts): `0 8px 28px rgba(26,23,24,.07), 0 1px 2px rgba(26,23,24,.04)`; dark `0 10px 30px rgba(0,0,0,.5)`.
  - segmented active item: `0 1px 2px rgba(26,23,24,.08), 0 0 0 1px rgba(26,23,24,.05)`.
  - dialog: `0 24px 64px rgba(26,23,24,.16), 0 0 0 1px rgba(26,23,24,.06)`; dark `0 28px 80px rgba(0,0,0,.6)`. Scrim rgba(26,23,24,.28).
  - cards: none (1 px border).
- **Radii:** pills 999 (buttons, icon buttons, segmented controls and their items, tabs, toasts, chips, search, the canvas toolbar and zoom); cards 12; MCP card, client cards, command blocks, import boxes 14; status box 16; inspector 18; dialog 20; form inputs 10; tree rows 10; menus 14 (items 10).
- **Type scale (UI):** 11 / 11.5 / 12 / 12.5 / 13 (base) / 15 (inspector title, 400) / 16 (wordmark, 400, −3%) / 26 (dialog title, 300, −3%) / 34 (Connect an agent title, 300, −3%).
- **Code:** 12 px Geist Mono, line-height 20; gutter 40 wide.
- **Spacing scale:** 4, 8, 12, 16, 20, 24, 32.

**Syntax colours (light / dark)** (BRAND-SPEC §4.3, warmer, matched to the palette):
- keyword (title, direction, group, layout): #A23D80 / #EDC6E1
- id: #16759B / #A2D2EC
- string: #2E7D59 / #AED8BF
- attribute key: #8E5B0D / #F0CE9E
- attribute value: #13707F / #9EDAE2
- operator (`-> ..> =>`): #A84A16 / #F6CBB0
- punctuation: the text colour
- comment (italic): #6F6B6C / #8C8788 (the spec's light #8A8586 is 3.6:1; this keeps 4.7:1 on white and on tinted lines)
- label text: plain text colour

## C. App components
Layout: top bar, 232 file sidebar, code pane (38.2% of the workspace, ~460 at 1440), canvas with the floating inspector,
toolbar and zoom.

1. **Top bar** (52 tall, padding 0 12 0 10, app bg, 1 px bottom border). Left to right:
   - sidebar toggle (30 round icon button)
   - the mark, 22 px, inline SVG (ink = `currentColor`, circle = accent), then "diagrammar" Geist 400 16 px −3%
   - 1 px × 20 divider
   - folder breadcrumb `infra /` in text-faint, then the file name 13/500 (a 30-tall pill on hover; click renames)
   - save state: 6 px green dot + "Saved" 12 faint; while an agent's change is fresh, a pink dot + "Changed by Claude Code" in agent text
   - Centre: view toggle as a **segmented pill** (track #F0EFEF, padding 3, radius 999). Items 28 tall, padding 0 13, radius 999, icon 14 + label 12.5/500: Code, Split, Canvas. The active item is white with the segmented shadow.
   - Right:
     - presence avatars: 26 px circles with a 2 px app-bg ring, overlapping −6. The agent is pink with white `sparkles`; the person is seafoam #B6F1E9 with ink initials.
     - theme menu as an **outline-ghost pill**: `palette` + "Default" + chevron, 1 px border, panel fill
     - "Import" and "Export ▾" as ghost pills (32 tall, padding 0 12, 13/500 #373737, icon 15 muted)
     - light/dark round icon button
     - divider
     - **"Connect an agent"** primary pill: 34 tall, padding 0 16 0 14, ink fill, #FAFAFA 13/500, `plug` 15, a 6 px sky dot after the label
   - Below 1100 px the ghost buttons drop their labels; below 900 px the wordmark goes; below 760 px (phones) the bar keeps the mark, the file name, the view toggle as icons, Export, light/dark and Connect (icon only); below 520 px the mark goes too.
2. **File sidebar** (232 wide, app bg, padding 12 10, gap 14):
   - Search: a 34-tall **pill**, panel fill, 1 px border, `search` 14, placeholder "Search diagrams", `⌘K` keycap (Geist Mono 10.5, 1 px border, radius 6, 20 tall).
   - Section header "Workspace" (11.5/500 muted) with `file-plus-2` and `folder-plus` icon buttons.
   - Tree rows: 30 tall, radius 10, gap 8, icon 15 faint. Folders 13 with a chevron 12 and a faint file count on the right. Files indent 30.
   - Active file: white with a 1 px border ring, text 500, accent-strong file icon. A file an agent is editing shows a 16 px pink circle with `sparkles` 9.
   - Bottom card "MCP server" (panel fill, 1 px border, radius 14, padding 12): a green "Live" pill (20 tall), a row with the agent avatar and "Claude Code is editing", and `127.0.0.1:5178/mcp` in mono 11 faint.
   - Then "Syntax reference" and "Settings" rows.
3. **Code pane** (panel fill):
   - Header 42: the file name in a 28-tall **pill tab** on the track colour (`file-code-2` in accent-strong + name 12.5/500), "31 lines" 11.5 faint, 30 px round icon buttons Format (`wand-sparkles`) and Copy.
   - Editor: Geist Mono 12/20. Gutter 40 wide, right-aligned 11 px numbers in text-faint, padding-right 14.
   - Selected node's line: bg accent-soft, accent-text number.
   - Lines an agent changed: bg agent-soft, a 2 px inset agent bar on the number, agent-text number. Cleared when the person reviews.
   - Problems strip at the bottom, 32 tall, 1 px top hairline, 12 px: `circle-check` green + "No problems", or `triangle-alert` amber + "1 warning" + the first message; `Ln 15, Col 9` in mono 11 faint on the right.
4. **Canvas:**
   - Square grid: 1 px #EFEEEE lines every 24 px on #FAFAFA (dark #1D1B1C on #100F0F); the spacing scales with the zoom.
   - **Floating toolbar:** a **pill**, bottom-centre, 16 from the bottom, 46 tall, padding 0 6, gap 2, floating shadow. Tools are 34 round, icon 17 #373737; the active tool is filled sky-700 #1A84AE with a white icon (dark: #46A5D8 with an ink icon). 1 px × 20 separators. Groups: select | rounded, cylinder, person, diamond, more shapes | connector, text, icon picker | undo. Narrow canvases move it left, then trim it (unchanged).
   - **Zoom:** a pill bottom-right, 38 tall: −, value 12/500 tabular 40 wide, +, divider, fit.
   - **"Changed by agent" toast:** top-left 16/14, a 38-tall pill, floating shadow: 24 px pink avatar, "**Claude Code** added **Receipts** + 1 edge" 12.5 (the time is its tooltip), divider, "Review" as an agent-soft pill in agent text, "Undo" as a plain pill.
   - **Inspector:** a floating card top-right 12/12, 272 wide, radius 18.
     - Header: 30 px icon tile + title Geist 400 15 px (not 600) + `id · node` mono 11 faint + round more / close.
     - Sections: padding 14, a hairline between them; field labels 11.5/500 muted with a faint hint on the right.
     - Inputs 32 tall, radius 10.
     - **Shape:** a 6×2 grid in a 12-radius track (padding 4); cells 30 tall radius 8; the selected cell is white with a 1 px accent-border ring and accent-text icon.
     - **Color:** 20 px circle swatches, "Auto" first (white, selected with a 2 px surface + 1.5 px accent ring), then blue, sky, teal, green, yellow, orange, red, pink, purple from the palette (§D).
     - **Connections:** count, then 26-tall rows with the edge label as an outline pill.
     - **Footer:** "Line 14 in source" + "Reveal" in accent text.
5. **Connect an agent dialog** (640 wide, radius 20, scrim rgba(26,23,24,.28)):
   - Header: padding 28 20 0 32. Title **Geist 300 34 px −3%** "Connect an agent"; description 14/1.55 muted.
   - Body: padding 24 32, gap 22. Three steps with 22 px numbered circles (mono 11, #F0EFEF), step titles 14/500.
     1. **Pick your agent:** a 3-column grid of 48-tall client cards (radius 14, 22 px real logos + name 13/500): Claude Code, Codex (OpenAI), Cursor, Claude Desktop, VS Code, Any client (HTTP, globe). Selected: accent border + 1 px accent ring, bg #F3FAFE, `circle-check` in #1A84AE.
     2. **Add the server:** a command block 46 tall, radius 14, #FAFAFA, 1 px border, mono 12, a faint `$`, and a round white copy button with a border.
     3. **Ask for a diagram:** the same block in Geist 13.5.
   - Status box (radius 16, padding 14 12 14 16): connected = #F2FBF7 with border #CDEBDD, a green pulse dot, "Claude Code connected · 2 min ago · 14 tool calls", then "Last: `edit_diagram` on `infra/checkout-serverless.dg` · 12s ago". Before anything connects it reads "Waiting for an agent…" on the neutral box.
   - Footer: #FAFAFA, padding 14 20 14 32: `server` icon + URL mono 12; "Syntax reference" secondary pill and "Done ●" primary pill, both 36 tall.
   - Other dialogs (new diagram, syntax, diff, shortcuts, confirm) share the frame: radius 20, Geist 300 26 px titles, 14/1.55 descriptions, pill buttons.
6. **Import dialog** (1008×660; the same frame: Geist 300 title, pill segmented source control, radius 14 boxes):
   - Header: "Import a diagram" + "Mermaid, draw.io, Graphviz DOT, Kubernetes, Compose or Terraform. Converted in your browser; nothing leaves this machine."
   - Two columns, gap 20, padding 18 28 20.
   - **Left column (440 wide):**
     - Source segmented control: Paste / Files / Folder (`clipboard-paste`, `file-up`, `folder-up`).
     - Source box (radius 14): a 34-tall header ("pasted text · 12 lines" on the left; on the right the detected-format chip — a 22-tall green pill with a check, "Mermaid flowchart" — and a "Change ▾" link that opens the format override).
     - Code with line numbers, syntax-coloured.
     - Drop zone footer: 40 tall, 1 px dashed input-border top border, bg #FAFAFA: "Drop **.mmd .drawio .dot .yaml .tf** files, or a Terraform folder". Dragging over turns the whole box accent-dashed.
   - **Right column:**
     - "Preview" + "6 nodes · 5 edges · 1 group" muted.
     - Live preview box, 236 tall, radius 14, square grid 16 px, drawn with the diagram style.
     - Conversion notes box (amber: #FFF8EB, border #F3DDB3, radius 14, padding 12 14): a title with the alert icon "2 notes on the conversion"; each note has a mono line ref 70 wide in #8A4B00 and the text in #5C4320.
     - Collapsible "› Diagrammar source · 17 lines".
   - Footer: Name input "warehouse-flow" with a faint ".dg" suffix, "in" folder select, then Cancel and "Create diagram" (`file-plus-2`) on the right.

## D. Diagram tokens (`style.ts` THEME_DEFS, default / dark)
The brand's diagram theme (BRAND-SPEC §5): warm neutrals on paper and a soft pastel palette. AWS category colours,
the provider group kinds, official icon tiles and Azure/GCP icons are unchanged on purpose; mono and sketch too.

| field | default | dark |
|---|---|---|
| background | #FAFAFA | #151314 |
| text / mutedText | #1A1718 / #6B6768 | #EDEBEC / #A19C9D |
| nodeFill / nodeStroke (1.25) | #FFFFFF / #DAD6D7 | #1E1C1D / #3A3637 |
| groupFill / groupFillNested / groupStroke / groupText | #F5F4F4 / #FFFFFF / #E3E0E1 / #373737 | #191718 / #151314 / #2E2A2B / #CFCACC |
| edge | #9A9596 | #7E797A |
| edgeLabelBg / Border / Text | #FFFFFF / #E8E6E7 / #5E5A5B | #1C1A1B / #332F30 / #B5B0B1 |
| tileFill / tileGlyph | #F0EFEF / #373737 | #262324 / #CFCACC |
| brandTileFill / Stroke / Glyph | #FFFFFF / #E8E6E7 / #1A1718 | #FFFFFF / #332F30 / #1A1718 |
| person | #4A4647 | #B5B0B1 |
| noteFill / noteStroke / noteText | #FFFFE0 / #D6DA84 / #5E6414 | #2C2C1C / #6E6F30 / #E6E8A8 |

- **Title:** 20/400, letter-spacing −0.4, text colour, 40 px band.
- **Text:** sublabel 11/400 in mutedText.
- **Node:**
  - Fill and stroke from the table, stroke 1.25.
  - Radius 12 (rect 2, stadium and circle h/2); draw.io exports it as an absolute arc of 24.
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
  - note: noteFill / noteStroke from the table, fold 12
  - text: no box
- **Icon node (no shape):**
  - Tile 48, radius 10, glyph 28 white, on the category colour.
  - Label 12.5/500, line-height 16, 8 px below. Optional sublabel 11/400, 1 px below that.
  - Node box = tile + label; edges attach to the box.
  - Change `ICON_SIZE` to 48 and `FONT_SIZE` to 13.
- **Inline icon (with a shape):** 20 tile, radius 5, glyph 13, gap 8 (`INLINE_ICON` 20, `INLINE_ICON_GAP` 8).
- **Brand logos:** white tile with a 1 px brandTileStroke border, logo in its own colours.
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
  - Fill groupFill (groupFillNested when nested in another plain group); stroke 1 groupStroke; radius 12.
  - Header 32 tall, title 12/600 at x 12 in groupText.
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
  - Stroke 1.5 in edge (#9A9596 / #7E797A); thick 2.5.
  - Dashed `6 4`; dotted: width 2, dasharray `0 4.5`, round caps.
  - Orthogonal routing with corner radius 8; parallel edges 12 apart.
  - Arrowhead: filled triangle 8 long × 8 wide, tip on the node border, line ending 1 px inside the base. Thick edges use 10×10.
  - Other heads: open = two 1.5 strokes, 8 long, 45°; diamond 10×7; circle r 3.5, hollow, filled with the background colour.
  - Palette `color` tints the line and the head only.
- **Edge label pill:**
  - Height 20, padding 0 7, radius 10, 1 px border #E8E6E7 / #332F30, fill #FFFFFF / #1C1A1B.
  - Text 11/500 #5E5A5B / #B5B0B1.
  - Centred on the longest straight segment, at least 12 px from a corner.
- **Palette** (stroke · fill · label, light | dark):

| name | light stroke | light fill | light label | dark stroke | dark fill | dark label |
|---|---|---|---|---|---|---|
| blue | #6D93E8 | #EEF3FE | #2F55B8 | #8DABED | #232736 | #B6C9F3 |
| sky | #46A5D8 | #E9F6FD | #1A6F96 | #6FB9E1 | #1D2A33 | #A2D2EC |
| cyan | #3DB5C6 | #E7F7F9 | #13707F | #68C5D3 | #1B2D30 | #9EDAE2 |
| teal | #5FB8AF | #E8F7F4 | #2B6E69 | #82C8C1 | #212D2D | #AFDCD7 |
| green | #5DB07F | #EAF6EE | #2A7550 | #81C19B | #212C25 | #AED8BF |
| lime | #A6AE45 | #F8F9E4 | #5E6414 | #BAC06E | #2C2C1C | #D2D6A2 |
| yellow | #D8B03A | #FDF8E4 | #81620A | #E1C165 | #342C1A | #ECD89C |
| amber | #E19E3E | #FDF3E3 | #8E5B0D | #E8B368 | #36291B | #F0CE9E |
| orange | #EE9761 | #FDEFE6 | #A84A16 | #F2AE84 | #382820 | #F6CBB0 |
| red | #E0737A | #FCEDEE | #AE3640 | #E79297 | #352224 | #F0B9BC |
| pink | #DB8DC3 | #FCEFF8 | #9E3C7B | #E3A6D0 | #352730 | #EDC6E1 |
| purple | #A58AE0 | #F4F0FD | #6644AA | #B9A4E7 | #2C2635 | #D2C4F0 |
| indigo | #7E7AC9 | #EFEFFA | #453F6B | #9A97D5 | #262331 | #BEBCE4 |
| gray | #9A9596 | #F4F3F3 | #4A4647 | #B0ACAD | #2A2829 | #CCCACB |
| slate | #8794A5 | #F1F3F6 | #3B4554 | #A1ACB9 | #27282B | #C3CAD2 |
| black | #1A1718 | #F0EFEF | #1A1718 | #E4E4E7 | #161415 | #F4F4F5 |
| white | #D9D6D7 | #FFFFFF | #4A4647 | #52525B | #27272A | #E4E4E7 |

A coloured node uses the stroke and fill; its label stays neutral (labels are for coloured group titles). Every label colour is ≥ 5:1 on its fill. This is `PALETTE` in `colors.ts`; importers still read the two earlier palettes' hexes as these names.

## E. Canvas states (editor only, never exported)
- **Hover:** stroke turns accent, fill gets 3% accent, and four connect ports appear at the mid-sides (8 px white circles, 1.5 accent border).
- **Selected:** a 1.5 px accent (sky #46A5D8) ring 5 px outside the node (radius 12 + 5), with the ports on the ring; the source line highlights.
- **Multi-select:** a marquee with a 1 px accent border on a 6% fill, radius 4; each selected node gets the ring.
- **Connecting:** a dashed accent preview line (4 3); the target gets an accent stroke and a 3 px halo at 22% accent.
- **Changed by agent:** a 1.5 px pink ring 5 px outside with a 5 px agent-soft halo inside it, and a pink name badge (18 tall pill, white 10.5/600 text — dark: #1A1718 — `sparkles` 11) centred under the node, for 8 s. After that a pink dot stays until the person looks. Edges the agent added draw in pink, and their label pills turn agent-soft with the agent border and agent text.
- **Problem:** dashed #E5484D stroke, a `?` glyph in place of the missing icon, and a red message pill below (#FEF1F1, border #F5C2C4, text #B42318).
- **Dragging:** lift shadow `0 8px 20px rgba(26,23,24,.14)` and 1 px sky-500 snap guides. A pinned node shows a `pin` 13 faint icon.

## F. Remaining changes vs today's renders
- **Groups:** the "Production VPC" tinted boxes with tiny bold labels become official-style boundaries with corner icon tiles and readable 12 px titles.
- **Icons:** old gradient `logos:aws-*` icons become flat 2023+ category tiles; non-AWS logos (Next, Node, Go) become tiles or inline icons.
- **Edge labels:** tiny grey text becomes pills.
- **Arrowheads:** 8×8 filled, with 8 px rounded corners on the routes.
