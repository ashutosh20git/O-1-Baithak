// SAM needs physical packages in the zip. Workspace links point outside the artifact.
import { execSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (!process.argv[2]) throw new Error('An artifact directory is required');
const output = resolve(process.argv[2]);
const stage = mkdtempSync(join(tmpdir(), 'baithak-api-'));
try {
  for (const file of ['package.json', 'package-lock.json', 'apps/api/package.json', 'apps/web/package.json']) {
    cpSync(file, join(stage, file));
  }
  for (const name of readdirSync('packages')) {
    const file = `packages/${name}/package.json`;
    cpSync(file, join(stage, file));
  }
  execSync('npm ci --workspace @baithak/api --omit=dev --no-audit --no-fund', {
    cwd: stage, stdio: 'inherit'
  });
  for (const entry of readdirSync(join(stage, 'node_modules'))) {
    if (entry === '@baithak' || entry.startsWith('.')) continue;
    cpSync(join(stage, 'node_modules', entry), join(output, 'node_modules', entry), { recursive: true });
  }
  for (const name of ['config', 'storage', 'ingestion']) {
    const dest = join(output, 'node_modules', '@baithak', name);
    for (const file of ['package.json', 'src']) {
      cpSync(join('packages', name, file), join(dest, file), { recursive: true });
    }
  }
  for (const file of ['package.json', 'lambda.js', 'portal.js', 'portal-lambda.js']) cpSync(join('apps/api', file), join(output, file));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
