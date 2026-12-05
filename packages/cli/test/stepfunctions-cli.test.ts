/**
 * Step Functions import through the built CLI: `diagrammar import stepfunctions <file|->`, rendering the result,
 * and the format's aliases. Builds dist/cli.js when it's missing or older than the sources.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from '@diagrammar/core';
import { cli, ensureBuilt } from './build.js';
import { tempDir } from './helpers.js';

const FIXTURES = resolve(fileURLToPath(new URL('../../core/test/interop/fixtures/stepfunctions', import.meta.url)));

let dir: string;
let cleanup: () => Promise<void>;
beforeAll(async () => {
  await ensureBuilt();
  ({ dir, cleanup } = await tempDir());
}, 300_000);
afterAll(() => cleanup());

const node = (args: string[], input?: string) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, input, encoding: 'utf8' });

describe('diagrammar import stepfunctions', () => {
  it('imports an ASL file to a .dg file and renders it', () => {
    const out = join(dir, 'order.dg');
    const res = node(['import', 'stepfunctions', join(FIXTURES, 'order-processing.asl.json'), '-o', out, '-r', join(dir, 'order.svg')]);
    expect(res.status, res.stderr).toBe(0);
    const { diagram } = parse(readFileSync(out, 'utf8'));
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.kind).toBe('state');
    expect(existsSync(join(dir, 'order.svg'))).toBe(true);
    expect(readFileSync(join(dir, 'order.svg'), 'utf8')).toContain('ValidateOrder');
  });

  it('reads a SAM template from stdin with the sfn alias, and checks clean', () => {
    const res = node(['import', 'sfn', '-'], readFileSync(join(FIXTURES, 'sam-template.yaml'), 'utf8'));
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toMatch(/^kind state\n/);
    expect(res.stdout).toContain('[*] -> gather_data');
  });

  it('fails with the importer\'s note on input without a state machine', () => {
    const res = node(['import', 'stepfunctions', '-'], '{"Resources": {}}');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/nothing to import|No Step Functions state machine/);
  });

  it('lists the format in import --help', () => {
    const res = node(['import', '--help']);
    expect(res.stdout).toContain('stepfunctions');
  });
});
