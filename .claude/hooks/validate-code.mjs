#!/usr/bin/env node
// PostToolUse hook: type-checks the web workspace after Claude edits a
// .ts/.tsx file under web/src. It only reports errors; it never fixes them.
//
// Exit codes:
//   0 - validation passed, or the edited file is out of scope
//   1 - infrastructure error (bad input, npm/tsc could not run, timeout)
//   2 - TypeScript errors found (details on stderr, fed back to Claude)

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG = '[validate-code]';
// Must stay below the hook timeout in .claude/settings.json (120 s).
const TSC_TIMEOUT_MS = 100_000;

function fail(message) {
  process.stderr.write(`${TAG} INFRA ERROR: ${message}\n`);
  process.exit(1);
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (data += chunk));
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

function projectRoot() {
  if (process.env.CLAUDE_PROJECT_DIR) return path.resolve(process.env.CLAUDE_PROJECT_DIR);
  // Fallback: this script lives in <root>/.claude/hooks/.
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

function isInScope(root, filePath) {
  const rel = path.relative(root, path.resolve(root, filePath)).split(path.sep).join('/');
  return rel.startsWith('web/src/') && /\.tsx?$/.test(rel);
}

function runTsc(root) {
  const args = ['exec', '-w', 'web', '--', 'tsc', '--noEmit'];
  const options = { cwd: root, encoding: 'utf8', timeout: TSC_TIMEOUT_MS, windowsHide: true };
  // On Windows npm is npm.cmd, which Node only launches through a shell.
  // The arguments are fixed literals, so joining them is safe.
  return process.platform === 'win32'
    ? spawnSync(`npm ${args.join(' ')}`, { ...options, shell: true })
    : spawnSync('npm', args, options);
}

async function main() {
  let event;
  try {
    event = JSON.parse(await readStdin());
  } catch (err) {
    fail(`could not parse hook event from stdin: ${err.message}`);
  }

  const filePath = event?.tool_input?.file_path;
  if (typeof filePath !== 'string' || filePath === '') process.exit(0);

  const root = projectRoot();
  if (!isInScope(root, filePath)) process.exit(0);

  const result = runTsc(root);

  if (result.error) {
    if (result.error.code === 'ETIMEDOUT') {
      fail(`tsc did not finish within ${TSC_TIMEOUT_MS / 1000} s`);
    }
    fail(`could not run npm: ${result.error.message}`);
  }
  if (result.signal) fail(`tsc was terminated by signal ${result.signal}`);

  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();

  if (result.status === 0) {
    process.stdout.write(`${TAG} PASSED: TypeScript check OK after editing ${filePath}\n`);
    process.exit(0);
  }

  // tsc exits 1 or 2 with "error TS" lines when it finds type errors.
  // Anything else (npm missing workspace, tsc not installed...) is infrastructure.
  if (/error TS\d+/.test(output)) {
    process.stderr.write(
      `${TAG} FAILED: TypeScript errors after editing ${filePath}\n` +
        `Command: npm exec -w web -- tsc --noEmit\n\n${output}\n`,
    );
    process.exit(2);
  }

  fail(`tsc exited with code ${result.status} without type errors:\n${output}`);
}

main().catch((err) => fail(err?.stack ?? String(err)));
