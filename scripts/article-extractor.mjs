/**
 * Respectful public article body extractor for Global Brief.
 * Only fetches freely accessible, non-paywalled public pages.
 * NEVER bypasses paywalls, logins, CAPTCHAs, or anti-bot gates.
 */

import { decodeEntities } from "./xml-parser.mjs";

const SKIP_HOST_RE = /(?:^|\.)(?:ft\.com|ftchinese\.com|economist\.com|nytimes\.com|wsj\.com|bloomberg\.com|barrons\.com|marketwatch\.com|news\.google\.com|reuters\.com|apnews\.com)$/i;

const BOILERPLATE_LINE_RE = [
  /^image source[,:]/i,
  /^image caption[,:]/i,
  /^photo[:\s]/i,
  /^by\s+[a-z][a-z\s.'-]{2,40}$/i,
  /^[a-z][a-z\s.'-]{2,35},\s*(?:associated press|the conversation|reuters)\b/i,
  /^(?:published|updated|last updated|listen to this article|share|follow us|advertisement|sponsored content)/i,
  /^(?:read more|more on this story|related topics|sign up|subscribe|log in|register|watch live|livestream menu)/i,
  /^got a confidential news tip\?/i,
  /^sign up for free newsletters/i,
  /^get this delivered to your inbox/i,
  /^watch live:/i,
  /(?:all rights reserved|privacy policy|cookie policy|terms of use|accept cookies|your privacy choices|getty images|associated press contributed|support pbs newshour|left-right-center)/i,
  /(?:点击此处|阅读原文|版权声明|免责声明|订阅我们|扫码关注|加载中|广告|图片来自|图片来源|更多报道|责任编辑[:：]|【编辑[:：]|电邮新闻|每日新闻信)/,
];

function isBlockedUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return true;
    return SKIP_HOST_RE.test(u.hostname);
  } catch {
    return true;
  }
}

function getHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function cleanParagraphText(raw) {
  const txt = decodeEntities(
    String(raw || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<sup[\s\S]*?<\/sup>/gi, "")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .replace(/^\s*[-–—·•|]+\s*/, "")
    .trim();
  return txt;
}

function isGoodParagraph(text, lang) {
  if (!text) return false;
  const minLen = lang === "zh" ? 18 : 35;
  if (text.length < minLen) return false;
  if (text.length > 1600) return true; // legitimate long paragraph
  if (BOILERPLATE_LINE_RE.some((re) => re.test(text))) return false;
  // Filter obvious nav/menu crumbs like "Markets Politics Tech Media"
  if (lang === "en" && !/[.!?:"'’]$/.test(text) && text.split(/\s+/).length < 9) return false;
  // Filter copyright symbols
  if (/©\s*20\d{2}/.test(text)) return false;
  return true;
}

/**
 * Finds an opening `<div ...>` matching `openAttrRe` and walks balanced `<div>` / `</div>`
 * tags so nested child divs never truncate the article body prematurely.
 */
function extractBalancedDiv(html, openAttrRe) {
  const openMatch = openAttrRe.exec(html);
  if (!openMatch) return "";
  const startIdx = openMatch.index + openMatch[0].length;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = startIdx;
  let depth = 1;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const tok = m[0];
    if (tok.startsWith("</")) {
      depth--;
      if (depth === 0) {
        return html.slice(startIdx, m.index);
      }
    } else if (!tok.endsWith("/>")) {
      depth++;
    }
  }
  return html.slice(startIdx);
}

function extractScopedBlocks(html, hostname) {
  // Remove non-content regions first
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header\b[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, " ")
    .replace(/<form\b[\s\S]*?<\/form>/gi, " ")
    .replace(/<figure\b[\s\S]*?<\/figure>/gi, " ");

  // Site-specific high-precision containers using balanced div scanning
  if (hostname.includes("bbc.")) {
    const blocks = [...cleaned.matchAll(/<div\b[^>]*data-component="text-block"[^>]*>/gi)]
      .map((m) => extractBalancedDiv(cleaned.slice(m.index), /^<div\b[^>]*>/i));
    if (blocks.length >= 2) return blocks.join("\n");
  }
  if (hostname.includes("cnbc.com")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*ArticleBody-articleBody[^"]*"[^>]*>/i);
    if (body.length > 300) return body;
  }
  if (hostname.includes("aljazeera.com")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*wysiwyg[^"]*wysiwyg--all-content[^"]*"[^>]*>/i);
    if (body.length > 300) return body;
  }
  if (hostname.includes("theguardian.com")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*data-gu-name="body"[^>]*>/i);
    if (body.length > 300) return body;
  }
  if (hostname.includes("dw.com")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*rich-text[^"]*"[^>]*>/i);
    if (body.length > 200) return body;
  }
  if (hostname.includes("rfi.fr")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*t-content__body[^"]*"[^>]*>/i);
    if (body.length > 200) return body;
  }
  if (hostname.includes("chinanews.com")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*left_zw[^"]*"[^>]*>/i);
    if (body.length > 200) return body;
  }
  if (hostname.includes("pbs.org")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*body-text[^"]*"[^>]*>/i);
    if (body.length > 300) return body;
  }
  if (hostname.includes("npr.org")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*id="storytext"[^>]*>/i);
    if (body.length > 300) return body;
  }
  if (hostname.includes("thehill.com")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*article__text[^"]*"[^>]*>/i);
    if (body.length > 300) return body;
  }
  if (hostname.includes("news.un.org")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*field--name-field-news-story[^"]*"[^>]*>/i);
    if (body.length > 200) return body;
  }
  if (hostname.includes("ecb.europa.eu")) {
    const m = cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
    if (m && m[1].length > 300) return m[1];
  }
  if (hostname.includes("federalreserve.gov")) {
    const body = extractBalancedDiv(cleaned, /<div\b[^>]*id="article"[^>]*>/i);
    if (body.length > 300) return body;
  }

  // Generic semantic fallback
  const articleMatch = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  if (articleMatch && articleMatch[1].length > 400) return articleMatch[1];
  const mainMatch = cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (mainMatch && mainMatch[1].length > 400) return mainMatch[1];
  return cleaned;
}

export function extractParagraphsFromHtml(html, url, lang = "en") {
  if (!html || typeof html !== "string") return [];
  // Detect obvious anti-bot / paywall gate pages and abort honestly
  const headSample = html.slice(0, 6000);
  if (/cf-challenge|verify you are human|captcha-delivery|attention required! \| cloudflare/i.test(headSample)) {
    return [];
  }

  const hostname = getHostname(url);
  const scope = extractScopedBlocks(html, hostname);

  const seen = new Set();
  const paragraphs = [];
  for (const m of scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const txt = cleanParagraphText(m[1]);
    if (!isGoodParagraph(txt, lang)) continue;
    const key = txt.slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    paragraphs.push(txt);
    if (paragraphs.length >= 26) break;
  }

  // Trim oversized total length so reader & translation stay crisp and fast
  let total = 0;
  const capped = [];
  for (const p of paragraphs) {
    if (total + p.length > 7800 && capped.length >= 4) break;
    capped.push(p);
    total += p.length;
  }
  return capped;
}

function sourcePriority(src) {
  if (!src?.url || isBlockedUrl(src.url)) return -1;
  const host = getHostname(src.url);
  // Prefer native Chinese open full-text outlets first (zero MT loss!)
  if (src.lang === "zh") {
    if (host.includes("news.un.org")) return 102;
    if (host.includes("bbc.com")) return 100;
    if (host.includes("dw.com")) return 96;
    if (host.includes("rfi.fr")) return 94;
    if (host.includes("chinanews.com")) return 91;
    return 80;
  }
  // Open official primary releases
  if (host.includes("federalreserve.gov")) return 95;
  if (host.includes("ecb.europa.eu")) return 94;
  if (host.includes("bis.org")) return 90;
  // Open major English newsrooms & wire syndicators
  if (host.includes("bbc.com") || host.includes("bbc.co.uk")) return 89;
  if (host.includes("pbs.org")) return 88;
  if (host.includes("npr.org")) return 86;
  if (host.includes("theguardian.com")) return 85;
  if (host.includes("aljazeera.com")) return 84;
  if (host.includes("cnbc.com")) return 82;
  if (host.includes("thehill.com")) return 80;
  return 50;
}

export async function fetchOpenArticleBody(story) {
  const candidates = (story.sources || [])
    .map((src) => ({ src, prio: sourcePriority(src) }))
    .filter((x) => x.prio > 0)
    .sort((a, b) => b.prio - a.prio);

  for (const { src } of candidates) {
    try {
      const res = await fetch(src.url, {
        signal: AbortSignal.timeout(9000),
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; GlobalBriefReader/1.0; +https://github.com)",
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
      });
      if (!res.ok) continue;
      const ctype = (res.headers.get("content-type") || "").toLowerCase();
      if (ctype && !ctype.includes("html") && !ctype.includes("xml")) continue;
      const html = await res.text();
      const paragraphs = extractParagraphsFromHtml(html, src.url, src.lang);
      const totalChars = paragraphs.reduce((sum, p) => sum + p.length, 0);
      const minTotal = src.lang === "zh" ? 180 : 320;
      if (paragraphs.length >= 2 && totalChars >= minTotal) {
        return {
          bodyType: "full",
          bodySource: src.name,
          bodySourceUrl: src.url,
          bodyLang: src.lang,
          isOfficial: Boolean(src.isOfficial),
          paragraphs,
        };
      }
    } catch {
      // try next open source in the cluster
    }
  }

  return null;
}

export { isBlockedUrl };
