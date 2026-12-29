export interface FeedItem {
  title: string;
  link: string;
  description: string;
  date: Date;
  tags: string[];
}

// The blog writes its own feed with five escaped characters and no CDATA, so
// a small reader is enough. An item missing a link or a valid date is skipped.
export function parseFeed(xml: string): FeedItem[] {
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
        decode(m[1].trim()),
      ),
    });
  }
  return items;
}

function field(body: string, tag: string): string {
  const match = body.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? decode(match[1].trim()) : "";
}

// &amp; goes last, so "&amp;lt;" becomes "&lt;" and not "<".
function decode(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}
