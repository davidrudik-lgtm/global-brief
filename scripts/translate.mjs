/**
 * Best-effort zero-Key EN -> ZH translation with persistent local cache.
 * Primary: Google Translate gtx endpoint
 * Fallback: MyMemory API
 * If both fail or rate-limit, gracefully returns the original English text.
 */

import fs from "node:fs/promises";
import path from "node:path";

const CJK_RE = /[\u4e00-\u9fff]/;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hasChinese(text) {
  return CJK_RE.test(text || "");
}

export async function loadTranslationCache(cachePath) {
  try {
    const raw = await fs.readFile(cachePath, "utf8");
    const parsed = JSON.parse(raw);
    const now = Date.now();
    const pruned = {};
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.zh === "string" && now - (entry.ts || 0) < CACHE_TTL_MS) {
        pruned[key] = entry;
      }
    }
    return pruned;
  } catch {
    return {};
  }
}

export async function saveTranslationCache(cachePath, cache) {
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  await fs.writeFile(cachePath, JSON.stringify(cache, null, 2), "utf8");
}

function normalizeKey(text) {
  return text.trim().replace(/\s+/g, " ");
}

async function translateViaGtx(text) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=" +
    encodeURIComponent(text);
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    headers: { "User-Agent": "Mozilla/5.0" },
  });
  if (!res.ok) throw new Error(`GTX HTTP ${res.status}`);
  const data = await res.json();
  const translated = Array.isArray(data?.[0])
    ? data[0]
        .map((chunk) => (Array.isArray(chunk) ? chunk[0] : ""))
        .join("")
        .trim()
    : "";
  if (!translated || !hasChinese(translated)) {
    throw new Error("GTX returned non-Chinese output");
  }
  return translated;
}

async function translateViaMyMemory(text) {
  if (text.length > 480) throw new Error("Text too long for MyMemory");
  const url =
    "https://api.mymemory.translated.net/get?q=" +
    encodeURIComponent(text) +
    "&langpair=en|zh-CN";
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
    headers: { "User-Agent": "Mozilla/5.0 GlobalBrief/1.0" },
  });
  if (!res.ok) throw new Error(`MyMemory HTTP ${res.status}`);
  const data = await res.json();
  const status = Number(data?.responseStatus);
  const translated = (data?.responseData?.translatedText || "").trim();
  if (status !== 200 || !translated || !hasChinese(translated)) {
    throw new Error("MyMemory returned invalid output");
  }
  if (/MYMEMORY WARNING/i.test(translated)) {
    throw new Error("MyMemory quota warning");
  }
  return translated;
}

export async function translateEnToZh(text, cache) {
  const clean = normalizeKey(text || "");
  if (!clean) return { zh: "", ok: false, cached: false };
  if (hasChinese(clean)) return { zh: clean, ok: true, cached: true };

  if (cache[clean]) {
    return { zh: cache[clean].zh, ok: true, cached: true };
  }

  for (const fn of [translateViaGtx, translateViaMyMemory]) {
    try {
      const zh = await fn(clean);
      cache[clean] = { zh, ts: Date.now() };
      return { zh, ok: true, cached: false };
    } catch {
      // try fallback
    }
  }
  return { zh: clean, ok: false, cached: false };
}

export async function translateStories(stories, cache, { concurrency = 4 } = {}) {
  let translatedCount = 0;
  let fallbackCount = 0;

  // Build unique work items for stories that lack a Chinese headline or need translated summary
  const queue = [];
  for (const story of stories) {
    if (!hasChinese(story.titleZh)) {
      const sourceText = (story.originalTitle || story.titleZh || "").trim();
      if (sourceText) {
        if (!story.originalTitle) story.originalTitle = sourceText;
        queue.push({ story, field: "titleZh", sourceText });
      }
    }
    const origSummary = (story.summaryOriginal || story.summaryZh || "").trim();
    if (origSummary && !hasChinese(story.summaryZh)) {
      if (!story.summaryOriginal) story.summaryOriginal = origSummary;
      queue.push({ story, field: "summaryZh", sourceText: origSummary });
    }
  }

  let cursor = 0;
  async function worker() {
    while (cursor < queue.length) {
      const idx = cursor++;
      const task = queue[idx];
      const result = await translateEnToZh(task.sourceText, cache);
      if (result.ok) {
        task.story[task.field] = result.zh;
        if (task.field === "titleZh") {
          task.story.translationStatus = "translated";
        }
        translatedCount++;
      } else {
        if (task.field === "titleZh") {
          task.story.titleZh = task.sourceText;
          task.story.translationStatus = "fallback";
        } else {
          task.story.summaryZh = task.sourceText;
        }
        fallbackCount++;
      }
      if (!result.cached) {
        await new Promise((r) => setTimeout(r, 90));
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, queue.length || 1) }, () => worker());
  await Promise.all(workers);

  // Mark native Chinese items cleanly
  for (const story of stories) {
    if (!story.translationStatus) {
      story.translationStatus = story.primaryLang === "zh" ? "native" : "translated";
    }
  }

  return { translatedCount, fallbackCount };
}

function splitLongParagraph(text, maxLen = 440) {
  if (text.length <= maxLen) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) || [text];
  const chunks = [];
  let buf = "";
  for (const s of sentences) {
    if ((buf + s).length <= maxLen) {
      buf += s;
    } else {
      if (buf.trim()) chunks.push(buf.trim());
      if (s.length <= maxLen) {
        buf = s;
      } else {
        // Hard split extremely long sentence at spaces
        for (let i = 0; i < s.length; i += maxLen) {
          chunks.push(s.slice(i, i + maxLen).trim());
        }
        buf = "";
      }
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks.filter(Boolean);
}

/**
 * Translate an array of article paragraphs EN -> ZH with chunking, caching,
 * and polite concurrency. Returns 1:1 aligned Chinese paragraphs + metadata.
 */
export async function translateParagraphs(paragraphs, cache, { concurrency = 4 } = {}) {
  const results = new Array(paragraphs.length);
  let okCount = 0;
  let fallbackCount = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < paragraphs.length) {
      const idx = cursor++;
      const original = (paragraphs[idx] || "").trim();
      if (!original) {
        results[idx] = "";
        continue;
      }
      if (hasChinese(original)) {
        results[idx] = original;
        okCount++;
        continue;
      }
      const chunks = splitLongParagraph(original, 440);
      const translatedChunks = [];
      let allOk = true;
      for (const ch of chunks) {
        const res = await translateEnToZh(ch, cache);
        if (res.ok) {
          translatedChunks.push(res.zh);
        } else {
          translatedChunks.push(ch);
          allOk = false;
        }
        if (!res.cached) {
          await new Promise((r) => setTimeout(r, 70));
        }
      }
      results[idx] = translatedChunks.join("");
      if (allOk) okCount++;
      else fallbackCount++;
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, paragraphs.length || 1) }, () => worker()),
  );

  return {
    paragraphsZh: results.filter(Boolean),
    translated: fallbackCount === 0 && okCount > 0,
    partial: okCount > 0 && fallbackCount > 0,
    okCount,
    fallbackCount,
  };
}
