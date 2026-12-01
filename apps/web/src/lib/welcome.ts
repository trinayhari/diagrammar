/**
 * The first-run diagram: a tour of the language, written in the language. Its layout block is hand-placed
 * (a compact two-row picture that fits the preview pane at ~100%) and doubles as the example of pinning.
 */
export const WELCOME_SOURCE = `# Welcome to Diagrammar: diagrams as code.
# Edit this text and the diagram follows.
# Drag, double-click or connect in the diagram
# and this text follows.

title "Welcome to Diagrammar"
direction right

# Nodes: id, then ": label", then [attributes]
you: You [shape: person]
agent: AI agent [icon: lucide:bot, color: purple]

# Groups draw a boundary around nodes
group editor "This editor" [color: blue] {
  code: Code [icon: lucide:code]
  canvas: Canvas [icon: lucide:mouse-pointer-2]
}

file: welcome.dg [shape: document, color: amber]
out: SVG · PNG [shape: stadium, color: green]

# Edges: ->  ..> dashed  => thick  <-> both ways
you -> editor: types & drags
code <-> canvas: in sync
editor -> file: saves
agent ..> file: edits over MCP
file => out: export

# Dragged nodes keep their position here;
# remove an entry to auto-layout it again.
layout {
  you: 12, 44
  code: 230, 52
  canvas: 382, 52
  agent: 50, 222
  file: 287, 233
  out: 500, 239
}
`;
