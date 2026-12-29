import { afterEach, describe, expect, it, vi } from "vitest";
import { fitText, withHashtags } from "./bluesky";
import { hashtags } from "./hashtags";
import { announce, previewImage } from "./index";

const NOW = new Date("2026-12-02T19:37:00Z");
const PDS = "https://pds.example";
const env = {
  FEED_URL: "https://beuseful.net/feed.xml",
  BSKY_HANDLE: "someone.bsky.social",
  BSKY_APP_PASSWORD: "app-password",
  MASTODON_SERVER: "https://mastodon.social",
  MASTODON_TOKEN: "token",
} as Env;

function item(slug: string, date: string, tag = "") {
  return `<item><title>Title ${slug}</title>
    <link>https://beuseful.net/posts/${slug}</link>
    <pubDate>${new Date(date).toUTCString()}</pubDate>
    <description>Excerpt ${slug}</description>
    ${tag && `<category>${tag}</category>`}</item>`;
}

interface Setup {
  items?: string[];
  feedStatus?: number;
  records?: unknown[][];
  toots?: unknown[][];
  down?: string;
  image?: { status: number; type: string; bytes: number };
}

// Answers each request the Worker makes and records what it sent.
function stub(setup: Setup) {
  const sent: { url: string; body?: unknown }[] = [];
  let page = 0;
  let tootPage = 0;
  const records = setup.records ?? [[]];
  const image = setup.image ?? { status: 200, type: "image/jpeg", bytes: 10 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
      sent.push({ url, body });
      if (setup.down && url.startsWith(setup.down)) {
        return new Response("down", { status: 503 });
      }
      if (url === env.FEED_URL) {
        return new Response(
          `<rss><channel>${(setup.items ?? []).join("")}</channel></rss>`,
          { status: setup.feedStatus ?? 200 },
        );
      }
      if (url.startsWith("https://beuseful.net/posts/")) {
        return new Response(
          `<meta property="og:image" content="https://img.example/card">`,
        );
      }
      if (url === "https://img.example/card") {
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
      if (url.endsWith("/accounts/verify_credentials")) {
        return Response.json({ id: "42" });
      }
      if (url.includes("/accounts/42/statuses?")) {
        return Response.json(setup.toots?.[tootPage++] ?? []);
      }
      if (url.endsWith("/api/v1/statuses")) {
        return Response.json({ id: "1" });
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
    toots: () =>
      sent.filter((s) => s.url.endsWith("/api/v1/statuses")).map((s) => s.body),
  };
}

function record(createdAt: string, extra: object = {}) {
  return { value: { createdAt, ...extra } };
}

function toot(id: string, created_at: string, link = "") {
  const content = link
    ? `<p>Hi <a href="${link}" rel="nofollow noopener">link</a></p>`
    : "<p>Hi</p>";
  return { id, created_at, content };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("announce", () => {
  it("does not log in when nothing is recent", async () => {
    const io = stub({ items: [item("old", "2026-11-20T20:00:00Z")] });
    await announce(env, NOW);
    expect(io.calls("createSession")).toHaveLength(0);
    expect(io.calls("mastodon")).toHaveLength(0);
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

describe("previewImage", () => {
  const link = "https://example.com/a/";

  it("finds the image whatever the attribute order, and resolves it", () => {
    const html = `<meta property="og:image:width" content="1200">
      <meta content='/card.png?a=1&amp;b=2' property='og:image' />`;
    expect(previewImage(html, link)).toBe(
      "https://example.com/card.png?a=1&b=2",
    );
  });

  it("finds nothing on a page that names none", () => {
    expect(previewImage("<title>Hi</title>", link)).toBeUndefined();
  });
});

describe("announce on Mastodon", () => {
  it("posts the excerpt, the link and any hashtags, oldest first", async () => {
    const io = stub({
      items: [
        item("newer", "2026-12-01T21:00:00Z", "Retro Gaming"),
        item("older", "2026-11-30T20:00:00Z"),
      ],
    });
    await announce(env, NOW);
    expect(io.toots()).toEqual([
      {
        status: "Excerpt older\n\nhttps://beuseful.net/posts/older",
        visibility: "public",
        language: "en",
      },
      expect.objectContaining({
        status:
          "Excerpt newer\n\nhttps://beuseful.net/posts/newer\n\n#RetroGaming",
      }),
    ]);
  });

  it("skips a post already linked, reading on past a short page", async () => {
    const io = stub({
      items: [
        item("seen", "2026-12-01T20:00:00Z"),
        item("fresh", "2026-12-01T22:00:00Z"),
      ],
      toots: [
        [toot("9", "2026-12-02T10:00:00Z")],
        [toot("8", "2026-12-01T20:30:00Z", "https://beuseful.net/posts/seen/")],
      ],
    });
    await announce(env, NOW);
    expect(io.calls("max_id=9")).toHaveLength(1);
    expect(io.toots()).toEqual([
      expect.objectContaining({
        status: expect.stringContaining("Excerpt fresh"),
      }),
    ]);
  });

  it("recognises a link that Mastodon escaped", async () => {
    const io = stub({
      items: [item("a?x=1&amp;y=2", "2026-12-01T20:00:00Z")],
      toots: [
        [
          toot(
            "9",
            "2026-12-01T20:30:00Z",
            "https://beuseful.net/posts/a?x=1&amp;y=2",
          ),
        ],
      ],
    });
    await announce(env, NOW);
    expect(io.toots()).toHaveLength(0);
  });

  it("posts nothing if it cannot see far enough back", async () => {
    const io = stub({
      items: [item("new", "2026-12-01T20:00:00Z")],
      toots: Array.from({ length: 11 }, (_, i) => [
        toot(String(99 - i), "2026-12-02T10:00:00Z"),
      ]),
    });
    await expect(announce(env, NOW)).rejects.toThrow(/without reaching/);
    expect(io.toots()).toHaveLength(0);
  });
});

describe("when one network is down", () => {
  const items = [item("new", "2026-12-01T20:00:00Z")];

  it("still posts to Bluesky without Mastodon, and fails the run", async () => {
    const io = stub({ items, down: env.MASTODON_SERVER });
    await expect(announce(env, NOW)).rejects.toThrow(/Mastodon.*503/);
    expect(io.posts()).toHaveLength(1);
  });

  it("still posts to Mastodon without Bluesky, and fails the run", async () => {
    const io = stub({ items, down: "https://bsky.social" });
    await expect(announce(env, NOW)).rejects.toThrow(/createSession.*503/);
    expect(io.toots()).toHaveLength(1);
  });
});

describe("hashtags", () => {
  it("joins words, keeps capitals and splits a pair of subjects", () => {
    expect(hashtags(["AI-Assisted", "Security & Privacy", "design"])).toEqual([
      "#AIAssisted",
      "#Security",
      "#Privacy",
      "#Design",
    ]);
  });
});

describe("withHashtags", () => {
  // Bluesky reads the positions as UTF-8 bytes, so check what they cut out.
  const marked = (post: ReturnType<typeof withHashtags>) =>
    post.facets?.map(({ index }) =>
      new TextDecoder().decode(
        new TextEncoder()
          .encode(post.text)
          .slice(index.byteStart, index.byteEnd),
      ),
    );

  it("marks each hashtag by its bytes, past accents and emoji", () => {
    const post = withHashtags("Don’t 👍🏽 é", ["#Films", "#München"]);
    expect(post.text).toBe("Don’t 👍🏽 é\n\n#Films #München");
    expect(marked(post)).toEqual(["#Films", "#München"]);
    expect(post.facets?.[1].features[0].tag).toBe("München");
  });

  it("shortens the text, never the hashtags, to fit the limit", () => {
    const post = withHashtags("a".repeat(300), ["#Films"]);
    expect([...post.text]).toHaveLength(300);
    expect(post.text.endsWith("a…\n\n#Films")).toBe(true);
    expect(marked(post)).toEqual(["#Films"]);
  });

  it("leaves a post without tags alone", () => {
    expect(withHashtags("Hello", [])).toEqual({ text: "Hello" });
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
