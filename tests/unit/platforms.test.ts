
import { afterEach, describe, expect, it, vi } from "vitest";
import { shareRedirect } from "../../server/api";
import { edgeExtractor } from "../../platforms/cloudflare/worker";
import { dispatchNetlify, jobPath, verifiedJobBody } from "../../platforms/netlify/runtime";

afterEach(() => vi.unstubAllGlobals());

describe("platform boundaries", () => {
  it("accepts an authenticated background dispatch and rejects changed or stale payloads", async () => {
    const secret = "long-secret-for-local-test-123456789";
    const ids = [crypto.randomUUID()];
    const requests: Request[] = [];
    vi.stubGlobal("fetch", async (input: string | URL, options: RequestInit) => {
      requests.push(new Request(input, options));
      return new Response(null, { status: 202 });
    });
    await dispatchNetlify(ids, { NETLIFY_JOB_ORIGIN: "https://example.org", JOB_SECRET: secret });
    const req = requests[0];
    expect(new URL(req.url).pathname).toBe(jobPath);
    expect(await verifiedJobBody(req.clone(), secret)).toBe(JSON.stringify({ ids }));
    const wrong = new Request(req.url, { method: "POST", headers: req.headers, body: JSON.stringify({ ids: [crypto.randomUUID()] }) });
    expect(await verifiedJobBody(wrong, secret)).toBeNull();
    const headers = new Headers(req.headers);
    headers.set("x-job-time", String(Date.now() - 90_000));
    expect(await verifiedJobBody(new Request(req.url, { headers, method: "POST", body: JSON.stringify({ ids }) }), secret)).toBeNull();
    expect(await verifiedJobBody(new Request(req.url, { method: "POST", body: JSON.stringify({ ids }) }), secret)).toBeNull();
  });

  it("does not fetch arbitrary websites from an unconfigured Worker", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(edgeExtractor({})("https://example.org")).resolves.toMatchObject({ status: "needs_input", method: "edge_manual" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("passes a public link shared from another app to the home page", () => {
    const result = shareRedirect(new Request("https://hub.example.org/share?text=" + encodeURIComponent("Đọc https://example.org/article")));
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe("/?share=https%3A%2F%2Fexample.org%2Farticle");
    expect(result.headers.has("set-cookie")).toBe(false);
    const navigation = shareRedirect(new Request("https://hub.example.org/share?url=https%3A%2F%2Fexample.org", { headers: { "sec-fetch-site": "none" } }));
    expect(navigation.headers.get("location")).toMatch(/share_token=/);
    expect(navigation.headers.get("set-cookie")).toContain("HttpOnly");
    expect(shareRedirect(new Request("https://hub.example.org/share?url=https%3A%2F%2F127.0.0.1")).headers.get("location")).toBe("/");
  });
});
