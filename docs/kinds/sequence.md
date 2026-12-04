# Sequence diagrams (`kind sequence`)

Who calls whom, in what order: participants side by side, each with a lifeline running down, and messages as arrows
between lifelines, top to bottom in the order of their lines. Use it for a request's path through services, API call
chains, login/OAuth/payment handshakes, retries and timeouts. (For what connects to what without an order, use a graph.)

```
kind sequence                       # first line
title "Checkout"
autonumber                          # optional: number the messages (autonumber 10 starts at 10)

user: Shopper [shape: person]       # participants, left to right in the order declared
group aws "AWS" {                   # a box around some participants (boxes don't nest)
  api: API
  db: Orders [shape: cylinder]
}
stripe: Stripe [icon: logos:stripe]

user -> api: POST /checkout         # a call: solid line, filled arrow
api -> api: validate cart           # a self call: drawn as a loop
api -> db: insert order [activate]  # [activate]: an activation bar starts on the receiver
db ..> api: order id [deactivate]   # a reply: dashed, open arrow; [deactivate] ends the sender's bar
api -> stripe: charge [async]       # async: solid line, open arrow
alt "card ok" {                     # frames: alt, opt, loop, par, break, critical
  stripe ..> api: paid
} else "declined" {                 # more sections: } else … { (alt), } and … { (par), } option … { (critical)
  api ..> user: 402
}
loop "every 5s, up to 3 times" {
  api -> stripe: poll
}
note over api, db: one transaction  # note over one or more participants
note right of user: waits           # or left of / right of one
```

## Participants
- Declared like graph nodes (`id: Label [attrs]`), drawn as the head of a lifeline: any shape (`person` for people,
  `cylinder` for databases, `queue`), `icon`, `color`, `sublabel`. Left to right in declaration order; one first
  mentioned in a message without a declaration goes after the declared ones, so declare them all at the top.
- `group id "Label" [color: …] { … }` draws a box around the participants declared in it (an AWS account, a team, a
  trust boundary). Group kinds work (`[kind: aws-cloud]`).
- `mirror on` draws the heads again at the bottom (`mirror off` never; by default only long diagrams get them).

## Messages
| line | draws |
|---|---|
| `a -> b: text` | call: solid line, filled arrow |
| `a ..> b: text` | reply / return: dashed line, open arrow |
| `a -> b: text [async]` | async message: solid line, open arrow |
| `a -- b: text`, `a .. b: text` | solid or dashed line, no arrow |
| `a -> a: text` | self call: a loop on a's lifeline |
| `a <- b: text` | written the other way round: b to a |

- Order is line order: a message's row is where its line is. Ids are `from->to` (`#2`, `#3` for later messages
  between the same pair, counted in line order).
- Flags, alone in brackets and combinable with other attributes (`[activate, color: red]`):
  `activate` starts a bar on the receiver; `deactivate` ends the sender's latest bar (put it on the reply);
  `async` gives an open arrow; `create` draws the receiver's head where this message reaches it (the participant is
  created here); `destroy` ends the receiver's lifeline here with an ✕.
- Message attributes as on graph edges: `color`, `style` (solid | dashed | dotted), `arrow` (arrow | open | none …),
  `thickness`.
- `activate x` and `deactivate x` lines do the same as the flags, for bars that don't start or end on a message.
  Bars nest (a call into an active participant stacks a second bar).
- Keep labels short (an HTTP verb and path, a function call, "200 OK"); `\n` breaks a line; long ones wrap at ~240 px.

## Frames
```
alt "card ok" { … } else "declined" { … }    # alternatives (any number of } else sections)
opt "has coupon" { … }                       # optional
loop "every 5s" { … }                        # repeat
par "notify" { … } and "bill" { … }          # in parallel
break "out of stock" { … }                   # stop the flow here
critical "lock held" { … } option "timeout" { … }
```
The quoted label is the guard (drawn as `[card ok]`). Frames nest. A frame's id is what you name it (`loop retry "3 times" {`)
or its operator and a count (`alt1`, `loop2`), in line order; describe lists them. `[color: red]` colors the frame.

## Notes
`note over api: text`, `note over api, db: text` (spans them), `note left of api: text`, `note right of api: text`,
optionally `[color: amber]`. Notes are ids `note1`, `note2`… in line order.

## Layout
Automatic: columns are spaced to fit the message labels and notes between them; rows follow the lines. There is no
`direction` and no `layout { }` block (both are ignored, with a warning). To move a participant, reorder its
declaration line; to move a message, move its line.

## Editing with edit_diagram
- `add_edge` takes a place: `after` / `before` (a message, frame or note id), `index` (the position it gets
  among the messages, from 0, as describe numbers them: `[0]`, `[1]`…), or `in` (a frame id; with `section`, 0-based, for an earlier section). Without one it goes at the end.
- `move_edge {id, after|before|index|in}` moves a message; `reorder_node {id, before|after}` moves a participant (or a
  box) left or right.
- `add_frame {frame: "loop", label, around: [first, last]}` wraps messages in a frame (or give a place for an empty
  one); `update_frame {id, label, frame}`; `remove_frame {id}` keeps the messages (`keepMessages: false` drops them);
  `add_branch {frame, label, before}` starts a new section (`} else`) at a message; `remove_branch {frame, section}` removes a section's divider (sections count from 0,
  so 1 is the first `} else`); its messages join the section before.
- `add_note {participants, position, text}` (+ a place), `update_note {id, …}`, `remove_note {id}`.
- Ops apply in order, and message ids are positions: `a->b#2` is the second a->b message by line, so adding or
  moving an a->b message renumbers the others. Each op sees the ids the ops before it left; take ids from the latest
  summary, and anchor on messages that aren't repeated where you can.
- `update_edge {id, attrs: {activate: "true"}}` sets a flag (`null` removes it); `set {key: "autonumber", value: "on"}`.

## Tips
- 3–8 participants and up to ~30 messages read well; split long flows into several diagrams (one per phase).
- Declare every participant at the top, in the order the flow first reaches them; put the caller (a person) first.
- Show replies (`..>`) where they carry something (a token, an error); a fire-and-forget event is `[async]`.
- Use alt for success vs failure, loop for retries and polling, par for fan-out, and a note for an invariant.
