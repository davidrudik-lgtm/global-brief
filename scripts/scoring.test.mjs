import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFeed, cleanUrl, stripHtml, parseDateString } from "./xml-parser.mjs";
import {
  toBeijingDate,
  getRecentBeijingDates,
  isNoiseItem,
  classifyCategory,
  clusterItems,
  scoreCluster,
  selectBalancedTop,
} from "./scoring.mjs";

test("stripHtml and cleanUrl normalize text and drop tracking params", () => {
  assert.equal(stripHtml("<![CDATA[<p>Fed holds <b>rates</b> &amp; signals pause</p>]]>"), "Fed holds rates & signals pause");
  assert.equal(
    cleanUrl("https://www.ft.com/content/abc?syn-25a6b1a6=1&utm_source=rss&id=42"),
    "https://www.ft.com/content/abc?id=42",
  );
  assert.equal(cleanUrl("javascript:alert(1)"), "");
});

test("parseFeed extracts Google News real publisher name and drops HTML table desc", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Fed cuts rates by 25 bps - Reuters</title>
        <link>https://news.google.com/rss/articles/xyz?utm_source=gn</link>
        <pubDate>Sat, 19 Dec 2026 10:00:00 GMT</pubDate>
        <description>&lt;a href="https://news.google.com"&gt;Fed cuts rates by 25 bps - Reuters&lt;/a&gt;</description>
        <source url="https://www.reuters.com">Reuters</source>
      </item>
    </channel></rss>`;
  const items = parseFeed(xml, {
    id: "reuters-gn",
    name: "Reuters",
    shortName: "Reuters",
    lang: "en",
    tier: 1,
    authority: 96,
    defaultCategory: "mixed",
    isGoogleNews: true,
    isTopFeed: true,
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Fed cuts rates by 25 bps");
  assert.equal(items[0].source, "Reuters");
  assert.equal(items[0].summary, "");
});

test("parseDateString falls back to Federal Reserve URL date when pubDate missing", () => {
  const iso = parseDateString("", "https://www.federalreserve.gov/newsevents/pressreleases/monetary20261218a.htm");
  assert.equal(iso, "2026-12-18T14:00:00.000Z");
});

test("Beijing Time day partitioning handles UTC midnight rollover accurately", () => {
  assert.equal(toBeijingDate("2026-12-18T16:30:00.000Z"), "2026-12-19");
  assert.equal(toBeijingDate("2026-12-18T15:30:00.000Z"), "2026-12-18");
  const recent = getRecentBeijingDates(new Date("2026-12-19T11:00:00.000Z"), 3);
  assert.deepEqual(recent, ["2026-12-19", "2026-12-18", "2026-12-17"]);
});

test("isNoiseItem filters sports and entertainment while keeping macro/politics", () => {
  assert.equal(isNoiseItem({ title: "Premier League: Arsenal wins thriller against Chelsea", summary: "" }), true);
  assert.equal(isNoiseItem({ title: "3 stocks to buy before 2027", summary: "" }), true);
  assert.equal(isNoiseItem({ title: "Federal Reserve holds benchmark rate steady at 4.25%", summary: "" }), false);
  assert.equal(isNoiseItem({ title: "欧盟就新一轮能源制裁达成一致", summary: "" }), false);
});

test("clusterItems merges cross-language stories on same specific event without over-merging country news", () => {
  const baseTime = "2026-12-19T08:00:00.000Z";
  const items = [
    {
      source: "Reuters",
      lang: "en",
      authority: 96,
      category: "finance",
      title: "Federal Reserve cuts interest rates by 25 bps amid cooling inflation",
      summary: "The Fed lowered benchmark rates citing softer inflation.",
      url: "https://reuters.com/fed-cut",
      publishedAt: baseTime,
      isTopFeed: true,
    },
    {
      source: "BBC中文",
      lang: "zh",
      authority: 87,
      category: "finance",
      title: "美联储宣布降息25个基点，称通胀压力继续缓解",
      summary: "美国联邦储备委员会下调基准利率。",
      url: "https://bbc.com/zhongwen/fed-cut",
      publishedAt: "2026-12-19T09:00:00.000Z",
      isTopFeed: true,
    },
    {
      source: "FT",
      lang: "en",
      authority: 95,
      category: "politics",
      title: "China expands visa-free travel policy for European visitors",
      summary: "Beijing seeks stronger diplomatic ties with Europe.",
      url: "https://ft.com/china-visa",
      publishedAt: baseTime,
      isTopFeed: false,
    },
    {
      source: "CNBC",
      lang: "en",
      authority: 86,
      category: "finance",
      title: "China semiconductor firms invest heavily in domestic lithography tools",
      summary: "Beijing boosts chip self-reliance.",
      url: "https://cnbc.com/china-chips",
      publishedAt: baseTime,
      isTopFeed: false,
    },
  ];
  const clusters = clusterItems(items);
  assert.equal(clusters.length, 3, "Fed EN+ZH should merge; two unrelated China items must stay separate");
  const fedCluster = clusters.find((c) => c.items.length === 2);
  assert.ok(fedCluster);
  const scored = scoreCluster(fedCluster, Date.parse("2026-12-19T10:00:00.000Z"));
  assert.equal(scored.compositeScore, Math.round(scored.impactScore * 0.6 + scored.heatScore * 0.4));
  assert.equal(scored.crossLang, true);
  assert.equal(scored.sourceCount, 2);
  assert.ok(scored.heatReasons.some((r) => r.includes("中英文")));
});

test("selectBalancedTop aims for 50/50 split and backfills gracefully", () => {
  const mk = (id, cat, comp) => ({
    id,
    category: cat,
    compositeScore: comp,
    impactScore: comp,
    publishedAt: "2026-12-19T08:00:00.000Z",
  });
  const pool = [
    ...Array.from({ length: 14 }, (_, i) => mk(`f${i}`, "finance", 95 - i)),
    ...Array.from({ length: 8 }, (_, i) => mk(`p${i}`, "politics", 80 - i)),
  ];
  const picked = selectBalancedTop(pool, 20, 10);
  assert.equal(picked.length, 20);
  assert.equal(picked.filter((x) => x.category === "politics").length, 8);
  assert.equal(picked.filter((x) => x.category === "finance").length, 12);
  assert.equal(picked[0].id, "f0");
});

test("classifyCategory separates finance, politics, and irrelevant fluff", () => {
  assert.equal(classifyCategory({ title: "ECB holds deposit rate steady as eurozone inflation eases", summary: "", defaultCategory: "mixed" })?.category, "finance");
  assert.equal(classifyCategory({ title: "NATO allies debate security guarantees at Brussels summit", summary: "", defaultCategory: "mixed" })?.category, "politics");
  assert.equal(classifyCategory({ title: "Best parks to visit this weekend in Autumn", summary: "", defaultCategory: "mixed" }), null);
});

import { loadTranslationCache, translateStories } from "./translate.mjs";
import { extractParagraphsFromHtml, isBlockedUrl } from "./article-extractor.mjs";

test("article-extractor blocks paywalled/redirect domains and strips boilerplate", () => {
  assert.equal(isBlockedUrl("https://www.ft.com/content/123"), true);
  assert.equal(isBlockedUrl("https://www.nytimes.com/2026/12/19/world/test.html"), true);
  assert.equal(isBlockedUrl("https://news.google.com/rss/articles/abc"), true);
  assert.equal(isBlockedUrl("https://www.bbc.com/news/articles/xyz"), false);
  assert.equal(isBlockedUrl("https://www.ecb.europa.eu/press/pr/date/2026/html/pr.en.html"), false);

  const html = `<nav><p>Markets Politics Tech World News navigation links here.</p></nav>
    <article><div data-component="text-block"><p>The Bank of Japan raised its benchmark interest rate to a 31-year high on Friday.</p></div>
    <div data-component="text-block"><p>Image source, Getty Images</p></div>
    <div data-component="text-block"><p>Policymakers signalled further tightening could follow if inflation persists above target.</p></div></article>`;
  const ps = extractParagraphsFromHtml(html, "https://www.bbc.com/news/articles/xyz", "en");
  assert.equal(ps.length, 2);
  assert.ok(ps[0].includes("Bank of Japan"));
  assert.ok(ps[1].includes("Policymakers signalled"));

  // Nested <div> inside RFI t-content__body must not truncate early
  const rfiHtml = `<article><div class="t-content__body"><div class="ad-box"><span>广告</span></div><p>继英伟达风波之后，美国参议院周日通过三项旨在进一步加强芯片出口管制的法案，此举可能引发市场高度关注。</p><div class="inner-wrap"><p>预计众议院将于周一就相关配套立法举行全体表决，白宫方面已表示支持跨党派技术安全框架。</p></div></div></article>`;
  const rfiPs = extractParagraphsFromHtml(rfiHtml, "https://www.rfi.fr/cn/americas/20261220-chip", "zh");
  assert.equal(rfiPs.length, 2);
  assert.ok(rfiPs[0].includes("美国参议院"));
  assert.ok(rfiPs[1].includes("众议院"));
});

test("translateStories preserves non-Chinese title from zh feed and populates originalTitle", async () => {
  const story = {
    titleZh: "Zelenskyy rival Zaluzhnyi resigns as Ukraine ambassador",
    originalTitle: "",
    primaryLang: "zh",
    summaryZh: "",
    summaryOriginal: "",
  };
  const cache = {
    "Zelenskyy rival Zaluzhnyi resigns as Ukraine ambassador": {
      zh: "泽连斯基对手扎卢日内辞去乌克兰驻英大使职务",
      ts: Date.now(),
    },
  };
  await translateStories([story], cache);
  assert.equal(story.originalTitle, "Zelenskyy rival Zaluzhnyi resigns as Ukraine ambassador");
  assert.equal(story.titleZh, "泽连斯基对手扎卢日内辞去乌克兰驻英大使职务");
  assert.equal(story.translationStatus, "translated");
});

test("clusterItems merges BOJ rate hike variations from Reuters, AP, and BBC", () => {
  const base = "2026-12-18T05:00:00.000Z";
  const clusters = clusterItems([
    { source: "Reuters", lang: "en", authority: 96, category: "finance", title: "Bank of Japan lifts rates to 31-year high, flags further hikes", summary: "", url: "https://r.example/1", publishedAt: base, isTopFeed: true },
    { source: "AP News", lang: "en", authority: 94, category: "finance", title: "Bank of Japan raises benchmark rate to around 1.5%", summary: "", url: "https://a.example/2", publishedAt: base, isTopFeed: true },
    { source: "BBC", lang: "en", authority: 88, category: "finance", title: "Japan raises rates again in biggest year-end move since 1989", summary: "", url: "https://b.example/3", publishedAt: base, isTopFeed: false },
  ]);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].items.length, 3);
});
