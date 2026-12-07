import OpenAI from "openai";
import { maxMediaBytes, mediaExtensions } from "../../shared/content";
import type { Env } from "../config";
import { AppError } from "../errors";
import { providerError } from "./service";

export const transcriptionEnabled = (env: Env) => env.MEDIA_TRANSCRIPTION_ENABLED === "true" && Boolean(env.OPENAI_API_KEY?.trim());

export async function readMedia(request: Request) {
  const maxRequest = maxMediaBytes + 16_384;
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType) || !request.body) {
    throw new AppError("media_format", "Yêu cầu tải tệp phải dùng multipart/form-data.", 415);
  }
  const tooLarge = () => new AppError("media_size", "Tệp phải nhỏ hơn hoặc bằng 4 MB.", 413);
  if (Number(request.headers.get("content-length")) > maxRequest) throw tooLarge();

  const reader = request.body.getReader();
  let size = 0;
  const chunks: ArrayBuffer[] = [];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxRequest) throw tooLarge();
      chunks.push(new Uint8Array(chunk.value).buffer);
    }
  } finally { void reader.cancel().catch(() => {}); }

  let form: FormData;
  try { form = await new Response(new Blob(chunks), { headers: { "content-type": contentType } }).formData(); }
  catch { throw new AppError("media_format", "Không đọc được tệp tải lên.", 415); }
  const file = form.get("media");
  if (form.getAll("media").length !== 1 || !(file instanceof File) || !file.size ||
      !mediaExtensions.includes(file.name.split(".").at(-1)?.toLowerCase() ?? "") ||
      (file.type && !/^(?:audio\/|video\/|application\/(?:octet-stream|ogg)$)/i.test(file.type))) {
    throw new AppError("media_format", "Chọn một tệp âm thanh hoặc video có định dạng được hỗ trợ.", 415);
  }
  if (file.size > maxMediaBytes) throw tooLarge();
  return file;
}

export async function transcribeMedia(file: File, env: Env, fetcher?: typeof fetch) {
  if (!transcriptionEnabled(env)) throw new AppError("media_disabled", "Máy chủ chưa bật dịch vụ chép lời từ tệp.", 503);
  const apiKey = env.OPENAI_API_KEY!.trim();
  const client = new OpenAI({ apiKey, timeout: 40_000, maxRetries: 0, fetch: fetcher });
  let transcript: string;
  try {
    const result = await client.audio.transcriptions.create({
      file, model: env.OPENAI_TRANSCRIPTION_MODEL?.trim() || "gpt-transcribe", response_format: "json",
    });
    transcript = result.text?.trim() ?? "";
  } catch (error) { throw providerError(error); }
  if (!transcript) throw new AppError("media_empty", "Dịch vụ chưa nhận dạng được lời thoại trong tệp.", 422);
  if (transcript.length > 80_000) throw new AppError("media_transcript_size", "Bản chép lời quá dài. Hãy chọn một đoạn ngắn hơn.", 422);
  return { text: transcript };
}
