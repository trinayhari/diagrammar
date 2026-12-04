import { describe, expect, it } from 'vitest';
import { exportDrawio, importDrawio, importSql, layoutDiagram, parse } from '../../src/index.js';

describe('SQL import: review fixes', () => {
  it('builds only the up half of single-file migrations (goose, dbmate, sql-migrate)', () => {
    for (const [up, down] of [
      ['-- +goose Up', '-- +goose Down'],
      ['-- migrate:up', '-- migrate:down'],
      ['-- +migrate Up', '-- +migrate Down'],
    ]) {
      const r = importSql([{ path: '001_users.sql', content: `${up}\nCREATE TABLE users (id int PRIMARY KEY);\n${down}\nDROP TABLE users;\n` }]);
      expect(r.source, up).toContain('users {');
      expect(r.warnings.join('\n'), up).toMatch(/down half of 1 migration/);
    }
  });

  it('keeps Postgres # operators as code, and MySQL # comments as comments', () => {
    const pg = importSql(`CREATE TABLE posts (
  id int PRIMARY KEY,
  data jsonb,
  title text GENERATED ALWAYS AS (data #>> '{title}') STORED,
  author_id int REFERENCES users(id)
);
CREATE TABLE users (id int PRIMARY KEY);`);
    expect(pg.source).toContain('author_id: int [fk, null]');
    expect(pg.source).toContain('posts.author_id -> users.id');
    const my = importSql('# a comment\nCREATE TABLE x (id int PRIMARY KEY); # trailing\n');
    expect(my.source).toContain('x {\n  id: int [pk]\n}');
    expect(parse(pg.source).diagram.diagnostics).toEqual([]);
  });
});

describe('draw.io tables: review fixes', () => {
  it('keeps rows named like key labels, and reads a drawing of tables back as kind er', async () => {
    const src = 'kind er\nt { u: int; pk: int [pk]; ak: text }\ns { id: int [pk]; t_u: int [fk] }\ns.t_u -> t.u';
    const d = parse(src).diagram;
    const xml = exportDrawio(d, await layoutDiagram(d));
    const back = await importDrawio(xml);
    const b = parse(back.source).diagram;
    expect(b.kind).toBe('er');
    expect(b.diagnostics).toEqual([]);
    expect(b.nodes.find((n) => n.id === 't')!.rows!.map((r) => [r.name, r.type, !!r.pk])).toEqual([
      ['u', 'int', false],
      ['pk', 'int', true],
      ['ak', 'text', false],
    ]);
    expect(b.edges.map((e) => [e.from, e.fromRow, e.to, e.toRow])).toEqual([['s', 't_u', 't', 'u']]);
  });
});
