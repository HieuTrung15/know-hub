
import { mkdtemp, mkdir, readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

await mkdir(".artifacts", { recursive: true });
const out = await mkdtemp(resolve(".artifacts/secret-check-"));
const serverOnlyNames = [
  "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_API_TOKEN",
  "SUPABASE_SERVICE_ROLE_KEY", "SKIMMING_API_KEY", "TRANSCRIPTFETCH_API_KEY",
  "JOB_SECRET", "EXTRACTION_RELAY_SECRET", "ALLOWED_EMAIL",
  "LIBRARY_SOURCE_SERVICE_ROLE_KEY", "LIBRARY_TARGET_SERVICE_ROLE_KEY",
];
const names = [...serverOnlyNames, ...serverOnlyNames.map((name) => "VITE_" + name)];
const markers = Object.fromEntries(names.map((name, index) => [name, "secret_exposure_marker_" + index + "_9d0bfb"]));
const run = spawnSync(process.execPath, [resolve("node_modules/vite/bin/vite.js"), "build", "--outDir", out], {
  env: { ...process.env, ...markers, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_safety_check" },
  encoding: "utf8",
});
if (run.status !== 0) {
  process.stderr.write(run.stderr);
  process.exit(1);
}
const paths = await readdir(out, { recursive: true, withFileTypes: true });
for (const path of paths) {
  if (!path.isFile()) continue;
  const body = await readFile(resolve(path.parentPath, path.name));
  for (const [name, marker] of Object.entries(markers)) if (body.includes(marker)) throw new Error("Frontend contains " + name);
}
console.log("Verified frontend build excludes " + names.length + " server secret markers.");
