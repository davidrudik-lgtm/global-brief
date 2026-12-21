/**
 * Main daily pipeline for Global Brief (全球前沿简报).
 * Fetches verified open RSS/Atom feeds, filters to Finance & Politics,
 * merges with existing same-day stories, clusters across outlets & languages,
 * scores Impact (60%) + Heat (40%), translates top English headlines/summaries
 * with graceful fallback, and maintains a rolling 3-day Beijing-Time archive.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FEEDS } from "./sources.mjs";
import { parseFeed } from "./xml-parser.mjs";
import {
  isNoiseItem,
  classifyCategory,
  clusterItems,
  scoreCluster,
  selectBalancedTop,
  toBeijingDate,
  getBeijingHour,
  getRecentBeijingDates,
} from "./scoring.mjs";
import { loadTranslationCache, saveTranslationCache, translateStories, translateParagraphs } from "./translate.mjs";
import { fetchOpenArticleBody } from "./article-extractor.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const DAYS_DIR = path.join(DATA_DIR, "days");
const ARTICLES_DIR = path.join(DATA_DIR, "articles");
const INDEX_PATH = path.join(DATA_DIR, "index.json");
const CACHE_PATH = path.join(DATA_DIR, "cache", "translations.json");

const DAY_COUNT = 3;
const DAILY_TARGET = 20;
const FINANCE_TARGET = 10;

async function fetchOneFeed(feed, attempt = 0) {
  try {
    const res = await fetch(feed.url, {
      signal: AbortSignal.timeout(12000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; GlobalBriefBot/1.0; +https://github.com)",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      },
    });
    if (res.status === 429 && attempt < 1) {
      await new Promise((r) => setTimeout(r, 1500));
      return fetchOneFeed(feed, attempt + 1);
    }
    if (!res.ok) {
      return { feed, ok: false, items: [], error: `HTTP ${res.status}` };
    }
    const xml = await res.text();
    const items = parseFeed(xml, feed);
    return { feed, ok: items.length > 0, items, error: items.length ? null : "0 items" };
  } catch (err) {
    return { feed, ok: false, items: [], error: err.message || String(err) };
  }
}

async function fetchAllFeeds() {
  const results = [];
  const concurrency = 6;
  let cursor = 0;
  async function worker() {
    while (cursor < FEEDS.length) {
      const idx = cursor++;
      results[idx] = await fetchOneFeed(FEEDS[idx]);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

async function loadExistingDayItems(dateStr) {
  try {
    const raw = await fs.readFile(path.join(DAYS_DIR, `${dateStr}.json`), "utf8");
    const doc = JSON.parse(raw);
    if (!Array.isArray(doc?.stories)) return [];
    // Convert persisted story sources back into raw-item records so morning items survive evening refresh
    const recovered = [];
    for (const st of doc.stories) {
      const srcs = Array.isArray(st.sources) && st.sources.length ? st.sources : [];
      for (const s of srcs) {
        const title = s.lang === "zh" ? st.titleZh || st.originalTitle : st.originalTitle || st.titleZh;
        if (!title || !s.url) continue;
        const summary = s.lang === "zh" ? st.summaryZh || "" : st.summaryOriginal || "";
        recovered.push({
          feedId: "persisted",
          source: s.name,
          sourceFull: s.name,
          lang: s.lang || "en",
          tier: s.isOfficial ? 1 : 2,
          authority: s.isOfficial ? 98 : s.lang === "zh" ? 86 : 89,
          defaultCategory: st.category || "finance",
          category: st.category || "finance",
          isOfficial: Boolean(s.isOfficial),
          isTopFeed: st.heatReasons?.some((r) => r.includes("头条")) || false,
          title,
          summary,
          url: s.url,
          publishedAt: s.publishedAt || st.publishedAt,
          day: dateStr,
        });
      }
    }
    return recovered;
  } catch {
    return [];
  }
}

async function pruneOldDays(validDates) {
  try {
    const keep = new Set(validDates.map((d) => `${d}.json`));
    const files = await fs.readdir(DAYS_DIR);
    for (const file of files) {
      if (file.endsWith(".json") && !keep.has(file)) {
        await fs.unlink(path.join(DAYS_DIR, file));
      }
    }
  } catch {
    // directory may not exist yet
  }
}

async function pruneOldArticles(activeIds) {
  try {
    const keep = new Set([...activeIds].map((id) => `${id}.json`));
    const files = await fs.readdir(ARTICLES_DIR);
    for (const file of files) {
      if (file.endsWith(".json") && !keep.has(file)) {
        await fs.unlink(path.join(ARTICLES_DIR, file));
      }
    }
  } catch {
    // directory may not exist yet
  }
}

async function loadExistingArticle(id) {
  try {
    const raw = await fs.readFile(path.join(ARTICLES_DIR, `${id}.json`), "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Two-stage full-text-first selection:
 * 1. Walk top candidate clusters per category in compositeScore order, probing open full-text
 *    HTML (or reusing cached article JSON) until we fill 10 Finance + 10 Politics full-text stories.
 * 2. Backfill from remaining high-score summary stories ONLY if a category has < target full-text stories.
 * 3. Translate ONLY the final 20 selected winners (keeping runtime fast and ensuring ~100% full-text!).
 */
async function selectAndBuildFullTextTop(scoredStories, nowIso, translationCache) {
  await fs.mkdir(ARTICLES_DIR, { recursive: true });
  const byComp = (a, b) =>
    b.compositeScore - a.compositeScore ||
    b.impactScore - a.impactScore ||
    Date.parse(b.publishedAt) - Date.parse(a.publishedAt);

  const financePool = scoredStories.filter((s) => s.category === "finance").sort(byComp);
  const politicsPool = scoredStories.filter((s) => s.category === "politics").sort(byComp);
  const politicsTarget = DAILY_TARGET - FINANCE_TARGET;

  async function pickForCategory(pool, targetCount) {
    const fullPicked = [];
    const summaryBackfill = [];
    // Probe in small batches of 4 so we stop early as soon as we have `targetCount` full-text stories
    const maxScan = Math.min(pool.length, targetCount * 4);
    for (let start = 0; start < maxScan && fullPicked.length < targetCount; start += 4) {
      const slice = pool.slice(start, Math.min(maxScan, start + 4));
      const probed = await Promise.all(
        slice.map(async (story) => {
          const existing = await loadExistingArticle(story.id);
          if (
            existing &&
            existing.bodyType === "full" &&
            Array.isArray(existing.paragraphsZh) &&
            existing.paragraphsZh.length >= 2
          ) {
            return { story, cachedDoc: existing, rawExtract: null };
          }
          const rawExtract = await fetchOpenArticleBody(story);
          return { story, cachedDoc: null, rawExtract };
        }),
      );
      for (const item of probed) {
        if ((item.cachedDoc || item.rawExtract) && fullPicked.length < targetCount) {
          fullPicked.push(item);
        } else {
          summaryBackfill.push(item);
        }
      }
    }
    // Append any unprobed tail to backfill just in case pool was tiny
    for (let i = maxScan; i < pool.length; i++) {
      summaryBackfill.push({ story: pool[i], cachedDoc: null, rawExtract: null });
    }
    const chosen = [...fullPicked];
    if (chosen.length < targetCount) {
      chosen.push(...summaryBackfill.slice(0, targetCount - chosen.length));
    }
    return { chosen, unusedFull: [], unusedSummary: summaryBackfill.slice(Math.max(0, targetCount - fullPicked.length)) };
  }

  const fRes = await pickForCategory(financePool, FINANCE_TARGET);
  const pRes = await pickForCategory(politicsPool, politicsTarget);

  let combinedChosen = [...fRes.chosen, ...pRes.chosen];
  if (combinedChosen.length < DAILY_TARGET) {
    const used = new Set(combinedChosen.map((x) => x.story.id));
    const extra = [...fRes.unusedSummary, ...pRes.unusedSummary].filter((x) => !used.has(x.story.id));
    combinedChosen.push(...extra.slice(0, DAILY_TARGET - combinedChosen.length));
  }

  combinedChosen.sort((a, b) => byComp(a.story, b.story));
  const topStories = combinedChosen.map((x) => x.story);

  // Step 1: Translate headlines & short summaries of the 20 selected stories
  const { translatedCount, fallbackCount } = await translateStories(topStories, translationCache, {
    concurrency: 4,
  });

  // Step 2: Translate full article paragraphs (only for non-cached open English bodies) & write JSON
  const paragraphMemCache = {};
  let fullCount = 0;
  let reusedCount = 0;
  let summaryOnlyCount = 0;

  let cursor = 0;
  async function translateWorker() {
    while (cursor < combinedChosen.length) {
      const idx = cursor++;
      const { story, cachedDoc, rawExtract } = combinedChosen[idx];

      if (cachedDoc) {
        story.hasFullText = true;
        story.bodyLang = cachedDoc.bodyLang || "zh";
        story.bodySource = cachedDoc.bodySource || story.primarySource;
        reusedCount++;
        fullCount++;
        continue;
      }

      if (rawExtract) {
        let paragraphsZh = rawExtract.paragraphs;
        let translationState = "native";
        if (rawExtract.bodyLang !== "zh") {
          const tr = await translateParagraphs(rawExtract.paragraphs, paragraphMemCache, { concurrency: 3 });
          paragraphsZh = tr.paragraphsZh;
          translationState = tr.translated ? "translated" : tr.partial ? "partial" : "fallback";
        }
        const doc = {
          id: story.id,
          bodyType: "full",
          bodySource: rawExtract.bodySource,
          bodySourceUrl: rawExtract.bodySourceUrl,
          bodyLang: rawExtract.bodyLang,
          isOfficial: rawExtract.isOfficial,
          translationState,
          paragraphsZh,
          paragraphsOriginal: rawExtract.bodyLang !== "zh" ? rawExtract.paragraphs : [],
          updatedAt: nowIso,
        };
        await fs.writeFile(path.join(ARTICLES_DIR, `${story.id}.json`), JSON.stringify(doc), "utf8");
        story.hasFullText = true;
        story.bodyLang = rawExtract.bodyLang;
        story.bodySource = rawExtract.bodySource;
        fullCount++;
      } else {
        const doc = {
          id: story.id,
          bodyType: "summary",
          bodySource: story.primarySource,
          bodySourceUrl: story.primaryUrl,
          bodyLang: story.primaryLang,
          isOfficial: Boolean(story.isOfficial),
          translationState: story.translationStatus || "native",
          paragraphsZh: story.summaryZh ? [story.summaryZh] : [],
          paragraphsOriginal:
            story.summaryOriginal && story.summaryOriginal !== story.summaryZh
              ? [story.summaryOriginal]
              : [],
          updatedAt: nowIso,
        };
        await fs.writeFile(path.join(ARTICLES_DIR, `${story.id}.json`), JSON.stringify(doc), "utf8");
        story.hasFullText = false;
        story.bodyLang = story.primaryLang;
        story.bodySource = story.primarySource;
        summaryOnlyCount++;
      }
    }
  }

  await Promise.all(Array.from({ length: 3 }, () => translateWorker()));

  return {
    topStories,
    translatedCount,
    fallbackCount,
    artStats: { fullCount, reusedCount, summaryOnlyCount },
  };
}

async function main() {
  const startedAt = Date.now();
  const now = new Date();
  const recentDates = getRecentBeijingDates(now, DAY_COUNT);
  const validDateSet = new Set(recentDates);
  const beijingHour = getBeijingHour(now);
  const edition = beijingHour < 15 ? "morning" : "evening";
  const editionLabel = edition === "morning" ? "晨报" : "晚报";

  console.log(`[Global Brief] Fetching ${FEEDS.length} feeds for ${recentDates.join(", ")} (${editionLabel}, UTC+8 hour ${beijingHour})...`);

  const feedResults = await fetchAllFeeds();
  const activeSources = [];
  const failedSources = [];
  let rawItems = [];

  for (const r of feedResults) {
    if (r.ok) {
      activeSources.push({
        id: r.feed.id,
        name: r.feed.shortName,
        lang: r.feed.lang,
        tier: r.feed.tier,
        count: r.items.length,
      });
      rawItems.push(...r.items);
    } else {
      failedSources.push({ id: r.feed.id, name: r.feed.name, error: r.error });
    }
  }

  console.log(`[Global Brief] Active feeds: ${activeSources.length}/${FEEDS.length}, raw items: ${rawItems.length}`);
  if (failedSources.length) {
    console.warn(`[Global Brief] Skipped/failed feeds:`, failedSources.map((f) => `${f.id}(${f.error})`).join(", "));
  }

  // Filter to Finance & Politics inside the 3-day Beijing-Time window
  const freshItems = [];
  const seenUrlPerFeed = new Set();
  for (const item of rawItems) {
    const day = toBeijingDate(item.publishedAt);
    if (!validDateSet.has(day)) continue;
    if (isNoiseItem(item)) continue;
    const cat = classifyCategory(item);
    if (!cat) continue;
    const dedupKey = `${item.source.toLowerCase()}|${item.url}`;
    if (seenUrlPerFeed.has(dedupKey)) continue;
    seenUrlPerFeed.add(dedupKey);
    freshItems.push({ ...item, day, category: cat.category });
  }

  console.log(`[Global Brief] Qualified fresh Finance/Politics items (last 3 BJT days): ${freshItems.length}`);

  await fs.mkdir(DAYS_DIR, { recursive: true });
  const translationCache = await loadTranslationCache(CACHE_PATH);

  const manifestDays = [];
  const allActivePublishers = new Set(activeSources.map((s) => s.name));
  const activeStoryIds = new Set();

  for (let i = 0; i < recentDates.length; i++) {
    const dateStr = recentDates[i];
    const dayFresh = freshItems.filter((it) => it.day === dateStr);
    const dayExisting = await loadExistingDayItems(dateStr);

    // Combine fresh + persisted items, deduping by normalized publisher+url
    const mergedMap = new Map();
    for (const it of [...dayExisting, ...dayFresh]) {
      const key = `${it.source.toLowerCase()}|${it.url}`;
      const prev = mergedMap.get(key);
      if (!prev || (it.summary || "").length > (prev.summary || "").length) {
        mergedMap.set(key, it);
      }
    }
    const combined = [...mergedMap.values()];

    // Reference time for recency decay: live `now` for today, end-of-day (23:30 BJT) for past days
    const refMs =
      i === 0 ? now.getTime() : Date.parse(`${dateStr}T15:30:00.000Z`);

    const clusters = clusterItems(combined);
    const scored = clusters.map((c) => scoreCluster(c, refMs));
    const { topStories, translatedCount, fallbackCount, artStats } =
      await selectAndBuildFullTextTop(scored, now.toISOString(), translationCache);
    for (const s of topStories) activeStoryIds.add(s.id);

    const financeCount = topStories.filter((s) => s.category === "finance").length;
    const politicsCount = topStories.filter((s) => s.category === "politics").length;

    const dayDoc = {
      date: dateStr,
      edition: i === 0 ? edition : "archive",
      editionLabel: i === 0 ? editionLabel : "归档",
      updatedAt: now.toISOString(),
      candidateCount: combined.length,
      clusterCount: clusters.length,
      financeCount,
      politicsCount,
      stories: topStories,
    };

    await fs.writeFile(path.join(DAYS_DIR, `${dateStr}.json`), JSON.stringify(dayDoc, null, 2), "utf8");

    const topHeadline = topStories[0]?.titleZh || topStories[0]?.originalTitle || "";
    manifestDays.push({
      date: dateStr,
      edition: dayDoc.edition,
      editionLabel: dayDoc.editionLabel,
      storyCount: topStories.length,
      financeCount,
      politicsCount,
      leadTitle: topHeadline,
    });

    console.log(
      `[Global Brief] ${dateStr}: ${combined.length} items -> ${clusters.length} clusters -> ${topStories.length} selected (${financeCount}F/${politicsCount}P), translated=${translatedCount}, fallback=${fallbackCount}, fullText=${artStats.fullCount}(reused=${artStats.reusedCount})/summary=${artStats.summaryOnlyCount}`,
    );
  }

  await saveTranslationCache(CACHE_PATH, translationCache);
  await pruneOldDays(recentDates);
  await pruneOldArticles(activeStoryIds);

  const manifest = {
    app: "全球前沿简报",
    updatedAt: now.toISOString(),
    edition,
    editionLabel,
    timezone: "Asia/Shanghai",
    weights: { impact: 0.6, heat: 0.4 },
    activeFeedCount: activeSources.length,
    totalFeedCount: FEEDS.length,
    activeSources: [...allActivePublishers],
    feeds: activeSources,
    days: manifestDays,
  };

  await fs.writeFile(INDEX_PATH, JSON.stringify(manifest, null, 2), "utf8");
  console.log(`[Global Brief] Done in ${((Date.now() - startedAt) / 1000).toFixed(1)}s.`);

  if (activeSources.length === 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("[Global Brief] Fatal error:", err);
  process.exit(1);
});
