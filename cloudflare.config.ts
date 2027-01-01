import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "bluesky-announcer",
    compatibilityDate: "2026-11-01",
    entrypoint: "./src/index.ts",
    // Cron runs on UTC. 19:37 UTC is 20:37 in Berlin in winter and 21:37 in
    // summer, so every announcement lands in the evening. The runs at 19:47 and
    // 19:57 are retries: each skips whatever an earlier one already posted.
    triggers: [triggers.scheduled({ schedule: "37,47,57 19 * * *" })],
    env: {
      FEED_URL: bindings.text("https://beuseful.net/feed.xml"),
      MASTODON_SERVER: bindings.text("https://mastodon.social"),
      // Names only. The values are set in the Cloudflare dashboard.
      BSKY_HANDLE: bindings.secret(),
      BSKY_APP_PASSWORD: bindings.secret(),
      MASTODON_TOKEN: bindings.secret(),
    },
    // Nothing here answers web requests, so there is no public URL to call.
    workersDev: false,
    previewUrls: false,
    observability: { enabled: true },
  },
});
