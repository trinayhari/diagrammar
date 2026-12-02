// Runs before `pnpm pack` / `pnpm publish`: build from scratch so the package always ships dist/ (cli.js,
// the editor), and refuse npm, which would publish the "workspace:*" dependency on @diagrammar/core as is.
import { execSync } from 'node:child_process';

if (!/\bpnpm\//.test(process.env.npm_config_user_agent ?? '')) {
  console.error(
    'diagrammar: pack and publish with pnpm (pnpm publish), which turns "@diagrammar/core": "workspace:*" (and @diagrammar/icons) into their versions. Publish @diagrammar/core and @diagrammar/icons first.',
  );
  process.exit(1);
}
// Build core and the editor first (diagrammar... = this package and its workspace dependencies, in order).
execSync('pnpm --filter "diagrammar..." run build', { stdio: 'inherit' });
