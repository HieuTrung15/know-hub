
export interface Env {
  APP_ENV?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ALLOWED_EMAIL?: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  MEDIA_TRANSCRIPTION_ENABLED?: string;
  OPENAI_TRANSCRIPTION_MODEL?: string;
  AI_PROVIDER?: string;
  SUMMARY_PROVIDER?: string;
  AI_FREE_ONLY?: string;
  CONTENT_PROVIDER_PRIORITY?: string;
  SKIMMING_API_KEY?: string;
  SKIMMING_ENABLED?: string;
  SKIMMING_MONTHLY_REQUEST_BUDGET?: string;
  SKIMMING_WEBSITE_HOSTS?: string;
  TRANSCRIPTFETCH_API_KEY?: string;
  TRANSCRIPTFETCH_FREE_ACCOUNT?: string;
  AI_MODEL?: string;
  OPENAI_MODEL?: string;
  ANTHROPIC_MODEL?: string;
  AI_TIMEOUT_MS?: string;
  AI_ALLOW_USER_CONTENT_IN_PRODUCTION?: string;
  CLOUDFLARE_AI_FREE_ACCOUNT?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_AI_API_TOKEN?: string;
  CLOUDFLARE_AI_MODEL?: string;
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  AI_MAX_INPUT_CHARS?: string;
  AI_MAX_OUTPUT_TOKENS?: string;
  AI_DAILY_LIMIT?: string;
  PROCESSING_CONCURRENCY?: string;
  EXTRACTION_RELAY_URL?: string;
  EXTRACTION_RELAY_SECRET?: string;
  JOB_SECRET?: string;
  NETLIFY_JOB_ORIGIN?: string;
}

export const appEnvironment = (env: Env) => env.APP_ENV === "production" ? "production" : "development";
export const freeOnly = (env: Env) => env.AI_FREE_ONLY === "true" || appEnvironment(env) === "production";

export function boundedInteger(value: string | undefined, fallback: number, min: number, max: number) {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

export const dailyLimit = (env: Env) => boundedInteger(env.AI_DAILY_LIMIT, 40, 1, 1000);
export const concurrency = (env: Env) => boundedInteger(env.PROCESSING_CONCURRENCY, 2, 1, 8);
