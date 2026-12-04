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
  | 'icon';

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
];

export type EdgeStyle = 'solid' | 'dashed' | 'dotted';
export type ArrowHead = 'none' | 'arrow' | 'open' | 'diamond' | 'circle';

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
  /** Declared explicitly (true) or created by being referenced in an edge (false). */
  explicit: boolean;
  /** 1-based line of the declaration (or first reference). */
  line: number;
  attrs: Attrs;
}

export interface DiagramEdge {
  /** Stable id: "from->to", with "#2", "#3"... for repeats of the same pair. */
  id: string;
  from: string;
  to: string;
  label?: string;
  style: EdgeStyle;
  arrowStart: ArrowHead;
  arrowEnd: ArrowHead;
  color?: string;
  thickness: number;
  line: number;
  attrs: Attrs;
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
}

export interface IconData {
  /** Inner SVG markup. */
  body: string;
  width: number;
  height: number;
}

export type IconResolver = (name: string) => IconData | undefined;
