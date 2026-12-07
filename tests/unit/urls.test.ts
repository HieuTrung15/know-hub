import { describe, expect, it } from "vitest";
import { normalizeUrl, publicIp } from "../../server/extraction/urls";

describe("URL normalization", () => {
  it("preserves identity parameters and removes trackers", () => {
    expect(normalizeUrl("https://example.org/post?utm_source=fb&id=3#part").canonical_url)
      .toBe("https://example.org/post?id=3");
  });
  it("normalizes equivalent platform links", () => {
    expect(normalizeUrl("https://youtu.be/abcdefghijk?si=track").canonical_url)
      .toBe(normalizeUrl("https://www.youtube.com/shorts/abcdefghijk").canonical_url);
    expect(normalizeUrl("https://twitter.com/person/status/42?s=1").canonical_url)
      .toBe(normalizeUrl("https://x.com/i/status/42").canonical_url);
  });
  it.each(["broken", "http://example.org", "file:///tmp/test", "https://localhost", "https://host.internal", "https://2130706433", "https://[::1]", "https://user@example.com", "https://example.com:8443"])("rejects %s", (url) => {
    expect(() => normalizeUrl(url)).toThrow();
  });
  it.each(["127.0.0.1", "100.64.1.2", "169.254.169.254", "10.0.0.8", "::ffff:127.0.0.1", "2001:db8::1", "64:ff9b::1"])("rejects non-public IP %s", (ip) => {
    expect(publicIp(ip)).toBe(false);
  });
  it("accepts public addresses", () => {
    expect(publicIp("8.8.8.8")).toBe(true);
    expect(publicIp("2606:4700::1111")).toBe(true);
  });
});
