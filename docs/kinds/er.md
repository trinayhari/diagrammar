# ER diagrams (`kind er`)

Database schemas and data models: tables with their columns and keys, and the relationships between them, drawn
with crow's-foot cardinality. Put `kind er` on the first line. Every node is a table; a table lists its columns
in a `{ … }` body, and each relationship is an edge from a foreign-key row to the row it references.
To draw an existing database, import it instead of writing it: import_diagram with from: "sql" (a .sql file of
CREATE TABLE statements, or a folder of migrations) or from: "mermaid" (an erDiagram).

## Tables
```
kind er
title "Billing"

users: Users {
  id: uuid [pk]
  email: text [unique, note: "lower-cased"]
  team_id: uuid [fk]
  deleted_at: timestamptz [null]
}
teams { id: uuid [pk]; name: text }      # a short table on one line: rows split by ";"
```
- `id: Label {` opens a table (the label is optional: `users {`); each row on its own line; `}` on its own line
  closes it. Node attributes go before the brace: `users: Users [color: blue, icon: lucide:user] {`.
- A row is `name: type [flags]`. Write the type as the database spells it (`varchar(255)`, `numeric(10, 2)`,
  `text[]`); quote a name with spaces (`"first name": text`). The type is optional (`id [pk]`).
- Row flags: `pk` (primary key), `fk` (foreign key), `unique`, `null` (nullable; drawn as `type?`, and
  `deleted_at: timestamptz?` means the same), and
  `note: "…"` (a short comment drawn under the row). Flags combine: `[pk, fk]`, `[fk, null]`.
- Rows are drawn name left, type right, PK / FK / UK badges at the far right, the primary key in bold.
- A node with a body is a table in any diagram, so a graph can show a table too.

## Relationships
```
users.team_id -> teams.id                # many users to one team (the default)
orders.user_id -> users.id: places       # labelled
profiles.user_id -> users.id             # user_id [pk, fk] (the whole key) or [unique]: one-to-one
orders.coupon_id -> coupons.id           # coupon_id [fk, null]: zero or one coupon
employees.manager_id -> employees.id     # self reference
post_tags.post_id -> posts.id            # a join table makes many-to-many
orders -> users                          # table to table, when no column says it
orders.user_id -> users.id [card: "1..n:1"]
```
- Write the edge from the row holding the foreign key to the row it references (`child.fk -> parent.pk`). An end
  `table.row` attaches the line to that row; a plain table id attaches it to the table's header.
- Cardinality is drawn in crow's-foot notation, chosen from the rows: the referencing end is "zero or many", or
  "zero or one" when the FK row is `unique` (or the table's whole primary key); the referenced end is "exactly
  one", or "zero or one" when the FK row is `null`. `a <-> b` is many-to-many.
- `card: "from:to"` sets both ends: each side is `1` (exactly one), `0..1`, `1..n` or `0..n` (`*` and `n` also
  mean 0..n); or `many-to-one`, `one-to-many`, `one-to-one`, `many-to-many`. `arrow` and `start` set one end:
  `one`, `zero-or-one`, `many`, `one-or-many`, `zero-or-many` (these work in any diagram).
- A solid line is an identifying relationship; a dashed one (`..`, `..>`) non-identifying, as in Mermaid.
- Edge ids keep the rows: `orders.user_id->users.id`.

## Editing (edit_diagram)
add_row {table, name, type, pk, fk, unique, nullable, note, after}, update_row {table, name, newName, …} (a renamed
row's edges follow) and remove_row {table, name} (removes its edges too). add_edge takes `table.column` ends.
rename_node and remove_node carry a table's `table.column` edges with it.

## Layout
Tables flow left to right (`direction right`, the default), each relationship's line leaving and entering at its
rows; referencing tables sit left of the tables they reference. `direction down` stacks them top to bottom, the
lines running down their left sides. Groups work as in graphs (a schema, a service's
tables), and so do pinned positions (`layout { }`).

## Tips
- Show the columns that explain the model: keys, foreign keys and the few that matter; leave out audit columns
  unless asked. 4–15 tables per diagram reads best; split a big schema by area.
- Mark every FK row `[fk]` and give it an edge; mark nullable FKs `[null]` so the "zero or one" shows.
- Name tables as the database does (`order_items`); give a label only when it adds something.

## Example
```
kind er
customers { id: uuid [pk]; email: text [unique] }
orders {
  id: bigint [pk]
  customer_id: uuid [fk]
  placed_at: timestamptz
}
order_items {
  order_id: bigint [pk, fk]
  product_id: uuid [pk, fk]
  quantity: int
}
products { id: uuid [pk]; name: text }
orders.customer_id -> customers.id: places
order_items.order_id -> orders.id
order_items.product_id -> products.id
```
