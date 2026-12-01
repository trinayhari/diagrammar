/**
 * End-to-end smoke test: the real `diagrammar serve` (packages/cli) serving the built editor, driven in Chrome,
 * with an MCP client acting as the agent. Needs `pnpm -r build` first and Google Chrome (or set
 * DG_E2E_CHANNEL=chromium after `npx playwright install chromium`). Run with `pnpm --filter @diagrammar/web e2e`.
 */
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

const root = resolve(import.meta.dirname, '../..');
const cli = join(root, 'packages/cli/dist/cli.js');
const web = join(root, 'apps/web/dist/index.html');
for (const [file, what] of [
  [cli, 'the CLI'],
  [web, 'the editor'],
] as const) {
  if (!existsSync(file)) throw new Error(`e2e: ${what} isn't built (${file} is missing). Run \`pnpm -r build\` first.`);
}

// Workers inherit the runner's environment, so every process agrees on the folder and port.
process.env.DG_E2E_DIR ??= mkdtempSync(join(tmpdir(), 'diagrammar-e2e-'));
process.env.DG_E2E_PORT ??= '5199';
const port = Number(process.env.DG_E2E_PORT);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL,
    channel: process.env.DG_E2E_CHANNEL ?? 'chrome',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node "${cli}" serve --dir "${process.env.DG_E2E_DIR}" --port ${port}`,
    url: `${baseURL}/api/info`,
    reuseExistingServer: false,
    stdout: 'pipe',
    timeout: 20_000,
  },
});
