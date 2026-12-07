
import { AppError } from "../errors";

export type ProviderName = "openai" | "anthropic" | "cloudflare";
export type ProviderRequest = {
  model: string;
  instructions: string;
  payload: string;
  jsonSchema: Record<string, unknown>;
  maxOutput: number;
  timeout: number;
};
export type ProviderResult = {
  output: unknown;
  model?: string;
  input_tokens?: number;
  output_tokens?: number;
};
export interface AIProvider {
  readonly name: ProviderName;
  summarize(request: ProviderRequest): Promise<ProviderResult>;
}

const quotaCodes = new Set([
  "insufficient_quota", "credit_balance_exhausted", "project_spend_limit_exceeded",
  "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded",
]);

export function providerError(error: unknown) {
  if (error instanceof AppError) return error;
  const { name, status, code, type, error: response } = (error ?? {}) as {
    name?: string; status?: number; code?: string; type?: string;
    error?: { error?: { type?: string; message?: string }; type?: string };
  };
  if (quotaCodes.has(code ?? "") || type === "insufficient_quota" || status === 402 ||
      (status === 400 && /credit balance|billing/i.test(response?.error?.message ?? ""))) {
    return new AppError("ai_quota", "Tài khoản AI đã hết hạn mức hoặc cần cập nhật thanh toán.", 422);
  }
  if (status === 401 || status === 403) return new AppError("ai_key", "Khóa API AI không hợp lệ hoặc thiếu quyền.", 422);
  if (status === 429) return new AppError("ai_rate", "Dịch vụ AI đang giới hạn số yêu cầu.", 429, true);
  if (name?.includes("Timeout") || name === "AbortError" || status === 408) return new AppError("ai_timeout", "Dịch vụ AI phản hồi quá chậm.", 504, true);
  if (status === 400 || status === 404 || status === 422) return new AppError("ai_model", "Mô hình AI hoặc cấu hình đầu ra không hợp lệ.", 422);
  if (status === undefined || status >= 500 || status === 409) return new AppError("ai_service", "Dịch vụ AI tạm thời không khả dụng.", 502, true);
  return new AppError("ai_service", "Dịch vụ AI từ chối yêu cầu.", 422);
}
