import { describe, expect, it } from 'vitest';
import { highlightSource } from '../src/lib/highlight';

const strip = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

describe('highlightSource', () => {
  const samples = [
    'flowchart LR\n  A[Customer] -->|places order| B(Order service)\n  B --> C{In stock?}\n  C -->|yes| D[(Inventory DB)]\n  B -.-> F>Email receipt]\n  subgraph Warehouse\n    D\n  end\n  %% a comment\n  classDef hot fill:#fee,stroke:#c00',
    'digraph G {\n  a -> b [label="x & y"];\n}',
    'services:\n  web:\n    image: nginx:1.27\n    depends_on: [api]',
    'resource "aws_s3_bucket" "b" {\n  bucket = "photos"\n}',
    '<mxfile><diagram name="Page-1"><mxGraphModel/></diagram></mxfile>',
    'odd <script>"unterminated',
  ];
  it('never changes the text, only wraps it', () => {
    for (const s of samples) expect(strip(highlightSource(s))).toBe(s);
  });
  it('colours Mermaid keywords, arrows and ids', () => {
    const h = highlightSource('flowchart LR\n  A[Customer] -->|places order| B(Order service)');
    expect(h).toContain('<span class="tok-kw">flowchart</span> <span class="tok-val">LR</span>');
    expect(h).toContain('<span class="tok-id">A</span><span class="tok-punct">[</span>Customer<span class="tok-punct">]</span>');
    expect(h).toContain('<span class="tok-op">--&gt;</span>');
    expect(h).toContain('<span class="tok-id">B</span>');
  });
  it('escapes HTML', () => {
    expect(highlightSource('<b>')).not.toContain('<b>');
  });
});
