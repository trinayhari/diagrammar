# @diagrammar/core

The [Diagrammar](https://github.com/trinayhari/diagrammar) diagram language: parser with agent-friendly
diagnostics, structured edit operations, ELK layout, SVG renderer, and import/export (Terraform, Kubernetes,
Docker Compose, Mermaid, Graphviz DOT, draw.io in; draw.io, Mermaid, Excalidraw out). Isomorphic: it runs in the
browser and in Node, with no DOM or Node APIs.

```ts
import { render, applyEdit } from '@diagrammar/core';

const source = 'user: Shopper [shape: person]\nuser -> api: HTTPS\n';
const { svg, diagnostics } = await render(source);
const next = applyEdit(source, { op: 'add_node', id: 'db', label: 'Orders', attrs: { shape: 'cylinder' } });
```

Icons are resolved through an `IconResolver` you pass in, so the package has no icon data. The language
reference is [docs/SYNTAX.md](https://github.com/trinayhari/diagrammar/blob/main/docs/SYNTAX.md); the API is
described in [docs/ARCHITECTURE.md](https://github.com/trinayhari/diagrammar/blob/main/docs/ARCHITECTURE.md).
Most people want the [`diagrammar`](https://www.npmjs.com/package/diagrammar) CLI, editor and MCP server instead.

MIT © Trinayaan Hariharan.
