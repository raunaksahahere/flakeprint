import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function tmp(prefix = 'fp-test-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** A bare repository acting as "GitHub". Returns its file:// URL and path. */
export function bareRemote(): { url: string; path: string } {
  const path = join(tmp('fp-remote-'), 'remote.git');
  execFileSync('git', ['init', '--quiet', '--bare', path]);
  return { url: `file://${path}`, path };
}

export function installRejectHook(remotePath: string, message: string) {
  const hook = join(remotePath, 'hooks', 'pre-receive');
  writeFileSync(hook, `#!/bin/sh\necho "${message}" >&2\nexit 1\n`);
  chmodSync(hook, 0o755);
}

export function remoteFiles(remotePath: string, branch = 'flakeprint-data'): string[] {
  return execFileSync('git', ['--git-dir', remotePath, 'ls-tree', '-r', '--name-only', branch], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

export function remoteCommitCount(remotePath: string, branch = 'flakeprint-data'): number {
  return Number(execFileSync('git', ['--git-dir', remotePath, 'rev-list', '--count', branch], { encoding: 'utf8' }).trim());
}
