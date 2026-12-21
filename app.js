/**
 * Global Brief — Vanilla ES module frontend.
 * Zero dependencies, fast WeChat H5 rendering, XSS-safe DOM output.
 */

const state = {
  manifest: null,
  activeDate: "",
  activeCategory: "all", // "all" | "finance" | "politics"
  activeSort: "composite", // "composite" | "impact" | "heat" | "time"
  dayCache: new Map(),
  articleCache: new Map(),
  currentStory: null,
  currentRank: "",
  currentArticle: null,
  showBilingual: false,
  lastFocused: null,
};

const els = {
  editionDate: document.getElementById("edition-date"),
  editionMeta: document.getElementById("edition-meta"),
  dayTabs: document.getElementById("day-tabs"),
  categoryTabs: document.getElementById("category-tabs"),
  sortPills: document.getElementById("sort-pills"),
  countAll: document.getElementById("count-all"),
  countFinance: document.getElementById("count-finance"),
  countPolitics: document.getElementById("count-politics"),
  content: document.getElementById("content"),
  colophonSchedule: document.getElementById("colophon-schedule"),
  activeSources: document.getElementById("active-sources"),
  drawerBackdrop: document.getElementById("drawer-backdrop"),
  drawerSheet: document.getElementById("drawer-sheet"),
  drawerBody: document.getElementById("drawer-body"),
  drawerClose: document.getElementById("drawer-close"),
  bilingualToggle: document.getElementById("bilingual-toggle"),
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHref(url) {
  try {
    const u = new URL(String(url || ""));
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function formatMonthDay(dateStr) {
  if (!dateStr) return "";
  const parts = dateStr.split("-");
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : dateStr;
}

function formatFullDateZh(dateStr) {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  return `${y}年${m}月${d}日`;
}

function formatBeijingTime(iso) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function formatBeijingDateTime(iso) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function getDayLabel(index) {
  if (index === 0) return "今天";
  if (index === 1) return "昨天";
  if (index === 2) return "前天";
  return `第${index + 1}天`;
}

function renderSignals(story) {
  const parts = [];
  const catClass = story.category === "finance" ? "is-finance" : "is-politics";
  const catName = story.category === "finance" ? "财经" : "政治";
  parts.push(`<span class="cat-badge ${catClass}">${catName}</span>`);

  if (story.isOfficial) {
    parts.push(`<span class="signal-tag is-official">官方公告</span>`);
  }
  if (story.crossLang) {
    parts.push(`<span class="signal-tag">中英共振 · ${story.sourceCount} 源</span>`);
  } else if (story.sourceCount >= 2) {
    parts.push(`<span class="signal-tag">${story.sourceCount} 源印证</span>`);
  }
  if (story.translationStatus === "fallback") {
    parts.push(`<span class="signal-tag is-fallback">英文原文</span>`);
  }
  return parts.join("");
}

function renderScoreMeter(story) {
  return `
    <div class="score-meter" aria-label="综合分 ${story.compositeScore}，影响力 ${story.impactScore}，热度 ${story.heatScore}">
      <span class="composite-score">
        <span>${story.compositeScore}</span>
        <span class="score-label">综合</span>
      </span>
      <div class="dual-bars">
        <span class="bar-unit">
          <span>影响</span>
          <span class="bar-track"><span class="bar-fill is-impact" style="width:${story.impactScore}%"></span></span>
          <span class="bar-num">${story.impactScore}</span>
        </span>
        <span class="bar-unit">
          <span>热度</span>
          <span class="bar-track"><span class="bar-fill is-heat" style="width:${story.heatScore}%"></span></span>
          <span class="bar-num">${story.heatScore}</span>
        </span>
      </div>
    </div>
  `;
}

function getDisplayTitle(story) {
  return story.titleZh || story.originalTitle || "（无标题）";
}

function shouldShowOriginalLine(story) {
  if (!story.originalTitle) return false;
  return story.originalTitle.trim() !== getDisplayTitle(story).trim();
}

function getFilteredSortedStories(dayDoc) {
  const all = Array.isArray(dayDoc?.stories) ? dayDoc.stories : [];
  const filtered =
    state.activeCategory === "all"
      ? all
      : all.filter((s) => s.category === state.activeCategory);

  const sorted = [...filtered];
  if (state.activeSort === "impact") {
    sorted.sort((a, b) => b.impactScore - a.impactScore || b.compositeScore - a.compositeScore);
  } else if (state.activeSort === "heat") {
    sorted.sort((a, b) => b.heatScore - a.heatScore || b.compositeScore - a.compositeScore);
  } else if (state.activeSort === "time") {
    sorted.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  } else {
    sorted.sort((a, b) => b.compositeScore - a.compositeScore || b.impactScore - a.impactScore);
  }
  return sorted;
}

function updateCounts(dayDoc) {
  const all = Array.isArray(dayDoc?.stories) ? dayDoc.stories : [];
  const fCount = all.filter((s) => s.category === "finance").length;
  const pCount = all.filter((s) => s.category === "politics").length;
  els.countAll.textContent = all.length ? String(all.length) : "";
  els.countFinance.textContent = all.length ? String(fCount) : "";
  els.countPolitics.textContent = all.length ? String(pCount) : "";
}

function renderMasthead(dayDoc) {
  const days = state.manifest?.days || [];
  const activeIdx = Math.max(0, days.findIndex((d) => d.date === state.activeDate));
  const editionTag = dayDoc?.editionLabel || state.manifest?.editionLabel || "简报";

  els.editionDate.textContent = `${formatFullDateZh(state.activeDate)} · ${editionTag}`;
  const updatedStr = state.manifest?.updatedAt
    ? `更新于 ${formatBeijingDateTime(state.manifest.updatedAt)} 北京时间`
    : "北京时间 UTC+8";
  els.editionMeta.textContent = updatedStr;

  els.dayTabs.innerHTML = days
    .map((d, i) => {
      const active = d.date === state.activeDate;
      const disabled = d.storyCount === 0;
      return `
        <button
          type="button"
          role="tab"
          class="day-tab ${active ? "is-active" : ""}"
          data-date="${escapeHtml(d.date)}"
          aria-selected="${active ? "true" : "false"}"
          ${disabled ? "disabled" : ""}
        >
          <span>${getDayLabel(i)}</span>
          <span class="day-sub">${formatMonthDay(d.date)}</span>
        </button>
      `;
    })
    .join("");

  if (activeIdx >= 0 && state.manifest?.activeFeedCount) {
    els.colophonSchedule.textContent =
      `北京时间每日约 07:30（晨报）与 19:30（晚报）更新，滚动保留最近 3 天归档 · 当前接入 ${state.manifest.activeFeedCount} 个有效公开信源。`;
  }
}

function renderLeadStory(story, rank) {
  const catClass = story.category === "finance" ? "is-finance" : "is-politics";
  const showOrig = shouldShowOriginalLine(story);
  const summary = story.summaryZh || story.summaryOriginal || "";
  const timeText = formatBeijingTime(story.publishedAt);
  return `
    <article
      class="story-lead ${catClass}"
      role="button"
      tabindex="0"
      data-story-id="${escapeHtml(story.id)}"
      data-rank="${rank}"
      aria-label="第 ${rank} 条：${escapeHtml(getDisplayTitle(story))}"
    >
      <div class="lead-top">
        <div class="badge-row">${renderSignals(story)}</div>
        <span class="lead-rank">头条 No.${rank}</span>
      </div>
      <h2 class="lead-headline">${escapeHtml(getDisplayTitle(story))}</h2>
      ${showOrig ? `<p class="lead-original">${escapeHtml(story.originalTitle)}</p>` : ""}
      ${summary ? `<p class="lead-summary">${escapeHtml(summary)}</p>` : ""}
      <div class="lead-footer">
        <div class="meta-line">
          <span class="meta-source">${escapeHtml(story.primarySource)} · ${escapeHtml(timeText)}</span>
          <span class="open-hint">${story.hasFullText ? "阅读全文" : "查看摘要"}</span>
        </div>
        ${renderScoreMeter(story)}
      </div>
    </article>
  `;
}

function renderRowItem(story, rank, listClass) {
  const catClass = story.category === "finance" ? "is-finance" : "is-politics";
  const showOrig = shouldShowOriginalLine(story);
  const timeText = formatBeijingTime(story.publishedAt);
  return `
    <li class="${listClass} ${catClass}">
      <div
        class="story-row"
        role="button"
        tabindex="0"
        data-story-id="${escapeHtml(story.id)}"
        data-rank="${rank}"
        aria-label="第 ${rank} 条：${escapeHtml(getDisplayTitle(story))}"
      >
        <div class="rank-num" aria-hidden="true">${rank}</div>
        <div class="row-main">
          <div class="badge-row">${renderSignals(story)}</div>
          <h3 class="row-headline">${escapeHtml(getDisplayTitle(story))}</h3>
          ${showOrig ? `<p class="row-original">${escapeHtml(story.originalTitle)}</p>` : ""}
          <div class="row-meta-score">
            <div class="meta-line">
              <span class="meta-source">${escapeHtml(story.primarySource)} · ${escapeHtml(timeText)}</span>
              <span class="open-hint">${story.hasFullText ? "全文" : "摘要"}</span>
            </div>
            ${renderScoreMeter(story)}
          </div>
        </div>
      </div>
    </li>
  `;
}

function renderContent(dayDoc) {
  updateCounts(dayDoc);
  const stories = getFilteredSortedStories(dayDoc);

  if (!stories.length) {
    els.content.innerHTML = `
      <div class="state-panel">
        <h2 class="state-title">当日暂无符合筛选条件的新闻</h2>
        <p class="state-desc">可以切换回「全部」分类，或选择顶部其他日期回看。</p>
        <button type="button" class="state-btn" id="reset-filter-btn">显示全部新闻</button>
      </div>
    `;
    const btn = document.getElementById("reset-filter-btn");
    if (btn) {
      btn.addEventListener("click", () => {
        state.activeCategory = "all";
        syncControlButtons();
        renderContent(dayDoc);
      });
    }
    return;
  }

  const days = state.manifest?.days || [];
  const isToday = days[0]?.date === state.activeDate;
  const sortLabelMap = {
    composite: "按综合分排序",
    impact: "按影响力排序",
    heat: "按热度排序",
    time: "按时间排序",
  };
  const spotlightCount = Math.min(5, stories.length);
  const spotlightStories = stories.slice(0, spotlightCount);
  const restStories = stories.slice(spotlightCount);

  const spotlightHeading =
    state.activeCategory === "all" && state.activeSort === "composite"
      ? `${isToday ? "今日" : "当日"}前沿 Top ${spotlightCount}`
      : `焦点 Top ${spotlightCount}`;

  const html = `
    <section aria-label="焦点新闻">
      <div class="section-header">
        <h2 class="section-title">${spotlightHeading}</h2>
        <span class="section-hint">${sortLabelMap[state.activeSort]} · 共 ${stories.length} 条</span>
      </div>
      ${renderLeadStory(spotlightStories[0], 1)}
      ${
        spotlightStories.length > 1
          ? `<ol class="spotlight-list">
              ${spotlightStories
                .slice(1)
                .map((s, idx) => renderRowItem(s, idx + 2, "spotlight-item"))
                .join("")}
            </ol>`
          : ""
      }
    </section>

    ${
      restStories.length > 0
        ? `<section class="ledger-section" aria-label="其余精选">
            <div class="section-header">
              <h2 class="section-title">其余精选</h2>
              <span class="section-hint">第 ${spotlightCount + 1}–${stories.length} 条</span>
            </div>
            <ol class="ledger-list">
              ${restStories
                .map((s, idx) => renderRowItem(s, spotlightCount + idx + 1, "ledger-item"))
                .join("")}
            </ol>
          </section>`
        : ""
    }
  `;

  els.content.innerHTML = html;
}

function renderReaderHtml(story, rank, article, loading) {
  const displayTitle = getDisplayTitle(story);
  const showOrigTitle = shouldShowOriginalLine(story);
  const paragraphsZh = Array.isArray(article?.paragraphsZh) ? article.paragraphsZh : [];
  const paragraphsOrig = Array.isArray(article?.paragraphsOriginal) ? article.paragraphsOriginal : [];
  const hasBilingual =
    paragraphsOrig.length > 0 &&
    paragraphsOrig.length === paragraphsZh.length &&
    paragraphsOrig[0] !== paragraphsZh[0];

  els.bilingualToggle.hidden = !hasBilingual;
  els.bilingualToggle.classList.toggle("is-active", state.showBilingual);
  els.bilingualToggle.setAttribute("aria-pressed", state.showBilingual ? "true" : "false");

  const isFull = article?.bodyType === "full" && paragraphsZh.length >= 2;
  const bodySourceName = article?.bodySource || story.primarySource;
  const bodySourceHref = safeHref(article?.bodySourceUrl || story.primaryUrl);

  let bylineText = "";
  if (loading) {
    bylineText = "正在载入中文全文…";
  } else if (isFull) {
    if (article.bodyLang === "zh") {
      bylineText = `完整正文 · 原生中文 · 来源：${bodySourceName}`;
    } else if (article.isOfficial) {
      bylineText = `官方公告全文 · 中文机翻 · 来源：${bodySourceName}`;
    } else if (article.translationState === "fallback") {
      bylineText = `公开正文（翻译服务暂不可用，显示原文）· 来源：${bodySourceName}`;
    } else {
      bylineText = `完整正文 · 中文机翻参考 · 来源：${bodySourceName}`;
    }
  } else {
    bylineText = `当前信源受限或未提供公开全文 · 中文摘要 · 来源：${bodySourceName}`;
  }

  let bodySectionHtml = "";
  if (loading) {
    const preview = story.summaryZh || story.summaryOriginal || "";
    bodySectionHtml = `
      ${preview ? `<p class="reader-p">${escapeHtml(preview)}</p>` : ""}
      <div class="reader-loading" aria-hidden="true">
        <div class="skeleton-line"></div>
        <div class="skeleton-line"></div>
        <div class="skeleton-line short"></div>
      </div>
    `;
  } else if (isFull) {
    bodySectionHtml = paragraphsZh
      .map((p, idx) => {
        const orig = hasBilingual && state.showBilingual && paragraphsOrig[idx]
          ? `<p class="reader-p-en">${escapeHtml(paragraphsOrig[idx])}</p>`
          : "";
        return `<p class="reader-p">${escapeHtml(p)}</p>${orig}`;
      })
      .join("");
  } else {
    const fallbackP = paragraphsZh.length
      ? paragraphsZh.map((p, idx) => {
          const orig = hasBilingual && state.showBilingual && paragraphsOrig[idx]
            ? `<p class="reader-p-en">${escapeHtml(paragraphsOrig[idx])}</p>`
            : "";
          return `<p class="reader-p">${escapeHtml(p)}</p>${orig}`;
        }).join("")
      : `<p class="reader-p" style="color:var(--ink-muted)">该信源 RSS 未附带正文或摘要，请点击下方按钮打开一手原文阅读。</p>`;
    bodySectionHtml = `
      ${fallbackP}
      <div class="reader-summary-notice">
        该条新闻来自付费墙或仅提供中转链接的媒体，本站不绕过访问限制，因此未收录其完整正文。
        ${bodySourceHref ? `<div><a class="reader-primary-cta" href="${escapeHtml(bodySourceHref)}" target="_blank" rel="noopener noreferrer">前往 ${escapeHtml(bodySourceName)} 阅读原文</a></div>` : ""}
      </div>
    `;
  }

  const sourcesHtml = (story.sources || [])
    .map((src) => {
      const href = safeHref(src.url);
      if (!href) return "";
      const langLabel = src.isOfficial ? "官方" : src.lang === "zh" ? "中文" : "EN";
      return `
        <li>
          <a class="source-link-card" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">
            <div class="source-card-left">
              <span class="source-card-name">${escapeHtml(src.name)}</span>
              <span class="source-lang-tag">${langLabel}</span>
              <span class="source-card-time">${escapeHtml(formatBeijingTime(src.publishedAt))}</span>
            </div>
            <span class="source-card-cta">打开原文</span>
          </a>
        </li>
      `;
    })
    .join("");

  const impactReasonsHtml = (story.impactReasons || [])
    .map((r) => `<span class="reason-pill">${escapeHtml(r)}</span>`)
    .join("");
  const heatReasonsHtml = (story.heatReasons || [])
    .map((r) => `<span class="reason-pill">${escapeHtml(r)}</span>`)
    .join("");

  return `
    <div class="reader-meta-top">
      ${renderSignals(story)}
      <span>${formatMonthDay(story.day || state.activeDate)} · ${formatBeijingTime(story.publishedAt)}</span>
      ${rank ? `<span>第 ${rank} 条</span>` : ""}
    </div>

    <h2 class="drawer-title" id="drawer-title">${escapeHtml(displayTitle)}</h2>
    ${showOrigTitle ? `<p class="drawer-original-title">${escapeHtml(story.originalTitle)}</p>` : ""}

    <div class="reader-byline">
      <span>${escapeHtml(bylineText)}</span>
      ${isFull && bodySourceHref ? `<a href="${escapeHtml(bodySourceHref)}" target="_blank" rel="noopener noreferrer" style="color:var(--ink-secondary);text-decoration:underline;text-underline-offset:3px;font-weight:500;">查看原文</a>` : ""}
    </div>

    <article class="reader-prose" aria-label="新闻正文">
      ${bodySectionHtml}
    </article>

    <div class="drawer-section">
      <h3 class="drawer-section-label">评分拆解</h3>
      <div class="breakdown-box">
        <div class="breakdown-head">
          <span class="breakdown-formula">影响力 60% + 热度 40%</span>
          <span class="breakdown-total">${story.compositeScore} 分</span>
        </div>

        <div class="breakdown-dim">
          <div class="breakdown-dim-head">
            <span>影响力权重 60%</span>
            <strong style="color:var(--ink)">${story.impactScore}</strong>
          </div>
          <div class="breakdown-dim-bar">
            <div class="bar-fill is-impact" style="width:${story.impactScore}%"></div>
          </div>
          <div class="reason-list">${impactReasonsHtml}</div>
        </div>

        <div class="breakdown-dim">
          <div class="breakdown-dim-head">
            <span>热度权重 40%</span>
            <strong style="color:var(--ink)">${story.heatScore}</strong>
          </div>
          <div class="breakdown-dim-bar">
            <div class="bar-fill is-heat" style="width:${story.heatScore}%"></div>
          </div>
          <div class="reason-list">${heatReasonsHtml}</div>
        </div>
      </div>
    </div>

    <div class="drawer-section">
      <h3 class="drawer-section-label">全部印证来源（${(story.sources || []).length}）</h3>
      <ul class="sources-list">${sourcesHtml}</ul>
      <p class="wechat-tip">微信提示：若部分海外媒体直连加载较慢，可点右上角「···」选择在手机浏览器打开。中文全文为自动参考译文，重要数据请以原文为准。</p>
    </div>
  `;
}

async function loadArticle(storyId) {
  if (state.articleCache.has(storyId)) {
    return state.articleCache.get(storyId);
  }
  const res = await fetch(`./data/articles/${encodeURIComponent(storyId)}.json`, {
    cache: "no-cache",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const doc = await res.json();
  state.articleCache.set(storyId, doc);
  return doc;
}

async function openDrawer(storyId, rank) {
  const dayDoc = state.dayCache.get(state.activeDate);
  const story = dayDoc?.stories?.find((s) => s.id === storyId);
  if (!story) return;

  state.lastFocused = document.activeElement;
  state.currentStory = story;
  state.currentRank = rank;
  state.currentArticle = state.articleCache.get(storyId) || null;
  state.showBilingual = false;

  els.drawerSheet.classList.toggle("is-politics", story.category === "politics");
  els.drawerBody.scrollTop = 0;

  const isCached = Boolean(state.currentArticle);
  els.drawerBody.innerHTML = renderReaderHtml(story, rank, state.currentArticle, !isCached);

  els.drawerBackdrop.hidden = false;
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => {
    els.drawerBackdrop.classList.add("is-open");
    els.drawerSheet.focus({ preventScroll: true });
  });

  if (!isCached) {
    try {
      const articleDoc = await loadArticle(storyId);
      if (state.currentStory?.id !== storyId) return; // user switched/closed
      state.currentArticle = articleDoc;
      els.drawerBody.innerHTML = renderReaderHtml(story, rank, articleDoc, false);
    } catch {
      if (state.currentStory?.id !== storyId) return;
      const fallbackDoc = {
        bodyType: "summary",
        bodySource: story.primarySource,
        bodySourceUrl: story.primaryUrl,
        bodyLang: story.primaryLang,
        paragraphsZh: story.summaryZh ? [story.summaryZh] : [],
        paragraphsOriginal: story.summaryOriginal ? [story.summaryOriginal] : [],
      };
      state.currentArticle = fallbackDoc;
      els.drawerBody.innerHTML = renderReaderHtml(story, rank, fallbackDoc, false);
    }
  }
}

function closeDrawer() {
  if (els.drawerBackdrop.hidden) return;
  state.currentStory = null;
  state.currentArticle = null;
  els.bilingualToggle.hidden = true;
  els.drawerBackdrop.classList.remove("is-open");
  document.body.style.overflow = "";
  window.setTimeout(() => {
    els.drawerBackdrop.hidden = true;
    if (state.lastFocused && typeof state.lastFocused.focus === "function") {
      state.lastFocused.focus({ preventScroll: true });
    }
  }, 190);
}

function syncControlButtons() {
  els.categoryTabs.querySelectorAll(".cat-tab").forEach((btn) => {
    const active = btn.dataset.category === state.activeCategory;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  els.sortPills.querySelectorAll(".sort-pill").forEach((btn) => {
    const active = btn.dataset.sort === state.activeSort;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function renderActiveSources() {
  const list = state.manifest?.activeSources || [];
  els.activeSources.innerHTML = list
    .map((name) => `<span class="source-chip">${escapeHtml(name)}</span>`)
    .join("");
}

function showLoadError(err) {
  const isFileProto = window.location.protocol === "file:";
  els.content.innerHTML = `
    <div class="state-panel">
      <h2 class="state-title">${isFileProto ? "请通过网页服务打开本页面" : "新闻数据加载失败"}</h2>
      <p class="state-desc">${
        isFileProto
          ? "浏览器默认阻止直接双击打开的本地文件读取 JSON 数据。请部署到 GitHub Pages，或在项目目录运行 npm run serve 后访问预览地址。"
          : `未能读取最新简报数据（${escapeHtml(err?.message || "网络异常")}）。请检查网络后重试。`
      }</p>
      ${isFileProto ? "" : `<button type="button" class="state-btn" id="retry-btn">重新加载</button>`}
    </div>
  `;
  const retry = document.getElementById("retry-btn");
  if (retry) retry.addEventListener("click", () => init());
}

async function loadDay(dateStr) {
  if (state.dayCache.has(dateStr)) {
    return state.dayCache.get(dateStr);
  }
  const res = await fetch(`./data/days/${encodeURIComponent(dateStr)}.json`, {
    cache: "no-cache",
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const doc = await res.json();
  state.dayCache.set(dateStr, doc);
  return doc;
}

async function switchDay(dateStr) {
  if (!dateStr || dateStr === state.activeDate) return;
  state.activeDate = dateStr;
  renderMasthead(state.dayCache.get(dateStr));
  els.content.innerHTML = `
    <div class="loading-state" role="status">
      <div class="skeleton-hero"></div>
      <div class="skeleton-line"></div>
      <div class="skeleton-line short"></div>
    </div>
  `;
  try {
    const doc = await loadDay(dateStr);
    renderMasthead(doc);
    renderContent(doc);
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    showLoadError(err);
  }
}

function bindEvents() {
  els.dayTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".day-tab");
    if (!btn || btn.disabled) return;
    switchDay(btn.dataset.date);
  });

  els.categoryTabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".cat-tab");
    if (!btn) return;
    state.activeCategory = btn.dataset.category;
    syncControlButtons();
    const doc = state.dayCache.get(state.activeDate);
    if (doc) renderContent(doc);
  });

  els.sortPills.addEventListener("click", (e) => {
    const btn = e.target.closest(".sort-pill");
    if (!btn) return;
    state.activeSort = btn.dataset.sort;
    syncControlButtons();
    const doc = state.dayCache.get(state.activeDate);
    if (doc) renderContent(doc);
  });

  els.content.addEventListener("click", (e) => {
    const target = e.target.closest("[data-story-id]");
    if (!target) return;
    openDrawer(target.dataset.storyId, target.dataset.rank);
  });

  els.content.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const target = e.target.closest("[data-story-id]");
    if (!target) return;
    e.preventDefault();
    openDrawer(target.dataset.storyId, target.dataset.rank);
  });

  els.drawerClose.addEventListener("click", closeDrawer);
  els.bilingualToggle.addEventListener("click", () => {
    if (!state.currentStory || !state.currentArticle) return;
    state.showBilingual = !state.showBilingual;
    els.drawerBody.innerHTML = renderReaderHtml(
      state.currentStory,
      state.currentRank,
      state.currentArticle,
      false,
    );
  });
  els.drawerBackdrop.addEventListener("click", (e) => {
    if (e.target === els.drawerBackdrop) closeDrawer();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
  });
}

async function init() {
  try {
    const res = await fetch("./data/index.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const manifest = await res.json();
    state.manifest = manifest;

    const firstWithStories =
      (manifest.days || []).find((d) => d.storyCount > 0) || manifest.days?.[0];
    if (!firstWithStories) {
      throw new Error("归档清单为空");
    }

    state.activeDate = firstWithStories.date;
    renderActiveSources();
    syncControlButtons();

    const dayDoc = await loadDay(state.activeDate);
    renderMasthead(dayDoc);
    renderContent(dayDoc);
  } catch (err) {
    showLoadError(err);
  }
}

bindEvents();
init();
