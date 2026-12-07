
import Anthropic from "@anthropic-ai/sdk";
import type { AIProvider } from "./provider";

export function anthropicProvider(apiKey: string, fetcher?: typeof fetch): AIProvider {
  return {
    name: "anthropic",
    async summarize({ model, instructions, payload, jsonSchema, maxOutput, timeout }) {
      const client = new Anthropic({ apiKey, timeout, maxRetries: 0, fetch: fetcher });
      const result = await client.messages.create({
        model, max_tokens: maxOutput, system: instructions,
        messages: [{ role: "user", content: payload }],
        output_config: { format: { type: "json_schema", schema: { ...jsonSchema, type: "object" } } },
      });
      return { output: result.content.filter((block) => block.type === "text").map((block) => block.text).join(""),
        model: result.model, input_tokens: result.usage.input_tokens, output_tokens: result.usage.output_tokens };
    },
  };
}
