import { normalise } from "./bluesky";
import { decode } from "./feed";

// Mastodon returns at most 40 posts a page.
const PAGE = 40;

export interface Account {
  server: string;
  token: string;
  id: string;
}

export async function findAccount(
  server: string,
  token: string,
): Promise<Account> {
  const base = normalise(server);
  const res = await api(base, token, "accounts/verify_credentials");
  const { id } = (await res.json()) as { id: string };
  return { server: base, token, id };
}

// Every link in the account's own posts since `since`, newest first. As on
// Bluesky, it throws rather than risk posting something twice.
export async function linksTootedSince(
  account: Account,
  since: Date,
  maxPages = 10,
): Promise<Set<string>> {
  const links = new Set<string>();
  let maxId: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      limit: String(PAGE),
      exclude_reblogs: "true",
    });
    if (maxId) params.set("max_id", maxId);
    const res = await api(
      account.server,
      account.token,
      `accounts/${account.id}/statuses?${params}`,
    );
    const statuses = (await res.json()) as {
      id: string;
      created_at: string;
      content: string;
    }[];
    for (const { content } of statuses) {
      for (const [, href] of content.matchAll(/href="([^"]+)"/g)) {
        links.add(normalise(decode(href)));
      }
    }
    // A page can come back short, so only an empty one means the end.
    const last = statuses.at(-1);
    if (!last || new Date(last.created_at) < since) return links;
    maxId = last.id;
  }
  throw new Error(`Read ${maxPages} pages of toots without reaching ${since}`);
}

// Mastodon builds the link card itself from the page, picture included.
export async function createToot(
  account: Account,
  text: string,
  link: string,
  tags: string[],
): Promise<void> {
  await api(account.server, account.token, "statuses", {
    method: "POST",
    body: JSON.stringify({
      status: [text, link, hashtags(tags)].filter(Boolean).join("\n\n"),
      visibility: "public",
      language: "en",
    }),
    headers: { "content-type": "application/json" },
  });
}

// "Retro Gaming" becomes #RetroGaming, with capitals so a screen reader can
// tell the words apart. "Security & Privacy" is two subjects, so two hashtags.
export function hashtags(tags: string[]): string {
  const names = tags
    .flatMap((tag) => tag.split("&"))
    .map((subject) =>
      subject
        .split(/[^\p{L}\p{N}]+/u)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(""),
    )
    .filter(Boolean);
  return [...new Set(names)].map((name) => `#${name}`).join(" ");
}

async function api(
  server: string,
  token: string,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const res = await fetch(`${server}/api/v1/${path}`, {
    ...init,
    headers: { ...init?.headers, authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    // As with Bluesky, the request is never logged, since it carries the token.
    const detail = await res.text();
    throw new Error(
      `Mastodon ${path.split("?")[0]} failed: ${res.status} ${detail}`,
    );
  }
  return res;
}
