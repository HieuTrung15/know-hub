
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
  if (key && !key.startsWith("sb_publishable_")) {
    let role: string | undefined;
    try { role = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")).role; }
    catch { /* An invalid public key is rejected below. */ }
    if (role !== "anon") throw new Error("VITE_SUPABASE_PUBLISHABLE_KEY phải là publishable key hoặc legacy anon key.");
  }
  const upstream = "http://127.0.0.1:" + (process.env.HUB_API_PORT ?? "8788");
  const proxy = { "/api": upstream, "^/share(?:[/?]|$)": upstream };
  return {
    plugins: [react(), tailwindcss()],
    cacheDir: process.env.HUB_VITE_CACHE_DIR,
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    envPrefix: "KNOWLEDGE_HUB_PUBLIC_",
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(env.VITE_SUPABASE_URL ?? ""),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(key),
    },
    build: { rolldownOptions: { output: { codeSplitting: { groups: [{ name: "supabase", test: /[\\/]@supabase[\\/]/ }] } } } },
    server: { proxy },
    preview: { proxy },
  };
});
