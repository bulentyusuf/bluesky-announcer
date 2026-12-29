import {
  type Card,
  MAX_THUMB_BYTES,
  createPost,
  fitText,
  linksPostedSince,
  login,
  normalise,
} from "./bluesky";
import { type FeedItem, decode, parseFeed } from "./feed";
import { createToot, findAccount, linksTootedSince } from "./mastodon";

const DAY = 24 * 60 * 60 * 1000;

// Posts dated more than three days ago are never announced, which also skips
// a post published with a backdated date.
export const WINDOW_DAYS = 3;

export default {
  async scheduled(controller, env) {
    await announce(env, new Date(controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;

export async function announce(env: Env, now: Date): Promise<void> {
  const feed = await fetch(env.FEED_URL);
  if (!feed.ok) throw new Error(`Feed failed: ${feed.status}`);

  const since = new Date(now.getTime() - WINDOW_DAYS * DAY);
  const recent = parseFeed(await feed.text())
    .filter((item) => item.date >= since && item.date <= now)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  if (recent.length === 0) {
    console.log("No posts in the last three days.");
    return;
  }

  // A day further back than the window, so a slow run near the edge still
  // sees the announcement it made the evening before.
  const lookBack = new Date(since.getTime() - DAY);

  // Each network is tried whatever happens to the other. A failure still
  // fails the run, so it shows in the logs.
  const results = await Promise.allSettled([
    announceOnBluesky(env, recent, lookBack, now),
    announceOnMastodon(env, recent, lookBack),
  ]);
  const errors = results
    .filter((r) => r.status === "rejected")
    .map((r) => r.reason);
  if (errors.length > 0) throw new AggregateError(errors, errors.join("\n"));
}

// Within a network, one failure stops the run. Whatever is left is tried the
// next evening.
async function announceOnBluesky(
  env: Env,
  items: FeedItem[],
  lookBack: Date,
  now: Date,
): Promise<void> {
  const session = await login(env.BSKY_HANDLE, env.BSKY_APP_PASSWORD);
  const posted = await linksPostedSince(session, lookBack);
  for (const item of items) {
    if (posted.has(normalise(item.link))) continue;
    await createPost(session, postText(item), item.tags, await card(item), now);
    console.log(`Announced ${item.link} on Bluesky`);
  }
}

async function announceOnMastodon(
  env: Env,
  items: FeedItem[],
  lookBack: Date,
): Promise<void> {
  const account = await findAccount(env.MASTODON_SERVER, env.MASTODON_TOKEN);
  const posted = await linksTootedSince(account, lookBack);
  for (const item of items) {
    if (posted.has(normalise(item.link))) continue;
    await createToot(account, postText(item), item.link, item.tags);
    console.log(`Announced ${item.link} on Mastodon`);
  }
}

// Cut to Bluesky's limit for both. With a link added, that is still well
// inside Mastodon's 500.
export function postText(item: FeedItem): string {
  return fitText(item.description || item.title);
}

// The picture is the one the page names for link previews. Any problem with it
// means a card with no picture, never a missed announcement.
async function card(item: FeedItem): Promise<Card> {
  const base: Card = { uri: item.link, title: item.title };
  try {
    const page = await fetch(item.link);
    const image = page.ok && previewImage(await page.text(), item.link);
    if (!image) {
      console.log(`No preview image named by ${item.link}: ${page.status}`);
      return base;
    }
    const res = await fetch(image);
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) {
      console.log(`No card image for ${item.link}: ${res.status} ${type}`);
      return base;
    }
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > MAX_THUMB_BYTES) {
      console.log(`Card image too big for ${item.link}: ${bytes.byteLength}`);
      return base;
    }
    return { ...base, thumb: { bytes, type } };
  } catch (error) {
    console.log(`No card image for ${item.link}: ${error}`);
    return base;
  }
}

// Attributes come in any order, and the address can be relative.
export function previewImage(html: string, link: string): string | undefined {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\bproperty\s*=\s*["']?og:image["'\s/>]/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (content) return new URL(decode(content[1] ?? content[2]), link).href;
  }
}
