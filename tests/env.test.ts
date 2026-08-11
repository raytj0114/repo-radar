import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const VALID_ENV = {
  GITHUB_API_TOKEN: 'ghp_test',
  AUTH_SECRET: 'auth-secret',
  AUTH_GITHUB_ID: 'client-id',
  AUTH_GITHUB_SECRET: 'client-secret',
  GOOGLE_GEMINI_API_KEY: 'gemini-key',
  CRON_SECRET: 'cron-secret',
  DATABASE_URL: 'postgresql://postgres:password@localhost:5432/repo_radar',
  DIRECT_URL: 'postgresql://postgres:password@localhost:5432/repo_radar',
} as const;

// envモジュールは検証結果をキャッシュするため、テストごとに再importする
async function importEnv() {
  vi.resetModules();
  const mod = await import('@/lib/env');
  return mod.env;
}

describe('env', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    for (const key of [...Object.keys(VALID_ENV), 'SKIP_ENV_VALIDATION']) {
      vi.stubEnv(key, '');
    }
    // 任意変数は「空文字」ではなく「未設定」が既定。空文字だと検証に落ちてしまう
    vi.stubEnv('AUTH_REDIRECT_PROXY_URL', undefined);
    vi.stubEnv('ANTHROPIC_API_KEY', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('すべての環境変数が揃っていれば値を読める', async () => {
    for (const [key, value] of Object.entries(VALID_ENV)) {
      vi.stubEnv(key, value);
    }
    const env = await importEnv();
    expect(env.GITHUB_API_TOKEN).toBe('ghp_test');
    expect(env.DATABASE_URL).toBe(VALID_ENV.DATABASE_URL);
  });

  it('必須変数が欠けている場合、import時ではなくアクセス時にエラーになる（遅延評価）', async () => {
    const env = await importEnv();
    expect(() => env.GITHUB_API_TOKEN).toThrowError(/環境変数の検証に失敗しました/);
  });

  it('エラーメッセージに欠けている変数名が含まれる', async () => {
    const env = await importEnv();
    expect(() => env.GITHUB_API_TOKEN).toThrowError(/GITHUB_API_TOKEN/);
  });

  it('DATABASE_URL がURL形式でない場合はエラーになる', async () => {
    for (const [key, value] of Object.entries(VALID_ENV)) {
      vi.stubEnv(key, value);
    }
    vi.stubEnv('DATABASE_URL', 'not-a-url');
    const env = await importEnv();
    expect(() => env.DATABASE_URL).toThrowError(/DATABASE_URL/);
  });

  it('AUTH_REDIRECT_PROXY_URL は任意（未設定でも他の変数を読める）', async () => {
    for (const [key, value] of Object.entries(VALID_ENV)) {
      vi.stubEnv(key, value);
    }
    const env = await importEnv();
    expect(env.AUTH_REDIRECT_PROXY_URL).toBeUndefined();
    expect(env.AUTH_SECRET).toBe(VALID_ENV.AUTH_SECRET);
  });

  it('ANTHROPIC_API_KEY は任意（モデル比較ベンチ専用。未設定でも他の変数を読める）', async () => {
    for (const [key, value] of Object.entries(VALID_ENV)) {
      vi.stubEnv(key, value);
    }
    const env = await importEnv();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.GOOGLE_GEMINI_API_KEY).toBe(VALID_ENV.GOOGLE_GEMINI_API_KEY);
  });

  // ダッシュボードへの貼り付けで実際に混入した2パターン（Issue #54）。
  // どちらも `.url()` は素通りするため、正規化で落とすほかない
  it.each([
    ['末尾スラッシュ', 'https://example.com/api/auth/'],
    ['末尾の改行', 'https://example.com/api/auth\n'],
    ['前後の空白', '  https://example.com/api/auth  '],
    ['改行とスラッシュの両方', 'https://example.com/api/auth/\n'],
  ])(
    'AUTH_REDIRECT_PROXY_URL の%sは落とす（連結時のredirect_uri崩れを防ぐ）',
    async (_name, raw) => {
      for (const [key, value] of Object.entries(VALID_ENV)) {
        vi.stubEnv(key, value);
      }
      vi.stubEnv('AUTH_REDIRECT_PROXY_URL', raw);
      const env = await importEnv();
      expect(env.AUTH_REDIRECT_PROXY_URL).toBe('https://example.com/api/auth');
    }
  );

  it('AUTH_REDIRECT_PROXY_URL がURL形式でない場合はエラーになる', async () => {
    for (const [key, value] of Object.entries(VALID_ENV)) {
      vi.stubEnv(key, value);
    }
    vi.stubEnv('AUTH_REDIRECT_PROXY_URL', 'not-a-url');
    const env = await importEnv();
    expect(() => env.AUTH_REDIRECT_PROXY_URL).toThrowError(/AUTH_REDIRECT_PROXY_URL/);
  });

  it('SKIP_ENV_VALIDATION=true のときは検証せず生の値を返す（CIビルド用）', async () => {
    vi.stubEnv('SKIP_ENV_VALIDATION', 'true');
    vi.stubEnv('GITHUB_API_TOKEN', 'raw-token');
    const env = await importEnv();
    expect(env.GITHUB_API_TOKEN).toBe('raw-token');
    expect(() => env.AUTH_SECRET).not.toThrow();
  });
});
