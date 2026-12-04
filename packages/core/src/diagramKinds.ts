/**
 * Diagram kinds: what a whole `.dg` file draws, chosen with the `kind` line at the top (`kind er`). `graph` (the
 * default, no line needed) is the node-and-edge diagram: architecture, infrastructure, flowcharts, data flows, org
 * charts. Every other kind adds its own statements and, where ELK doesn't fit, its own layout and drawing.
 *
 * This list is what agents read to pick a kind (the "Choosing a kind" table in the syntax guide, `diagram_syntax`),
 * and what the parser accepts. Add a kind here when it's implemented, with its reference in `KIND_GUIDES` (guide.ts).
 */
export interface DiagramKindInfo {
  /** The word after `kind`. */
  name: string;
  /** What it's called in prose: "ER diagram (database schema)". */
  title: string;
  /** When to pick it: the questions and requests it answers, written for an agent choosing a kind. */
  when: string;
}

export const DIAGRAM_KIND_INFO: DiagramKindInfo[] = [
  {
    name: 'graph',
    title: 'Graph (default)',
    when: 'Architecture, infrastructure and cloud diagrams, data flows, pipelines, flowcharts and decision trees, dependency maps, org charts: things and how they connect.',
  },
  {
    name: 'er',
    title: 'ER diagram (database schema)',
    when: 'Database schemas and data models: tables, their columns, primary and foreign keys, and how tables reference each other (one-to-many, many-to-many). "Draw our schema", "how do orders relate to users". Import existing SQL DDL or a folder of migrations with import_diagram (from: "sql"), or a Mermaid erDiagram.',
  },
  {
    name: 'sequence',
    title: 'Sequence diagram',
    when: "How parts interact over time: a request's path through services, API call chains, login/OAuth/payment handshakes, retries and timeouts, who calls whom in what order. Messages are drawn top to bottom in line order, with alt/loop/par frames, notes and activations; from code, logs or traces of one flow, or a Mermaid sequenceDiagram.",
  },
  {
    name: 'class',
    title: 'Class diagram (UML)',
    when: 'Object-oriented and domain models: classes, interfaces and enums with their fields and methods, and how they relate: inheritance (extends), implementation, composition and aggregation, dependencies and associations with multiplicities ("1", "0..*"). "Draw the domain model", "how do these classes fit together", design patterns. Import a Mermaid classDiagram with import_diagram. For database tables and foreign keys pick er instead.',
  },
  {
    name: 'state',
    title: 'State machine',
    when: 'Lifecycles and state machines: the statuses something moves through (an order, a job, a subscription, a ticket) and the events, guards and actions that move it, UI and protocol states, retries and failure paths. "What states can an order be in", "draw the job lifecycle". Import AWS Step Functions (Amazon States Language JSON, or a SAM/CloudFormation template) with import_diagram (from: "stepfunctions"), or a Mermaid stateDiagram. For a process of steps and decisions without states, a graph flowchart is simpler.',
  },
  {
    name: 'c4',
    title: 'C4 model (software architecture at one zoom level)',
    when: 'Software architecture for stakeholders at one zoom level, C4 model style: a system context (people and software systems), the containers inside one system (apps, databases, queues), or the components inside one container; each element with its technology and a one-line responsibility. Also from Mermaid C4Context/C4Container/C4Component.',
  },
  {
    name: 'mindmap',
    title: 'Mind map',
    when: 'Brainstorms, topic breakdowns, outlines, study notes and hierarchies of ideas around one central topic, written as an indented outline (not systems, flows or anything with arrows). Also from Mermaid mindmap.',
  },
  {
    name: 'activity',
    title: 'Activity diagram (swimlanes)',
    when: 'Business processes and workflows where roles, teams or systems take turns: who does which step, hand-offs between teams, approvals and rejections, parallel work that splits and joins (fork/join). One swimlane per role, team or system. Answers "who does what, in what order?", "how does a refund / onboarding / release get approved?". From a written procedure, a runbook, a BPMN or UML activity sketch, or a flowchart whose groups are roles.',
  },
];

export const DIAGRAM_KINDS: string[] = DIAGRAM_KIND_INFO.map((k) => k.name);

export function isDiagramKind(name: string | undefined): boolean {
  return !!name && DIAGRAM_KINDS.includes(name);
}
