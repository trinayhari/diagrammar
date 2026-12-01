import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect, test, type Page } from '@playwright/test';

/** The diagram's source as the server has it. */
async function serverSource(page: Page, name: string): Promise<string> {
  const res = await page.request.get(`/api/diagrams/${encodeURIComponent(name)}`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { source: string }).source;
}

const node = (page: Page, id: string) => page.locator(`.diagram-svg [data-fd-kind="node"][data-fd-id="${id}"]`);

test('editor + agent loop against the real server', async ({ page, baseURL }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));

  // 1. The editor loads from `flowdraft serve` and, on an empty workspace, opens the welcome diagram.
  await page.goto('/');
  await expect(page).toHaveURL(/\/d\/welcome$/);
  await expect(node(page, 'you')).toBeVisible();
  await expect(page.getByTestId('save-state')).toHaveText(/Saved/);

  // 2. Typing in the code updates the preview, and autosave writes it to disk.
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\nzeta: Zeta node\n');
  await expect(node(page, 'zeta')).toBeVisible();
  await expect.poll(() => serverSource(page, 'welcome')).toContain('zeta: Zeta node');

  // 3. Dragging a node pins it: a `layout` entry is written to the source.
  const box = (await node(page, 'zeta').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 90, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => serverSource(page, 'welcome')).toMatch(/layout \{[^}]*\bzeta: -?\d+, -?\d+/);

  // 4. An agent's MCP edit shows up live, and keeps the person's layout.
  const agent = new Client({ name: 'e2e-agent', version: '0.0.0' });
  await agent.connect(new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp`)));
  const read = (await agent.callTool({ name: 'read_diagram', arguments: { name: 'welcome' } })) as { content: Array<{ type: string; text?: string }> };
  expect(read.content.map((c) => c.text ?? '').join('\n')).toMatch(/zeta[^\n]*pinned/);
  const edit = (await agent.callTool({
    name: 'edit_diagram',
    arguments: { name: 'welcome', operations: [{ op: 'add_node', id: 'from_agent', label: 'From the agent' }, { op: 'add_edge', from: 'agent', to: 'from_agent' }] },
  })) as { isError?: boolean };
  expect(edit.isError).toBeFalsy();
  await expect(node(page, 'from_agent')).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('from_agent: From the agent');
  expect(await serverSource(page, 'welcome')).toMatch(/layout \{[^}]*\bzeta:/);

  // 5. Undo undoes the person's last step (the drag), not the agent's change.
  await page.getByTestId('canvas').click({ position: { x: 300, y: 30 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => serverSource(page, 'welcome')).not.toMatch(/\bzeta: -?\d+, -?\d+/);
  const after = await serverSource(page, 'welcome');
  expect(after).toContain('from_agent: From the agent');
  expect(after).toContain('zeta: Zeta node');
  await expect(node(page, 'from_agent')).toBeVisible();

  await agent.close();
  expect(problems).toEqual([]);
});
