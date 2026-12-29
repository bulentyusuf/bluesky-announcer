import { hashtags } from "./hashtags";

const ENTRYWAY = "https://bsky.social";
const POST = "app.bsky.feed.post";

// Bluesky refuses a link card thumbnail over 1,000,000 bytes.
export const MAX_THUMB_BYTES = 1_000_000;

// The post text limit counts graphemes, so an emoji counts as one.
export const MAX_GRAPHEMES = 300;

export interface Session {
  did: string;
  pds: string;
  accessJwt: string;
}

export interface Card {
  uri: string;
  title: string;
  thumb?: { bytes: ArrayBuffer; type: string };
}

export async function login(
  identifier: string,
  password: string,
): Promise<Session> {
  const res = await xrpc(ENTRYWAY, "com.atproto.server.createSession", {
    method: "POST",
    body: JSON.stringify({ identifier, password }),
    headers: { "content-type": "application/json" },
  });
  const data = (await res.json()) as {
    did: string;
    accessJwt: string;
    didDoc?: {
      service?: { id: string; serviceEndpoint: string }[];
    };
  };
  const pds =
    data.didDoc?.service?.find((s) => s.id.endsWith("#atproto_pds"))
      ?.serviceEndpoint ?? ENTRYWAY;
  return { did: data.did, pds, accessJwt: data.accessJwt };
}

// Every link the account has posted since `since`, read from its own repo
// rather than the app's feed, so nothing depends on indexing. Records come
// newest first. If the pages run out before reaching `since`, it throws
// rather than risk posting something twice.
export async function linksPostedSince(
  session: Session,
  since: Date,
  maxPages = 10,
): Promise<Set<string>> {
  const links = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      repo: session.did,
      collection: POST,
      limit: "100",
    });
    if (cursor) params.set("cursor", cursor);
    const res = await xrpc(
      session.pds,
      `com.atproto.repo.listRecords?${params}`,
    );
    const data = (await res.json()) as {
      cursor?: string;
      records: { value: PostRecord }[];
    };
    for (const { value } of data.records) {
      for (const link of linksIn(value)) links.add(normalise(link));
    }
    const reachedSince = data.records.some(
      ({ value }) => new Date(value.createdAt) < since,
    );
    if (reachedSince || !data.cursor) return links;
    cursor = data.cursor;
  }
  throw new Error(`Read ${maxPages} pages of posts without reaching ${since}`);
}

export async function createPost(
  session: Session,
  text: string,
  tags: string[],
  card: Card,
  now: Date,
): Promise<void> {
  const external: Record<string, unknown> = {
    uri: card.uri,
    title: card.title,
    description: "",
  };
  if (card.thumb) {
    const res = await xrpc(session.pds, "com.atproto.repo.uploadBlob", {
      method: "POST",
      body: card.thumb.bytes,
      headers: {
        authorization: `Bearer ${session.accessJwt}`,
        "content-type": card.thumb.type,
      },
    });
    external.thumb = ((await res.json()) as { blob: unknown }).blob;
  }
  await xrpc(session.pds, "com.atproto.repo.createRecord", {
    method: "POST",
    body: JSON.stringify({
      repo: session.did,
      collection: POST,
      record: {
        $type: POST,
        ...withHashtags(text, hashtags(tags)),
        langs: ["en"],
        createdAt: now.toISOString(),
        embed: { $type: "app.bsky.embed.external", external },
      },
    }),
    headers: {
      authorization: `Bearer ${session.accessJwt}`,
      "content-type": "application/json",
    },
  });
}

// Bluesky links a hashtag only where a facet marks it, by its position in
// bytes. The text gives way to the hashtags if both do not fit.
export function withHashtags(text: string, tags: string[]) {
  if (tags.length === 0) return { text };
  const ending = `\n\n${tags.join(" ")}`;
  const fitted = fitText(text, MAX_GRAPHEMES - [...ending].length);
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  let byteStart = bytes(`${fitted}\n\n`);
  const facets = tags.map((tag) => {
    const index = { byteStart, byteEnd: byteStart + bytes(tag) };
    byteStart = index.byteEnd + 1;
    return {
      index,
      features: [{ $type: "app.bsky.richtext.facet#tag", tag: tag.slice(1) }],
    };
  });
  return { text: fitted + ending, facets };
}

export function fitText(text: string, limit = MAX_GRAPHEMES): string {
  const graphemes = [...new Intl.Segmenter().segment(text)];
  if (graphemes.length <= limit) return text;
  const kept = graphemes
    .slice(0, limit - 1)
    .map((g) => g.segment)
    .join("")
    .trimEnd();
  return `${kept}…`;
}

export function normalise(url: string): string {
  return url.replace(/\/+$/, "");
}

interface PostRecord {
  createdAt: string;
  embed?: {
    external?: { uri?: string };
    media?: { external?: { uri?: string } };
  };
  facets?: { features?: { $type?: string; uri?: string }[] }[];
}

// A link counts whether it was a card, a card beside a quote, or a link in
// the text, so a post shared by hand is not announced again.
function linksIn(record: PostRecord): string[] {
  const links = [
    record.embed?.external?.uri,
    record.embed?.media?.external?.uri,
    ...(record.facets ?? []).flatMap((f) =>
      (f.features ?? [])
        .filter((x) => x.$type === "app.bsky.richtext.facet#link")
        .map((x) => x.uri),
    ),
  ];
  return links.filter((l): l is string => Boolean(l));
}

async function xrpc(
  base: string,
  method: string,
  init?: RequestInit,
): Promise<Response> {
  const res = await fetch(`${base}/xrpc/${method}`, init);
  if (!res.ok) {
    // The body names the error. The request is never logged, since it can
    // carry the password or the token.
    const detail = await res.text();
    throw new Error(`${method.split("?")[0]} failed: ${res.status} ${detail}`);
  }
  return res;
}
