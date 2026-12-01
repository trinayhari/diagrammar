/** The first-run diagram: a tour of the language, written in the language. */
export const WELCOME_SOURCE = `# Welcome to FlowDraft: diagrams as code.
# Edit this text and the diagram follows.
# Drag, double-click or connect in the diagram
# and this text follows.

title "Welcome to FlowDraft"
direction down

# Nodes: id, then ": label", then [attributes]
you: You [shape: person]
agent: AI agent [icon: lucide:bot, color: purple]

# Groups draw a boundary around nodes
group editor "This editor" [color: blue] {
  code: Code
  canvas: Canvas
}

file: welcome.fd [shape: document, color: amber]
out: SVG · PNG [shape: stadium, color: green]

# Edges: ->  ..> dashed  => thick  <-> both ways
you -> code: types
you -> canvas: drags
code <-> canvas: in sync
editor -> file: saves
agent ..> file: edits over MCP
file => out: export
`;
