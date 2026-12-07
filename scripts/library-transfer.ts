import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { archiveCounts, archiveKey, archiveTables, normalizeArchivedRow, validateArchive } from "../shared/library-archive";
import type { LibraryArchive } from "../shared/library-archive";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    file: { type: "string" }, output: { type: "string" }, "source-user": { type: "string" },
    "target-user": { type: "string" }, "target-email": { type: "string" }, apply: { type: "boolean" },
  },
});
const [operation] = positionals;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + canonical(item)).join(",") + "}";
  }
  return JSON.stringify(value);
}

const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const required = (value: string | undefined, name: string) => {
  if (!value) throw new Error("Thiếu cấu hình " + name);
  return value;
};

function database(side: "source" | "target") {
  const source = side === "source";
  const url = required(source ? process.env.LIBRARY_SOURCE_URL ?? process.env.SUPABASE_URL : process.env.LIBRARY_TARGET_URL, side + " URL");
  const key = required(source ? process.env.LIBRARY_SOURCE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY : process.env.LIBRARY_TARGET_SERVICE_ROLE_KEY, side + " service role");
  const host = new URL(url);
  if (host.username || host.password || (host.protocol !== "https:" &&
      (host.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(host.hostname)))) throw new Error("Địa chỉ Supabase không hợp lệ.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

function archiveError(error: { code?: string; message: string }) {
  const safe = /^(?:archive_conflict|archive_owner_mismatch|missing_archive_table|target_auth_user_mismatch|invalid_archive)(?::[a-z_]+(?::\d+)?)?$/.test(error.message);
  return new Error(safe ? error.message : "Supabase từ chối thao tác (" + (error.code ?? "network") + "). Kiểm tra schema, quyền và các quan hệ của archive.");
}

async function readArchive() {
  const filename = required(values.file, "--file");
  if ((await stat(filename)).size > 150 * 1024 * 1024) throw new Error("Tệp lớn hơn giới hạn 150 MiB của công cụ JSON.");
  const input = JSON.parse(await readFile(filename, "utf8"));
  if (input && typeof input === "object" && "sha256" in input) {
    if (digest(input.archive) !== input.sha256) throw new Error("Checksum SHA-256 không khớp.");
    return validateArchive(input.archive);
  }
  return validateArchive(input);
}

async function saveFile(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, { flag: "wx", mode: 0o600 });
}

function compare(source: LibraryArchive, target: LibraryArchive) {
  const results = Object.fromEntries(archiveTables.map((table) => {
    const wanted = new Map(source.tables[table].map((row) => {
      const mapped = normalizeArchivedRow(table, row, target.profile.id);
      return [archiveKey(table, mapped), canonical(mapped)];
    }));
    const found = new Map(target.tables[table].map((row) => [archiveKey(table, row), canonical(row)]));
    return [table, { source: wanted.size, target: found.size,
      missing: [...wanted.keys()].filter((id) => !found.has(id)).length,
      different: [...wanted].filter(([id, row]) => found.has(id) && found.get(id) !== row).length,
      extra: [...found.keys()].filter((id) => !wanted.has(id)).length }];
  }));
  const profile_ok = canonical({ ...source.profile, id: target.profile.id, email: target.profile.email }) === canonical(target.profile);
  return { profile_ok, tables: results };
}

function markdown(archive: LibraryArchive) {
  const summaries = new Map(archive.tables.article_summaries.map((item) => [item.article_id, item]));
  return ["# Knowledge Hub", ...archive.tables.articles.map((article) => {
    const summary = summaries.get(article.id);
    const points = Array.isArray(summary?.key_points) ? summary.key_points.map((point) => "- " + point).join("\n") : "";
    return ["## " + String(article.title).replace(/\s+/g, " "), String(article.original_url ?? ""),
      String(summary?.short_summary ?? ""), points, String(summary?.main_takeaway ?? ""), String(article.user_notes ?? "")].filter(Boolean).join("\n\n");
  })].join("\n\n") + "\n";
}

async function main() {
  if (operation === "export" || operation === "backup") {
    const db = database("source");
    const explicit = values["source-user"];
    const owner = explicit ? z.uuid().parse(explicit) : await (async () => {
      const email = required(process.env.LIBRARY_SOURCE_EMAIL ?? process.env.ALLOWED_EMAIL, "LIBRARY_SOURCE_EMAIL").trim().toLowerCase();
      const { error, data } = await db.from("profiles").select("id").eq("email", email).single();
      if (error) throw archiveError(error);
      return data.id as string;
    })();
    const { data, error } = await db.rpc("hub_archive_export", { owner });
    if (error) throw archiveError(error);
    const archive = validateArchive(data);
    await saveFile(required(values.file, "--file"), JSON.stringify({ sha256: digest(archive), archive }, null, 2) + "\n");
    console.log(JSON.stringify({ saved: true, counts: archiveCounts(archive) }, null, 2));
    return;
  }
  if (!["validate", "markdown", "compare", "import"].includes(operation)) {
    throw new Error("Cú pháp: npm run library -- export|backup|validate|markdown|compare|import --file <backup.json>");
  }
  if (values.apply && operation !== "import") throw new Error("--apply chỉ dùng với import.");
  const source = await readArchive();
  if (operation === "validate") {
    console.log(JSON.stringify({ valid: true, counts: archiveCounts(source) }, null, 2));
    return;
  }
  if (operation === "markdown") {
    await saveFile(required(values.output, "--output"), markdown(source));
    return;
  }
  const owner = z.uuid().parse(required(values["target-user"], "--target-user"));
  const ownerEmail = z.email().parse(values["target-email"] ?? source.profile.email);
  const db = database("target");
  if (operation === "compare") {
    const { data, error } = await db.rpc("hub_archive_export", { owner });
    if (error) throw archiveError(error);
    const target = validateArchive(data);
    if (target.profile.email.toLowerCase() !== ownerEmail.toLowerCase()) throw new Error("Email Auth đích không khớp.");
    const report = compare(source, target);
    console.log(JSON.stringify(report, null, 2));
    if (!report.profile_ok || Object.values(report.tables).some((table) => table.missing || table.different || table.extra)) process.exitCode = 1;
  } else {
    const { data, error } = await db.rpc("hub_archive_import", { owner, owner_email: ownerEmail, archive: source, dry_run: !values.apply });
    if (error) throw archiveError(error);
    console.log(JSON.stringify(data, null, 2));
  }
}

main().catch((error: unknown) => {
  if (error instanceof z.ZodError || error instanceof SyntaxError) console.error("Archive hoặc tham số có cấu trúc không hợp lệ.");
  else console.error(error instanceof Error ? error.message : "Thao tác thất bại.");
  process.exitCode = 1;
});
