
import { describe, expect, it, vi } from "vitest";
import { aiConfiguration, analyzeContent } from "../../server/ai/service";
import type { Env } from "../../server/config";
import { result, text } from "../fixtures";

const input = { content: text, quality: "user_provided" as const, categories: ["Lập trình"] };
const production = { APP_ENV: "production", CLOUDFLARE_AI_FREE_ACCOUNT: "true" };

describe("Cloudflare Workers AI", () => {
  it("defaults production to Workers AI and validates structured binding output", async () => {
    const run = vi.fn().mockResolvedValue({ response: result, usage: { prompt_tokens: 32, completion_tokens: 42 } });
    const env: Env = { ...production, AI: { run } };
    expect(aiConfiguration(env)).toMatchObject({ name: "cloudflare", model: "@cf/openai/gpt-oss-20b", configured: true });
    await expect(analyzeContent(input, env)).resolves.toMatchObject({
      provider: "cloudflare", input_tokens: 32, output_tokens: 42, analysis: { language: "vi" },
    });
    expect(run).toHaveBeenCalledWith("@cf/openai/gpt-oss-20b", expect.objectContaining({
      response_format: expect.objectContaining({ type: "json_schema" }),
    }));
  });

  it("uses the Netlify-style REST secret only for the official endpoint", async () => {
    const env: Env = { ...production, CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_AI_API_TOKEN: "mock-token" };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({
      success: true, result: { choices: [{ message: { content: JSON.stringify(result) } }], model: "@cf/openai/gpt-oss-20b" },
    }));
    await expect(analyzeContent(input, env, fetcher)).resolves.toMatchObject({ provider: "cloudflare" });
    const [endpoint, init] = fetcher.mock.calls[0];
    expect(new URL(String(endpoint)).origin).toBe("https://api.cloudflare.com");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer mock-token");
    expect(init?.redirect).toBe("error");
  });

  it.each([[3036, 429, "ai_quota_wait"], [3040, 429, "ai_rate"], [5028, 410, "ai_model"], [5007, 400, "ai_model"], [5035, 403, "ai_model"]])(
    "handles Cloudflare code %i without using another provider", async (code, status, classification) => {
      const env: Env = { ...production, CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_AI_API_TOKEN: "mock-token", OPENAI_API_KEY: "mock-paid" };
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ success: false, errors: [{ code }] }, { status }));
      await expect(analyzeContent(input, env, fetcher)).rejects.toMatchObject({ code: classification });
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it("rejects invalid structured output and paid provider configuration in production", async () => {
    const run = vi.fn().mockResolvedValue({ response: "not JSON" });
    await expect(analyzeContent(input, { ...production, AI: { run } })).rejects.toMatchObject({ code: "ai_response" });
    const fetcher = vi.fn<typeof fetch>();
    await expect(analyzeContent(input, { ...production, AI_PROVIDER: "openai", OPENAI_API_KEY: "mock-paid" }, fetcher)).rejects.toMatchObject({ code: "ai_config" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
