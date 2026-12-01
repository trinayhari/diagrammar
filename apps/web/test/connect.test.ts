import { describe, expect, it } from 'vitest';
import { connectLaunch, shellLine } from '../src/components/dialogs';

describe('Connect an agent snippets', () => {
  it('start the Diagrammar the server says, such as a source checkout', () => {
    const info = { kind: 'api' as const, dir: '/w/diagrams', launch: { command: 'node', args: ['/src/diagrammar/packages/cli/dist/cli.js'] } };
    expect(connectLaunch(info)).toEqual(info.launch);
  });

  it('fall back to npx -y diagrammar for servers that do not say, and in browser-only mode', () => {
    expect(connectLaunch({ kind: 'api', dir: '/w' })).toEqual({ command: 'npx', args: ['-y', 'diagrammar'] });
    expect(connectLaunch({ kind: 'local' })).toEqual({ command: 'npx', args: ['-y', 'diagrammar'] });
    expect(connectLaunch(null)).toEqual({ command: 'npx', args: ['-y', 'diagrammar'] });
  });

  it('quote words with spaces for the terminal', () => {
    expect(shellLine(['npx', '-y', 'diagrammar', 'mcp', '--dir', '/w/diagrams'])).toBe('npx -y diagrammar mcp --dir /w/diagrams');
    expect(shellLine(['node', '/Users/me/My Code/cli.js', 'mcp'])).toBe("node '/Users/me/My Code/cli.js' mcp");
  });
});
