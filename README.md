# bluesky-announcer

A Cloudflare Worker that announces new posts on [beuseful.net](https://beuseful.net) on Bluesky and Mastodon. It has no web page and answers no requests. It wakes once a day, reads the blog's RSS feed and posts a link for anything new.

## How it behaves

- It runs every evening at 19:37 UTC, which is 20:37 in Berlin in winter and 21:37 in summer. The time is set under `triggers` in `wrangler.jsonc`.
- It only looks at posts dated within the last three days and not in the future. A post given an older, backdated date is never announced.
- Before posting, it reads each account's own recent posts and skips any blog post already linked there, whether as a card or as a link in the text. Editing a published post never announces it again.
- The post text is the post's excerpt, or its title if the excerpt is empty, cut to Bluesky's 300-character limit. The wording is the same on both networks.
- The post's tags, read from the feed's `<category>` elements, go last as hashtags. On Bluesky the text is shortened further if both do not fit.
- On Bluesky the link is a card showing the title and the post's card image from `/posts/<slug>/opengraph-image`.
- On Mastodon the link follows the text, and Mastodon builds its own card from the page.
- If the Bluesky card image is missing or over Bluesky's 1MB limit, the card goes out without a picture.
- The two networks are independent. If one is down, the other still gets its post.
- If anything fails, nothing is marked as done. The next evening tries again, as long as the post is still inside the three days.
- If you delete an announcement within those three days, the next evening posts it again.

Each run writes a line to the Worker's logs in the Cloudflare dashboard.

## Settings

| Name                | Kind     | Where it is set                    |
| ------------------- | -------- | ---------------------------------- |
| `FEED_URL`          | Variable | `wrangler.jsonc`                   |
| `MASTODON_SERVER`   | Variable | `wrangler.jsonc`                   |
| `BSKY_HANDLE`       | Secret   | Cloudflare dashboard               |
| `BSKY_APP_PASSWORD` | Secret   | Cloudflare dashboard, never in git |
| `MASTODON_TOKEN`    | Secret   | Cloudflare dashboard, never in git |

`BSKY_APP_PASSWORD` is a Bluesky app password, not the account password. `MASTODON_TOKEN` is the access token of an application made under Preferences, Development on the Mastodon server, with the scopes `read:accounts`, `read:statuses` and `write:statuses`. To use another server, change `MASTODON_SERVER` and replace the token. A deploy fails until all three secrets exist on the Worker.

## Checks

`npm run format:check`, `npm run check` and `npm test` run on every pull request.
