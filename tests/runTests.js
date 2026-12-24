import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config/env.js';
import { resolveTestDatabaseUrl, assertTestDatabase } from './testDbGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const config = loadConfig();
const testDatabaseUrl = resolveTestDatabaseUrl(config.databaseUrl);
assertTestDatabase(testDatabaseUrl);

const testFiles = fs
  .readdirSync(__dirname)
  .filter((f) => f.endsWith('.test.js'))
  .sort()
  .map((f) => path.join(__dirname, f));

const child = spawn(
  process.execPath,
  ['--test', '--test-timeout=30000', ...testFiles],
  {
    env: { ...process.env, DATABASE_URL: testDatabaseUrl },
    stdio: 'inherit'
  }
);

child.on('exit', (code) => {
  process.exit(code ?? 1);
});
