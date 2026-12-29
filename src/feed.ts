export interface FeedItem {
  title: string;
  link: string;
  description: string;
  date: Date;
  tags: string[];
}

// Feeds are simple enough for a small reader. An item missing a link or a
// valid date is skipped. Atom is refused, since finding nothing in it would
// look like having nothing to announce.
export function parseFeed(xml: string): FeedItem[] {
  if (!/<rss[\s>]/.test(xml)) throw new Error("The feed is not RSS.");
  const items: FeedItem[] = [];
  for (const [, body] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const link = field(body, "link");
    const date = new Date(field(body, "pubDate"));
    if (!link || Number.isNaN(date.getTime())) continue;
    items.push({
      title: field(body, "title"),
      link,
      description: field(body, "description"),
      date,
      tags: [...body.matchAll(/<category>([\s\S]*?)<\/category>/g)].map((m) =>
        plainText(m[1]),
      ),
    });
  }
  return items;
}

function field(body: string, tag: string): string {
  const match = body.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? plainText(match[1]) : "";
}

// Many feeds hold HTML, escaped or in a CDATA section. Only text that opens
// with a tag has its tags removed, so an excerpt that mentions <dialog> keeps
// the word.
function plainText(raw: string): string {
  const cdata = raw.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  const text = (cdata ? cdata[1] : decode(raw)).trim();
  if (!/^<[a-z]/i.test(text)) return cdata ? decode(text) : text;
  const bare = text
    .replace(/<br\b[^>]*>|<\/(p|div|li|h[1-6]|blockquote)>/gi, " ")
    .replace(/<[^>]+>/g, "");
  return decode(bare).replace(/\s+/g, " ").trim();
}

const NAMED: Record<string, string> = {
  nbsp: " ",
  hellip: "…",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};

// &amp; goes last, so "&amp;lt;" becomes "&lt;" and not "<".
export function decode(text: string): string {
  return text
    .replace(/&([a-z]+);/g, (whole, name: string) => NAMED[name] ?? whole)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) =>
      String.fromCodePoint(parseInt(n, 16)),
    )
    .replace(/&amp;/g, "&");
}
