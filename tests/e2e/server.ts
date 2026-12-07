
import { createClient } from "@supabase/supabase-js";
import { mockAI, result, text } from "../fixtures";
import { htmlExtractor } from "../../server/extraction/extract";
import { makeExtractionTransport, skimmingArticle } from "../extraction-fixtures";

const url = process.env.SUPABASE_URL;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.HUB_E2E_EMAIL;
const password = process.env.HUB_E2E_PASSWORD;
if (!url || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || !service || !email || !password) {
  throw new Error("E2E requires local Supabase and generated fixture credentials.");
}

const database = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const user = await database.auth.admin.createUser({ email, password, email_confirm: true });
if (user.error) throw user.error;

process.env.HUB_LOCAL_IMPORT = "1";
const { startLocal } = await import("../../scripts/local");
let failedOnce = false;
startLocal({ APP_ENV: "development", SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: service, ALLOWED_EMAIL: email,
  SUMMARY_PROVIDER: "openai", AI_PROVIDER: "openai", AI_FREE_ONLY: "false",
  SKIMMING_ENABLED: "true", SKIMMING_API_KEY: "mock-key", CONTENT_PROVIDER_PRIORITY: "existing,skimming",
  SKIMMING_WEBSITE_HOSTS: "docs.example.com", OPENAI_API_KEY: "mock-key", MEDIA_TRANSCRIPTION_ENABLED: "true" }, 8797, {
  extract: htmlExtractor(makeExtractionTransport()),
  aiFetch: async (input, init) => {
    if (String(input) === "data:,") return new Response();
    if (String(input).includes("/audio/transcriptions")) return Response.json({ text });
    const payload = JSON.parse(String(init?.body));
    if (!failedOnce && JSON.parse(payload.input).title === "Bài cần thử lại AI") {
      failedOnce = true;
      return Response.json({ error: { message: "Fixture invalid key" } }, { status: 401 });
    }
    return mockAI(input, init);
  },
  skimmingFetch: async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/back/source/v1/api/website") {
      const source = JSON.parse(String(init?.body)).source;
      if (source === skimmingArticle) return Response.json({ file_id: "mock-article" });
      if (source === "https://www.iana.org/help/example-domains") return Response.json({ file_id: "mock-health" });
      return new Response(null, { status: 422 });
    }
    const source = JSON.parse(String(init?.body)).file_id === "mock-health"
      ? "https://www.iana.org/help/example-domains" : skimmingArticle;
    return Response.json({
      answer: JSON.stringify({ ...result, source_readable: true, source_quality: "provider_summary" }),
      sources: [{ url: source }],
    });
  },
});
