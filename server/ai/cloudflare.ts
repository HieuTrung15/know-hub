import { z } from "zod";
import type { Env } from "../config";
import { AppError } from "../errors";
import type { AIProvider } from "./provider";

const usage = z.number().int().min(0).max(2_147_483_647).optional();
const cloudResult = z.object({
  response: z.unknown().optional(),
  choices: z.array(z.object({
    message: z.object({ content: z.unknown().optional() }).optional(),
    finish_reason: z.string().nullable().optional(),
  })).optional(),
  usage: z.object({ prompt_tokens: usage, completion_tokens: usage, input_tokens: usage, output_tokens: usage }).optional(),
  model: z.string().max(200).optional(),
});

export const quotaMessage = "Cloudflare Workers AI đã hết hạn mức miễn phí. Bài sẽ chờ đến kỳ quota tiếp theo lúc 00:00 UTC.";

function cloudError(error: unknown, status?: number) {
  if (error instanceof AppError) return error;
  const issue = error as { code?: string | number; message?: string; name?: string } | undefined;
  const message = issue?.message ?? (typeof error === "string" ? error : "");
  const mentioned = (code: number) => String(issue?.code) === String(code) || new RegExp("\\b" + code + "\\b").test(message);
  if (mentioned(3036) || (status === 429 && /(?:daily free|free allocation|neurons.*limit)/i.test(message))) {
    return new AppError("ai_quota_wait", quotaMessage, 429);
  }
  if ([5007, 3042, 5028, 5035, 5018, 3041].some(mentioned) || status === 410 || status === 404) {
    return new AppError("ai_model", "Model Workers AI không khả dụng hoặc yêu cầu gói khác. Kiểm tra model catalog và AI_MODEL.", 422);
  }
  if (mentioned(3040) || status === 429) return new AppError("ai_rate", "Workers AI đang giới hạn tốc độ hoặc thiếu công suất.", 429, true);
  if (status === 408 || mentioned(3007) || mentioned(3008) || /(?:timeout|abort)/i.test(issue?.name ?? "")) {
    return new AppError("ai_timeout", "Workers AI phản hồi quá chậm.", 504, true);
  }
  if (status === 401 || status === 403) return new AppError("ai_key", "Workers AI từ chối quyền truy cập. Kiểm tra binding hoặc token máy chủ.", 422);
  if (status === 400 || status === 413 || status === 422) return new AppError("ai_model", "Workers AI từ chối model, schema hoặc kích thước đầu vào.", 422);
  return new AppError("ai_service", "Workers AI tạm thời không khả dụng.", 502, true);
}

export function cloudflareConfigured(env: Env) {
  return env.CLOUDFLARE_AI_FREE_ACCOUNT === "true" &&
    (typeof env.AI?.run === "function" || (/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "") && Boolean(env.CLOUDFLARE_AI_API_TOKEN?.trim())));
}

async function bindingWithTimeout(run: Promise<unknown>, timeout: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AppError("ai_timeout", "Workers AI phản hồi quá chậm.", 504, true)), timeout);
    })]);
  } finally { clearTimeout(timer); }
}

export function cloudflareProvider(env: Env, fetcher: typeof fetch = fetch): AIProvider {
  return {
    name: "cloudflare",
    async summarize({ model, instructions, payload, jsonSchema, maxOutput, timeout }) {
      if (!/^@(?:cf|hf)\/[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(model)) throw new AppError("ai_model", "AI_MODEL không phải ID Workers AI hợp lệ.", 422);
      const input = {
        messages: [{ role: "system", content: instructions }, { role: "user", content: payload }],
        max_tokens: maxOutput, temperature: 0.2,
        response_format: { type: "json_schema", json_schema: jsonSchema },
      };
      let response: unknown;
      try {
        if (env.AI) response = await bindingWithTimeout(env.AI.run(model, input), timeout);
        else {
          const route = "https://api.cloudflare.com/client/v4/accounts/" + env.CLOUDFLARE_ACCOUNT_ID!.trim() + "/ai/run/" + model;
          const reply = await fetcher(route, {
            method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
            headers: { authorization: "Bearer " + env.CLOUDFLARE_AI_API_TOKEN!.trim(), "content-type": "application/json" },
            body: JSON.stringify(input),
          });
          const data = await reply.json().catch(() => null) as { success?: boolean; result?: unknown; errors?: { code?: number; message?: string }[] } | null;
          if (!reply.ok || data?.success === false) throw cloudError(data?.errors?.[0], reply.status);
          response = data?.result;
        }
      } catch (error) { throw cloudError(error); }
      const result = cloudResult.safeParse(response);
      if (!result.success) throw new AppError("ai_response", "Workers AI trả về dữ liệu sai cấu trúc.", 502, true);
      const item = result.data;
      if (item.choices?.[0]?.finish_reason === "length") throw new AppError("ai_response", "Workers AI đã cắt ngắn tóm tắt do giới hạn đầu ra.", 502, true);
      return {
        output: item.response ?? item.choices?.[0]?.message?.content, model: item.model,
        input_tokens: item.usage?.prompt_tokens ?? item.usage?.input_tokens,
        output_tokens: item.usage?.completion_tokens ?? item.usage?.output_tokens,
      };
    },
  };
}
