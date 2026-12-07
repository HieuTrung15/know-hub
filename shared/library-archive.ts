
import { z } from "zod";

export const archiveTables = ["categories", "tags", "articles", "article_contents", "article_summaries",
  "article_tags", "processing_jobs", "processing_history", "user_settings", "usage_buckets", "ai_runs"] as const;
type Table = typeof archiveTables[number];
type Row = Record<string, unknown>;

const row = z.record(z.string(), z.unknown());
export const archiveSchema = z.object({
  format: z.literal("knowledge-hub-library"), version: z.literal(2), exported_at: z.string(),
  profile: z.looseObject({ id: z.uuid(), email: z.email(), created_at: z.string(), updated_at: z.string() }),
  tables: z.record(z.enum(archiveTables), z.array(row)),
});
export type LibraryArchive = z.infer<typeof archiveSchema>;

const ownerTables = new Set<Table>(["categories", "tags", "articles", "article_tags", "processing_jobs", "user_settings", "usage_buckets", "ai_runs"]);
const indexFields: Partial<Record<Table, string[]>> = {
  article_tags: ["article_id", "tag_id"], user_settings: ["user_id"], usage_buckets: ["user_id", "kind", "period_start"],
};

export function archiveKey(table: Table, record: Row) {
  return JSON.stringify((indexFields[table] ?? ["id"]).map((key) => record[key]));
}

export function validateArchive(input: unknown) {
  const archive = archiveSchema.parse(input);
  const { tables } = archive;
  const identifiers = (table: Table) => new Set(tables[table].map((entry) => entry.id));
  const articleIds = identifiers("articles");
  const categoryIds = identifiers("categories");
  const tagIds = identifiers("tags");
  const jobIds = identifiers("processing_jobs");
  for (const table of archiveTables) {
    const seen = new Set<string>();
    for (const entry of tables[table]) {
      if (ownerTables.has(table) && entry.user_id !== archive.profile.id) throw new Error("Owner mismatch: " + table);
      const fields = indexFields[table] ?? ["id"];
      for (const field of fields) {
        if (field === "kind" || field === "period_start") {
          if (typeof entry[field] !== "string" || !entry[field]) throw new Error("Invalid primary key: " + table);
        } else if (!z.uuid().safeParse(entry[field]).success) throw new Error("Invalid primary key: " + table);
      }
      const key = archiveKey(table, entry);
      if (seen.has(key)) throw new Error("Duplicate primary key: " + table);
      seen.add(key);
      if (["article_contents", "article_summaries", "article_tags", "processing_jobs"].includes(table) && !articleIds.has(entry.article_id)) {
        throw new Error("Missing parent article: " + table);
      }
      if (table === "articles" && entry.category_id !== null && !categoryIds.has(entry.category_id)) throw new Error("Missing category");
      if (table === "article_tags" && !tagIds.has(entry.tag_id)) throw new Error("Missing tag");
      if ((table === "processing_history" || (table === "ai_runs" && entry.job_id !== null)) && !jobIds.has(entry.job_id)) {
        throw new Error("Missing processing job: " + table);
      }
    }
  }

  const uniqueness: Partial<Record<Table, string[][]>> = {
    articles: [["canonical_url"], ["platform", "platform_content_id"]], categories: [["slug"]], tags: [["normalized_name"]],
    article_summaries: [["article_id"]], article_contents: [["article_id", "content_origin"]],
  };
  for (const [table, groups] of Object.entries(uniqueness) as [Table, string[][]][]) {
    for (const fields of groups) {
      const seen = new Set<string>();
      for (const entry of tables[table]) {
        if (fields.includes("platform_content_id") && entry.platform_content_id === null) continue;
        const identity = JSON.stringify(fields.map((field) => entry[field]));
        if (seen.has(identity)) throw new Error("Duplicate record identity: " + table);
        seen.add(identity);
      }
    }
  }
  return archive;
}

export const archiveCounts = (archive: LibraryArchive) => Object.fromEntries(
  [["profiles", 1], ...archiveTables.map((table) => [table, archive.tables[table].length])],
);

export function normalizeArchivedRow(table: Table, row: Row, owner: string): Row {
  const mapped: Row = row.user_id === undefined ? { ...row } : { ...row, user_id: owner };
  if (table === "article_summaries") mapped.source_references ??= null;
  if (table === "user_settings") {
    mapped.ai_free_only ??= null;
    mapped.skimming_enabled ??= null;
    mapped.disabled_summary_providers ??= null;
  }
  if (table === "articles" && mapped.ai_status === "processing") mapped.ai_status = "pending";
  if (table === "processing_jobs" && mapped.status === "processing") {
    Object.assign(mapped, { status: "queued", lease_id: null, lease_until: null, attempts: Math.max(Number(mapped.attempts) - 1, 0) });
  }
  return mapped;
}
