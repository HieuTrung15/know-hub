
import OpenAI from "openai";
import type { AIProvider } from "./provider";

export function openaiProvider(apiKey: string, fetcher?: typeof fetch): AIProvider {
  return {
    name: "openai",
    async summarize({ model, instructions, payload, jsonSchema, maxOutput, timeout }) {
      const client = new OpenAI({ apiKey, timeout, maxRetries: 0, fetch: fetcher });
      const result = await client.responses.create({
        model, instructions, input: payload, max_output_tokens: maxOutput, store: false,
        reasoning: model === "gpt-5-mini" ? { effort: "minimal" } : undefined,
        text: { format: { type: "json_schema", name: "knowledge_summary", strict: true, schema: jsonSchema } },
      });
      return { output: result.output_text, model: result.model,
        input_tokens: result.usage?.input_tokens, output_tokens: result.usage?.output_tokens };
    },
  };
}
