# bluesky-announcer

A Cloudflare Worker that announces new posts on [beuseful.net](https://beuseful.net) on Bluesky and Mastodon. It has no web page and answers no requests. It wakes every evening, reads the blog's RSS feed and posts a link for anything new.

## How it behaves

- It runs every evening at 19:37 UTC, which is 20:37 in Berlin in winter and 21:37 in summer. The time is set under `triggers` in `cloudflare.config.ts`.
- It runs again 10 and 20 minutes later, in case a network was briefly down. Those runs post only what is still missing.
- It only looks at posts dated within the last three days and not in the future. A post given an older, backdated date is never announced.
- Before posting, it reads each account's own recent posts and skips any blog post already linked there, whether as a card or as a link in the text. Editing a published post never announces it again.
- The post text is the post's excerpt, or its title if the excerpt is empty, cut to Bluesky's 300-character limit. The wording is the same on both networks.
- The post's tags, read from the feed's `<category>` elements, go last as hashtags. On Bluesky the text is shortened further if both do not fit.
- On Bluesky the link is a card showing the title and the post's preview image, the one its page names in `og:image`.
- On Mastodon the link follows the text, and Mastodon builds its own card from the page.
- If the preview image is missing or over Bluesky's 1MB limit, the card goes out without a picture.
- The two networks are independent. If one is down, the other still gets its post.
- If anything fails, nothing is marked as done. The next run tries again, as long as the post is still inside the three days.
- If you delete an announcement within those three days, the next run posts it again, which can be 10 minutes later.

Each run writes a line to the Worker's logs in the Cloudflare dashboard.

## Use it for your own blog

You need a blog with an RSS feed, a free Cloudflare account, and accounts on Bluesky and Mastodon. Atom feeds are not supported, and the run fails with a message saying so.

1. Fork this repository, clone your fork and run `npm ci`.
2. In `cloudflare.config.ts`, set `FEED_URL` to your feed and `MASTODON_SERVER` to your server. Change `name` and the time under `triggers` if you like. The time is in UTC. If you do not write in English, change `langs` in `src/bluesky.ts` and `language` in `src/mastodon.ts`.
3. On Bluesky, make an app password under Settings, Privacy and security, App passwords.
4. On Mastodon, make an application under Preferences, Development. Tick only `read:accounts`, `read:statuses` and `write:statuses`, save it, then open it again and copy "Your access token", not the client key or the client secret.
5. Put the secrets in a file outside the repository, such as `../announcer.env`:

   ```
   BSKY_HANDLE=you.bsky.social
   BSKY_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx
   MASTODON_TOKEN=your-access-token
   ```

6. Run `npx cf auth login`, then `npx cf deploy --secrets-file ../announcer.env`. `cf` is Cloudflare's command line tool, and it uses Wrangler, its older one, to build the Worker. The first deploy needs the file, because secrets cannot be added to a Worker that does not exist yet. Later deploys keep them, so delete the file afterwards.

The first run posts for real, and includes anything you published in the last three days that you have not already shared.

## Settings

| Name                | Kind     | Where it is set                    |
| ------------------- | -------- | ---------------------------------- |
| `FEED_URL`          | Variable | `cloudflare.config.ts`             |
| `MASTODON_SERVER`   | Variable | `cloudflare.config.ts`             |
| `BSKY_HANDLE`       | Secret   | Cloudflare dashboard               |
| `BSKY_APP_PASSWORD` | Secret   | Cloudflare dashboard, never in git |
| `MASTODON_TOKEN`    | Secret   | Cloudflare dashboard, never in git |

`BSKY_APP_PASSWORD` is a Bluesky app password, not the account password. `MASTODON_TOKEN` is the access token of an application made under Preferences, Development on the Mastodon server, with the scopes `read:accounts`, `read:statuses` and `write:statuses`. To use another server, change `MASTODON_SERVER` and replace the token. A deploy fails until all three secrets exist on the Worker, unless it supplies them.

## Checks

`npm run format:check`, `npm run check` and `npm test` run on every pull request.
