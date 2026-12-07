
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { AppError } from "../errors";
import { htmlExtractor, MAX_CAPTION_BYTES, MAX_HTML_BYTES, officialMetadata, supportedDocument } from "./extract";
import { mergeMetadata } from "./merge-metadata";
import type { HtmlTransport } from "./extract";
import { publicIp } from "./urls";

export const nodeHtml: HtmlTransport = async (url, signal, kind = "html") => {
  signal.throwIfAborted();
  let rejectLookup: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => { rejectLookup = reject; });
  const abort = () => rejectLookup(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  const addresses = await Promise.race([lookup(url.hostname, { all: true }), aborted])
    .finally(() => signal.removeEventListener("abort", abort));
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address }) => !publicIp(address))) {
    throw new AppError("source_unsafe", "Nguồn phân giải tới địa chỉ mạng bị chặn.");
  }
  const pinned = addresses.find(({ family }) => family === 4) ?? addresses[0];
  return new Promise((resolve, reject) => {
    const req = request(url, {
      agent: false, signal, family: pinned.family,
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [pinned]);
        else callback(null, pinned.address, pinned.family);
      },
      headers: {
        accept: kind === "html" ? "text/html,application/xhtml+xml" : "text/vtt,application/x-subrip,text/plain",
        "accept-encoding": "identity", "user-agent": "KnowledgeHub/1.0",
      },
    }, (res) => {
      const status = res.statusCode ?? 502;
      const headers = new Headers();
      for (const [key, value] of Object.entries(res.headers)) {
        if (typeof value === "string") headers.set(key, value);
        else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
      }
      if (status !== 200 || !supportedDocument(kind, headers.get("content-type"))) {
        resolve({ status, headers, body: "" });
        res.destroy();
        return;
      }
      const encoding = headers.get("content-encoding");
      if (encoding && encoding !== "identity") {
        reject(new AppError("source_format", "Nguồn sử dụng định dạng nén chưa hỗ trợ."));
        res.destroy();
        return;
      }
      function oversized() {
        reject(new AppError("source_too_large", "Trang nguồn vượt quá giới hạn tải."));
        res.destroy();
      }
      const max = kind === "html" ? MAX_HTML_BYTES : MAX_CAPTION_BYTES;
      if (Number(headers.get("content-length")) > max) {
        oversized();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > max) oversized();
        else chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => {
        const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(headers.get("content-type") ?? "")?.[1] ?? "utf-8";
        let decoder: TextDecoder;
        try { decoder = new TextDecoder(charset); } catch { decoder = new TextDecoder(); }
        resolve({ status, headers, body: decoder.decode(Buffer.concat(chunks)) });
      });
    });
    req.on("error", reject);
    req.end();
  });
};

const extractHtml = htmlExtractor(nodeHtml);
export const extractWithNode = async (url: string) => {
  const result = await extractHtml(url);
  if (result.status !== "metadata_only" && result.status !== "needs_input") return result;
  return mergeMetadata(result, await officialMetadata(result.canonical_url ?? url));
};
