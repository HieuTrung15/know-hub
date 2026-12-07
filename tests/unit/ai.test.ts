
import { describe, expect, it, vi } from "vitest";
import { analyzeContent } from "../../server/ai/service";
import { backoff } from "../../server/processing";
import { mockAI, text } from "../fixtures";

const input = { content: text, quality: "user_provided" as const, categories: ["Lập trình"] };

describe("structured AI provider adapters", () => {
  it.each(["openai", "anthropic"])("validates Vietnamese structured output from %s", async (provider) => {
    const fetcher = vi.fn(mockAI);
    const result = await analyzeContent(input, { AI_PROVIDER: provider, OPENAI_API_KEY: "fake", ANTHROPIC_API_KEY: "fake" }, fetcher);
    expect(result).toMatchObject({ provider, input_tokens: 40, output_tokens: 60, analysis: { language: "vi", category: "Lập trình" } });
    const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(provider === "openai" ? body.text.format.schema : body.output_config.format.schema).toMatchObject({ type: "object", additionalProperties: false });
  });
  it("rejects missing credentials and title-only input before provider calls", async () => {
    const fetcher = vi.fn(mockAI);
    await expect(analyzeContent(input, {}, fetcher)).rejects.toMatchObject({ code: "ai_config" });
    await expect(analyzeContent({ ...input, content: "Tiêu đề" }, { OPENAI_API_KEY: "fake" }, fetcher)).rejects.toMatchObject({ code: "needs_input" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON", async () => {
    await expect(analyzeContent(input, { OPENAI_API_KEY: "fake" }, async () =>
      Response.json({ object: "response", output: [{ type: "message", content: [{ type: "output_text", text: "invalid" }] }] })))
      .rejects.toMatchObject({ code: "ai_response", retryable: true });
  });
  it.each([[429, "ai_rate", true], [408, "ai_timeout", true], [401, "ai_key", false], [402, "ai_quota", false], [503, "ai_service", true]])("classifies HTTP %s", async (status, code, retryable) => {
    await expect(analyzeContent(input, { OPENAI_API_KEY: "fake" }, async () => Response.json({ error: { message: "Mock" } }, { status })))
      .rejects.toMatchObject({ code, retryable });
  });
  it.each([
    { code: "credit_balance_exhausted", type: "insufficient_quota" },
    { code: "project_spend_limit_exceeded", type: "rate_limit_error" },
    { code: "api_key_spend_limit_exceeded", type: "rate_limit_error" },
    { code: "organization_usage_limit_exceeded", type: "rate_limit_error" },
  ])("stops retrying when OpenAI returns $code", async (error) => {
    await expect(analyzeContent(input, { OPENAI_API_KEY: "fake" }, async () => Response.json({ error }, { status: 429 })))
      .rejects.toMatchObject({ code: "ai_quota", retryable: false });
  });
  it("uses bounded exponential retry delays", () => {
    expect([1, 2, 3, 4, 100].map(backoff)).toEqual([60, 120, 240, 480, 1800]);
  });
});
