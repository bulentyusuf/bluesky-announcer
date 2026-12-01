import { afterEach, describe, expect, it, vi } from "vitest";
import { fitText } from "./bluesky";
import { announce } from "./index";

const NOW = new Date("2026-12-02T19:37:00Z");
const PDS = "https://pds.example";
const env = {
  FEED_URL: "https://beuseful.net/feed.xml",
  BSKY_HANDLE: "someone.bsky.social",
  BSKY_APP_PASSWORD: "app-password",
} as Env;

function item(slug: string, date: string) {
  return `<item><title>Title ${slug}</title>
    <link>https://beuseful.net/posts/${slug}</link>
    <pubDate>${new Date(date).toUTCString()}</pubDate>
    <description>Excerpt ${slug}</description></item>`;
}

interface Setup {
  items?: string[];
  feedStatus?: number;
  records?: unknown[][];
  image?: { status: number; type: string; bytes: number };
}

// Answers each request the Worker makes and records what it sent.
function stub(setup: Setup) {
  const sent: { url: string; body?: unknown }[] = [];
  let page = 0;
  const records = setup.records ?? [[]];
  const image = setup.image ?? { status: 200, type: "image/jpeg", bytes: 10 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
      sent.push({ url, body });
      if (url === env.FEED_URL) {
        return new Response(
          `<rss><channel>${(setup.items ?? []).join("")}</channel></rss>`,
          { status: setup.feedStatus ?? 200 },
        );
      }
      if (url.endsWith("/opengraph-image")) {
        return new Response(new Uint8Array(image.bytes), {
          status: image.status,
          headers: { "content-type": image.type },
        });
      }
      if (url.includes("createSession")) {
        return Response.json({
          did: "did:plc:me",
          accessJwt: "jwt",
          didDoc: {
            service: [{ id: "#atproto_pds", serviceEndpoint: PDS }],
          },
        });
      }
      if (url.includes("listRecords")) {
        const current = records[page] ?? [];
        page++;
        const more = page < records.length;
        return Response.json({
          records: current,
          cursor: more ? `c${page}` : undefined,
        });
      }
      if (url.includes("uploadBlob")) {
        return Response.json({ blob: { ref: "blob" } });
      }
      if (url.includes("createRecord")) {
        return Response.json({ uri: "at://post", cid: "cid" });
      }
      throw new Error(`Unexpected request ${url}`);
    }),
  );
  return {
    calls: (part: string) => sent.filter((s) => s.url.includes(part)),
    posts: () =>
      sent
        .filter((s) => s.url.includes("createRecord"))
        .map((s) => (s.body as { record: Record<string, unknown> }).record),
  };
}

function record(createdAt: string, extra: object = {}) {
  return { value: { createdAt, ...extra } };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("announce", () => {
  it("does not log in when nothing is recent", async () => {
    const io = stub({ items: [item("old", "2026-11-20T20:00:00Z")] });
    await announce(env, NOW);
    expect(io.calls("createSession")).toHaveLength(0);
  });

  it("announces only posts dated inside the window, oldest first", async () => {
    const io = stub({
      items: [
        item("future", "2026-12-02T20:00:00Z"),
        item("newer", "2026-12-01T21:00:00Z"),
        item("older", "2026-11-30T20:00:00Z"),
        item("backdated", "2026-06-24T20:00:00Z"),
      ],
      records: [[record("2026-11-20T19:37:00Z")]],
    });
    await announce(env, NOW);
    expect(io.posts()).toEqual([
      {
        $type: "app.bsky.feed.post",
        text: "Excerpt older",
        langs: ["en"],
        createdAt: NOW.toISOString(),
        embed: {
          $type: "app.bsky.embed.external",
          external: {
            uri: "https://beuseful.net/posts/older",
            title: "Title older",
            description: "",
            thumb: { ref: "blob" },
          },
        },
      },
      expect.objectContaining({ text: "Excerpt newer" }),
    ]);
  });

  it("skips a post already linked from the account, card or text", async () => {
    const io = stub({
      items: [
        item("carded", "2026-12-01T20:00:00Z"),
        item("typed", "2026-12-01T21:00:00Z"),
        item("fresh", "2026-12-01T22:00:00Z"),
      ],
      records: [
        [
          record("2026-12-01T19:37:00Z", {
            embed: {
              external: { uri: "https://beuseful.net/posts/carded" },
            },
          }),
          record("2026-12-01T19:00:00Z", {
            facets: [
              {
                features: [
                  {
                    $type: "app.bsky.richtext.facet#link",
                    uri: "https://beuseful.net/posts/typed/",
                  },
                ],
              },
            ],
          }),
          record("2026-11-20T19:37:00Z"),
        ],
      ],
    });
    await announce(env, NOW);
    expect(io.posts().map((p) => p.text)).toEqual(["Excerpt fresh"]);
  });

  it("reads further pages until it reaches the window", async () => {
    const io = stub({
      items: [item("seen", "2026-12-01T20:00:00Z")],
      records: [
        [record("2026-12-02T10:00:00Z")],
        [
          record("2026-12-01T19:37:00Z", {
            embed: { external: { uri: "https://beuseful.net/posts/seen" } },
          }),
          record("2026-11-20T19:37:00Z"),
        ],
      ],
    });
    await announce(env, NOW);
    expect(io.calls("listRecords")).toHaveLength(2);
    expect(io.posts()).toHaveLength(0);
  });

  it("posts nothing if it cannot see far enough back", async () => {
    const io = stub({
      items: [item("new", "2026-12-01T20:00:00Z")],
      records: Array.from({ length: 11 }, () => [
        record("2026-12-02T10:00:00Z"),
      ]),
    });
    await expect(announce(env, NOW)).rejects.toThrow(/without reaching/);
    expect(io.posts()).toHaveLength(0);
  });

  it("posts nothing if the feed is down", async () => {
    const io = stub({ feedStatus: 503 });
    await expect(announce(env, NOW)).rejects.toThrow(/Feed failed/);
    expect(io.calls("createSession")).toHaveLength(0);
  });

  it("posts the card without a picture when the image is too big", async () => {
    const io = stub({
      items: [item("big", "2026-12-01T20:00:00Z")],
      records: [[record("2026-11-20T19:37:00Z")]],
      image: { status: 200, type: "image/png", bytes: 1_000_001 },
    });
    await announce(env, NOW);
    expect(io.calls("uploadBlob")).toHaveLength(0);
    const embed = io.posts()[0].embed as { external: object };
    expect(embed.external).not.toHaveProperty("thumb");
  });
});

describe("fitText", () => {
  it("leaves text at the limit alone", () => {
    const text = "a".repeat(300);
    expect(fitText(text)).toBe(text);
  });

  it("cuts longer text to 300 graphemes, counting an emoji as one", () => {
    const text = "👍🏽".repeat(301);
    const fitted = fitText(text);
    expect([...new Intl.Segmenter().segment(fitted)]).toHaveLength(300);
    expect(fitted.endsWith("👍🏽…")).toBe(true);
  });
});
