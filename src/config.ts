const num = (name: string, fallback: number) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number`);
  return value;
};

export const config = {
  port: num('PORT', 3000),
  production: process.env.NODE_ENV === 'production',
  databaseUrl: process.env.DATABASE_URL ?? '',
  /** Where embedded Postgres keeps its files when DATABASE_URL is unset. */
  pgliteDir: process.env.PGLITE_DIR ?? '.data/pglite',
  /** 1 = real demo pace (about 3 minutes door to door); higher is faster. */
  simSpeed: num('SIM_SPEED', 1),
  confirmationTtlSeconds: num('CONFIRMATION_TTL_SECONDS', 600),
  /** Turns on "Continue with Google". Public by design: every visitor's browser sees it. */
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
  /** Speech in and out runs on Gemini. The chat key is reused when the chat itself runs on Gemini. */
  voiceApiKey: process.env.GEMINI_API_KEY || (/googleapis\.com/.test(process.env.LLM_BASE_URL ?? 'googleapis.com') ? process.env.LLM_API_KEY ?? '' : ''),
  llm: {
    baseUrl: process.env.LLM_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiKey: process.env.LLM_API_KEY ?? '',
    /** Comma-separated; later models are used when earlier ones are rate limited or down. */
    models: (process.env.LLM_MODEL ?? '').split(',').map((m) => m.trim()).filter(Boolean),
    inputCostPerMillion: num('LLM_INPUT_USD_PER_M', 0),
    outputCostPerMillion: num('LLM_OUTPUT_USD_PER_M', 0),
  },
};

/** Orders above this always need a second, separate confirmation. */
export const HIGH_VALUE_LIMIT = 2000;
