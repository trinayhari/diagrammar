# Working on FlowDraft

- Monorepo with pnpm workspaces: `packages/core` (language), `packages/cli` (server, MCP, CLI), `apps/web` (editor).
- Read `docs/ARCHITECTURE.md` first; it is the contract between packages (HTTP API, events, core exports).
- The language reference agents see is `SYNTAX_GUIDE` in `packages/core/src/guide.ts`; after changing it run
  `pnpm --filter @flowdraft/core gen-docs` to refresh `docs/SYNTAX.md` (a test checks they match).
- Core must stay isomorphic (no Node or DOM APIs) — it runs in the browser and in Node.
- Every user-visible error carries a `hint` that tells an agent how to fix it.
- Before a PR: `pnpm -r typecheck && pnpm -r test && pnpm -r build`.
- Keep commits focused; one feature per PR, with tests.
- Never use `git stash`: stashes are shared by every worktree of the repo, and agents work in parallel worktrees.
