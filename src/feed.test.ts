import { describe, expect, it } from "vitest";
import { parseFeed } from "./feed";

// Shaped like the blog's own feed, escaping included.
const xml = `<rss version="2.0"><channel><title>Be Useful.</title>
    <item>
      <title>Redesigning the blog, and what I&apos;d do differently</title>
      <link>https://beuseful.net/posts/redesigning-the-blog</link>
      <guid isPermaLink="true">https://beuseful.net/posts/redesigning-the-blog</guid>
      <pubDate>Tue, 03 Nov 2026 22:00:00 GMT</pubDate>
      <description>Fish &amp; chips, &quot;warts&quot; &amp;lt;and&amp;gt; all.</description>
      <dc:creator>Bulent Yusuf</dc:creator>
      <category>Design</category>
      <category>Security &amp; Privacy</category>
    </item>
    <item>
      <title>No date</title>
      <link>https://beuseful.net/posts/no-date</link>
      <pubDate>not a date</pubDate>
    </item>
  </channel></rss>`;

describe("parseFeed", () => {
  it("reads each item and undoes the feed's escaping", () => {
    expect(parseFeed(xml)).toEqual([
      {
        title: "Redesigning the blog, and what I'd do differently",
        link: "https://beuseful.net/posts/redesigning-the-blog",
        description: 'Fish & chips, "warts" &lt;and&gt; all.',
        date: new Date("2026-11-03T22:00:00Z"),
        tags: ["Design", "Security & Privacy"],
      },
    ]);
  });
});
