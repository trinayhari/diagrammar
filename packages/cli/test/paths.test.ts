import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { launchCommand, packageRoot, shellLine } from '../src/paths.js';
import { tempDir } from './helpers.js';

describe('launchCommand', () => {
  it('is npx for a copy installed from npm (under node_modules)', async () => {
    const root = join((await tempDir()).dir, 'node_modules', 'diagrammar');
    await mkdir(join(root, 'dist'), { recursive: true });
    await writeFile(join(root, 'dist', 'cli.js'), '');
    expect(launchCommand(root)).toEqual({ command: 'npx', args: ['-y', 'diagrammar'] });
  });

  it('is node with the built cli.js for a source checkout', async () => {
    const root = join((await tempDir()).dir, 'src', 'diagrammar', 'packages', 'cli');
    await mkdir(join(root, 'dist'), { recursive: true });
    await writeFile(join(root, 'dist', 'cli.js'), '');
    expect(launchCommand(root)).toEqual({ command: 'node', args: [join(root, 'dist', 'cli.js')] });
  });

  it('falls back to npx when there is no built CLI to point at', async () => {
    expect(launchCommand((await tempDir()).dir)).toEqual({ command: 'npx', args: ['-y', 'diagrammar'] });
  });

  it('defaults to this package', () => {
    expect(launchCommand().command).toMatch(/^(node|npx)$/);
    if (launchCommand().command === 'node') expect(launchCommand().args[0]).toBe(join(packageRoot(), 'dist', 'cli.js'));
  });
});

describe('shellLine', () => {
  it('quotes only the words that need it', () => {
    expect(shellLine({ command: 'npx', args: ['-y', 'diagrammar'] }, 'mcp', '--dir', './diagrams')).toBe('npx -y diagrammar mcp --dir ./diagrams');
    expect(shellLine({ command: 'node', args: ['/Users/me/My Code/cli.js'] }, 'mcp')).toBe("node '/Users/me/My Code/cli.js' mcp");
    expect(shellLine({ command: 'node', args: ["/tmp/it's/cli.js"] })).toBe("node '/tmp/it'\\''s/cli.js'");
  });
});
