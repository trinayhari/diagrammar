// Runs before `pnpm pack` / `pnpm publish`: build from scratch so the package always ships dist/ (cli.js,
// the editor), and refuse npm, which would publish the "workspace:*" dependency on @flowdraft/core as is.
import { execSync } from 'node:child_process';

if (!/\bpnpm\//.test(process.env.npm_config_user_agent ?? '')) {
  console.error(
    'flowdraft: pack and publish with pnpm (pnpm publish), which turns "@flowdraft/core": "workspace:*" into its version. Publish @flowdraft/core first.',
  );
  process.exit(1);
}
// Build core and the editor first (flowdraft... = this package and its workspace dependencies, in order).
execSync('pnpm --filter "flowdraft..." run build', { stdio: 'inherit' });
