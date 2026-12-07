
import type { Config } from "@netlify/functions";
import { z } from "zod";
import { AppError, readJson } from "../../../server/errors";
import { extractWithNode } from "../../../server/extraction/node-transport";
import { safeUrl } from "../../../server/extraction/urls";

export const config: Config = {
  path: "/internal/extract",
  method: "POST", rateLimit: { windowSize: 60, windowLimit: 120, aggregateBy: ["ip"] },
};

export default async function handler(request: Request) {
  const secret = process.env.EXTRACTION_RELAY_SECRET;
  if (request.method !== "POST" || !secret || secret.length < 32 || request.headers.get("authorization") !== "Bearer " + secret) {
    return new Response(null, { status: 404 });
  }
  try {
    const { url } = z.object({ url: z.string().max(2048) }).strict().parse(await readJson(request, 3000));
    safeUrl(url);
    return Response.json(await extractWithNode(url), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ code: error instanceof AppError ? error.code : "source_relay", error: error instanceof AppError ? error.message : "Không thể trích xuất nguồn." },
      { status: error instanceof AppError && error.retryable ? 502 : 422 });
  }
}
