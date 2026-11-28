import { execFile } from 'node:child_process';

export interface GitResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

export interface GitOptions {
  cwd: string;
  /** Extra config passed through GIT_CONFIG_* env vars, so it never appears in argv or .git/config. */
  config?: Record<string, string>;
  input?: Buffer;
}

/** Run git without a shell. Never throws on a non-zero exit; callers decide. */
export function git(args: string[], opts: GitOptions): Promise<GitResult> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: 'echo',
    GCM_INTERACTIVE: 'never',
    LC_ALL: 'C',
  };
  const cfg = Object.entries(opts.config ?? {});
  if (cfg.length) {
    env.GIT_CONFIG_COUNT = String(cfg.length);
    cfg.forEach(([k, v], i) => {
      env[`GIT_CONFIG_KEY_${i}`] = k;
      env[`GIT_CONFIG_VALUE_${i}`] = v;
    });
  }
  return new Promise((resolve) => {
    const child = execFile('git', args, { cwd: opts.cwd, env, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? Number((err as { code: number }).code) : 1) : 0;
      resolve({ code, stdout: stdout as Buffer, stderr: (stderr as Buffer).toString('utf8') });
    });
    if (opts.input) child.stdin?.end(opts.input);
  });
}
