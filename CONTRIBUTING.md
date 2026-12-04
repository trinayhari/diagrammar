# Contributing to Diagrammar

Thanks for helping. Diagrammar is a pnpm monorepo:

| Path | What it is |
|---|---|
| `packages/core` | The `.dg` language: parser, edits, layout, SVG renderer, import/export. Runs in Node and the browser. |
| `packages/icons` | Official AWS, Azure, Google Cloud and Kubernetes icon sets. |
| `packages/cli` | The `diagrammar` command: workspace store, HTTP API, MCP server, PNG rendering. |
| `apps/web` | The editor. |
| `apps/site` | The landing page. |

## Getting started

```bash
git clone https://github.com/trinayhari/diagrammar
cd diagrammar
pnpm install
pnpm icons:fetch    # the AWS and Google Cloud icons, which aren't committed (see packages/icons/NOTICE)
pnpm -r build
node packages/cli/dist/cli.js serve --dir ./diagrams   # editor at http://127.0.0.1:5178
```

Run `pnpm --filter @diagrammar/web dev` for the editor with hot reload (it proxies to the server on :5178).

## Before you open a pull request

```bash
pnpm -r typecheck && pnpm test && pnpm -r build
pnpm --filter @diagrammar/web e2e   # needs Chrome (Playwright)
```

- Keep PRs focused: one change, with tests.
- `packages/core` must stay free of Node and DOM APIs (its typecheck enforces this).
- Every error a user or agent can hit carries a `hint` saying how to fix it.
- Changing the language? Update `SYNTAX_GUIDE` in `packages/core/src/guide.ts` and run `pnpm --filter @diagrammar/core gen-docs`.
- Visual changes: attach before/after screenshots or rendered PNGs.
- Never commit AWS or Google Cloud icon artwork (`packages/icons/sets/aws.json`, `gcp.json`, the site's `aws-*`/`gcp-*`
  icons): their vendors don't allow redistributing it, so it's git-ignored and downloaded. Rendered diagrams are fine.

Read [AGENTS.md](AGENTS.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for conventions and the contracts between packages.

## Reporting bugs

Open an issue with the `.dg` source that shows the problem, what you expected, and what you saw (a screenshot or PNG helps).
