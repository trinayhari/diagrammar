// Extra interop tests for ER tables written by a separate tester: the SQL importer on realistic dumps and odd
// identifiers, Mermaid erDiagram round trips, draw.io and Excalidraw exports of unusual tables. Tests marked
// `it.fails` document product bugs (see the `// BUG:` comment above each); they pass while the bug is there.
import { describe, expect, it } from 'vitest';
import { exportDrawio, exportExcalidraw, exportMermaid, importDrawio, importMermaid, importSql, layoutDiagram, parse, parseXml } from '../../src/index.js';
import type { Diagram, DiagramNode } from '../../src/index.js';
import { parseClean } from './helpers.js';

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  return { next, int: (n: number) => Math.floor(next() * n) };
}

const tableOf = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id)!;
const rowNames = (d: Diagram, id: string) => tableOf(d, id).rows!.map((r) => r.name);
const flags = (n: DiagramNode, name: string) => {
  const r = n.rows!.find((x) => x.name === name)!;
  return (['pk', 'fk', 'unique', 'nullable'] as const).filter((k) => r[k]).join(',');
};
const edgeList = (d: Diagram) => d.edges.map((e) => `${e.from}${e.fromRow ? '.' + e.fromRow : ''}->${e.to}${e.toRow ? '.' + e.toRow : ''}`);
const strip = (n: DiagramNode) => n.rows?.map(({ line: _, ...r }) => r);

// ---------------------------------------------------------------------------
// Realistic dumps
// ---------------------------------------------------------------------------

const PG_DUMP = `--
-- PostgreSQL database dump
--

-- Dumped from database version 15.4
SET statement_timeout = 0;
SET client_encoding = 'UTF8';
SELECT pg_catalog.set_config('search_path', '', false);

CREATE SCHEMA app;
ALTER SCHEMA app OWNER TO postgres;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;
COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';

CREATE TYPE public.order_status AS ENUM (
    'pending',
    'paid'
);

CREATE FUNCTION public.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now(); -- a ; inside
  RETURN NEW;
END;
$$;

SET default_tablespace = '';

--
-- Name: users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.users (
    id integer NOT NULL,
    email character varying(255) NOT NULL,
    "display name" text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb,
    tags text[] DEFAULT ARRAY[]::text[]
);

ALTER TABLE public.users OWNER TO postgres;
COMMENT ON TABLE public.users IS 'All the people; including admins';
COMMENT ON COLUMN public.users.email IS 'login, lower-cased';

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    CACHE 1;
ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;

CREATE TABLE public.orders (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    status public.order_status DEFAULT 'pending'::public.order_status NOT NULL,
    total numeric(10,2),
    "Shipping Address" text
);

CREATE TABLE app.audit_log (
    id bigint NOT NULL,
    order_id bigint,
    actor integer,
    payload jsonb
);

CREATE TABLE public.order_items (
    order_id bigint NOT NULL,
    line_no integer NOT NULL,
    sku text NOT NULL,
    qty integer DEFAULT 1 NOT NULL,
    CONSTRAINT order_items_qty_check CHECK ((qty > 0))
);

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);

COPY public.users (id, email, "display name", created_at, metadata, tags) FROM stdin;
1	a@example.com	Ann	2024-01-01 00:00:00	{}	{}
\\.

SELECT pg_catalog.setval('public.users_id_seq', 1, true);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);
ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);
ALTER TABLE ONLY app.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_pkey PRIMARY KEY (order_id, line_no);

CREATE INDEX orders_user_id_idx ON public.orders USING btree (user_id);
CREATE UNIQUE INDEX users_lower_email_idx ON public.users USING btree (lower((email)::text));
CREATE TRIGGER users_touch BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);
ALTER TABLE ONLY app.audit_log
    ADD CONSTRAINT audit_log_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) NOT VALID;
ALTER TABLE ONLY app.audit_log
    ADD CONSTRAINT audit_log_actor_fkey FOREIGN KEY (actor) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;

GRANT ALL ON TABLE public.users TO app_user;

--
-- PostgreSQL database dump complete
--
`;

const MYSQL_DUMP = `-- MySQL dump 10.13  Distrib 8.0.35, for Linux (x86_64)
--
-- Host: localhost    Database: shop
-- ------------------------------------------------------

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!50503 SET NAMES utf8mb4 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;

--
-- Table structure for table \`customers\`
--

DROP TABLE IF EXISTS \`customers\`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
CREATE TABLE \`customers\` (
  \`id\` int unsigned NOT NULL AUTO_INCREMENT,
  \`email\` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`first name\` varchar(100) DEFAULT NULL COMMENT 'given name; may be empty',
  \`status\` enum('active','banned','a;b') NOT NULL DEFAULT 'active',
  \`price$\` decimal(10,2) DEFAULT NULL,
  \`created_at\` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`customers_email_unique\` (\`email\`),
  KEY \`idx_status\` (\`status\`),
  FULLTEXT KEY \`ft_name\` (\`first name\`)
) ENGINE=InnoDB AUTO_INCREMENT=42 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Shop customers';
/*!40101 SET character_set_client = @saved_cs_client */;

LOCK TABLES \`customers\` WRITE;
/*!40000 ALTER TABLE \`customers\` DISABLE KEYS */;
INSERT INTO \`customers\` VALUES (1,'a@b.c','Ann','active',NULL,'2024-01-01 00:00:00'),(2,'x;y@z','Bo); DROP TABLE x;','banned',NULL,NULL);
/*!40000 ALTER TABLE \`customers\` ENABLE KEYS */;
UNLOCK TABLES;

DROP TABLE IF EXISTS \`orders\`;
CREATE TABLE \`orders\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`customer_id\` int unsigned NOT NULL,
  \`ref_code\` char(8) CHARACTER SET ascii NOT NULL,
  \`note\` text,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_ref\` (\`ref_code\`),
  KEY \`fk_orders_customer\` (\`customer_id\`),
  CONSTRAINT \`fk_orders_customer\` FOREIGN KEY (\`customer_id\`) REFERENCES \`customers\` (\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE \`order_lines\` (
  \`order_id\` bigint NOT NULL,
  \`line\` smallint NOT NULL,
  \`price$\` decimal(10,2) DEFAULT NULL,
  PRIMARY KEY (\`order_id\`,\`line\`),
  CONSTRAINT \`order_lines_ibfk_1\` FOREIGN KEY (\`order_id\`) REFERENCES \`orders\` (\`id\`)
) ENGINE=MyISAM;

CREATE TABLE \`price_refs\` (
  \`id\` int NOT NULL,
  \`price$\` decimal(10,2),
  FOREIGN KEY (\`price$\`) REFERENCES \`order_lines\` (\`price$\`)
) ENGINE=InnoDB;

/*!50003 CREATE*/ /*!50017 DEFINER=\`root\`@\`localhost\`*/ /*!50003 TRIGGER \`orders_bi\` BEFORE INSERT ON \`orders\` FOR EACH ROW BEGIN
  SET NEW.ref_code = UPPER(NEW.ref_code);
END */;;
-- Dump completed on 2024-01-01  0:00:00
`;

const SQLITE_SCHEMA = `-- sqlite3 .schema output
CREATE TABLE IF NOT EXISTS "artists" (
  "ArtistId" INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  "Name" NVARCHAR(120)
);
CREATE TABLE sqlite_sequence(name,seq);
CREATE TABLE IF NOT EXISTS "albums"
(
    [AlbumId] INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    [Title] NVARCHAR(160)  NOT NULL,
    [ArtistId] INTEGER  NOT NULL, -- who made it
    FOREIGN KEY ([ArtistId]) REFERENCES "artists" ([ArtistId])
		ON DELETE NO ACTION ON UPDATE NO ACTION
);
CREATE TABLE IF NOT EXISTS "albums" (x int);
CREATE TABLE "track list" (
  "Track Id" integer primary key,
  "Album Id" integer references albums, /* inline fk with no column */
  "2fa" boolean default 0,
  "Unit Price" numeric(10,2) not null check ("Unit Price" >= 0),
  "名前" text,
  genre_id int references "genres"(id)
);
CREATE TABLE play_counts ("Track Id" integer references "track list"("Track Id"), n int) WITHOUT ROWID;
CREATE INDEX IFK_AlbumArtistId ON "albums" ([ArtistId]);
CREATE UNIQUE INDEX IF NOT EXISTS u_title ON albums(Title);
CREATE VIEW v AS SELECT * FROM albums;
`;

describe('importSql: realistic dumps', () => {
  it('reads a pg_dump: constraints added later with ALTER TABLE ONLY, schemas, comments, COPY data', () => {
    const { source, warnings } = importSql(PG_DUMP);
    const d = parseClean(source);
    expect(d.kind).toBe('er');
    expect(d.nodes.map((n) => [n.id, n.label])).toEqual([
      ['users', 'users'],
      ['orders', 'orders'],
      ['audit_log', 'app.audit_log'],
      ['order_items', 'order_items'],
    ]);
    const users = tableOf(d, 'users');
    expect(users.note).toBe('All the people; including admins');
    expect(strip(users)).toEqual([
      { name: 'id', type: 'integer', pk: true },
      { name: 'email', type: 'character varying(255)', unique: true, note: 'login, lower-cased' },
      { name: 'display name', type: 'text', nullable: true },
      { name: 'created_at', type: 'timestamp without time zone' },
      { name: 'metadata', type: 'jsonb', nullable: true },
      { name: 'tags', type: 'text[]', nullable: true },
    ]);
    expect(flags(tableOf(d, 'order_items'), 'order_id')).toBe('pk,fk');
    expect(flags(tableOf(d, 'order_items'), 'line_no')).toBe('pk');
    expect(edgeList(d)).toEqual(['orders.user_id->users.id', 'order_items.order_id->orders.id', 'audit_log.order_id->orders.id', 'audit_log.actor->users.id']);
    // nullable foreign keys read as optional
    expect(d.edges.find((e) => e.from === 'audit_log' && e.fromRow === 'actor')!.arrowEnd).toBe('zero-or-one');
    expect(warnings.join('\n')).toMatch(/Skipped statements that don't define tables:.*COPY/);
  });

  it('reads a mysqldump: backticks, ENGINE=, KEY lines, column and table COMMENTs, INSERT data with ; and )', () => {
    const { source, warnings } = importSql(MYSQL_DUMP);
    const d = parseClean(source);
    expect(d.nodes.map((n) => n.id)).toEqual(['customers', 'orders', 'order_lines', 'price_refs']);
    const c = tableOf(d, 'customers');
    expect(c.note).toBe('Shop customers');
    expect(strip(c)).toEqual([
      { name: 'id', type: 'int unsigned', pk: true },
      { name: 'email', type: 'varchar(191)', unique: true },
      { name: 'first name', type: 'varchar(100)', nullable: true, note: 'given name; may be empty' },
      { name: 'status', type: "enum('active','banned','a;b')" },
      { name: 'price$', type: 'decimal(10,2)', nullable: true },
      { name: 'created_at', type: 'timestamp', nullable: true },
    ]);
    expect(flags(tableOf(d, 'orders'), 'ref_code')).toBe('unique');
    // a column with "$" can't be an edge end: the edge links the tables, and a note says so
    expect(edgeList(d)).toEqual(['orders.customer_id->customers.id', 'order_lines.order_id->orders.id', 'price_refs->order_lines']);
    expect(warnings.join('\n')).toMatch(/price\$.*can't be edge ends/);
  });

  it('reads a SQLite schema: AUTOINCREMENT, [brackets], untyped columns, IF NOT EXISTS twice, unique indexes', () => {
    const { source, warnings } = importSql(SQLITE_SCHEMA);
    const d = parseClean(source);
    expect(d.nodes.map((n) => [n.id, n.label])).toEqual([
      ['artists', 'artists'],
      ['sqlite_sequence', 'sqlite_sequence'],
      ['albums', 'albums'],
      ['track_list', 'track list'],
      ['play_counts', 'play_counts'],
      ['genres', 'genres'],
    ]);
    expect(rowNames(d, 'albums')).toEqual(['AlbumId', 'Title', 'ArtistId']);
    expect(flags(tableOf(d, 'albums'), 'Title')).toBe('unique');
    expect(rowNames(d, 'track_list')).toEqual(['Track Id', 'Album Id', '2fa', 'Unit Price', '名前', 'genre_id']);
    expect(strip(tableOf(d, 'sqlite_sequence'))).toEqual([
      { name: 'name', nullable: true },
      { name: 'seq', nullable: true },
    ]);
    expect(edgeList(d)).toEqual(['albums.ArtistId->artists.ArtistId', 'track_list->albums', 'track_list.genre_id->genres.id', 'play_counts->track_list']);
    expect(warnings.join('\n')).toMatch(/genres/);
  });

  it('turns names that are keywords, dotted, dashed, numeric or non-ASCII into usable ids', () => {
    const { source } = importSql(`CREATE TABLE "group" (id int primary key);
CREATE TABLE layout (id int primary key, group_id int references "group"(id));
CREATE TABLE kind (id int primary key);
CREATE TABLE "a-b" (id int primary key);
CREATE TABLE a_b (id int primary key, ab_id int references "a-b"(id));
CREATE TABLE "users.archive" (id int primary key, u int references "a-b");
CREATE TABLE "1st" (id int primary key);
CREATE TABLE "名前表" (id int primary key, ref int references "1st"(id));
CREATE TABLE weird ("}" text, "#" text, "pk" int, "a""b" int, "x;y" int, "a.b" int references kind(id), note text,
  c1 text COMMENT 'it''s "quoted" \\\\ here', t varchar(10) DEFAULT 'a;b' NOT NULL);
`);
    const d = parseClean(source);
    for (const n of d.nodes) expect(n.id).toMatch(/^[A-Za-z_][\w.-]*$/);
    expect(d.nodes.map((n) => n.label)).toEqual(['group', 'layout', 'kind', 'a-b', 'a_b', 'users.archive', '1st', '名前表', 'weird']);
    expect(rowNames(d, 'weird')).toEqual(['}', '#', 'pk', 'a"b', 'x;y', 'a.b', 'note', 'c1', 't']);
    expect(tableOf(d, 'weird').rows!.find((r) => r.name === 'c1')!.note).toBe('it\'s "quoted" \\ here');
    expect(d.edges).toHaveLength(5);
  });
});

describe('importSql: bugs', () => {
  // BUG: a table comment with a line break is written unquoted (printAttrs doesn't quote "\n"), so the output
  // doesn't parse: `t [note: a` / `b] {` → 4 errors. Postgres COMMENT ON TABLE and MySQL COMMENT='…\n…' both hit it.
  it('writes multi-line table comments so they parse (COMMENT ON TABLE)', () => {
    parseClean(importSql("CREATE TABLE t (id int);\nCOMMENT ON TABLE t IS 'first line\nsecond line';").source);
  });
  it('writes multi-line table comments so they parse (MySQL COMMENT=)', () => {
    parseClean(importSql("CREATE TABLE t (id int) COMMENT='first line\\nsecond line';").source);
  });

  // BUG: a quoted column name with a line break is printed raw inside quotes by printRow → "Unterminated string".
  it('writes a column name with a line break so it parses', () => {
    parseClean(importSql('CREATE TABLE t ("a\nb" int);').source);
  });

  // BUG: an empty quoted column name ("") is printed as `"": int` → error "Empty row name". It should be dropped
  // (with a note) or named.
  it('handles an empty column name', () => {
    parseClean(importSql('CREATE TABLE t ("" int, b int);').source);
  });

  // BUG: statements without semicolons run together, and every CREATE TABLE after the first is dropped without a
  // warning. Hand-written schemas and SQL Server scripts (GO between batches) look like this. Expected: both tables,
  // or at least a warning that something after the first statement was not read.
  it('reads (or warns about) CREATE TABLEs not separated by semicolons', () => {
    const { source, warnings } = importSql('CREATE TABLE a (id int PRIMARY KEY)\nCREATE TABLE b (id int PRIMARY KEY, a_id int REFERENCES a(id))\n');
    const d = parseClean(source);
    expect(d.nodes.length === 2 || warnings.length > 0).toBe(true);
  });
  it('reads (or warns about) SQL Server batches separated by GO', () => {
    const { source, warnings } = importSql('CREATE TABLE a (id int PRIMARY KEY)\nGO\nCREATE TABLE b (id int PRIMARY KEY)\nGO\n');
    expect(parse(source).diagram.nodes.length === 2 || warnings.length > 0).toBe(true);
  });

  // BUG: the column constraint `FOREIGN KEY REFERENCES t(c)` (SQL Server's inline form) reads KEY as a primary key:
  // `x int NOT NULL FOREIGN KEY REFERENCES b(id)` → `x: int [pk, fk]`; without NOT NULL, FOREIGN also lands in the
  // type: `x: int foreign [pk, fk]` (and a placeholder table for b gets `id: int foreign`).
  it('reads an inline FOREIGN KEY REFERENCES column constraint', () => {
    const d = parseClean(importSql('CREATE TABLE b (id int PRIMARY KEY);\nCREATE TABLE a (id int PRIMARY KEY, x int NOT NULL FOREIGN KEY REFERENCES b(id));').source);
    expect(strip(tableOf(d, 'a'))![1]).toEqual({ name: 'x', type: 'int', fk: true });
  });
});

describe('importSql: mutated dumps', () => {
  const mutate = (s: string, r: ReturnType<typeof rng>) => {
    for (let k = 1 + r.int(6); k > 0; k--) {
      const i = r.int(s.length);
      const j = i + r.int(30);
      const x = r.next();
      if (x < 0.3) s = s.slice(0, i) + s.slice(j);
      else if (x < 0.6) s = s.slice(0, i) + `"'\`[]();,{}#--/*$$`[r.int(19)] + s.slice(i);
      else if (x < 0.8) s = s.slice(0, i);
      else s = s.slice(0, i) + s.slice(i, j) + s.slice(i, j) + s.slice(j);
    }
    return s;
  };
  const DUMPS = [PG_DUMP, MYSQL_DUMP, SQLITE_SCHEMA];

  it('never throws, and returns er source with every warning a sentence', () => {
    const r = rng(11);
    for (let n = 0; n < 400; n++) {
      const sql = mutate(DUMPS[n % DUMPS.length], r);
      let res: ReturnType<typeof importSql>;
      expect(() => (res = importSql(sql)), sql).not.toThrow();
      if (res!.source) expect(res!.source.startsWith('kind er\n'), sql).toBe(true);
      for (const w of res!.warnings) expect(w.length).toBeGreaterThan(10);
      // whatever it returns has no parse errors in its declarations of tables or edges, but see the it.fails below
    }
  });

  // BUG: some mangled dumps give output that doesn't parse: an unclosed backtick or quote makes a column name with a
  // line break ("Unterminated string"), or "" makes an empty name ("Empty row name"). Same causes as above.
  it('always returns source that parses without errors', () => {
    const r = rng(11);
    for (let n = 0; n < 400; n++) {
      const sql = mutate(DUMPS[n % DUMPS.length], r);
      const { source } = importSql(sql);
      expect(parse(source).diagram.diagnostics.filter((d) => d.severity === 'error'), `${sql}\n---\n${source}`).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Mermaid
// ---------------------------------------------------------------------------

describe('Mermaid erDiagram: round trips', () => {
  it('SQL → Mermaid → Diagrammar → Mermaid is stable after the first trip, keeping tables, keys and relationships', () => {
    for (const sql of [PG_DUMP, MYSQL_DUMP, SQLITE_SCHEMA]) {
      const a = parseClean(importSql(sql).source);
      const m1 = exportMermaid(a);
      expect(m1.startsWith('erDiagram\n'), m1).toBe(true);
      const b1 = importMermaid(m1);
      expect(b1.warnings, m1).toEqual([]);
      const b = parseClean(b1.source);
      expect(b.nodes.map((n) => n.label)).toEqual(a.nodes.map((n) => n.label));
      for (const n of a.nodes) {
        const m = b.nodes.find((x) => x.label === n.label)!;
        expect(m.rows!.map((r) => [r.pk, r.fk, r.unique, r.nullable]), n.id).toEqual(n.rows!.map((r) => [r.pk, r.fk, r.unique, r.nullable]));
      }
      expect(b.edges).toHaveLength(a.edges.length);
      // the second trip changes nothing
      const m2 = exportMermaid(b);
      const c = importMermaid(m2);
      expect(c.source).toBe(b1.source);
      expect(exportMermaid(parseClean(c.source))).toBe(m2);
    }
  });

  it('imports a self relationship as a table-level self reference with its cardinality', () => {
    const { source, warnings } = importMermaid('erDiagram\n  EMPLOYEE |o--o{ EMPLOYEE : manages\n  EMPLOYEE { int id PK\n int boss_id FK }\n');
    expect(warnings).toEqual([]);
    const d = parseClean(source);
    expect(d.edges).toHaveLength(1);
    expect(d.edges[0]).toMatchObject({ from: 'EMPLOYEE', to: 'EMPLOYEE', label: 'manages', arrowStart: 'zero-or-one', arrowEnd: 'zero-or-many' });
    expect(exportMermaid(d)).toContain('EMPLOYEE |o--o{ EMPLOYEE : "manages"');
  });

  it('imports mangled erDiagrams without errors, and their round trips keep every entity and relationship', () => {
    const SAMPLE = `erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE-ITEM : contains
  CUSTOMER }|..|{ DELIVERY-ADDRESS : uses
  CUSTOMER {
    string name PK "the name"
    string custNumber UK
    int age
  }
  "Line item"["Line item"] { int qty }
  p["Person"]
  EMPLOYEE |o--o{ EMPLOYEE : manages
`;
    const r = rng(5);
    for (let n = 0; n < 500; n++) {
      let s = SAMPLE;
      for (let k = 1 + r.int(4); k > 0; k--) {
        const i = r.int(s.length);
        s = r.next() < 0.5 ? s.slice(0, i) + s.slice(i + r.int(12)) : s.slice(0, i) + '{}"[]|o-.:\n'[r.int(11)] + s.slice(i);
      }
      const res = importMermaid(s);
      const d = parse(res.source).diagram;
      expect(d.diagnostics.filter((x) => x.severity === 'error'), `${s}\n---\n${res.source}`).toEqual([]);
      if (d.kind !== 'er') continue;
      const again = parse(importMermaid(exportMermaid(d)).source).diagram;
      expect(again.diagnostics, s).toEqual([]);
      expect([again.nodes.length, again.edges.length], s).toEqual([d.nodes.length, d.edges.filter((e) => d.nodes.some((x) => x.id === e.to)).length]);
    }
  });
});

// ---------------------------------------------------------------------------
// draw.io and Excalidraw
// ---------------------------------------------------------------------------

const WEIRD = `kind er
title "Weird & <names>"
group core "Core <&>" {
  users: "Users <admin> & co" {
    id: uuid [pk]
    "first name": text [note: "a <b> & \\"c\\""]
    "a.b": int
    "名前": text [unique]
    team_id: uuid [fk, null]
    tags: text[]
    amount: numeric(10, 2)
    gen: "Map<string, int>"
  }
  teams { id: uuid [pk]; name: text }
}
a.b { id: int [pk] }
empty {}
users.team_id -> teams.id: "belongs <to>"
users.team_id -> a.b.id
users.id -> users.team_id
users.tags ..> teams.id
empty -> core
empty -> empty
`;

describe('draw.io: tables with unusual names', () => {
  it('exports valid XML with unique ids that imports back with the same tables, rows, groups and edges', async () => {
    const d = parseClean(WEIRD);
    const layout = await layoutDiagram(d);
    const xml = exportDrawio(d, layout);
    expect(() => parseXml(xml)).not.toThrow();
    const ids = [...xml.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    const { source, warnings } = await importDrawio(xml);
    expect(warnings).toEqual([]);
    const b = parseClean(source);
    expect(b.title).toBe(d.title);
    for (const n of d.nodes) {
      const m = b.nodes.find((x) => x.id === n.id)!;
      expect(m, n.id).toBeDefined();
      expect([m.label, m.parent, m.shape]).toEqual([n.label, n.parent, 'table']);
      expect(strip(m)).toEqual(strip(n));
    }
    expect(b.groups.map((g) => [g.id, g.label])).toEqual([['core', 'Core <&>']]);
    expect(b.edges.map((e) => [e.id, e.from, e.fromRow, e.to, e.toRow, e.arrowStart, e.arrowEnd, e.style, e.label])).toEqual(
      d.edges.map((e) => [e.id, e.from, e.fromRow, e.to, e.toRow, e.arrowStart, e.arrowEnd, e.style, e.label]),
    );
  });

  it('round-trips a SQL import through draw.io', async () => {
    const d = parseClean(importSql(PG_DUMP).source);
    const { source, warnings } = await importDrawio(exportDrawio(d, await layoutDiagram(d)));
    expect(warnings).toEqual([]);
    const b = parseClean(source);
    for (const n of d.nodes) expect(strip(b.nodes.find((x) => x.id === n.id)!)).toEqual(strip(n));
    expect(edgeList(b)).toEqual(edgeList(d));
  });

  // BUG: an edge at a row whose name has a dot (`users.a.b -> teams.id`, row "a.b", e.g. from SQL `"a.b"`) comes back
  // from draw.io as a table-level edge (`users -> teams.id`), silently: the importer doesn't find the row cell
  // "users.a.b" as row "a.b" of "users".
  it('keeps an edge at a row whose name has a dot through draw.io', async () => {
    const d = parseClean('kind er\nusers { id: int; "a.b": int [fk] }\nteams { id: int [pk] }\nusers.a.b -> teams.id\n');
    const b = parseClean((await importDrawio(exportDrawio(d, await layoutDiagram(d)))).source);
    expect(edgeList(b)).toEqual(['users.a.b->teams.id']);
  });

  // BUG (minor): a draw.io round trip of an ER diagram drops the `kind er` line (the crow's feet come back as explicit
  // arrow/start attributes, so new edges no longer get ER defaults), and a row note's line breaks become spaces.
  it('keeps kind er and multi-line row notes through draw.io', async () => {
    const d = parseClean('kind er\nt {\n  id: int [pk, note: "one\\ntwo"]\n}\nu { t_id: int [fk] }\nu.t_id -> t.id\n');
    const b = parseClean((await importDrawio(exportDrawio(d, await layoutDiagram(d)))).source);
    expect(b.kind).toBe('er');
    // draw.io shows a note on the lines under the row's name, so its line breaks come back as spaces.
    expect(b.nodes.find((n) => n.id === 't')!.rows![0].note).toBe('one two');
  });
});

interface El {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  groupIds: string[];
  boundElements?: { id: string; type: string }[] | null;
  containerId?: string | null;
  startBinding?: { elementId: string } | null;
  endBinding?: { elementId: string } | null;
  points?: number[][];
  text?: string;
}

describe('Excalidraw: tables with unusual names', () => {
  for (const [name, src] of [
    ['weird', WEIRD],
    ['pg dump', importSql(PG_DUMP).source],
    ['sqlite', importSql(SQLITE_SCHEMA).source],
  ] as const) {
    it(`exports valid JSON: unique ids, finite geometry, bindings both ways, one group per table (${name})`, async () => {
      const d = parseClean(src);
      const layout = await layoutDiagram(d);
      const doc = JSON.parse(exportExcalidraw(d, layout));
      expect(doc.type).toBe('excalidraw');
      const els: El[] = doc.elements;
      const byId = new Map(els.map((e) => [e.id, e]));
      expect(byId.size).toBe(els.length);
      for (const e of els) {
        for (const k of ['x', 'y', 'width', 'height'] as const) expect(Number.isFinite(e[k]), `${e.id}.${k}`).toBe(true);
        for (const p of e.points ?? []) expect(p.every(Number.isFinite), e.id).toBe(true);
        if (e.containerId) expect(byId.has(e.containerId), e.id).toBe(true);
        for (const b of e.boundElements ?? []) {
          const other = byId.get(b.id);
          expect(other, `${e.id} → ${b.id}`).toBeDefined();
          if (b.type === 'arrow') expect([other!.startBinding?.elementId, other!.endBinding?.elementId], b.id).toContain(e.id);
        }
        if (e.type === 'arrow')
          for (const b of [e.startBinding, e.endBinding])
            if (b) {
              const target = byId.get(b.elementId);
              expect(target, `${e.id} binds ${b.elementId}`).toBeDefined();
              expect(target!.boundElements ?? [], `${b.elementId} lists ${e.id}`).toContainEqual({ type: 'arrow', id: e.id });
            }
      }
      // every table is a rectangle with its own group id, holding the texts of its rows
      for (const n of d.nodes) {
        const rect = els.find((e) => e.type === 'rectangle' && e.id.startsWith(`node-${n.id.replace(/[^\w-]/g, '_')}-`)) ?? els.find((e) => e.type === 'rectangle' && Math.abs(e.x - layout.nodes[n.id].x) < 0.01 && Math.abs(e.y - layout.nodes[n.id].y) < 0.01);
        expect(rect, n.id).toBeDefined();
        expect([rect!.width, rect!.height]).toEqual([layout.nodes[n.id].w, layout.nodes[n.id].h]);
        const gid = rect!.groupIds[rect!.groupIds.length - 1];
        expect(gid, n.id).toBeTruthy();
        const texts = els.filter((e) => e.type === 'text' && e.groupIds.includes(gid)).map((e) => e.text);
        for (const r of n.rows!) expect(texts, `${n.id}.${r.name}`).toContain(r.name);
      }
      // an arrow per edge (edges to groups included)
      expect(els.filter((e) => e.type === 'arrow')).toHaveLength(d.edges.length);
    });
  }
});
