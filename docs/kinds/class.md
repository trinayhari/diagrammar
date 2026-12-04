# Class diagrams (`kind class`)

Object-oriented and domain models in UML: classes, interfaces and enums with their fields and methods, and how they
relate (inheritance, implementation, composition, aggregation, dependency, association) with multiplicities. Put
`kind class` on the first line: every node is then a class box with a name compartment, its fields, then its
methods. To draw an existing model, import it instead: import_diagram with from: "mermaid" (a classDiagram).

## Classes
```
kind class
title "Shapes"

Shape [abstract] {
  #name: string
  +area(): number
  +static count: int
}
Circle {
  -radius: number
  +area(): number
}
Drawable [interface] { +draw(ctx: Canvas): void }
Color [enum] { RED; GREEN; BLUE }          # one-line body: members split by ";"
Repo: Repo<T> [interface] {               # generics go in the label
  +find(id: string): T
}
Money [stereotype: value]                  # a class with no members yet
```
- `Name {` opens a class, one member per line, `}` on its own line closes it; `Name { a; b }` is a one-line body;
  `Name` alone is a class with no members. Attributes go before the brace: `Order [color: blue] {`.
- `[interface]`, `[enum]` and `[abstract]` stand alone; `[stereotype: entity]` sets any other stereotype. The
  stereotype is drawn «…» above the name; an abstract class's name is in italics. `interface Drawable {`,
  `enum Color {`, `abstract class Shape {` and `class Circle {` are read the same way.
- Generic classes keep a plain id and put the type parameters in the label: `Repo: Repo<T>`, `Page: Page<T, K>`.

## Members
- A field is `[visibility] name: type`; a method is `[visibility] name(params): returnType` (`()` makes it a
  method; the return type is optional). Enum values are bare names (`RED`).
- Visibility: `+` public, `-` private, `#` protected, `~` package. In a class body `#name` is a protected member,
  not a comment (a comment there needs a space: `# note`).
- `static` and `abstract` go before the name: `+static of(amount: Decimal): Money`, `+abstract area(): number`.
  Static members are drawn underlined, abstract ones in italics. Flags after the member also work:
  `+count: int [static, note: "cached"]`; `note: "…"` draws a short comment under the member.
- Write types the way the language does (`List<Order>`, `string[]`, `Map<K, V>`, `Promise<void>`).

## Relationships
```
Circle -> Shape [rel: extends]                 # inheritance: hollow triangle at the parent
Circle -> Drawable [rel: implements]           # realization: dashed, hollow triangle
Order -> OrderLine [rel: composes, from: "1", to: "1..*"]   # composition: filled diamond at the whole
Team -> Player [rel: aggregates, to: "0..*"]   # aggregation: hollow diamond at the whole
Order -> Clock [rel: depends]                  # dependency: dashed, open arrow
Customer -> Order: places [from: "1", to: "0..*"]          # association: open arrow (the default)
Student -- Course [from: "*", to: "*"]         # association without direction
```
- Write every relationship from the child, the whole or the user to the parent, the part or the thing used:
  `Child -> Parent [rel: extends]`, `Whole -> Part [rel: composes]`. The diagram draws the UML heads.
- `rel` is one of extends, implements, composes, aggregates, depends, associates (the default for an edge without
  one). `from` and `to` put a multiplicity or a role name by each end ("1", "0..1", "*", "1..*", "items").
- An edge label (`: places`) is the association's name. `arrow`, `start` and `style` still override the heads
  (`[arrow: triangle]`, `[start: hollow-diamond]`; these heads work in any diagram).

## Packages
Group classes into packages with groups:
```
group billing "billing" {
  Invoice { +total: Money }
  Payment
}
```

## Editing (edit_diagram)
Members are a class's rows: add_row {table: "Circle", name: "radius", type: "number", visibility: "-"},
add_row {table: "Circle", name: "area", params: "", type: "number", visibility: "+"} (params makes it a method;
static, abstract, note, after also work), update_row {table, name, newName, type, params, visibility, static, …}
and remove_row {table, name}. Set a stereotype with update_node {id, attrs: {interface: "true"}} or
{stereotype: "entity"}; relationships are add_edge {from, to, attrs: {rel: "extends"}}.

## Layout
Class diagrams read top down (`direction down` is the default): parents and interfaces sit above what extends or
implements them, wholes above their parts. Groups and pinned positions (`layout { }`) work as in graphs.

## Tips
- Show the members that explain the design (the public API, the fields that carry the model); leave out getters,
  setters and boilerplate. 4–12 classes per diagram reads best; split a big model by package.
- Put the abstraction (interface, base class) in the diagram whenever implementations share one, and use
  `[rel: implements]` / `[rel: extends]` rather than labelled plain lines.
- Use composes when the part can't exist without the whole (an order's lines), aggregates when it can (a team's
  players), and a plain association otherwise.

## Example
```
kind class
Animal [abstract] {
  +name: string
  +abstract speak(): string
}
Dog { +speak(): string }
Cat { +speak(): string }
Owner { +pets: List<Animal> }
Dog -> Animal [rel: extends]
Cat -> Animal [rel: extends]
Owner -> Animal: owns [rel: aggregates, from: "1", to: "0..*"]
```
