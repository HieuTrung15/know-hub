import { z } from "zod";
import { sufficientText } from "../../shared/content";
import { externalUrl, paragraphs, simpleText } from "./document";
import type { SourceDocument } from "./document";
import { normalizeUrl } from "./urls";

const task = z.tuple([z.string(), z.unknown(), z.unknown(), z.array(z.unknown())]);
const envelope = z.object({ require: z.array(z.unknown()) });
const carrier = z.object({ __bbox: envelope });
const post = z.object({
  __typename: z.literal("Story"),
  post_id: z.string(),
  permalink_url: z.string(),
  comet_sections: z.object({ content: z.object({ story: z.object({
    post_id: z.string(),
    message: z.object({ text: z.string() }),
    attachments: z.array(z.unknown()).optional(),
  }) }) }),
});
const group = z.object({ is_private: z.boolean().optional(), is_public: z.boolean().optional(), privacy: z.string().optional() });
const payload = z.object({ __bbox: z.object({ result: z.object({ data: z.object({
  group: z.unknown().optional(), node: z.unknown().optional(), node_v2: z.unknown().optional(),
}) }) }) });
const videoAttachment = z.object({ media: z.object({ __typename: z.literal("Video") }) });

function* scheduledTasks(source: SourceDocument) {
  for (const script of source.document.querySelectorAll('script[type="application/json"][data-sjs]')) {
    const json = script.textContent;
    if (!json?.includes("GroupsCometLoggedOutPermalinkQueryRelayPreloader")) continue;
    let root;
    try { root = envelope.safeParse(JSON.parse(json)).data; } catch { continue; }
    for (const entry of root?.require ?? []) {
      const schedule = task.safeParse(entry).data;
      if (schedule?.[0] !== "ScheduledServerJSWithCSS") continue;
      for (const value of schedule[3]) {
        yield* carrier.safeParse(value).data?.__bbox.require ?? [];
      }
    }
  }
}

// The anonymous permalink preloads the post for rendering. Read only the
// matching story's message, never execute scripts or request a logged-in feed.
export function facebookPublicGroupPost(source: SourceDocument) {
  if (!source.url.pathname.startsWith("/groups/")) return;
  const target = normalizeUrl(source.url.href).platform_content_id;
  if (!target?.startsWith("post:")) return;
  const candidates = new Map<string, boolean>();
  for (const entry of scheduledTasks(source)) {
    const preload = task.safeParse(entry).data;
    if (preload?.[0] !== "RelayPrefetchedStreamCache") continue;
    const [query, response] = preload[3];
    if (typeof query !== "string" || !/^adp_GroupsCometLoggedOutPermalinkQueryRelayPreloader(?:_|$)/.test(query)) continue;
    const data = payload.safeParse(response).data?.__bbox.result.data;
    if (!data) continue;
    const access = group.safeParse(data.group).data;
    if (access?.is_private || access?.is_public === false || /^(?:private|closed|secret)$/i.test(access?.privacy ?? "")) return;
    for (const node of [data.node, data.node_v2]) {
      const story = post.safeParse(node).data;
      if (!story || "post:" + story.post_id !== target) continue;
      const permalink = externalUrl(story.permalink_url, source.url);
      if (!permalink || normalizeUrl(permalink).platform_content_id !== target) continue;
      const body = story.comet_sections.content.story;
      if (body.post_id !== story.post_id) continue;
      const text = paragraphs(body.message.text);
      if (!text || !sufficientText(text) || simpleText(text, 500) === source.metadata.title) continue;
      const hasVideo = body.attachments?.some((item) => videoAttachment.safeParse(item).success) ?? false;
      candidates.set(text, hasVideo || candidates.get(text) === true);
    }
  }
  if (candidates.size === 1) return candidates.entries().next().value;
}
