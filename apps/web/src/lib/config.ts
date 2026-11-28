/** Server-only configuration. Values come from environment variables; never log them. */
export interface AppConfig {
  clientId: string;
  clientSecret: string;
  appSlug: string;
  sessionSecret: string;
  /** e.g. https://github.com */
  githubWebUrl: string;
  /** e.g. https://api.github.com */
  githubApiUrl: string;
  dataBranch: string;
  /** Shards from other commits loaded for context on the run page. */
  historyLimit: number;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export function getConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const missing = ['GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET', 'GITHUB_APP_SLUG', 'SESSION_SECRET'].filter((k) => !env[k]);
  if (missing.length) throw new ConfigError(`Missing environment variables: ${missing.join(', ')}. See BUILD_STATUS.md → "Owner setup".`);
  if ((env.SESSION_SECRET ?? '').length < 32) throw new ConfigError('SESSION_SECRET must be at least 32 characters.');
  return {
    clientId: env.GITHUB_APP_CLIENT_ID!,
    clientSecret: env.GITHUB_APP_CLIENT_SECRET!,
    appSlug: env.GITHUB_APP_SLUG!,
    sessionSecret: env.SESSION_SECRET!,
    githubWebUrl: (env.GITHUB_WEB_URL || 'https://github.com').replace(/\/+$/, ''),
    githubApiUrl: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, ''),
    dataBranch: env.FLAKEPRINT_DATA_BRANCH || 'flakeprint-data',
    historyLimit: Number(env.FLAKEPRINT_HISTORY_LIMIT || 50),
  };
}
