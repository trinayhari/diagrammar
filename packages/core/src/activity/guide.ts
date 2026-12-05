/** The reference agents read for `kind activity` (diagram_syntax {kind: "activity"}), and its examples. */
export const ACTIVITY_GUIDE = `# Activity diagrams (\`kind activity\`)

A process or workflow with swimlanes: who does each step, the hand-offs between roles, teams or systems, decisions
with guarded branches, and work that runs in parallel (fork/join). Each lane is a band across the whole drawing,
one per role, and every step sits in its lane's band. The flow runs left to right; \`direction down\` makes it run
top to bottom, with the lanes as columns.

\`\`\`
kind activity
title "Refund request"

lane customer "Customer" {
  start [shape: start]
  request: Request refund
}
lane support "Support" {
  review: Review request
  ok: Within policy? [shape: diamond]
}
lane finance "Finance" {
  refund: Issue refund
  done [shape: final]
}

start -> request -> review -> ok
ok -> refund: yes
ok -> request: no, ask for details
refund -> done
\`\`\`

## Statements
| statement | means |
|---|---|
| \`lane id "Title" { ... }\` | A swimlane: a role, team or system. Lanes are drawn in the order they're written, so put lanes that hand work to each other next to each other. Lanes don't nest. |
| \`id: Label\` inside a lane | A step (an action, drawn as a rounded box) done by that lane. Write it as a verb phrase: "Review request". |
| \`a -> b\`, \`a -> b: guard\` | Flow from one step to the next. The label on a branch out of a decision is its guard: \`ok -> refund: yes\`. Write edges after the lanes; chains (\`a -> b -> c\`) and fans (\`split -> a & b\`) work as in any diagram. |
| \`note1 .. step\` | A dashed line with no arrow, e.g. to attach a note. |

Directives (title, direction, theme, spacing), node and edge attributes, colors and comments are as in a graph
(see the main syntax guide). A lane takes color, fill and stroke: \`lane ops "Operations" [color: amber] {\`.

## Shapes for activities
| shape | draws | use for |
|---|---|---|
| (none: rounded) | rounded box | an action / step |
| \`start\` (alias \`initial\`) | filled dot | where the flow begins; its label isn't drawn |
| \`final\` (aliases \`end\`, \`stop\`) | bullseye | where the flow ends; its label isn't drawn |
| \`diamond\` | diamond | a decision (branches out, each with a guard) or a merge (branches back in) |
| \`fork\` or \`join\` (the \`bar\` shape; also \`sync\`) | solid bar across the flow | parallel work: one line in and several out (fork), or several in and one out (join). It stretches across the steps it connects. |
| \`note\` | folded note | a comment; attach it with \`..\` and it's drawn next to that step, in its lane |
| \`send\` / \`receive\` (aliases \`signal\` / \`accept\`) | arrow-ended box / notched box | sending a signal or message / waiting for one (an email, a webhook, a timer) |
| \`rect\`, \`document\`, \`cylinder\` | as in graphs | object nodes: a form, a document, a record |

The start, final and fork/join bar are the same UML marks as a state machine's pseudo-states, and are drawn the same.
They (and send/receive) belong to activity and state diagrams: a graph doesn't take them.

## Layout
- Automatic, with no pinned positions (a \`layout\` block is ignored). Order along the flow follows the edges: a
  step comes after what leads to it, and loops back (a retry, "ask for details") are drawn as lines going back.
  Steps in one lane at the same point of the flow stack inside the lane.
- To give a step to another role, move its line into that lane's block (edit_diagram: \`update_node {id, lane}\`).
- A step written outside every lane gets a warning and a band of its own before the lanes (above them, or left of
  them with \`direction down\`): usually it belongs in one, or an edge has a typo in an id.

## Editing with edit_diagram
- \`add_lane {id, label, members?}\`, \`update_lane {id, label?, attrs?}\`, \`remove_lane {id, keepMembers?}\`
  (lanes are the diagram's groups, so the group ops work on them too). \`remove_lane\` keeps the lane's steps by
  default, outside every lane: move them first with \`update_node {id, lane}\`, or pass \`keepMembers: false\`.
- \`set {key: "kind", value: "activity"}\` turns a graph's top-level groups into lanes (and back to groups).
- \`add_node {id, label, lane, attrs}\` adds a step to a lane; \`update_node {id, lane}\` moves one to another lane.
- \`add_edge {from, to, label}\` adds flow (the label is a guard). There's no \`move\`: layout is automatic.

## Tips
- 3–6 lanes and 8–25 steps read best. One lane per role, team or system that does something in the process.
- One \`start\`; one or more \`end\`s. Every branch out of a decision gets a guard.
- Pair every fork with a join, so parallel work comes back together.
- \`direction down\` suits many lanes, or a long flow.
- Exports: Mermaid has no swimlanes, so a Mermaid export is a flowchart with one subgraph per lane (and a
  \`%% diagrammar: kind activity\` comment that brings the lanes back on import); draw.io export uses draw.io's
  own swimlane shapes, and comes back as an activity diagram on import. To turn a Mermaid flowchart or draw.io diagram whose subgraphs are roles
  into lanes, import it with \`kind: "activity"\`.
`;

export const ACTIVITY_EXAMPLES: Record<string, { description: string; source: string }> = {
  'activity-refund': {
    description: 'Activity diagram: a refund request across Customer, Support and Finance lanes, with a decision and a loop back',
    source: `kind activity
title "Refund request"

lane customer "Customer" {
  start [shape: start]
  request: Request refund
  details: Add order details
  notified: Refund notice [shape: receive]
}
lane support "Support" {
  review: Review request
  ok: Within policy? [shape: diamond]
  reject: Send rejection [shape: send]
}
lane finance "Finance" {
  refund: Issue refund
  done [shape: final]
}

start -> request -> review -> ok
ok -> refund: yes
ok -> details: needs details
details -> review
ok -> reject: no
refund -> notified -> done
reject -> done
`,
  },
  'activity-onboarding': {
    description: 'Activity diagram: employee onboarding where IT and the hiring manager work in parallel (fork/join)',
    source: `kind activity
title "Employee onboarding"

lane hr "HR" {
  start [shape: start]
  offer: Offer accepted
  paperwork: Collect paperwork
  split [shape: fork]
  merged [shape: join]
  day1: First-day welcome
  done [shape: final]
}
lane it "IT" {
  laptop: Order laptop
  accounts: Create accounts
  n1: Needs the signed contract [shape: note]
}
lane manager "Hiring manager" {
  buddy: Assign a buddy
  plan: Write 30-day plan
}

start -> offer -> paperwork -> split
split -> laptop & accounts & buddy
buddy -> plan
laptop & accounts & plan -> merged
merged -> day1 -> done
n1 .. accounts
`,
  },
};
