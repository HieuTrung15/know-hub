
export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public retryable = false,
  ) {
    super(message);
  }
}

export async function readJson(request: Request, limit = 400_000): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new AppError("invalid_body", "Yêu cầu phải dùng JSON.", 415);
  }
  if (Number(request.headers.get("content-length")) > limit || !request.body) {
    throw new AppError("invalid_body", "Dữ liệu yêu cầu thiếu hoặc quá lớn.", 413);
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > limit) throw new AppError("invalid_body", "Dữ liệu yêu cầu quá lớn.", 413);
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("invalid_json", "JSON không hợp lệ.");
  } finally {
    void reader.cancel().catch(() => {});
  }
}
