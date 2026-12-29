import { execFileSync } from 'node:child_process';
import { loadTestEnv } from './test-env.js';
export default function setup() {
    loadTestEnv();
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], { stdio: 'inherit' });
}
//# sourceMappingURL=global-setup.js.map