
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { listFunctions, zipFunctions } from "@netlify/zip-it-and-ship-it";

const source = resolve("platforms/netlify/functions");
const output = resolve(".artifacts/netlify");
await mkdir(output, { recursive: true });

const routes = await listFunctions(source, { parseISC: true });
const api = routes.find((item) => item.name === "api");
const dispatch = routes.find((item) => item.name === "dispatch");
if (!api?.routes?.length || dispatch?.schedule !== "* * * * *") throw new Error("Netlify could not load the custom routes or scheduler.");

const bundles = await zipFunctions(source, output, {
  basePath: process.cwd(), repositoryRoot: process.cwd(), archiveFormat: "zip", manifest: output + "/manifest.json",
  config: { "*": { nodeBundler: "esbuild", nodeVersion: "24" } },
});
if (bundles.length !== 4) throw new Error("Expected four packaged functions.");
console.log("Netlify functions packaged: " + bundles.map((bundle) => bundle.name).sort().join(", "));
