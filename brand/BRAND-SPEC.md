# Diagrammar brand, site and editor — implementation spec

Design: Blob design `d_ee2cbf2cc61f37405341` ("Diagrammar — brand, site & editor in the Adaption-inspired look").
Artboards: 01 · Logo, 02 · Landing page, 03 · Editor — light, 03 · Editor — dark, 03c · Connect an agent dialog,
04 · Diagram theme · default. This file is complete on its own; the design is the picture of it.

**Direction.** adaptionlabs.ai's language, made Diagrammar's own: off-white paper, warm near-black ink, huge
Geist Light headlines, pill everything (buttons, nav, segmented controls, tabs, toasts), a floating pill nav,
one sky-gradient band per page, faint 24 px square grids, glossy iridescent voxel renders, soft pastels.
Nothing copied: their logo, words and fonts (STK Bureau Sans, PP Mondwest) are not used.

---

## 0. Fonts (all SIL OFL, on Google Fonts)
| role | family | weights | notes |
|---|---|---|---|
| Display (headlines, dialog titles, big stats) | **Geist** | 300 | tracking −3.5% (64 px) to −5% (120 px), line-height 1.0–1.05, sentence case |
| Body / UI | **Geist** | 400, 500 | body 16–21 px / 1.5; UI 12–13.5 |
| Code, eyebrows, labels, URLs | **Geist Mono** | 400 | eyebrows 12 px, uppercase, +8% tracking, `#6B6768` |
| Pixel accent (rare) | **Geist Pixel** | 400 | at most one chip per section (hero badge "OPEN SOURCE · MIT · RUNS LOCALLY"); never body text |

Self-host the woff2 files in `apps/web` and the site. Geist Pixel woff/ttf:
`https://fonts.gstatic.com/s/geistpixel/v1/CSRs4zxZluGGW3oyI0A_AN0hQBvYDU4hBmqoKzAMWg.ttf`.
The CLI already bundles Geist for PNG export; nothing changes there. Add Geist 300 only for the web.

## 1. Logo
**Mark — "Elbow":** a rounded square node, an orthogonal connector with the renderer's own 8 px corner radius,
and a circle node: the smallest diagram Diagrammar draws. 64×64 grid: node `rect 6,6 24×24 r6` ink; edge
`M30 18H38A8 8 0 0 1 46 26V34`, stroke 5, ink, no fill, butt caps; circle `c 46,46 r12` sky.
Explored and dropped: **B · Voxel node** (pixel blocks; fills in below 32 px), **C · Prompt** (`>_` whose cursor
is a node; reads as a CLI, not an editor).

**Wordmark:** "diagrammar", lowercase, Geist Regular 400, −3% tracking, outlined to paths in the files (no font
needed). Horizontal lockup: mark height = 64, gap 14, wordmark 40 px with baseline at y 44. Stacked: mark 96
over the wordmark, 20 gap. Clear space on every side = 24/64 of the mark. Min size: mark 16 px (use
`favicon-16.svg` below 24 px), lockup 20 px tall.

**Colour variants:**
| variant | ink parts | circle node | file |
|---|---|---|---|
| on light (default) | #1A1718 | #46A5D8 | mark.svg, lockup-horizontal.svg, lockup-stacked.svg |
| on dark | #FAFAFA | #85C9EE | mark-dark.svg, lockup-horizontal-dark.svg, lockup-stacked-dark.svg |
| on sky gradient | #1A1718 | #1A84AE | mark-on-sky.svg, lockup-horizontal-on-sky.svg |
| one colour | #1A1718 | #1A1718 | mark-mono.svg |

**App icon (1024, radius 228):** `app-icon.svg` = vertical gradient #FFFFFF → #C8E9FA, 64 px grid lines in
#1A84AE at 9% opacity, the mark at 9.5× centred (translate 208,208). `app-icon-dark.svg` = #1A1718 tile,
white grid at 6%, dark-variant mark.

**Favicon:** `favicon-32.svg` = the mark at ½. `favicon-16.svg` is redrawn on a 16 grid: node `1,1 7×7 r1.75`,
edge `M8 4.5H9.75A1.75 1.75 0 0 1 11.5 6.25V8` stroke 1.75, circle `11.5,11.5 r3.5`. Ship
`favicon.svg` (= favicon-32) plus a 32 px PNG and `apple-touch-icon.png` (180, rendered from app-icon.svg).

Files: `brand/*.svg` (generator: Geist-Regular outlines via fontTools); PNG exports in `brand/png/`.
In the editor top bar, inline the mark as SVG using `currentColor` for the ink parts and `var(--accent)` for the
circle, so it follows light/dark.

## 2. Shared tokens

### Brand colours
| token | value | use |
|---|---|---|
| ink | #1A1718 | text, primary buttons, logo |
| paper | #FAFAFA | page and canvas background |
| white | #FFFFFF | cards, panels |
| gray-100 / 200 / 300 | #F3F2F3 / #ECEAEB / #E8E6E7 | tracks, borders, hairlines |
| gray-500 (muted text) | #6B6768 (5.3:1 on paper) | secondary copy, eyebrows |
| gray-600 (faint text) | #757172 (4.6:1) | timestamps, counts, line numbers |
| gray-700 | #4A4647 | body copy on cards |
| sky-50 / 100 / 300 / 500 / 700 / 900 | #E7F7FF / #C8E9FA / #85C9EE / #46A5D8 / #1A84AE / #054761 | accent scale |
| sky text | #16759B (5.2:1 on white) | links, active nav text, accent text |
| agent pink | #C4519A, text #A23D80, soft #FDF0F9, border #F1B8DF | everything an agent did |
| seafoam / chartreuse | #B6F1E9 / #FFFFBE | footer gradient, notes, user avatar |
| night | #1E1824 | footer band |
| success | #3D9C70, text #2E7D59, soft #E6F5EE | Live, No problems, connected |

Gradients (the only ones): **sky band** `linear-gradient(180deg,#FAFAFA 0%,#C8E9FA 22%,#DDF1FC 60%,#FAFAFA 100%)`;
**footer** `linear-gradient(180deg,#FAFAFA 0%,#C8E9FA 30%,#B6F1E9 52%,#F1B8DF 72%,#1E1824 100%)`;
**quick-start wash** `#FAFAFA → #E7F7FF`.
**Grid background:** `background-image: linear-gradient(#EFEEEE 1px,transparent 1px), linear-gradient(90deg,#EFEEEE 1px,transparent 1px); background-size: 24px 24px` on #FAFAFA (dark: #1D1B1C on #100F0F).

### Radii, shadow, spacing
- Pills: 999 for buttons, nav, segmented controls, tabs, toasts, chips, inputs-with-icons (search).
- Cards 12; editor floating inspector 18; dialog 20; code/command blocks 14; form inputs 10; tree rows 10.
- Shadows: card `none` (1 px #E3E9EF border); floating `0 8px 28px rgba(26,23,24,.07), 0 1px 2px rgba(26,23,24,.04)`;
  framed screenshot `0 30px 80px rgba(5,71,97,.12), 0 2px 6px rgba(5,71,97,.06)`; dialog
  `0 24px 64px rgba(26,23,24,.16), 0 0 0 1px rgba(26,23,24,.06)`; dark floating `0 10px 30px rgba(0,0,0,.5)`.
- Spacing scale 4, 8, 12, 16, 20, 24, 32, 48, 56, 64, 96, 120. Site sections: 120 px padding, content 1200 wide.

### Buttons (site and app)
- **Primary:** pill, #1A1718 fill, #FAFAFA text, 6 px sky (#46A5D8) dot after the label, gap 10. Site 48 tall,
  padding 0 24, 17 px; small 36/14 px; app 34/13 px. Hover #373737.
- **Secondary:** pill, 1 px #1A1718 outline, transparent; hover white fill.
- **Ghost (app):** pill 32 tall, no border, 13/500 #373737, icon 15 muted.
- **Outline ghost (app theme menu):** ghost + 1 px border + white fill.
- On dark: primary inverts (#FAFAFA fill, #1A1718 text); secondary outline #C9C4C6.

---

## 3. Landing page (1440, sections top to bottom)
All copy below is final (from the README). Imagery generated with Blob media (gpt-image), saved in
`brand/img/`: `hero-diagram.png`, `card-code.png`, `card-hand.png`, `card-agent.png`
(1536×1024, background #F8F8F8, so display with `mix-blend-mode: multiply` on light cards or crop).

1. **Floating pill nav** (top 24, centred, three separate white pills 46 tall, 1 px #ECEAEB, gap 10):
   [lockup 26 px] · [PRODUCT (active: #E7F7FF bg, #16759B text) · DOCS · SYNTAX · GITHUB ★] · [Get started ● primary small].
   Links 12/500 uppercase +5% tracking. Sticky; on scroll add the floating shadow.
2. **Hero** (centred, 112 below nav): pixel badge "OPEN SOURCE · MIT · RUNS LOCALLY" (Geist Pixel 13, white pill,
   30 tall) → H1 **"Diagrams as code, drawn live"** Geist 300 120 px −5% → lead 21 px #373737 max 640:
   "Like Overleaf, for architecture diagrams: a small text language, a live editor where you type or drag, and an
   MCP server so your AI agent edits the same diagrams with you." (Overleaf stays a comparison in the lead, never the
   headline: the H1 says what Diagrammar is in its own words, and doesn't read as affiliated with another product.) → CTAs **Get started ●** (primary) + **Connect your agent**
   (secondary) → mono 12.5 note "Node.js 20+ · no Python, no Graphviz, no native build" → hero render
   `hero-diagram.png` 1240×560 cover.
3. **Sky band** (gradient above): framed editor screenshot (1200 wide, 16 radius, browser bar 40 tall with 3
   grey dots and `127.0.0.1:5178/d/infra/checkout-serverless` mono 12; use a screenshot of the re-skinned editor once built;
   until then `apps/site/media/editor-screenshot.png`, the 03 · Editor — light artboard at 2400×1500) → H2 "One diagram, three ways to edit it" + lead "Type in the code and the
   canvas updates as you type. Move things on the canvas and the code follows. Your agent does both." →
   **3 cards** (grid `repeat(auto-fit,minmax(340px,1fr))`, gap 20, #FCFCFC, image 260 tall, padding 8 28 28):
   - **Write it as code** — "A `.dg` file is a few readable lines in your repo: nodes, groups, edges and labels.
     The canvas redraws as you type, with diagnostics by line and column." — [Read the syntax ●]
   - **Edit it by hand** — "Drag, rename, connect or regroup on the canvas. Diagrammar writes small edits back
     into the source and keeps your comments and formatting." — [Open the editor ●]
   - **Let agents draw** — "Claude Code, Codex and Cursor create and edit the same diagrams through MCP. Their
     changes arrive live, marked with the agent's name, and any of them undoes." — [Connect your agent ●]
   Card titles Geist 300 32 px; small outline pill buttons.
4. **Agents** (grid background; 470 text column + live card):
   eyebrow MCP SERVER, H2 "Your agent draws on the same canvas", body "Claude Code, Codex and Cursor read and edit
   your diagrams through `diagrammar mcp`. Every tool result links to the live editor, and a person and an agent
   can work on one diagram at once without losing each other's changes." Tool list (mono 13 #16759B key, 14.5
   text, hairline rows): create_diagram, edit_diagram, read_diagram, update_diagram, import_diagram,
   render_diagram, search_icons, diagram_history (descriptions from the README's MCP tools table, shortened).
   Right: white card 680 tall = mini code pane (lines 18–31 of the checkout source, agent lines 20 and 31 pink)
   + grid canvas with AWS tiles (Checkout, Orders, order-events, Order worker, Stripe, Receipts) where Receipts
   has the pink ring + "Claude Code" badge and its edge + "SendEmail" pill are pink; floating pill toast
   "**Claude Code** added **Receipts** and 1 edge · 12s ago | Review | Undo". (Static mock in the site; could
   later be a looping SVG/Lottie.)
5. **The source is the diagram**: eyebrow THE LANGUAGE; H2; right copy "This is the whole file behind the AWS
   diagram. It sits in your repo, reads in a diff, and renders in CI with `diagrammar render`." Left (580): the
   full `docs/images/aws-web-app.dg` with line numbers, mono 11.5/18, syntax colours §4.3. Right: rendered
   diagram card ("aws-web-app.svg" + green "No problems" pill), 2×2 feature cards — **Boundaries that nest**
   (`kind:` aws-cloud › region › vpc › public and private subnets, drawn in the official style), **Real product
   icons** (`icon: aws:fargate` draws the current AWS icon, with an optional sublabel), **Edges that say what
   they are** (`->` arrow, `=>` thick, `..>` dashed, `style: dotted`, labels as pills), **Layout is automatic**
   (ELK lays it out. Dragging adds a `layout { }` block with the positions you chose) — and an ink terminal:
   `$ diagrammar render diagrams/aws-web-app.dg -o aws-web-app.svg` / `$ diagrammar check diagrams  # file:line:col, exit 1 on errors`.
6. **Official icons** (grid bg): H2 "The vendors' own, current icons"; copy "Current AWS, Azure, Google Cloud and
   Kubernetes architecture icons, plus Iconify's logos, devicon, simple-icons, lucide and mdi for everything else.
   Azure and Kubernetes ship inside Diagrammar; AWS and Google Cloud are fetched from the vendors the first time a
   diagram uses one (their terms don't allow bundling them), then cached for offline use." 4 cards (AWS "850+ icons incl. resources and groups · July 2026 package",
   Azure "600+ architecture icons · V25", Google Cloud "The 2025 icon system", Kubernetes "CNCF community icons ·
   Apache-2.0"), each a 3×2 grid of 64-tall #FAFAFA tiles with 36 px real icons from `packages/icons/sets`
   (exports in `brand/icons/`) and the syntax `[icon: aws:lambda]` in sky mono.
7. **Import · export**: H2 "Start from what you already have"; copy "Imports keep groups and nesting and leave
   notes on anything approximated. Exports work from the CLI, MCP, the HTTP API and the editor." Two rows of
   44-tall white pill chips with 22 px logos (`brand/logos/`): Import — Terraform, Kubernetes, Helm, Docker
   Compose, Mermaid, Graphviz DOT, draw.io; Export — SVG, PNG, draw.io, Mermaid, Excalidraw.
8. **Quick start** (wash): H2 "Running in two commands"; "Needs Node.js 20 or newer, and nothing else: no Python,
   no Graphviz, no native build." Ink terminal: `npx diagrammar init` / `npx diagrammar serve --open` /
   `→ editor on http://127.0.0.1:5178` (sky 300). Note: the first-run AWS / Google Cloud icon download, and from
   source (`git clone`, `pnpm install && pnpm -r build`, `node packages/cli/dist/cli.js serve`). Right: pill
   tabs Claude Code (active, ink) · Codex · Cursor · Claude Desktop · HTTP; cards with the README's exact configs
   (Claude Code command; `.cursor/mcp.json` / Claude Desktop JSON; `~/.codex/config.toml`), and the line
   "Then ask: *"Draw our checkout flow as a Diagrammar diagram"*. Any client can also use
   `http://127.0.0.1:5178/mcp` while `diagrammar serve` runs."
9. **Comparison**: H2 "Diagrammar and diagram-mcp-server"; the README's fairness paragraph; a table card (240 /
   1fr / 1fr, hairlines, header row #FAFAFA with the 18 px mark before "Diagrammar"): rows What the agent writes,
   How it's rendered, Install, Live editor, Source of truth, Person + agent at once, Inputs, Outputs, License
   (values from the README table).
10. **Footer**: 260 px footer gradient into night #1E1824; H2 72 px #FAFAFA "Draw it once. Keep editing it." with
    [Get started ●] (inverted) + [Star on GitHub] (outline #C9C4C6, GitHub glyph from simple-icons, not Lucide);
    hairline #352C3B; dark lockup 40 + "© 2026 Trinayaan Hariharan · MIT License"; columns PRODUCT (Editor, MCP
    server, Import and export, Icons), DOCS (Quick start, Syntax reference, Architecture, Diagramming skill),
    PROJECT (GitHub, Issues, MIT License), links 14 px #C9C4C6.

Responsive: cards and icon grids already use auto-fit; below 900 px stack the two-column sections, H1 → 64 px,
H2 → 40 px, nav collapses to [lockup] [menu pill] [Get started].

---

## 4. Editor re-skin (`apps/web`) — what changes vs the shipped editor (DESIGN.md)
Layout is unchanged (top bar, 232 file sidebar, 460 code pane, canvas with floating inspector/toolbar/zoom).

### 4.1 Tokens (replace §B of docs/DESIGN.md)
| token | light | dark |
|---|---|---|
| app bg (top bar, sidebar) | #FAFAFA | #151314 |
| panel (code pane, inputs, cards) | #FFFFFF | #1A1819 |
| canvas bg / grid line (1 px every 24, square grid, not dots) | #FAFAFA / #EFEEEE | #100F0F / #1D1B1C |
| floating surface | #FFFFFF | #1E1C1D |
| border (chrome + floating) | #ECEAEB | #2A2728 |
| hairline in panes | #F1F0F0 | #242122 |
| input border | #E3E1E2 | #332F30 |
| text | #1A1718 | #EDEBEC |
| text-secondary | #373737 | #CFCACC |
| text-muted | #6B6768 | #A19C9D |
| text-faint (≥4.5:1, also line numbers) | #757172 | #8E898A |
| segmented track / active | #F0EFEF / #FFFFFF | #232021 / #363233 |
| active tree row | #FFFFFF + 1 px border ring | #262324 + ring |
| **primary button** | #1A1718, text #FAFAFA, sky dot | #FAFAFA, text #1A1718, sky-300 dot |
| **accent** (selection, ports, focus, active tool, links) | #46A5D8 (strong #1A84AE) | #85C9EE (strong #46A5D8) |
| accent text / soft / border | #16759B / #E7F7FF / #C8E9FA | #A2D2EC / #13283A / #1F4A63 |
| **agent** (replaces violet) | #C4519A | #E58BC7 |
| agent text / soft / border | #A23D80 / #FDF0F9 / #F1B8DF | #EDC6E1 / #2A1A25 / #5A2E4C |
| success / text / soft | #3D9C70 / #2E7D59 / #E6F5EE | #5FC79A / #7ED3AC / rgba(95,199,154,.12) |
| edge label pill bg / border / text (canvas) | #FFFFFF / #E8E6E7 / #5E5A5B | #1C1A1B / #332F30 / #B5B0B1 |
Warning and danger stay as shipped. Shadows: §2.

### 4.2 Components
- **Top bar** 52 tall, bg app, 1 px border. Left: sidebar toggle (30 round icon button) · **mark 22 px +
  "diagrammar" Geist 400 16 px −3%** (replaces the indigo tile + "Diagrammar" 600) · divider · `infra /` faint +
  file 500 · status: green dot "Saved", or pink dot + "Changed by Claude Code" in agent text while unreviewed.
  Centre: **segmented pill** (track #F0EFEF, padding 3, radius 999; items 28 tall, padding 0 13, radius 999,
  icon 14 + 12.5/500; active white + shadow `0 1px 2px rgba(26,23,24,.08),0 0 0 1px rgba(26,23,24,.05)`).
  Right: avatars 26 (agent = pink + white sparkles; user = seafoam #B6F1E9 + ink initials) · theme menu as
  outline-ghost pill "Default ▾" · Import / Export ▾ ghost pills · sun/moon round icon · divider · **"Connect an
  agent" primary pill** (ink, plug 15, sky dot).
- **Sidebar:** search is a 34-tall pill with ⌘K keycap (radius 6). Tree rows 30 tall radius 10; active row
  white with a 1 px border ring and an accent-strong file icon; agent-editing badge 16 px pink circle.
  MCP card radius 14 with a green "Live" pill.
- **Code pane:** header 42 with the file name inside a 28-tall pill tab (track colour). Line numbers text-faint.
  Selected line bg accent-soft + accent-text number. **Agent lines bg agent-soft + 2 px inset agent bar + agent-text
  number.** Syntax colours §4.3.
- **Canvas:** square 24 px grid (not dots). Floating **toolbar is a pill** (46 tall, radius 999, tools 34 round,
  active tool filled sky-700 #1A84AE with white icon). **Zoom** pill 38 tall. **Toast** pill 38 tall:
  24 px pink avatar, "**Claude Code** added **Receipts** + 1 edge", divider, "Review" as an agent-soft pill,
  "Undo" plain pill. **Inspector** radius 18, header title Geist 400 15 px (not 600); inputs radius 10;
  shape grid sits in a 12-radius track with the selected cell white + accent-border ring; colour swatches 20 px
  circles from the new palette (§5.3) with "Auto" first.
- **Canvas states (§E of DESIGN.md)**: replace accent indigo with sky #46A5D8 and violet with agent pink.
  Selected = 1.5 px accent ring 5 px outside + ports (8 px, 1.5 accent border). Agent-changed = 1.5 px pink ring
  + 5 px agent-soft halo, a pink name badge 18 tall (light: white text; dark: #1A1718 text), pink edges, label
  pills agent-soft/agent-border/agent-text. Snap guides change from #EC4899 to sky-500.
- **Connect an agent dialog** (640 wide, radius 20, scrim rgba(26,23,24,.28)): title **Geist 300 34 px −3%**
  "Connect an agent"; description 14/1.55 muted. Steps with 22 px numbered circles (mono 11, #F0EFEF). Client
  cards 48 tall radius 14 with real logos (Claude, OpenAI, Cursor, VS Code, globe for HTTP); selected = sky
  border + 1 px sky ring + #F3FAFE + circle-check #1A84AE. Command blocks 46 tall radius 14, #FAFAFA, with a
  round white copy button. Status box radius 16, #F2FBF7, border #CDEBDD, green pulse dot, "Disconnect"
  white pill. Footer #FAFAFA: server icon + URL mono, "Syntax reference" secondary pill, "Done ●" primary pill.
  The Import dialog follows the same rules: 300-weight title, pill segmented source control, radius 14 boxes.

### 4.3 Syntax colours (light / dark) — warmer, matched to the palette
keyword #A23D80 / #EDC6E1 · id #16759B / #A2D2EC · string #2E7D59 / #AED8BF · attribute key #8E5B0D / #F0CE9E ·
attribute value #13707F / #9EDAE2 · operator #A84A16 / #F6CBB0 · punctuation = text colour · comment italic
#8A8586 / #8C8788.

---

## 5. Diagram theme `default` (packages/core/src/style.ts `THEME_DEFS`, colors.ts `PALETTE`)
Verified by re-rendering `aws-web-app.dg`, `refund-decision.dg` and the dark theme with today's renderer and
these values swapped in: `brand/diagram-theme/*.svg|png`.

### 5.1 THEME_DEFS
| field | default | dark |
|---|---|---|
| background | #FAFAFA | #151314 |
| text | #1A1718 | #EDEBEC |
| mutedText | #6B6768 | #A19C9D |
| nodeFill | #FFFFFF | #1E1C1D |
| nodeStroke (1.25) | #DAD6D7 | #3A3637 |
| groupFill / groupFillNested | #F5F4F4 / #FFFFFF | #191718 / #151314 |
| groupStroke | #E3E0E1 | #2E2A2B |
| groupText | #373737 | #CFCACC |
| edge | #9A9596 | #7E797A |
| edgeLabelBg / Border / Text | #FFFFFF / #E8E6E7 / #5E5A5B | #1C1A1B / #332F30 / #B5B0B1 |
| tileFill / tileGlyph | #F0EFEF / #373737 | #262324 / #CFCACC |
| brandTileFill / Stroke / Glyph | #FFFFFF / #E8E6E7 / #1A1718 | #FFFFFF / #332F30 / #1A1718 |
| person | #4A4647 | #B5B0B1 |
| noteFill / noteStroke / noteText | #FFFFE0 / #D6DA84 / #5E6414 | #2C2C1C / #6E6F30 / #E6E8A8 |
- Title: 20 px, weight 400 (was 18/600), letter-spacing −0.4. Node radius 12 (was 10); label 13/500 unchanged.
- Edge-label pills already radius h/2: keep. Arrowheads, routing, shapes unchanged.
- **Unchanged on purpose:** AWS category colours, provider group kinds table (aws-cloud, region, vpc, subnets,
  security-group, k8s-cluster, namespace, azure-rg), official icon tiles, Azure/GCP icons drawn as-is.
- mono and sketch themes untouched.

### 5.2 Palette (stroke · fill · label light | dark stroke · fill · label)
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
Every label colour is ≥ 5:1 on its fill. A coloured node still keeps a neutral label (as today); labels are for
coloured group titles.

---

## 6. Files
- `brand/mark*.svg`, `brand/lockup-*.svg`, `brand/wordmark.svg`, `brand/app-icon*.svg`, `brand/favicon-16.svg`, `brand/favicon-32.svg`
- `brand/img/` generated renders (hero-diagram, card-code, card-hand, card-agent); the editor artboard's export is the site's `apps/site/media/editor-screenshot.png`
- `brand/logos/` Iconify logos (formats, agents, Stripe); the site's vendor icons are exported by `apps/site/scripts/make-assets.mjs` (Azure, Kubernetes, from `packages/icons/sets`) and `vendor-icons.mjs` (AWS, Google Cloud, downloaded; not committed)
