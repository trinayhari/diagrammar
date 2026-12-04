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

  // 1. The editor loads from `diagrammar serve` and, on an empty workspace, opens the welcome diagram.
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
  // The change is marked: a toast naming the agent, a pink badge on the node, pink source lines, presence.
  await expect(page.getByTestId('agent-toast')).toContainText('e2e-agent added From the agent + 1 edge');
  await expect(page.getByTestId('agent-badge')).toHaveText('e2e-agent');
  await expect(page.locator('.cm-line.cm-fd-agent')).toHaveCount(2);
  await expect(page.getByTestId('mcp-card')).toContainText('e2e-agent is editing');
  await expect(page.getByRole('img', { name: 'e2e-agent is editing' })).toBeVisible();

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

test('import: paste Mermaid, upload draw.io, preview live, create diagrams', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  await page.goto('/');
  await expect(page.getByTestId('canvas')).toBeVisible();

  // Paste a Mermaid flowchart: detected, converted and previewed in the browser.
  await page.getByTestId('import-button').click();
  await page.getByTestId('import-text').fill('flowchart LR\n  subgraph backend [Backend]\n    api(API) --> db[(Orders DB)]\n  end\n  web[Web app] -->|HTTPS| api\n');
  await expect(page.getByTestId('import-format')).toHaveText('Mermaid (flowchart, erDiagram)');
  await expect(page.getByTestId('import-counts')).toHaveText('3 nodes · 2 edges · 1 group');
  await expect(page.getByTestId('import-preview').locator('svg [data-fd-kind="node"][data-fd-id="db"]')).toBeVisible();
  await page.getByTestId('import-name').fill('from-mermaid');
  await page.getByRole('button', { name: 'Create diagram' }).click();
  await expect(page).toHaveURL(/\/d\/from-mermaid$/);
  await expect(node(page, 'api')).toBeVisible();
  const src = await serverSource(page, 'from-mermaid');
  expect(src).toMatch(/group backend "Backend" \{/);
  expect(src).toContain('db: Orders DB [shape: cylinder]');

  // Upload a two-page draw.io file: the page picker switches what's imported; warnings are shown.
  await page.getByTestId('import-button').click();
  const fixture = new URL('../../../packages/core/test/interop/fixtures/drawio/handmade.drawio', import.meta.url).pathname;
  await page.getByTestId('import-file').setInputFiles(fixture);
  await expect(page.getByTestId('import-format')).toHaveText('draw.io');
  await expect(page.getByLabel('draw.io page')).toBeVisible();
  await expect(page.getByTestId('import-warnings')).toContainText('not connected at both ends');
  await expect(page.getByTestId('import-name')).toHaveValue('handmade');
  await page.getByRole('button', { name: 'Create diagram' }).click();
  await expect(page).toHaveURL(/\/d\/handmade$/);
  await expect(node(page, 'customer')).toBeVisible();
  expect(await serverSource(page, 'handmade')).toMatch(/^title "Order flow"/);

  // Dropping a file on the code pane opens the import dialog with it (and doesn't paste it into the source).
  const before = await serverSource(page, 'handmade');
  const dt = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(['services:\n  web:\n    image: nginx\n    depends_on: [api]\n  api:\n    image: node:22\n'], 'docker-compose.yml'));
    return d;
  });
  for (const type of ['dragenter', 'dragover', 'drop']) await page.locator('.cm-content').dispatchEvent(type, { dataTransfer: dt });
  await expect(page.getByTestId('import-format')).toHaveText('Docker Compose');
  await expect(page.getByTestId('import-counts')).toContainText('2 nodes');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('import-dialog')).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(await serverSource(page, 'handmade')).toBe(before);
  await expect(page.locator('.cm-content')).not.toContainText('services:');

  expect(problems).toEqual([]);
});

test('drag into a group, undo; keyboard-only selection leaves buttons and menus their keys', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  const source = 'web: Web app\napi: API\ngroup data "Data" {\n  db: Postgres [shape: cylinder]\n  cache: Redis\n}\nweb -> api\napi -> db\napi -> cache\n';
  expect((await page.request.post('/api/diagrams', { data: { name: 'groups', source } })).status()).toBe(201);
  await page.goto('/d/groups');
  await expect(node(page, 'api')).toBeVisible();

  // Drag "api" onto the Data group: the hint names it, and the drop moves the declaration into the group.
  const a = (await node(page, 'api').boundingBox())!;
  const g = (await page.locator('.diagram-svg [data-fd-kind="group"][data-fd-id="data"]').boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height - 8, { steps: 12 });
  await expect(page.getByTestId('drop-hint')).toContainText('Move into Data');
  await page.mouse.up();
  await expect.poll(() => serverSource(page, 'groups')).toMatch(/group data "Data" \{[^}]*\bapi: API[^}]*\}/);
  // One undo step puts it back (auto-layout diagram: nothing gets pinned).
  await page.getByTestId('canvas').click({ position: { x: 300, y: 30 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => serverSource(page, 'groups')).toBe(source);

  // Tab on the focused canvas selects nodes in source order.
  await page.getByTestId('canvas').focus();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('canvas').locator('.sr-only[aria-live]')).toHaveText('Node Web app');
  // Enter on a focused toolbar button presses it; it doesn't rename the selected node.
  const zoom = page.getByRole('button', { name: 'Zoom in' });
  const zoomBefore = await page.getByTestId('canvas').getByRole('button', { name: /%$/ }).textContent();
  await zoom.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.label-editor')).toHaveCount(0);
  await expect(page.getByTestId('canvas').getByRole('button', { name: /%$/ })).not.toHaveText(zoomBefore!);
  // Arrows in an open menu move through its items instead of nudging the selected node.
  await page.getByTestId('export-menu').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: /SVG image/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: /PNG image/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByTestId('export-menu')).toBeFocused();
  await page.waitForTimeout(800);
  expect(await serverSource(page, 'groups')).toBe(source);

  expect(problems).toEqual([]);
});

test('dark mode: the canvas and diagrams without a theme turn dark; exports keep the diagram theme', async ({ page }) => {
  await page.request.put('/api/diagrams/darkmode', { data: { source: 'title "Dark"\nweb -> api -> db\n' } });
  await page.addInitScript(() => localStorage.setItem('diagrammar:appearance', '"dark"'));
  await page.goto('/d/darkmode');
  await expect(node(page, 'api')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'dark');
  await expect(page.locator('.diagram-svg svg')).toHaveAttribute('data-fd-theme', 'dark');
  const bg = await page.getByTestId('canvas').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).toBe('rgb(16, 15, 15)'); // the dark canvas token (#100F0F)
  // The export is the diagram's own theme (light, as it names none).
  const svg = await (await page.request.get('/api/diagrams/darkmode/export.svg?download=0')).text();
  expect(svg).toContain('data-fd-theme="default"');

  // Choosing Light writes the theme, so the diagram stays light in dark mode.
  await page.getByRole('button', { name: 'Diagram theme: Default' }).click();
  await page.getByRole('menuitem', { name: 'Light', exact: true }).click();
  await expect.poll(() => serverSource(page, 'darkmode')).toContain('theme default');
  await expect(page.locator('.diagram-svg svg')).toHaveAttribute('data-fd-theme', 'default');
  // And Auto drops it again.
  await page.getByRole('button', { name: 'Diagram theme: Light' }).click();
  await page.getByRole('menuitem', { name: /Default \(follows light or dark\)/ }).click();
  await expect.poll(() => serverSource(page, 'darkmode')).not.toContain('theme');
  await expect(page.locator('.diagram-svg svg')).toHaveAttribute('data-fd-theme', 'dark');
});

test('floating toolbar and inspector: add, connect, restyle, reveal in source', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  const source = 'title "Tools"\nweb: Web app\napi: API\nweb -> api: HTTPS\n';
  expect((await page.request.post('/api/diagrams', { data: { name: 'tools', source } })).status()).toBe(201);
  await page.goto('/d/tools');
  await expect(node(page, 'api')).toBeVisible();

  // The toolbar is one floating pill at the bottom centre (46 tall), clear of the zoom pill, with Select active.
  const toolbar = page.getByTestId('toolbar');
  const tb = (await toolbar.boundingBox())!;
  const canvasBox = (await page.getByTestId('canvas').boundingBox())!;
  expect(Math.abs(tb.x + tb.width / 2 - (canvasBox.x + canvasBox.width / 2))).toBeLessThan(2);
  expect(canvasBox.y + canvasBox.height - (tb.y + tb.height)).toBeCloseTo(16, 0);
  expect(tb.height).toBeCloseTo(46, 0);
  const zb = (await page.getByTestId('zoom').boundingBox())!;
  expect(zb.x).toBeGreaterThan(tb.x + tb.width);
  await expect(toolbar.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');

  // Add a cylinder from the toolbar: it's written to the source and its label opens for editing.
  await toolbar.getByRole('button', { name: 'Add cylinder' }).click();
  await expect(page.locator('.label-editor')).toBeVisible();
  await page.keyboard.type('Orders DB');
  await page.keyboard.press('Enter');
  await expect.poll(() => serverSource(page, 'tools')).toMatch(/cylinder: Orders DB \[shape: cylinder\]/);

  // The connector tool draws an edge from anywhere on a node, then goes back to Select.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('inspector')).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Connect' }).click();
  await expect(toolbar.getByRole('button', { name: 'Connect' })).toHaveAttribute('aria-pressed', 'true');
  const a = (await node(page, 'web').boundingBox())!;
  const c = (await node(page, 'cylinder').boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => serverSource(page, 'tools')).toContain('web -> cylinder');
  await expect(toolbar.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true');

  // The inspector floats top right: shape grid, colours with Auto, connections, reveal in source. (Close the new
  // edge's inspector first: its sectioned card can cover the node on the right at this size.)
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('inspector')).toHaveCount(0);
  await node(page, 'api').click();
  const insp = page.getByTestId('inspector');
  await expect(insp).toBeVisible();
  const ib = (await insp.boundingBox())!;
  expect(ib.width).toBeCloseTo(272, 0);
  expect(canvasBox.x + canvasBox.width - (ib.x + ib.width)).toBeCloseTo(12, 0);
  await expect(insp.getByRole('radio', { name: 'Auto color' })).toHaveAttribute('aria-checked', 'true');
  // Auto and the nine hues sit on one row, even when a classic scrollbar (which headless Chrome hides) takes
  // 8 px of the inspector's width.
  const swatchRows = await insp.locator('.swatches').evaluate((row) => {
    (row as HTMLElement).style.width = `${row.getBoundingClientRect().width - 8}px`;
    const tops = new Set([...row.children].map((e) => Math.round(e.getBoundingClientRect().top)));
    (row as HTMLElement).style.width = '';
    return tops.size;
  });
  expect(swatchRows).toBe(1);
  await expect(insp.getByRole('button', { name: /^Shape / })).toHaveCount(12);
  await insp.getByRole('button', { name: 'Shape hexagon' }).click();
  await insp.getByRole('radio', { name: 'teal' }).click();
  await expect.poll(() => serverSource(page, 'tools')).toMatch(/api: API \[shape: hexagon, color: teal\]/);
  await expect(insp.getByRole('button', { name: 'From web, HTTPS' })).toBeVisible();
  await expect(insp.getByRole('button', { name: /^To / })).toHaveCount(0);
  await expect(insp).toContainText('Line 3 in source');
  await insp.getByRole('button', { name: 'Reveal' }).click();
  await expect(page.locator('.cursor-pos')).toHaveText('Ln 3, Col 1');
  // A connection row selects its edge.
  await node(page, 'api').click();
  await insp.getByRole('button', { name: 'From web, HTTPS' }).click();
  await expect(insp).toContainText('web->api · edge');
  await page.keyboard.press('Escape');
  await expect(insp).toHaveCount(0);

  // Format re-indents the source; the code header counts lines.
  await expect(page.locator('.code-lines')).toHaveText(/\d+ lines/);
  expect(problems).toEqual([]);
});

test('narrow windows: the floating toolbar stays inside the canvas and clear of the zoom control', async ({ page }) => {
  const source = 'title "Narrow"\nweb: Web app\napi: API\nweb -> api\n';
  expect((await page.request.post('/api/diagrams', { data: { name: 'narrow', source } })).status()).toBe(201);
  const apart = (a: { x: number; width: number }, b: { x: number; width: number }) => a.x + a.width <= b.x || b.x + b.width <= a.x;
  for (const width of [1280, 1024, 860, 720]) {
    await page.setViewportSize({ width, height: 760 });
    await page.goto('/d/narrow');
    await expect(node(page, 'api')).toBeVisible();
    const canvas = (await page.getByTestId('canvas').boundingBox())!;
    const tb = (await page.getByTestId('toolbar').boundingBox())!;
    expect(tb.x).toBeGreaterThanOrEqual(canvas.x);
    expect(tb.x + tb.width).toBeLessThanOrEqual(canvas.x + canvas.width);
    const zoom = await page.getByTestId('zoom').boundingBox();
    if (zoom) expect(apart(tb, zoom), `toolbar and zoom overlap at ${width}px`).toBe(true);
    // Whatever the bar leaves out on a narrow canvas is still in More shapes.
    if (!(await page.getByRole('button', { name: 'Add cylinder' }).isVisible())) {
      await page.getByRole('button', { name: 'More shapes' }).click();
      await expect(page.getByRole('menuitem', { name: 'Add cylinder' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Undo' })).toBeVisible();
      await page.keyboard.press('Escape');
    }
  }
  // The file name keeps its room in the top bar; the wordmark goes first.
  await expect(page.locator('.wordmark')).toBeHidden();
  expect((await page.locator('.doc-name .ellipsis').boundingBox())!.width).toBeGreaterThan(40);

  // A phone: the bar collapses to icons, which keep their names, and nothing in it overlaps or leaves the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/d/narrow');
  await expect(node(page, 'api')).toBeVisible();
  const bar = page.locator('.topbar');
  for (const name of ['Code', 'Split', 'Canvas']) await expect(bar.getByRole('radio', { name, exact: true })).toBeVisible();
  for (const name of ['Export', 'Connect an agent', 'Saved']) await expect(bar.getByRole('button', { name, exact: true })).toBeVisible();
  const boxes = await bar.locator('button:visible').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, width: r.width })));
  for (const b of boxes) expect(b.x + b.width).toBeLessThanOrEqual(390);
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].x, 'top bar buttons overlap').toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width - 0.5);
});
