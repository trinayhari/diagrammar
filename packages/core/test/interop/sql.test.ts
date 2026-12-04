import { describe, expect, it } from 'vitest';
import { importSql, parse } from '../../src/index.js';
import type { Diagram, DiagramNode } from '../../src/index.js';

/** Parse importer output and require zero diagnostics. */
function clean(source: string): Diagram {
  const { diagram } = parse(source);
  expect(diagram.diagnostics, source).toEqual([]);
  return diagram;
}

function load(input: Parameters<typeof importSql>[0]) {
  const res = importSql(input);
  const d = clean(res.source);
  const table = (id: string) => d.nodes.find((n) => n.id === id)!;
  const rows = (id: string) => table(id).rows!.map((r) => r.name);
  const row = (id: string, name: string) => table(id).rows!.find((r) => r.name === name)!;
  const edges = d.edges.map((e) => `${e.from}.${e.fromRow ?? ''}->${e.to}.${e.toRow ?? ''}`);
  return { ...res, d, table, rows, row, edges };
}

const flags = (n: DiagramNode, name: string) => {
  const r = n.rows!.find((x) => x.name === name)!;
  return ['pk', 'fk', 'unique', 'nullable'].filter((k) => (r as unknown as Record<string, boolean>)[k]).join(',');
};

describe('importSql: Postgres', () => {
  const PG = `
-- schema
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE TYPE role AS ENUM ('admin', 'member');
CREATE TABLE public.teams (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL UNIQUE,
  created_at TIMESTAMP   WITH TIME ZONE NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  tags TEXT[],
  balance NUMERIC(10, 2) DEFAULT 0 NOT NULL,
  "role" role NOT NULL DEFAULT 'member'::role,
  key text,
  CONSTRAINT users_email_key UNIQUE (email)
);
COMMENT ON COLUMN users.email IS 'login; lower-cased';
COMMENT ON TABLE users IS 'People who sign in';
CREATE OR REPLACE FUNCTION touch() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now(); -- semicolons inside the body
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE INDEX users_team_idx ON users (team_id);
INSERT INTO teams (name) VALUES ('a;b'), ('it''s; fine');
CREATE VIEW v AS SELECT 1;
`;

  it('reads columns, types as written, constraints and nullability', () => {
    const { table, rows, row, edges, d } = load(PG);
    expect(d.kind).toBe('er');
    expect(d.nodes.map((n) => n.id)).toEqual(['teams', 'users']);
    expect(rows('users')).toEqual(['id', 'email', 'team_id', 'tags', 'balance', 'role', 'key']);
    expect(row('users', 'id').type).toBe('bigserial');
    expect(row('users', 'email').type).toBe('varchar(255)');
    expect(row('users', 'tags').type).toBe('text[]');
    expect(row('users', 'balance').type).toBe('numeric(10,2)');
    expect(row('teams', 'created_at').type).toBe('timestamp with time zone');
    expect(flags(table('users'), 'id')).toBe('pk');
    expect(flags(table('users'), 'email')).toBe('unique');
    expect(flags(table('users'), 'team_id')).toBe('fk,nullable');
    expect(flags(table('users'), 'balance')).toBe('');
    expect(flags(table('users'), 'tags')).toBe('nullable');
    expect(flags(table('teams'), 'name')).toBe('unique');
    expect(row('users', 'email').note).toBe('login; lower-cased');
    expect(table('users').note).toBe('People who sign in');
    expect(edges).toEqual(['users.team_id->teams.id']);
  });

  it('notes what it skipped in one line, and dollar-quoted bodies and strings with ; don\'t split statements', () => {
    const { warnings } = load(PG);
    expect(warnings).toEqual([expect.stringMatching(/^Skipped statements that don't define tables: .*CREATE EXTENSION.*CREATE FUNCTION.*CREATE INDEX.*INSERT.*CREATE VIEW/)]);
  });

  it('leaves cardinality to the er defaults, which read composite keys as many-to-one', () => {
    const { source, d } = load(`
      CREATE TABLE posts (id serial PRIMARY KEY);
      CREATE TABLE tags (id serial PRIMARY KEY);
      CREATE TABLE post_tags (
        post_id int NOT NULL REFERENCES posts,
        tag_id int NOT NULL,
        PRIMARY KEY (post_id, tag_id),
        CONSTRAINT pt_tag FOREIGN KEY (tag_id) REFERENCES tags (id)
      );
      CREATE TABLE profiles (user_id int PRIMARY KEY REFERENCES posts(id));`);
    expect(source).toContain('post_tags.post_id -> posts.id\n');
    expect(source).not.toContain('card');
    expect(source).toContain('profiles.user_id -> posts.id\n');
    const e = (from: string) => d.edges.find((x) => x.from === from && x.fromRow === (from === 'profiles' ? 'user_id' : 'post_id'))!;
    expect([e('post_tags').arrowStart, e('post_tags').arrowEnd]).toEqual(['zero-or-many', 'one']);
    expect([e('profiles').arrowStart, e('profiles').arrowEnd]).toEqual(['zero-or-one', 'one']); // one-to-one
  });

  it('marks each column of a composite primary key and draws an edge per column pair', () => {
    const { table, edges } = load(`
      CREATE TABLE orders (region text, num int, PRIMARY KEY (region, num));
      CREATE TABLE lines (
        id int primary key,
        order_region text NOT NULL,
        order_num int NOT NULL,
        FOREIGN KEY (order_region, order_num) REFERENCES orders (region, num)
      );`);
    expect(flags(table('orders'), 'region')).toBe('pk');
    expect(flags(table('orders'), 'num')).toBe('pk');
    expect(edges).toEqual(['lines.order_region->orders.region', 'lines.order_num->orders.num']);
  });

  it('notes composite UNIQUE constraints on the table instead of marking each column', () => {
    const { table, row } = load('CREATE TABLE m (a int NOT NULL, b int NOT NULL, CONSTRAINT m_ab UNIQUE (a, b));');
    expect(row('m', 'a').unique).toBeFalsy();
    expect(table('m').note).toBe('unique (a, b)');
  });

  it('handles self references and foreign keys to tables the SQL never creates', () => {
    const { table, edges, warnings, row } = load('CREATE TABLE employees (id bigserial primary key, manager_id bigint references employees(id), dept_id bigint references departments);');
    expect(edges).toEqual(['employees.manager_id->employees.id', 'employees.dept_id->departments.id']);
    expect(table('departments').rows!.map((r) => r.name)).toEqual(['id']);
    expect(row('departments', 'id')).toMatchObject({ type: 'bigint', pk: true });
    expect(warnings.join('\n')).toMatch(/doesn't create \(departments\)/);
  });

  it('keeps schemas: bare ids when unambiguous, schema_name with the label when not', () => {
    const { d, edges } = load(`
      CREATE TABLE public.users (id int primary key);
      CREATE TABLE billing.invoices (id int primary key, user_id int references public.users(id));
      CREATE TABLE billing.accounts (id int primary key);
      CREATE TABLE crm.accounts (id int primary key, owner int references users);`);
    expect(d.nodes.map((n) => [n.id, n.label])).toEqual([
      ['users', 'users'],
      ['invoices', 'billing.invoices'],
      ['billing_accounts', 'billing.accounts'],
      ['crm_accounts', 'crm.accounts'],
    ]);
    expect(edges).toEqual(['invoices.user_id->users.id', 'crm_accounts.owner->users.id']);
  });

  it('reads quoted identifiers in every dialect\'s style, and names that aren\'t ids', () => {
    const { d, rows, edges } = load(`
      CREATE TABLE "Users" ("Id" int PRIMARY KEY, "Full Name" text);
      CREATE TABLE \`orders\` (\`id\` int PRIMARY KEY, \`user_id\` int REFERENCES "Users"("Id"));
      CREATE TABLE [dbo].[Order Items] ([order_id] int REFERENCES orders(id), [group] text);
      CREATE TABLE "group" (id int);`);
    expect(d.nodes.map((n) => [n.id, n.label])).toEqual([
      ['Users', 'Users'],
      ['orders', 'orders'],
      ['Order_Items', 'Order Items'],
      ['group_', 'group'],
    ]);
    expect(rows('Users')).toEqual(['Id', 'Full Name']);
    expect(rows('Order_Items')).toEqual(['order_id', 'group']);
    expect(edges).toEqual(['orders.user_id->Users.Id', 'Order_Items.order_id->orders.id']);
  });

  it('applies ALTER TABLE: add/drop/rename columns, add/drop constraints, set/drop not null, type changes', () => {
    const { rows, row, edges, table } = load(`
      CREATE TABLE users (id int PRIMARY KEY, email text, bio text, nick text);
      CREATE TABLE posts (id int PRIMARY KEY, author int);
      ALTER TABLE ONLY posts ADD CONSTRAINT posts_author_fkey FOREIGN KEY (author) REFERENCES users(id);
      ALTER TABLE posts ADD COLUMN IF NOT EXISTS editor int REFERENCES users(id), ADD COLUMN title varchar(100) NOT NULL;
      ALTER TABLE users DROP COLUMN bio, ALTER COLUMN email SET NOT NULL, ALTER COLUMN nick TYPE varchar(30);
      ALTER TABLE users RENAME COLUMN nick TO handle;
      ALTER TABLE users ADD CONSTRAINT users_email_key UNIQUE (email);
      ALTER TABLE posts RENAME COLUMN author TO author_id;
      ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_author_fkey;
      ALTER TABLE posts ADD FOREIGN KEY (author_id) REFERENCES users;
      ALTER TABLE users RENAME TO accounts;`);
    expect(rows('accounts')).toEqual(['id', 'email', 'handle']);
    expect(row('accounts', 'handle').type).toBe('varchar(30)');
    expect(flags(table('accounts'), 'email')).toBe('unique');
    expect(rows('posts')).toEqual(['id', 'author_id', 'editor', 'title']);
    expect(flags(table('posts'), 'title')).toBe('');
    expect(edges).toEqual(['posts.editor->accounts.id', 'posts.author_id->accounts.id']);
  });

  it('applies DROP TABLE, dropping foreign keys to it', () => {
    const { d, edges, table } = load(`
      CREATE TABLE a (id int primary key);
      CREATE TABLE b (id int primary key, a_id int references a);
      CREATE TABLE c (id int primary key);
      DROP TABLE IF EXISTS a, c CASCADE;`);
    expect(d.nodes.map((n) => n.id)).toEqual(['b']);
    expect(edges).toEqual([]);
    expect(flags(table('b'), 'a_id')).toBe('nullable');
  });

  it('reads Prisma migrations (quoted names, unique indexes, constraints added later)', () => {
    const { edges, table, warnings } = load([
      {
        path: '20240101000000_init/migration.sql',
        content: `-- CreateEnum
CREATE TYPE "Role" AS ENUM ('USER', 'ADMIN');
-- CreateTable
CREATE TABLE "User" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'USER',
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Post" (
    "id" SERIAL NOT NULL,
    "authorId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Post_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
-- AddForeignKey
ALTER TABLE "Post" ADD CONSTRAINT "Post_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;`,
      },
      { path: 'migration_lock.toml', content: 'provider = "postgresql"' },
    ]);
    expect(flags(table('User'), 'email')).toBe('unique');
    expect(table('User').rows!.find((r) => r.name === 'role')!.type).toBe('Role');
    expect(table('Post').rows!.find((r) => r.name === 'createdAt')!.type).toBe('timestamp(3)');
    expect(edges).toEqual(['Post.authorId->User.id']);
    expect(warnings).toEqual(["Skipped statements that don't define tables: CREATE TYPE."]);
  });
});

describe('importSql: MySQL', () => {
  it('reads a mysqldump: backticks, AUTO_INCREMENT, KEY, inline COMMENT, table COMMENT, DELIMITER blocks', () => {
    const { table, row, edges, warnings } = load(`
/*!40101 SET NAMES utf8 */;
SET FOREIGN_KEY_CHECKS=0;
DROP TABLE IF EXISTS \`orders\`;
CREATE TABLE \`orders\` (
  \`id\` int(11) unsigned NOT NULL AUTO_INCREMENT,
  \`customer_id\` int(11) unsigned NOT NULL COMMENT 'who; "buyer"',
  \`status\` enum('new','paid') NOT NULL DEFAULT 'new',
  \`note\` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`updated_at\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  KEY \`idx_customer\` (\`customer_id\`),
  CONSTRAINT \`fk_cust\` FOREIGN KEY (\`customer_id\`) REFERENCES \`customers\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='All orders';
CREATE TABLE \`customers\` (
  \`id\` int(11) unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`email\` varchar(191) NOT NULL UNIQUE KEY
) ENGINE=InnoDB;
DELIMITER //
CREATE PROCEDURE p() BEGIN SELECT 1; IF 1 THEN SELECT 2; END IF; END //
DELIMITER ;
ALTER TABLE orders MODIFY COLUMN note text NOT NULL, CHANGE status state varchar(10);
RENAME TABLE customers TO clients;`);
    expect(table('orders').rows!.map((r) => r.name)).toEqual(['id', 'customer_id', 'state', 'note', 'updated_at']);
    expect(row('orders', 'id')).toMatchObject({ type: 'int(11) unsigned', pk: true });
    expect(row('orders', 'customer_id').note).toBe('who; "buyer"');
    expect(row('orders', 'note')).toMatchObject({ type: 'text' });
    expect(row('orders', 'note').nullable).toBeFalsy();
    expect(row('orders', 'state')).toMatchObject({ type: 'varchar(10)', nullable: true });
    expect(table('orders').note).toBe('All orders');
    expect(flags(table('clients'), 'email')).toBe('unique');
    expect(edges).toEqual(['orders.customer_id->clients.id']);
    expect(warnings).toEqual(["Skipped statements that don't define tables: SET, CREATE PROCEDURE."]);
  });

  it('keeps enum values in the type', () => {
    const { row } = load("CREATE TABLE t (s ENUM('a', 'b') NOT NULL);");
    expect(row('t', 's').type).toBe("enum('a','b')");
  });
});

describe('importSql: SQLite', () => {
  it('reads untyped columns, REFERENCES without columns, triggers with BEGIN … END and WITHOUT ROWID', () => {
    const { table, rows, edges, warnings } = load(`
PRAGMA foreign_keys = ON;
CREATE TABLE artist(artistid INTEGER PRIMARY KEY AUTOINCREMENT, artistname TEXT);
CREATE TABLE track(
  trackid INTEGER,
  trackname TEXT,
  trackartist INTEGER REFERENCES artist,
  plain,
  FOREIGN KEY(trackartist) REFERENCES artist(artistid)
) WITHOUT ROWID;
CREATE TRIGGER t AFTER INSERT ON track BEGIN UPDATE artist SET artistname = 'x;' WHERE artistid = 1; END;
CREATE TABLE after_trigger (id integer primary key);
CREATE UNIQUE INDEX track_name ON track(trackname);`);
    expect(rows('track')).toEqual(['trackid', 'trackname', 'trackartist', 'plain']);
    expect(table('track').rows!.find((r) => r.name === 'plain')!.type).toBeUndefined();
    expect(flags(table('track'), 'trackname')).toBe('unique,nullable');
    expect(edges).toEqual(['track.trackartist->artist.artistid']);
    expect(table('after_trigger')).toBeDefined();
    expect(warnings).toEqual(["Skipped statements that don't define tables: PRAGMA, CREATE TRIGGER."]);
  });
});

describe('importSql: migrations folders', () => {
  it('applies .sql files in natural file-name order, skipping down migrations and other files', () => {
    const files = [
      { path: '10_drop_legacy.up.sql', content: 'DROP TABLE legacy;' },
      { path: '2_posts.up.sql', content: 'CREATE TABLE posts (id int primary key, user_id int references users);' },
      { path: '1_users.up.sql', content: 'CREATE TABLE users (id int primary key); CREATE TABLE legacy (id int);' },
      { path: '1_users.down.sql', content: 'DROP TABLE users;' },
      { path: 'README.md', content: '# notes' },
    ];
    const { d, edges, warnings } = load(files);
    expect(d.nodes.map((n) => n.id)).toEqual(['users', 'posts']);
    expect(edges).toEqual(['posts.user_id->users.id']);
    expect(warnings).toEqual(['Skipped 1 down migration (1_users.down.sql): only up migrations build the schema.']);
  });

  it('sorts folders of migrations (Prisma, diesel) by path, and skips diesel\'s down.sql and Flyway undo files', () => {
    const { d } = load([
      { path: '2024_02_x/up.sql', content: 'ALTER TABLE a ADD COLUMN b int;' },
      { path: '2024_02_x/down.sql', content: 'DROP TABLE a;' },
      { path: '2024_01_x/up.sql', content: 'CREATE TABLE a (id int);' },
      { path: 'V2__more.sql', content: 'ALTER TABLE a ADD COLUMN c int;' },
      { path: 'U2__more.sql', content: 'DROP TABLE a;' },
    ]);
    expect(d.nodes[0].rows!.map((r) => r.name)).toEqual(['id', 'b', 'c']);
  });

  it('notes problems with the file they come from', () => {
    const { warnings } = load([
      { path: '1.sql', content: 'CREATE TABLE a (id int);' },
      { path: '2.sql', content: 'ALTER TABLE nope ADD COLUMN x int;' },
    ]);
    expect(warnings).toEqual(["2.sql: ALTER TABLE nope: the table isn't created before it; skipped the change"]);
  });
});

describe('importSql: comments and odd input', () => {
  it('ignores -- , # and nested /* */ comments', () => {
    const { rows } = load(`/* header /* nested */ still comment */
      CREATE TABLE t ( -- the table
        a int, # mysql comment
        /* b int, */ c text
      );`);
    expect(rows('t')).toEqual(['a', 'c']);
  });

  it('prints notes and types that need quoting so they parse back', () => {
    const { row } = load(`CREATE TABLE t (a int COMMENT 'has "quotes", [brackets] and # hash', b "weird # type");`);
    expect(row('t', 'a').note).toBe('has "quotes", [brackets] and # hash');
    expect(row('t', 'b').type).toBe('weird # type');
  });

  it('says so when there are no tables', () => {
    const res = importSql('CREATE INDEX i ON t (a); SELECT 1;');
    expect(res.source).toBe('');
    expect(res.warnings.join(' ')).toMatch(/No CREATE TABLE statements found \(only CREATE INDEX, SELECT\)/);
    expect(importSql('').source).toBe('');
    expect(importSql([]).source).toBe('');
  });

  it('never throws on garbage, and whatever it returns parses cleanly', () => {
    const samples = [
      'CREATE TABLE',
      'CREATE TABLE (',
      'CREATE TABLE t (',
      'CREATE TABLE t (a int REFERENCES',
      'CREATE TABLE t (a int, FOREIGN KEY (a) REFERENCES)',
      "CREATE TABLE t (a text DEFAULT 'unterminated",
      'CREATE TABLE t (a int) ; ALTER TABLE t DROP COLUMN zz; ALTER TABLE t RENAME COLUMN q TO r; ALTER TABLE',
      'CREATE FUNCTION f() AS $$ never closed',
      '))))((((;;;;,,,,',
      '"unterminated identifier',
      '[[[[]]]]',
      'CREATE TABLE t (a int, PRIMARY KEY (nope), FOREIGN KEY (a, b) REFERENCES u (x))',
      'CREATE TABLE "constructor" ("__proto__" int REFERENCES "toString")',
      '\u0000￿\ud800',
      'DELIMITER $$\nCREATE TABLE t (a int)$$\nDELIMITER ;',
      'CREATE TABLE t AS SELECT 1; CREATE TABLE u LIKE t; CREATE TABLE p PARTITION OF t FOR VALUES IN (1);',
      'CREATE TABLE t (' + 'a int, '.repeat(2000) + 'b int)',
      '('.repeat(50_000),
      'CREATE TABLE t (x int ' + '('.repeat(20_000) + ')',
    ];
    for (const s of samples) {
      const res = importSql(s);
      expect(typeof res.source).toBe('string');
      expect(Array.isArray(res.warnings)).toBe(true);
      if (res.source) clean(res.source);
    }
    for (let seed = 1; seed < 200; seed++) {
      let x = seed;
      const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      const words = ['CREATE', 'TABLE', 'ALTER', 'DROP', 'ADD', 'COLUMN', 'CONSTRAINT', 'FOREIGN', 'KEY', 'PRIMARY', 'REFERENCES', 'UNIQUE', 'NOT', 'NULL', '(', ')', ',', ';', 't', 'u', 'id', 'int', "'s'", '"q"', '`b`', '$$', '--', '/*', '*/', 'RENAME', 'TO', 'COMMENT', 'ON', 'IS', '.', 'DEFAULT', 'BEGIN', 'END'];
      const text = Array.from({ length: 80 }, () => words[Math.floor(rnd() * words.length)]).join(' ');
      const res = importSql(text);
      if (res.source) clean(res.source);
    }
  });

  it('honours title and direction options', () => {
    const { d } = { d: clean(importSql('CREATE TABLE t (id int);', { title: 'Schema "v2"', direction: 'down' }).source) };
    expect(d.title).toBe('Schema "v2"');
    expect(d.direction).toBe('down');
  });
});
