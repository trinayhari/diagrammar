# Working on Diagrammar

- Monorepo with pnpm workspaces: `packages/core` (language), `packages/cli` (server, MCP, CLI), `apps/web` (editor), `apps/site`
  (landing page). The logo, icons and brand spec are in `brand/` (`brand/BRAND-SPEC.md`).
- Read `docs/ARCHITECTURE.md` first; it is the contract between packages (HTTP API, events, core exports).
- The language reference agents see is `SYNTAX_GUIDE` in `packages/core/src/guide.ts`; after changing it run
  `pnpm --filter @diagrammar/core gen-docs` to refresh `docs/SYNTAX.md` (a test checks they match).
- Core must stay isomorphic (no Node or DOM APIs) — it runs in the browser and in Node. `packages/core/tsconfig.json`
  typechecks `src` with neither Node nor DOM types; `src/platform.d.ts` declares the few web APIs both have that core
  uses. Tests and scripts typecheck with Node types through `tsconfig.test.json`.
- Every user-visible error carries a `hint` that tells an agent how to fix it.
- AWS and Google Cloud icon artwork is never committed (vendors forbid redistribution): `pnpm icons:fetch` downloads it
  into the CLI's cache, where the server, tests and site read it (`@diagrammar/icons/locate`).
- Before a PR: `pnpm -r typecheck && pnpm test && pnpm -r build`.
- Keep commits focused; one feature per PR, with tests.
- Never use `git stash`: stashes are shared by every worktree of the repo, and agents work in parallel worktrees.
