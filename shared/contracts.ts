
import { z } from "zod";

export const platforms = ["web", "facebook", "instagram", "tiktok", "x", "youtube"] as const;
export const readingStates = ["unread", "summarized", "read_later", "archived"] as const;
export const extractionStates = ["pending", "success_full", "success_partial", "metadata_only", "blocked", "unavailable", "needs_input", "failed"] as const;
export const aiStates = ["pending", "processing", "retrying", "waiting_for_quota", "completed", "needs_input", "failed"] as const;
export const sorts = ["newest", "oldest", "updated", "title"] as const;
export const manualKinds = ["text", "caption", "transcript"] as const;
export const processingModes = ["auto", "extract", "summarize"] as const;
export const categoriesSchema = z.object({ id: z.uuid(), name: z.string(), slug: z.string() });
export const tagSchema = z.object({ id: z.uuid(), name: z.string(), normalized_name: z.string() });
export const summarySchema = z.object({
  short_summary: z.string(), key_points: z.array(z.string()), main_takeaway: z.string(),
  provider: z.string().nullable(), model: z.string().nullable(), content_hash: z.string().nullable(),
  source_quality: z.string().nullable(), is_user_edited: z.boolean(), generated_at: z.string(),
  input_tokens: z.number().nullable(), output_tokens: z.number().nullable(),
  summary_title: z.string().nullable().default(null), summary_version: z.number().int().min(1).default(1),
  source_references: z.array(z.string()).nullable().default(null),
});
export const jobSchema = z.object({
  id: z.uuid(), status: z.enum(["queued", "processing", "retrying", "waiting_for_quota", "completed", "needs_input", "failed"]),
  attempts: z.number(), last_error: z.string().nullable(), next_retry_at: z.string(),
  mode: z.enum(processingModes).default("auto"),
  error_stage: z.enum(["extraction", "ai"]).nullable().default(null),
});
export const contentSchema = z.object({
  extracted_text: z.string().nullable(), content_origin: z.enum(["manual", "remote"]), content_hash: z.string().nullable(),
  extraction_method: z.string(), source_quality: z.string().nullable(), extracted_at: z.string(), error_message: z.string().nullable(),
});
export const articleSchema = z.object({
  id: z.uuid(), original_url: z.string(), canonical_url: z.string(), title: z.string(), platform: z.enum(platforms),
  author: z.string().nullable(), published_at: z.string().nullable(), thumbnail_url: z.string().nullable(),
  extracted_canonical_url: z.string().nullable().default(null),
  description: z.string().nullable(), content_type: z.string().nullable(), saved_at: z.string(), updated_at: z.string(),
  extraction_status: z.enum(extractionStates), ai_status: z.enum(aiStates), reading_status: z.enum(readingStates),
  extraction_method: z.string().nullable().default(null), extraction_error: z.string().nullable().default(null),
  user_notes: z.string(), suggested_category: z.string().nullable(), source_quality: z.string().nullable(),
  category: categoriesSchema.nullable(), tags: z.array(tagSchema), summary: summarySchema.nullable(),
  job: jobSchema.nullable(), contents: z.array(contentSchema).optional(),
});

export const urlInput = z.string().trim().min(1).max(2048);
export const saveSchema = z.object({ url: urlInput }).strict();
export const captureSchema = saveSchema.extend({
  title: z.string().trim().min(1).max(500), text: z.string().trim().min(1).max(8000),
}).strict();
export const bulkSchema = z.object({ urls: z.array(urlInput).min(1).max(50) }).strict();
export const articleEditSchema = z.object({
  title: z.string().trim().min(1).max(500).optional(), user_notes: z.string().max(20_000).optional(),
  short_summary: z.string().max(10_000).optional(), category_id: z.uuid().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  reading_status: z.enum(readingStates).optional(), manual_content: z.string().max(80_000).optional(),
  manual_kind: z.enum(manualKinds).optional(),
}).strict();
export const listSchema = z.object({
  q: z.string().trim().min(1).max(150).optional(), platform: z.enum(platforms).optional(),
  category: z.uuid().optional(), tag: z.uuid().optional(), reading_status: z.enum(readingStates).optional(),
  ai_status: z.enum(aiStates).optional(), extraction_status: z.enum(extractionStates).optional(),
  from: z.iso.datetime({ offset: true }).optional(), until: z.iso.datetime({ offset: true }).optional(),
  sort: z.enum(sorts).default("newest"), limit: z.coerce.number().int().min(1).max(100).default(24),
  offset: z.coerce.number().int().min(0).max(100_000).default(0), exclude_archived: z.enum(["true", "false"]).optional(),
}).strict();
export const articleListSchema = z.object({ items: z.array(articleSchema), total: z.number() });
export const savedItemSchema = z.object({ id: z.uuid(), url: z.string(), job_id: z.uuid().nullable(), duplicate: z.boolean() });
export const saveResultSchema = savedItemSchema.extend({ message: z.string() });
export const captureResultSchema = saveResultSchema.extend({ captured: z.boolean() });
export const bulkResultSchema = z.object({
  items: z.array(savedItemSchema), invalid: z.array(z.object({ url: z.string(), message: z.string() })),
  message: z.string(),
});
export const categoryNameSchema = z.object({ name: z.string().trim().min(1).max(80) }).strict();
export const categoryEditSchema = z.union([categoryNameSchema, z.object({ target_id: z.uuid() }).strict()]);
export const reprocessSchema = z.object({ force: z.boolean().default(false), mode: z.enum(processingModes).default("auto") }).strict();
export const localProviderSchema = z.enum(["openai", "anthropic", "cloudflare"]);
export const settingsPatchSchema = z.object({
  default_sort: z.enum(sorts).optional(), ai_provider_override: localProviderSchema.nullable().optional(),
  ai_free_only: z.boolean().optional(), skimming_enabled: z.boolean().optional(),
  disabled_summary_providers: z.array(localProviderSchema).max(3).optional(),
}).strict().refine((fields) => Object.keys(fields).length > 0);
export const providerHistorySchema = z.object({
  operation: z.string(), status: z.string(), error_code: z.string().nullable(), created_at: z.string(),
});
const providerHealthSchema = z.enum(["unconfigured", "unchecked", "ok", "error", "quota"]);
export const aiOverviewSchema = z.object({
  processed_today: z.number(), last_processed_at: z.string().nullable(), failed_articles: z.number(),
  pending_jobs: z.number(), waiting_jobs: z.number(), next_quota_at: z.string().nullable(),
});
export const settingsSchema = z.object({
  default_sort: z.enum(sorts),
  email: z.string(), provider: z.string(), model: z.string(), ai_configured: z.boolean(),
  environment: z.enum(["development", "production"]),
  ai_provider_override: localProviderSchema.nullable().default(null), available_providers: z.array(localProviderSchema),
  connection_status: providerHealthSchema,
  quota_resume_at: z.string().nullable(), ai_overview: aiOverviewSchema,
  daily_limit: z.number(), daily_usage: z.number(),
  media_transcription_enabled: z.boolean().default(false),
  automation: z.object({
    free_only: z.boolean(), free_only_required: z.boolean(), priority: z.array(z.string()),
    summary_quota_resume_at: z.string().nullable(),
    tiktok_transcription_enabled: z.boolean().default(false),
    disabled_summary_providers: z.array(localProviderSchema),
    summary_providers: z.array(z.object({
      name: localProviderSchema, configured: z.boolean(), allowed: z.boolean(), enabled: z.boolean(),
    })),
    skimming: z.object({
      configured: z.boolean(), enabled: z.boolean(), permitted: z.boolean(), monthly_budget: z.number(), monthly_used: z.number(),
      status: providerHealthSchema, resume_at: z.string().nullable(), history: z.array(providerHistorySchema),
    }),
    summary_history: z.array(providerHistorySchema),
    processing_history: z.array(z.object({
      status: z.string(), attempt: z.number(), error_message: z.string().nullable(), created_at: z.string(),
    })),
  }).optional(),
});
export const bulkProcessingSchema = z.object({
  action: z.enum(["pending", "failed"]), limit: z.number().int().min(1).max(25).default(25),
}).strict();
export const bulkProcessingResultSchema = z.object({ queued: z.number().int(), message: z.string() });
export const transcriptResponseSchema = z.object({ text: z.string().min(1).max(80_000) });
export const successSchema = z.object({ message: z.string() });
export const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export type Article = z.infer<typeof articleSchema>;
export type Category = z.infer<typeof categoriesSchema>;
export type Tag = z.infer<typeof tagSchema>;
export type ArticleEdit = z.infer<typeof articleEditSchema>;
export type Platform = typeof platforms[number];
export type ExtractionStatus = typeof extractionStates[number];
export type SavedItem = z.infer<typeof savedItemSchema>;
