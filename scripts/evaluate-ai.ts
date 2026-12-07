import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { AppError } from "../server/errors";
import { aiConfiguration, analyzeContent, providerNames } from "../server/ai/service";
import { evaluationCases } from "../tests/fixtures/ai-evaluation";

const { values } = parseArgs({ options: {
  providers: { type: "string", default: "openai,cloudflare" }, count: { type: "string", default: "20" },
  run: { type: "boolean" }, output: { type: "string" },
} });
const names = [...new Set(values.providers.split(",").map((name) => name.trim()))];
if (names.some((name) => !(providerNames as readonly string[]).includes(name))) throw new Error("Provider đánh giá chưa được hỗ trợ.");
const count = Number(values.count);
if (!Number.isInteger(count) || count < 1 || count > evaluationCases.length) throw new Error("--count phải nằm trong 1–20.");
const selected = evaluationCases.slice(0, count);
const authorized = values.run && process.env.RUN_PAID_AI_TEST === "1";
const categories = [...new Set(evaluationCases.map((sample) => sample.category))];

const normalize = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const coverage = (text: string, anchors: string[]) => {
  const searchable = " " + normalize(text) + " ";
  return anchors.filter((anchor) => searchable.includes(" " + normalize(anchor) + " ")).length / anchors.length;
};

const results = [];
for (const name of names) {
  const current = process.env.AI_PROVIDER?.trim() || (process.env.APP_ENV === "production" ? "cloudflare" : "openai");
  const env = {
    ...process.env, APP_ENV: "development", AI_PROVIDER: name,
    AI_MODEL: current === name ? process.env.AI_MODEL : name === "cloudflare" ? process.env.CLOUDFLARE_AI_MODEL : undefined,
  };
  const config = aiConfiguration(env);
  if (!authorized || !config.configured) {
    results.push({ provider: name, model: config.model, status: authorized ? "credentials_missing" : "not_run", attempted: 0 });
    continue;
  }
  const rows = [];
  for (const sample of selected) {
    const start = performance.now();
    try {
      const result = await analyzeContent({ content: sample.content, title: sample.title, quality: "user_provided", categories }, env);
      const output = result.analysis;
      rows.push({ id: sample.id, valid_json: true, model: result.model, latency_ms: Math.round(performance.now() - start),
        fact_anchor_coverage: coverage([output.short_summary, ...output.key_points, output.main_takeaway].join(" "), sample.terms),
        category_match: normalize(output.category) === normalize(sample.category),
        hashtag_anchor_coverage: coverage(output.hashtags.join(" "), sample.hashtags),
        key_points: output.key_points.length, input_tokens: result.input_tokens ?? null, output_tokens: result.output_tokens ?? null, summary: output });
    } catch (error) {
      const code = error instanceof AppError ? error.code : "provider_error";
      rows.push({ id: sample.id, valid_json: false, error: code, latency_ms: Math.round(performance.now() - start) });
      if (["ai_quota_wait", "ai_quota", "ai_key", "ai_model", "ai_config"].includes(code)) break;
    }
  }
  const ordered = rows.map((entry) => entry.latency_ms).sort((a, b) => a - b);
  results.push({ provider: name, model: config.model, status: "attempted", attempted: rows.length,
    valid_json: rows.filter((entry) => entry.valid_json).length, median_latency_ms: ordered[Math.floor(ordered.length / 2)], cases: rows });
}
const report = { dataset: "vi-authored-v1", selected: count, results,
  review: "Đối chiếu từng tóm tắt trong JSON với văn bản gốc để chấm độ chính xác và tiếng Việt. Điểm từ khóa chỉ là tín hiệu hỗ trợ. Đối chiếu dashboard để lấy chi phí hoặc neurons thực tế." };
if (values.output) {
  await mkdir(dirname(values.output), { recursive: true });
  await writeFile(values.output, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
}
console.log(JSON.stringify({ ...report, results: results.map((entry) => ({ ...entry, cases: undefined })) }, null, 2));
