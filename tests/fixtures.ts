
export const text = "Nhóm phát triển chọn viết ghi chú với ngôn từ rõ ràng để hỗ trợ người mới. Họ chia bài đọc thành các mục ngắn và kiểm tra lại thông tin trước khi chia sẻ.";
export const result = {
  title: "Ghi chú rõ ràng", short_summary: "Nhóm phát triển viết ghi chú rõ ràng và kiểm tra thông tin trước khi chia sẻ.",
  key_points: ["Dùng ngôn từ rõ ràng để hỗ trợ người mới.", "Chia bài đọc thành các mục ngắn.", "Kiểm tra thông tin trước khi chia sẻ."],
  main_takeaway: "Ghi chú rõ ràng giúp người mới.", category: "Lập trình",
  hashtags: ["Ghi chú", "Lập trình", "Đọc sách"], content_type: "Hướng dẫn",
  source_quality: "user_provided", language: "vi",
};

export function mockAI(input: string | URL | Request, init?: RequestInit) {
  const url = input instanceof Request ? input.url : String(input);
  const body = JSON.parse(String(init?.body));
  const data = JSON.parse(body.input ?? body.messages[0].content);
  const summary = JSON.stringify({ ...result, source_quality: data.source_quality });
  return Promise.resolve(url.includes("anthropic.com")
    ? Response.json({ content: [{ type: "text", text: summary }], usage: { input_tokens: 40, output_tokens: 60 } })
    : Response.json({ object: "response", output: [{ type: "message", content: [{ type: "output_text", text: summary }] }], usage: { input_tokens: 40, output_tokens: 60 } }));
}
