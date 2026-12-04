# State machines (`kind state`)

The states something moves through and the events that move it: an order's or a job's lifecycle, a subscription,
a ticket, UI and protocol states. Put `kind state` on the first line: every node is a state (a rounded box), every
edge a transition. To draw an existing machine, import it instead: import_diagram with from: "stepfunctions" (AWS
Step Functions: Amazon States Language JSON, or a SAM / CloudFormation template) or from: "mermaid" (a
stateDiagram).

## States and transitions
```
kind state
title "Job"

[*] -> queued                          # [*] as a source: the start
queued -> running: start
running -> running: tick / count++     # a self-transition
running -> failed: error [retries >= 3] / page on-call
running -> succeeded: done
failed -> queued: retry
succeeded -> [*]                       # [*] as a target: a final state
failed -> [*]

running: Running {                     # activities, drawn under the name
  entry / start timer
  do / poll worker
  exit / stop timer
}
```
- A state is declared like any node (`queued`, `running: Running [color: blue]`) or just used in a transition.
- A transition's label is `event [guard] / action`, all three optional: `submit`, `[total > 100]`,
  `timeout / retry++`. Brackets in a label are its guard; attributes go last: `a -> b: error [n > 3] [color: red]`.
- `[*]` is the start when it's a transition's source and a final state when it's its target. Inside a composite
  state (a group) it's that composite's own start and end.
- A state's `{ … }` body lists its activities, one per line: `entry / …`, `do / …`, `exit / …` or any text.

## Pseudo-states
```
check [choice]                 # a small diamond; its transitions carry the guards
check -> approved: [score > 700]
check -> rejected: [else]
split [fork]                   # a bar: one transition in, several out
merge [join]                   # a bar: several in, one out
resume [history]               # H (deep-history: H*)
```
`[choice]`, `[fork]`, `[join]`, `[history]` and `[deep-history]` stand alone (or `[shape: choice]`). A choice's
label, when it isn't its id, is drawn under the diamond: `check: "Credit OK?" [choice]`.

## Composite states and concurrent regions
```
group active "Active" {
  [*] -> browsing
  browsing -> checkout: buy
}
idle -> active: login          # into the composite (to its [*])
active -> idle: logout         # out of it, from any state inside
group printing "Printing" {    # two or more groups inside a composite are concurrent regions (dashed)
  group paper "Paper" {
    [*] -> feeding
  }
  group ink "Ink" {
    [*] -> heating
  }
}
```
A group is a composite state, drawn as a state with its own states inside; an edge to or from the group is a
transition into or out of the composite.

## Notes
A note is a node of its own with a dotted line: `oncall: "pages on-call" [shape: note]` then `oncall .. failed`.

## Editing (edit_diagram)
add_edge {from: "[*]", to: "queued"} adds a start transition (pass group: "active" to put it inside a composite);
edge ids keep `[*]` as written: `[*]->queued`, `failed->[*]`. Activities are rows: add_row {table: "running",
name: "entry / start timer"}, remove_row {table, name}. Turn a state into a choice with update_node {id, attrs:
{choice: "true"}}. The start and final nodes are `_start` / `_end` (`active._start` inside group active).

## Layout
States flow top down (`direction down`, the default); `direction right` reads like a timeline. Self-transitions
loop beside the state. Pinned positions (`layout { }`) work as in graphs.

## Tips
- Name states as statuses (`pending`, `paid`, `shipped`), transitions as events (`pay`, `ship`, `cancel`).
- Show the failure and cancel paths; they're usually what the reader is after.
- Use a composite state for a phase with its own sub-steps, and a choice where one event can lead to different
  states depending on data.

## Example
```
kind state
[*] -> draft
draft -> review: submit
review -> check: decide
check [choice]
check -> published: [approved]
check -> draft: [changes requested] / notify author
published -> archived: archive
archived -> [*]
```
