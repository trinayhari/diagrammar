/** Source position, 1-based line and column. */
export interface Pos {
  line: number;
  col: number;
}

export interface Diagnostic {
  severity: 'error' | 'warning';
  message: string;
  line: number;
  col: number;
  endCol?: number;
  /** A short hint on how to fix it, written for both humans and agents. */
  hint?: string;
}

export type Direction = 'right' | 'down' | 'left' | 'up';

export type Shape =
  | 'rect'
  | 'rounded'
  | 'circle'
  | 'ellipse'
  | 'diamond'
  | 'cylinder'
  | 'person'
  | 'cloud'
  | 'hexagon'
  | 'document'
  | 'queue'
  | 'note'
  | 'parallelogram'
  | 'stadium'
  | 'text'
  | 'icon'
  | 'table'
  | 'class'
  | 'start'
  | 'final'
  | 'choice'
  | 'bar'
  | 'history'
  | 'deep-history'
  // Activity diagrams' signals: send (arrow-ended pentagon) and receive / accept event (notched box). Their start,
  // final and fork/join bar are the state machine's pseudo-state shapes (the same UML notation).
  | 'send'
  | 'receive';

export const SHAPES: Shape[] = [
  'rect',
  'rounded',
  'circle',
  'ellipse',
  'diamond',
  'cylinder',
  'person',
  'cloud',
  'hexagon',
  'document',
  'queue',
  'note',
  'parallelogram',
  'stadium',
  'text',
  'icon',
  'table',
  'class',
  'start',
  'final',
  'choice',
  'bar',
  'history',
  'deep-history',
  'send',
  'receive',
];

export type EdgeStyle = 'solid' | 'dashed' | 'dotted';
/**
 * Line ends. The last five are crow's-foot (ER) cardinalities, drawn at the entity they describe: `one` (exactly one,
 * two bars, Mermaid `||`), `zero-or-one` (bar and circle, `|o`), `many` (a crow's foot alone), `one-or-many` (`}|`) and
 * `zero-or-many` (`}o`).
 */
export type ArrowHead =
  | 'none'
  | 'arrow'
  | 'open'
  | 'diamond'
  | 'circle'
  | 'one'
  | 'zero-or-one'
  | 'many'
  | 'one-or-many'
  | 'zero-or-many'
  // UML: a hollow triangle (inheritance, realization) and a hollow diamond (aggregation); `diamond` is filled.
  | 'triangle'
  | 'hollow-diamond';

/** A row of a table node (a column of a database table): `email: text [unique, note: "login"]`. */
export interface TableRow {
  name: string;
  /** The column's type as written (`uuid`, `varchar(255)`, `text[]`), or undefined. */
  type?: string;
  pk?: boolean;
  fk?: boolean;
  unique?: boolean;
  /** Nullable (`[null]`). */
  nullable?: boolean;
  /** A short comment, drawn under the row. */
  note?: string;
  /** A class member's visibility (kind class): + public, - private, # protected, ~ package. */
  visibility?: '+' | '-' | '#' | '~';
  /** A method's parameters as written between its parentheses (`ctx: Canvas`, or ""); undefined for a field. */
  params?: string;
  /** A static member (drawn underlined). */
  static?: boolean;
  /** An abstract member (drawn in italics). */
  abstract?: boolean;
  /** 1-based source line. */
  line: number;
}

export type Attrs = Record<string, string>;

export interface DiagramNode {
  id: string;
  label: string;
  /** Group the node is declared in, or null for top level. */
  parent: string | null;
  shape: Shape;
  icon?: string;
  /** A second, smaller line under the label (`[sublabel: "ECS Fargate ×4"]`): a version, a count, a resource kind. */
  sublabel?: string;
  color?: string;
  fill?: string;
  stroke?: string;
  textColor?: string;
  width?: number;
  height?: number;
  link?: string;
  note?: string;
  /**
   * A table's rows, from the node's `{ … }` body (`users { id: uuid [pk] }`); set exactly when the shape is table.
   * Edges reference a row as `table.row`. Also a class's members (shape class, always set in kind class), and a
   * state's activity lines (`entry / start timer`, kind state, only with a body).
   */
  rows?: TableRow[];
  /**
   * A class's stereotype (kind class): "interface", "enum", "abstract" or one of the writer's own ("entity"), drawn
   * «…» above its name.
   */
  stereotype?: string;
  /**
   * Where a choice pseudo-state's label goes, out of the way of the flow through its diamond: beside it ("right",
   * when the diagram flows up or down) or above it ("top", flowing left or right). Set by the parser.
   */
  labelSide?: 'right' | 'top';
  /** Declared explicitly (true) or created by being referenced in an edge (false). */
  explicit: boolean;
  /** 1-based line of the declaration (or first reference). */
  line: number;
  attrs: Attrs;
  /** In a `kind c4` diagram, the element a node with a `c4` attribute is (person, system, container…). */
  c4?: C4Element;
  /** In a `kind mindmap` diagram, where the topic sits in the outline. */
  topic?: MindmapTopic;
}

/** C4 element types (`[c4: container-db]`): the C4 model's people, software systems, containers and components. */
export type C4Type =
  | 'person'
  | 'system'
  | 'system-db'
  | 'system-queue'
  | 'container'
  | 'container-db'
  | 'container-queue'
  | 'component'
  | 'component-db'
  | 'component-queue';

export interface C4Element {
  type: C4Type;
  /** Outside the system being described (drawn grey): `[c4: system, external: true]` or `[c4: system-ext]`. */
  external: boolean;
  /** Technology, drawn as "[Container: tech]". */
  tech?: string;
  /** One-line responsibility, drawn under the name. */
  description?: string;
}

export interface MindmapTopic {
  /** The topic it hangs off, or null for the central topic. */
  parent: string | null;
  /** 0 for the central topic, 1 for its branches, and so on. */
  depth: number;
  /** Index of the first-level branch it belongs to (its color), -1 for the central topic. */
  branch: number;
}

export interface DiagramEdge {
  /**
   * Stable id: "from->to" as the ends are written, with "#2", "#3"... for repeats of the same pair. An edge between
   * rows keeps them: "orders.user_id->users.id".
   */
  id: string;
  from: string;
  to: string;
  /** The row of `from` (a table) the edge starts at, when it was written `table.row`. */
  fromRow?: string;
  /** The row of `to` the edge ends at. */
  toRow?: string;
  label?: string;
  /** Text drawn by the edge's start and end (`[from: "1", to: "0..*"]`): multiplicities, role names. */
  fromLabel?: string;
  toLabel?: string;
  /**
   * A UML relationship (`[rel: extends]`): extends, implements, composes, aggregates, depends or associates. It
   * sets the heads and the line style; laid out parent above child for extends and implements.
   */
  rel?: string;
  style: EdgeStyle;
  arrowStart: ArrowHead;
  arrowEnd: ArrowHead;
  color?: string;
  thickness: number;
  line: number;
  attrs: Attrs;
  /** In a `kind c4` diagram, the technology of a relationship (`[tech: HTTPS]`), drawn as "[HTTPS]" under its label. */
  tech?: string;
}

export interface DiagramGroup {
  id: string;
  label: string;
  parent: string | null;
  color?: string;
  fill?: string;
  stroke?: string;
  /** Icon drawn at the left of the group's header, e.g. aws:group-vpc for an AWS-style VPC boundary. */
  icon?: string;
  /**
   * A boundary drawn in a vendor's style (`aws-cloud`, `region`, `az`, `vpc`, `public-subnet`, `private-subnet`,
   * `security-group`, `k8s-cluster`, `namespace`, `azure-rg`, `gcp-project`); see kinds.ts. Implies its official
   * header icon unless `icon` overrides it.
   */
  kind?: string;
  /** Declared with `lane` (a swimlane of an activity diagram) rather than `group`. */
  lane?: boolean;
  line: number;
  attrs: Attrs;
}

export interface Point {
  x: number;
  y: number;
}

export interface Diagram {
  /**
   * What the file draws, from its `kind` line (`kind er`): "graph" (the default, node-and-edge diagrams) or another
   * kind in DIAGRAM_KINDS (diagramKinds.ts).
   */
  kind: string;
  /** True when a valid `kind` line set `kind`. */
  kindSet?: boolean;
  title?: string;
  direction: Direction;
  /** The `theme` directive's theme, or "default" when there's none (or it names no theme). */
  theme: string;
  /** True when a valid `theme` directive set `theme`; editors may then pick a theme of their own otherwise. */
  themeSet?: boolean;
  /** Spacing multiplier, 1 is the default. */
  spacing: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  groups: DiagramGroup[];
  /** Manually pinned node positions (top-left corner) from the layout block. */
  positions: Record<string, Point>;
  diagnostics: Diagnostic[];
  /** Kind sequence: the messages' order, frames, notes, activations and numbering (sequence/model.ts). */
  sequence?: SequenceModel;
}

/** The fragment operators a sequence diagram's frames take (`alt "card ok" {`). */
export type FrameOp = 'alt' | 'opt' | 'loop' | 'par' | 'break' | 'critical';

/** A frame (combined fragment) of a sequence diagram: `alt "card ok" { … } else "declined" { … }`. */
export interface SequenceFrame {
  /** The id written after the operator (`loop retry "3 times" {`), else the operator and a count: alt1, loop2. */
  id: string;
  op: FrameOp;
  /** The guard or name of the first section ("card ok"). */
  label?: string;
  /** Enclosing frame, or null. */
  parent: string | null;
  line: number;
  endLine: number;
  /** The `} else "…" {` sections after the first (`and` for par, `option` for critical). */
  branches: { label?: string; line: number }[];
  color?: string;
}

export type NotePosition = 'over' | 'left of' | 'right of';

/** A note of a sequence diagram: `note over api, db: one transaction`. */
export interface SequenceNote {
  /** note1, note2… in source order. */
  id: string;
  position: NotePosition;
  participants: string[];
  text: string;
  line: number;
  color?: string;
}

/** One thing that happens, in source order. Rows of the drawing follow these. */
export type SequenceStep =
  | { type: 'message'; edge: string; line: number }
  | { type: 'note'; note: string; line: number }
  | { type: 'activate' | 'deactivate'; participant: string; line: number }
  | { type: 'frame'; frame: string; line: number }
  | { type: 'branch'; frame: string; index: number; line: number }
  | { type: 'end'; frame: string; line: number };

export interface SequenceModel {
  /** The number of the first message when `autonumber` is on (`autonumber` alone starts at 1). */
  autonumber?: number;
  /** `mirror on|off`: draw the participants again at the bottom. Undefined is automatic (tall diagrams). */
  mirror?: boolean;
  /** Participant ids, left to right: declaration (or first-mention) order, each group's members kept together. */
  participants: string[];
  steps: SequenceStep[];
  frames: SequenceFrame[];
  notes: SequenceNote[];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EdgeRoute {
  points: Point[];
  /** Center of the edge label, when it has one. */
  label?: Box;
}

export interface Layout {
  /**
   * Size of the drawing: what layoutBounds covers plus a 12 px margin on each side (kept up to date when
   * applyPinned moves nodes). Pinned nodes can sit at negative coordinates, so take the origin from
   * layoutBounds, as renderSvg's viewBox does.
   */
  width: number;
  height: number;
  nodes: Record<string, Box>;
  groups: Record<string, Box>;
  edges: Record<string, EdgeRoute>;
  /** What some diagram kinds draw besides nodes, groups and edges (lifelines, frames, notes…); graphs have none. */
  extras?: LayoutExtras;
}

/**
 * Drawing parts beyond nodes, groups and edges, for kinds that need them (sequence diagrams). Every box is absolute,
 * like the layout's own. Renderers and exporters draw what's here; layoutBounds covers it.
 */
export interface LayoutExtras {
  /** Vertical (or any) guide lines: a participant's lifeline, dashed. `end: 'cross'` draws an X (destroyed). */
  lines?: { id: string; owner: string; points: Point[]; dashed?: boolean; end?: 'cross' }[];
  /** Narrow bars on a line: activations. `owner` is the node whose line it sits on. */
  bars?: { id: string; owner: string; box: Box }[];
  /**
   * Labelled frames: `op` is shown in the corner tab, `label` beside it (as a guard, `[label]`), and each divider
   * is a dashed line across the frame starting a further section with its own label.
   */
  frames?: { id: string; op: string; label?: string; box: Box; tab: Box; dividers: { y: number; label?: string }[]; color?: string }[];
  /** Notes: a folded-corner box with wrapped text. */
  notes?: { id: string; box: Box; lines: string[]; color?: string }[];
  /** Nodes drawn a second time (a participant's head at the bottom of its lifeline). */
  copies?: { id: string; owner: string; box: Box }[];
  /** Numbers drawn on edges (autonumber), centred at `at`. */
  badges?: { owner: string; at: Point; text: string }[];
}

export interface IconData {
  /** Inner SVG markup. */
  body: string;
  width: number;
  height: number;
}

export type IconResolver = (name: string) => IconData | undefined;
