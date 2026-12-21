/**
 * Zero-dependency RSS 2.0 / Atom / RDF XML parser tailored for global news feeds.
 */

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  hellip: "…",
  pound: "£",
  euro: "€",
  yen: "¥",
  copy: "©",
};

export function decodeEntities(str) {
  if (!str) return "";
  return str
    .replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, code) => {
      if (code.startsWith("#x") || code.startsWith("#X")) {
        const cp = Number.parseInt(code.slice(2), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
      }
      if (code.startsWith("#")) {
        const cp = Number.parseInt(code.slice(1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : match;
      }
      const key = code.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key)
        ? NAMED_ENTITIES[key]
        : match;
    });
}

export function stripCdata(raw) {
  if (!raw) return "";
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

export function stripHtml(raw) {
  if (!raw) return "";
  const decoded = decodeEntities(stripCdata(raw));
  return decodeEntities(
    decoded
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/p>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
    const m = block.match(re);
    if (m) return m[1];
  }
  return "";
}

function extractAtomLink(block) {
  // Prefer rel="alternate" or link without rel
  const links = [...block.matchAll(/<link\b([^>]*)\/?>(?:<\/link>)?/gi)];
  let fallback = "";
  for (const m of links) {
    const attrs = m[1] || "";
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const href = decodeEntities(hrefMatch[1]);
    if (/rel\s*=\s*["']alternate["']/i.test(attrs) || !/rel\s*=/i.test(attrs)) {
      return href;
    }
    if (!fallback) fallback = href;
  }
  return fallback;
}

export function cleanUrl(rawUrl) {
  if (!rawUrl) return "";
  const trimmed = decodeEntities(stripCdata(rawUrl)).trim();
  if (!/^https?:\/\//i.test(trimmed)) return "";
  try {
    const u = new URL(trimmed);
    // Normalize chinanews http -> https
    if (u.hostname.endsWith("chinanews.com") || u.hostname.endsWith("chinanews.com.cn")) {
      u.protocol = "https:";
      u.hostname = "www.chinanews.com.cn";
    }
    // Skip subscriber-only CNBC teasers (/investingclub/, /pro/)
    if (u.hostname.includes("cnbc.com") && /^\/(?:investingclub|pro)\//i.test(u.pathname)) {
      return "";
    }
    const dropPrefixes = ["utm_", "syn-", "fbclid", "gclid", "taid", "ncid", "cmpid", "ocid", "rss"];
    for (const key of [...u.searchParams.keys()]) {
      const low = key.toLowerCase();
      if (dropPrefixes.some((p) => low === p || low.startsWith(p))) {
        u.searchParams.delete(key);
      }
    }
    return u.toString();
  } catch {
    return trimmed;
  }
}

export function parseDateString(dateStr, link = "") {
  if (dateStr) {
    const cleaned = decodeEntities(stripCdata(dateStr)).trim();
    const ts = Date.parse(cleaned);
    if (Number.isFinite(ts) && ts > Date.UTC(2020, 0, 1)) {
      return new Date(ts).toISOString();
    }
  }
  // Fallback for Fed / BIS style press release URLs containing YYYYMMDD (e.g. monetary20261218a.htm)
  const urlMatch = link.match(/(?:\/|[a-z_-])(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[a-z]?\.htm/i);
  if (urlMatch) {
    return `${urlMatch[1]}-${urlMatch[2]}-${urlMatch[3]}T14:00:00.000Z`;
  }
  return "";
}

function splitGoogleNewsTitle(rawTitle, sourceTag) {
  let publisher = sourceTag ? stripHtml(sourceTag) : "";
  let title = stripHtml(rawTitle);
  if (publisher) {
    const suffix = ` - ${publisher}`;
    if (title.endsWith(suffix)) {
      title = title.slice(0, -suffix.length).trim();
    }
  } else {
    const idx = title.lastIndexOf(" - ");
    if (idx > 10 && title.length - idx <= 36) {
      publisher = title.slice(idx + 3).trim();
      title = title.slice(0, idx).trim();
    }
  }
  return { title, publisher };
}

export function parseFeed(xmlText, feed) {
  if (!xmlText || typeof xmlText !== "string") return [];
  const items = [];
  const blocks = [
    ...xmlText.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi),
    ...xmlText.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi),
  ];

  for (const m of blocks) {
    const block = m[1];
    const rawTitle = extractTag(block, ["title"]);
    const rawLink = extractTag(block, ["link"]) || extractAtomLink(block);
    const link = cleanUrl(rawLink);
    if (!rawTitle || !link) continue;

    let title = stripHtml(rawTitle);
    let publisher = feed.shortName;
    if (feed.isGoogleNews) {
      const sourceTag = extractTag(block, ["source"]);
      const split = splitGoogleNewsTitle(rawTitle, sourceTag);
      title = split.title;
      if (split.publisher) {
        publisher = split.publisher
          .replace(/\s*\(中文\)\s*$/, "")
          .trim();
      }
    }
    if (!title || title.length < 6) continue;

    const rawDesc = extractTag(block, ["description", "summary", "content:encoded", "content"]);
    let summary = "";
    if (!feed.isGoogleNews) {
      summary = stripHtml(rawDesc);
    } else {
      // Google News descriptions mostly wrap an anchor tag repeating title + publisher
      const candidate = stripHtml(rawDesc);
      if (
        candidate &&
        candidate.length > title.length + 32 &&
        !candidate.toLowerCase().startsWith(title.toLowerCase().slice(0, 20))
      ) {
        summary = candidate;
      }
    }

    // Trim boilerplate suffixes from feed summaries
    summary = summary
      .replace(/\s*The post .* appeared first on .*$/i, "")
      .replace(/\s*Continue reading\.\.\.?\s*$/i, "")
      .replace(/\s*Read more\s*$/i, "")
      .replace(/\s*View full article.*$/i, "")
      .trim();

    if (summary.length > 420) {
      summary = summary.slice(0, 417).replace(/\s+\S*$/, "") + "…";
    }

    const rawDate = extractTag(block, ["pubDate", "published", "updated", "dc:date", "a10:updated"]);
    const publishedAt = parseDateString(rawDate, link);
    if (!publishedAt) continue;

    const detectedLang = /[\u4e00-\u9fff]/.test(title) ? "zh" : "en";

    items.push({
      feedId: feed.id,
      source: publisher,
      sourceFull: feed.name,
      lang: feed.lang === "zh" ? detectedLang : feed.lang,
      tier: feed.tier,
      authority: feed.authority,
      defaultCategory: feed.defaultCategory,
      isOfficial: Boolean(feed.isOfficial),
      isTopFeed: Boolean(feed.isTopFeed),
      title,
      summary,
      url: link,
      publishedAt,
    });
  }
  return items;
}
