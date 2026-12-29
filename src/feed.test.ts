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

  it("reads a WordPress item, with HTML in CDATA", () => {
    const [post] = parseFeed(`<rss version="2.0"><channel><item>
      <title>It&#8217;s here</title>
      <link>https://example.com/here/</link>
      <pubDate>Sun, 27 Dec 2026 12:09:00 +0000</pubDate>
      <category><![CDATA[Retro Gaming]]></category>
      <category><![CDATA[Security &amp; Privacy]]></category>
      <description><![CDATA[<p>Fish &#038; <em>chips</em>.</p>
<p>More&nbsp;[&hellip;]</p>
]]></description>
    </item></channel></rss>`);
    expect(post).toMatchObject({
      title: "It’s here",
      description: "Fish & chips. More […]",
      tags: ["Retro Gaming", "Security & Privacy"],
    });
  });

  it("reads escaped HTML, but keeps a tag an excerpt only mentions", () => {
    const read = (description: string) =>
      parseFeed(`<rss><channel><item><link>https://example.com/a</link>
        <pubDate>Sun, 27 Dec 2026 12:09:00 GMT</pubDate>
        <description>${description}</description></item></channel></rss>`)[0]
        .description;
    expect(
      read("&lt;p&gt;It&amp;rsquo;s &lt;b&gt;on&lt;/b&gt;.&lt;/p&gt;"),
    ).toBe("It’s on.");
    expect(read("Why &lt;dialog&gt; wins")).toBe("Why <dialog> wins");
  });

  it("refuses an Atom feed rather than finding nothing", () => {
    expect(() =>
      parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"></feed>'),
    ).toThrow(/not RSS/);
  });
});
