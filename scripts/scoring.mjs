/**
 * Bilingual classification, cross-source entity clustering, and deterministic
 * Impact (60%) + Heat (40%) rule scoring for Global Brief.
 */

export const BEIJING_TZ = "Asia/Shanghai";

export function toBeijingDate(isoOrDate) {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BEIJING_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function getBeijingHour(date = new Date()) {
  const h = new Intl.DateTimeFormat("en-GB", {
    timeZone: BEIJING_TZ,
    hour: "2-digit",
    hour12: false,
  }).format(date);
  return Number.parseInt(h, 10) % 24;
}

export function shiftDateStr(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function getRecentBeijingDates(now = new Date(), count = 3) {
  const today = toBeijingDate(now);
  return Array.from({ length: count }, (_, i) => shiftDateStr(today, -i));
}

// --- Noise filter (non-finance / non-politics / clickbait / promos) ---
const NOISE_RE = [
  /\b(nfl|nba|mlb|nhl|fifa|premier league|champions league|world cup|tennis|golf|f1|formula 1|olympics|match report|quarterback|striker|touchdown|penalty shootout)\b/i,
  /\b(oscars|grammys|emmys|box office|netflix|spotify|disney\+|hollywood|celebrity|taylor swift|kardashian|album review|movie review|tv review|actor|actress|singer|rapper|wedding|divorce|red carpet)\b/i,
  /\b(crossword|wordle|sudoku|horoscope|astrology|recipe|cooking|travel guide|hotel review|restaurant review|fashion week|skincare|workout|weight loss|dating|gift guide|shopping deals)\b/i,
  /\b(podcast:|video:|listen:|watch:|sign up for|newsletter:|morning briefing:|evening briefing:|live updates?:?|photo essay|in pictures)\b/i,
  /\b(\d+\s+stocks?\s+to\s+buy|should you buy|best credit cards?|mortgage calculator|how to save for retirement|personal finance tips|lottery|powerball|mega millions)\b/i,
  /(英超|欧冠|西甲|世界杯|NBA|CBA|网球|高尔夫|奥运会|F1|国足|夺冠|决赛|转会|电影|电视剧|影评|票房|上映|主角|导演|演员|演唱会|明星|八卦|婚讯|离婚|美食|食谱|旅游攻略|穿搭|减肥|彩票|星座|播客：|视频：|组图：|图集：|每日简报)/i,
];

// Routine low-spillover bureaucratic/enforcement notices (still kept, but never lead front page)
const ROUTINE_OFFICIAL_RE = /\b(enforcement action|former employee|prohibition order|cease and desist|invites comment|fixed-dollar thresholds|technical amendment|other than decisions setting|in addition to decisions setting|appoints|confirms appointment)\b|执法行动|前雇员|征求意见|门槛/i;

// Soft filter: very short or opinion-column / podcast filler
export function isNoiseItem(item) {
  const title = (item.title || "").trim();
  const combined = `${title} ${item.summary || ""}`;
  if (title.length < 10) return true;
  if (/^[a-z\s]+:\s*$/i.test(title)) return true;
  // Filter vague abstract column titles like "Momentum vs volatility vs fundamentals"
  if (!/[\u4e00-\u9fff]/.test(title) && !/\d/.test(title)) {
    const contentWords = title
      .toLowerCase()
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w && !["vs", "v", "and", "or", "the", "of", "in", "on", "to", "for", "a", "an"].includes(w));
    if (contentWords.length <= 3) return true;
  }
  return NOISE_RE.some((re) => re.test(combined));
}

// --- Bilingual category keyword rules ---
const FINANCE_TERMS = [
  { re: /\b(fed|federal reserve|fomc|powell|ecb|lagarde|boj|bank of japan|boe|bank of england|pboc|central bank|bis|imf|world bank)\b/i, w: 4 },
  { re: /\b(interest rate|rate cut|rate hike|inflation|cpi|pce|gdp|ppi|nonfarm|payrolls|unemployment|recession|stagflation|deflation|monetary policy|fiscal|stimulus|yield|yields|treasury|bond|bonds|sovereign debt|deficit)\b/i, w: 3 },
  { re: /\b(stocks?|equit(?:y|ies)|s&p 500|nasdaq|dow jones|wall street|ftse|nikkei|hang seng|csi 300|ipo|m&a|merger|acquisition|earnings|revenue|profit|bankruptcy|default|bailout|hedge fund|private equity|etf|credit)\b/i, w: 2.5 },
  { re: /\b(dollar|yuan|renminbi|rmb|euro|yen|sterling|fx|forex|currency|devaluation|oil|crude|brent|wti|opec|gold|silver|copper|commodity|commodities|lng|natural gas|bitcoin|crypto)\b/i, w: 2.5 },
  { re: /\b(tariff|tariffs|trade war|trade deficit|export|import|supply chain|semiconductor|chip|nvidia|tsmc|apple|microsoft|tesla|amazon|google|meta|bank|banking|jpmorgan|goldman|hsbc|ubs|regulator|sec|cftc|antitrust)\b/i, w: 2 },
  { re: /(美联储|欧洲央行|日本央行|英国央行|央行|人民银行|货币政策|利率|降息|加息|通胀|通缩|CPI|PPI|GDP|就业|非农|衰退|滞胀|国债|美债|收益率|财政|赤字|债务|违约|刺激计划)/, w: 4 },
  { re: /(股市|股票|美股|港股|A股|股指|标普|纳指|道指|恒生|日经|IPO|上市|并购|收购|财报|营收|利润|破产|银行|投行|摩根|高盛|瑞银|汇丰|基金|做空|资本|金融|监管|证监会|反垄断)/, w: 3 },
  { re: /(美元|人民币|欧元|日元|英镑|汇率|贬值|升值|外汇|原油|油价|布伦特|OPEC|黄金|白银|铜|大宗商品|天然气|加密货币|比特币)/, w: 3 },
  { re: /(关税|贸易战|贸易|出口|进口|供应链|芯片|半导体|英伟达|台积电|苹果|特斯拉|微软|谷歌|经济|增长|消费|房地产|楼市)/, w: 2.2 },
];

const POLITICS_TERMS = [
  { re: /\b(president|prime minister|chancellor|parliament|congress|senate|house|white house|kremlin|downing street|elysee|politburo|cabinet|minister|diplomat|ambassador|foreign policy|state department)\b/i, w: 3.5 },
  { re: /\b(election|vote|ballot|referendum|coalition|impeachment|coup|protest|unrest|regime|constitution|supreme court|legislation|bill passed|veto|executive order|shutdown|government)\b/i, w: 3.5 },
  { re: /\b(war|ceasefire|truce|peace talks|invasion|airstrike|missile|nuclear|nato|un\b|united nations|security council|g7|g20|brics|summit|treaty|alliance|border|troops|military|defense|defence|pentagon|sanction|sanctions|embargo|espionage|cyberattack)\b/i, w: 4 },
  { re: /\b(trump|biden|xi jinping|putin|zelensky|macron|starmer|merz|modi|netanyahu|khamenei|kim jong|erdogan|von der leyen)\b/i, w: 3 },
  { re: /\b(ukraine|russia|gaza|israel|iran|hezbollah|hamas|taiwan|south china sea|north korea|syria|venezuela|sudan|myanmar|greenland|arctic)\b/i, w: 2.8 },
  { re: /(总统|总理|首相|议会|国会|参议院|众议院|白宫|克里姆林宫|唐宁街|内阁|外交|外交部|政局|政府|停摆|宪法|最高法院|法案|立法|否决|行政令)/, w: 3.5 },
  { re: /(大选|选举|投票|公投|弹劾|政变|抗议|示威|动荡|执政党|联盟|联合政府)/, w: 3.5 },
  { re: /(战争|冲突|停火|和谈|空袭|导弹|核武|核谈判|北约|联合国|安理会|G7|G20|金砖|峰会|条约|结盟|边境|军队|军事|国防|五角大楼|制裁|禁运|间谍|网络攻击)/, w: 4 },
  { re: /(特朗普|川普|拜登|习近平|普京|泽连斯基|马克龙|斯塔默|默茨|莫迪|内塔尼亚胡|金正恩|埃尔多安|冯德莱恩)/, w: 3 },
  { re: /(乌克兰|俄罗斯|俄乌|加沙|以色列|伊朗|中东|台海|台湾|南海|朝鲜|叙利亚|委内瑞拉|苏丹|缅甸|地缘|主权)/, w: 2.8 },
];

export function classifyCategory(item) {
  const titleText = item.title || "";
  const bodyText = item.summary || "";
  let financeScore = item.defaultCategory === "finance" ? 2.5 : 0;
  let politicsScore = item.defaultCategory === "politics" ? 2.5 : 0;

  for (const { re, w } of FINANCE_TERMS) {
    if (re.test(titleText)) financeScore += w * 1.4;
    else if (re.test(bodyText)) financeScore += w * 0.7;
  }
  for (const { re, w } of POLITICS_TERMS) {
    if (re.test(titleText)) politicsScore += w * 1.4;
    else if (re.test(bodyText)) politicsScore += w * 0.7;
  }

  // Must meet a meaningful relevance bar so fluff/general human interest is dropped
  const maxScore = Math.max(financeScore, politicsScore);
  if (maxScore < 4.5) return null;

  const category = financeScore >= politicsScore ? "finance" : "politics";
  return { category, financeScore, politicsScore };
}

// --- Canonical bilingual entity dictionary for cross-source & cross-language clustering ---
const ENTITIES = [
  { id: "FED", specific: true, re: /\b(fed|federal reserve|fomc|powell)\b|美联储|鲍威尔/i },
  { id: "ECB", specific: true, re: /\b(ecb|european central bank|lagarde)\b|欧洲央行|拉加德/i },
  { id: "BOJ", specific: true, re: /\b(boj|bank of japan|ueda)\b|日本央行|植田和男|(?:japan\b.*\brates?)/i },
  { id: "BOE", specific: true, re: /\b(boe|bank of england)\b|英国央行/i },
  { id: "PBOC", specific: true, re: /\b(pboc|people's bank of china)\b|中国央行|人民银行/i },
  { id: "BIS", specific: true, re: /\b(bis|bank for international settlements)\b|国际清算银行/i },
  { id: "IMF", specific: true, re: /\b(imf|monetary fund)\b|国际货币基金/i },
  { id: "RATES", specific: true, re: /\b(rate cuts?|rate hikes?|cuts? (?:interest |benchmark )?rates?|hikes? (?:interest |benchmark )?rates?|raises? (?:interest |benchmark )?rates?|lifts? (?:interest |benchmark )?rates?|holds? (?:interest |benchmark )?rates?|interest rates?|benchmark rate|rates? steady|monetary policy|basis points?|bps|quarter[- ]point)\b|降息|加息|利率|货币政策|基点/i },
  { id: "INFLATION", specific: true, re: /\b(inflation|cpi|pce|deflation|consumer prices?)\b|通胀|通缩|CPI|物价/i },
  { id: "TARIFF", specific: true, re: /\b(tariff|tariffs|trade war|duties)\b|关税|贸易战/i },
  { id: "SANCTIONS", specific: true, re: /\b(sanction|sanctions|embargo|blacklist)\b|制裁|禁运/i },
  { id: "OIL", specific: true, re: /\b(oil|crude|opec|brent|wti)\b|原油|油价|欧佩克|OPEC/i },
  { id: "GOLD", specific: true, re: /\b(gold price|gold hits|gold surges|bullion)\b|黄金|金价/i },
  { id: "BONDS", specific: true, re: /\b(treasury|yields?|bond market|gilt|bund|sovereign debt)\b|美债|国债|收益率|债券/i },
  { id: "GDP", specific: true, re: /\b(gdp|economic growth|recession)\b|GDP|经济增速|经济衰退|衰退/i },
  { id: "JOBS", specific: true, re: /\b(payroll|unemployment|jobs report|jobless)\b|非农|失业率|就业报告/i },
  { id: "CEASEFIRE", specific: true, re: /\b(ceasefire|truce|peace talks|peace deal)\b|停火|和谈|和平协议/i },
  { id: "ELECTION", specific: true, re: /\b(election|presidential vote|general election|runoff|ballot|referendum)\b|大选|选举|公投/i },
  { id: "SUMMIT", specific: true, re: /\b(g7|g20|brics|nato summit|eu summit|summit)\b|G7|G20|金砖|峰会/i },
  { id: "SHUTDOWN", specific: true, re: /\b(government shutdown|debt ceiling|spending bill)\b|政府停摆|债务上限|支出法案/i },
  { id: "NUCLEAR", specific: true, re: /\b(nuclear|uranium|iaea)\b|核武|核谈判|铀浓缩/i },
  { id: "SEMIS", specific: true, re: /\b(nvidia|tsmc|semiconductor|chipmaker|export control|asml)\b|英伟达|台积电|半导体|芯片|出口管制|阿斯麦/i },
  { id: "IPO_MA", specific: true, re: /\b(ipo|acquisition|takeover|merger|buyout)\b|IPO|上市|收购|并购/i },
  { id: "TRUMP", specific: false, re: /\btrump\b|特朗普|川普/i },
  { id: "PUTIN", specific: false, re: /\bputin\b|普京/i },
  { id: "XI", specific: false, re: /\bxi jinping\b|习近平/i },
  { id: "ZELENSKY", specific: false, re: /\bzelensky\b|泽连斯基/i },
  { id: "MACRON", specific: false, re: /\bmacron\b|马克龙/i },
  { id: "STARMER", specific: false, re: /\bstarmer\b|斯塔默/i },
  { id: "MODI", specific: false, re: /\bmodi\b|莫迪/i },
  { id: "NETANYAHU", specific: false, re: /\bnetanyahu\b|内塔尼亚胡/i },
  { id: "UKRAINE", specific: false, re: /\bukraine\b|乌克兰|俄乌/i },
  { id: "RUSSIA", specific: false, re: /\brussia|moscow|kremlin\b|俄罗斯|俄方|克里姆林宫/i },
  { id: "CHINA", specific: false, re: /\bchina|beijing|chinese\b|中国|中方|北京/i },
  { id: "US", specific: false, re: /\bu\.s\.|united states|washington|white house|us\b|美国|美方|华盛顿|白宫/i },
  { id: "EU", specific: false, re: /\beuropean union|brussels|eurozone|\beu\b|欧盟|欧元区|布鲁塞尔/i },
  { id: "JAPAN", specific: false, re: /\bjapan|tokyo|yen\b|日本|东京|日元/i },
  { id: "UK", specific: false, re: /\bbritain|uk\b|united kingdom|london|sterling|英国|伦敦|英镑/i },
  { id: "GERMANY", specific: false, re: /\bgermany|berlin|german\b|德国|柏林/i },
  { id: "FRANCE", specific: false, re: /\bfrance|paris|french\b|法国|巴黎/i },
  { id: "IRAN", specific: false, re: /\biran|tehran\b|伊朗|德黑兰/i },
  { id: "ISRAEL", specific: false, re: /\bisrael|gaza|hamas|hezbollah\b|以色列|加沙|哈马斯|真主党/i },
  { id: "TAIWAN", specific: false, re: /\btaiwan\b|台湾|台海/i },
  { id: "NKOREA", specific: false, re: /\bnorth korea|pyongyang\b|朝鲜|平壤/i },
  { id: "KOREA", specific: false, re: /\bsouth korea|seoul\b|韩国|首尔/i },
  { id: "INDIA", specific: false, re: /\bindia|new delhi\b|印度/i },
  { id: "VENEZUELA", specific: false, re: /\bvenezuela\b|委内瑞拉/i },
  { id: "SYRIA", specific: false, re: /\bsyria\b|叙利亚/i },
  { id: "NATO", specific: false, re: /\bnato\b|北约/i },
  { id: "UN", specific: false, re: /\bunited nations|security council|\bun\b|联合国|安理会/i },
];

const SPECIFIC_ENTITY_SET = new Set(ENTITIES.filter((e) => e.specific).map((e) => e.id));

const EN_STOP = new Set([
  "the", "and", "for", "that", "with", "from", "into", "over", "after", "amid", "near",
  "says", "said", "will", "would", "could", "have", "has", "been", "more", "than", "this",
  "what", "when", "where", "which", "about", "against", "under", "between", "new", "year",
  "years", "month", "week", "today", "says", "report", "reports", "news", "update", "live",
  "plan", "plans", "deal", "talks", "hits", "falls", "rises", "rise", "fall", "high", "low",
  "first", "last", "next", "may", "can", "not", "but", "are", "was", "were", "its", "his",
  "her", "their", "our", "you", "your", "how", "why", "who", "all", "out", "off", "one", "two",
]);

function extractSignature(item) {
  const title = item.title || "";
  const entities = new Set();
  for (const ent of ENTITIES) {
    if (ent.re.test(title)) entities.add(ent.id);
  }

  // English tokens
  const enTokens = new Set();
  const rawTokens = title.toLowerCase().replace(/[^a-z0-9\s%$]/g, " ").split(/\s+/);
  for (const tok of rawTokens) {
    if (tok.length >= 3 && !EN_STOP.has(tok) && !/^\d+$/.test(tok)) {
      enTokens.add(tok);
    }
  }

  // Chinese 2-char bigrams (skip punctuation/spaces)
  const zhBigrams = new Set();
  const zhOnly = title.replace(/[^\u4e00-\u9fff]/g, "");
  for (let i = 0; i < zhOnly.length - 1; i++) {
    zhBigrams.add(zhOnly.slice(i, i + 2));
  }

  // Key numeric cues (e.g. "25", "3.5%", "$20b")
  const numbers = new Set(
    (title.match(/\b\d+(?:\.\d+)?%|\$\d+(?:\.\d+)?[bmt]?|\b\d+(?:\.\d+)?\s*(?:bps|basis|亿|万亿)/gi) || [])
      .map((s) => s.toLowerCase().replace(/\s+/g, "")),
  );

  return { entities, enTokens, zhBigrams, numbers };
}

function setIntersectionSize(a, b) {
  if (!a.size || !b.size) return 0;
  let count = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) {
    if (large.has(x)) count++;
  }
  return count;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  const inter = setIntersectionSize(a, b);
  return inter / (a.size + b.size - inter);
}

export function areSameStory(itemA, sigA, itemB, sigB) {
  // Never merge articles > 36 hours apart
  const dt = Math.abs(Date.parse(itemA.publishedAt) - Date.parse(itemB.publishedAt));
  if (Number.isFinite(dt) && dt > 36 * 3600 * 1000) return false;

  // Exact normalized URL match
  if (itemA.url && itemB.url && itemA.url === itemB.url) return true;

  const sameLang = itemA.lang === itemB.lang;
  const sharedEntities = setIntersectionSize(sigA.entities, sigB.entities);
  let sharedSpecific = 0;
  for (const e of sigA.entities) {
    if (SPECIFIC_ENTITY_SET.has(e) && sigB.entities.has(e)) sharedSpecific++;
  }
  const sharedNums = setIntersectionSize(sigA.numbers, sigB.numbers);

  if (sameLang && itemA.lang === "en") {
    const tokenSim = jaccard(sigA.enTokens, sigB.enTokens);
    const sharedTok = setIntersectionSize(sigA.enTokens, sigB.enTokens);
    if (tokenSim >= 0.42 && sharedTok >= 2) return true;
    if (tokenSim >= 0.30 && sharedTok >= 3 && sharedEntities >= 1) return true;
    if (sharedSpecific >= 2 && sharedEntities >= 2 && sharedTok >= 1) return true;
    if (sharedSpecific >= 2 && dt <= 24 * 3600 * 1000 && itemA.category === itemB.category) return true;
    return false;
  }

  if (sameLang && itemA.lang === "zh") {
    const biSim = jaccard(sigA.zhBigrams, sigB.zhBigrams);
    const sharedBi = setIntersectionSize(sigA.zhBigrams, sigB.zhBigrams);
    if (biSim >= 0.36 && sharedBi >= 3) return true;
    if (sharedSpecific >= 2 && sharedEntities >= 3 && sharedBi >= 2) return true;
    return false;
  }

  // Cross-language matching (strict guard to avoid over-merging broad country stories!)
  if (itemA.category !== itemB.category) return false;
  if (dt > 24 * 3600 * 1000) return false;
  if (sharedSpecific >= 2 && (sharedEntities >= 2 || sharedNums >= 1)) return true;
  if (sharedSpecific >= 1 && sharedEntities >= 2 && sharedNums >= 1) return true;
  return false;
}

export function clusterItems(items) {
  // Sort by highest authority first so cluster representatives start strong
  const sorted = [...items].sort((a, b) => {
    if (b.authority !== a.authority) return b.authority - a.authority;
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  });

  const clusters = [];
  for (const item of sorted) {
    const sig = extractSignature(item);
    let matchedCluster = null;
    for (const cluster of clusters) {
      if (areSameStory(cluster.anchor, cluster.sig, item, sig)) {
        matchedCluster = cluster;
        break;
      }
    }
    if (matchedCluster) {
      matchedCluster.items.push(item);
      // Union signals slightly to improve recall without runaway chaining
      for (const e of sig.entities) matchedCluster.mergedEntities.add(e);
      if (Date.parse(item.publishedAt) > Date.parse(matchedCluster.latestAt)) {
        matchedCluster.latestAt = item.publishedAt;
      }
    } else {
      clusters.push({
        anchor: item,
        sig,
        mergedEntities: new Set(sig.entities),
        items: [item],
        latestAt: item.publishedAt,
      });
    }
  }
  return clusters;
}

// --- Deterministic Impact (60%) + Heat (40%) scoring ---
const HIGH_IMPACT_TIERS = [
  {
    pts: 24,
    label: "央行/系统性政策信号",
    re: /\b(fed|federal reserve|fomc|ecb|boj|boe|pboc|rate cut|rate hike|interest rate|monetary policy|emergency|bailout|sovereign default|financial crisis|debt ceiling|quantitative)\b|美联储|欧洲央行|日本央行|英国央行|央行|降息|加息|利率|货币政策|债务上限|金融危机|主权违约|救市/i,
  },
  {
    pts: 22,
    label: "重大地缘/战争与条约",
    re: /\b(war|invasion|ceasefire|airstrike|missile|nuclear|nato|sanction|sanctions|embargo|treaty|coup|martial law|declaration)\b|战争|入侵|停火|空袭|导弹|核武|核谈判|北约|制裁|禁运|条约|政变|戒严/i,
  },
  {
    pts: 20,
    label: "主权财政/关税与贸易",
    re: /\b(tariff|tariffs|trade war|export control|fiscal|stimulus|budget|government shutdown|tax overhaul|gdp|cpi|inflation|payrolls|recession|stagflation)\b|关税|贸易战|出口管制|财政|刺激计划|预算|政府停摆|GDP|CPI|通胀|非农|衰退|滞胀/i,
  },
  {
    pts: 15,
    label: "全球峰会/选举与政局",
    re: /\b(g7|g20|brics|un security council|summit|election|referendum|impeachment|supreme court|prime minister resign|parliament dissolves|legislation)\b|G7|G20|金砖|安理会|峰会|大选|选举|公投|弹劾|最高法院|辞职|解散议会|法案/i,
  },
  {
    pts: 12,
    label: "核心市场与重大并购",
    re: /\b(crash|selloff|surge|all-time high|record high|plunge|bankruptcy|default|ipo|acquisition|merger|antitrust|opec|brent|treasury yield|dollar|yuan|yen)\b|暴跌|大跌|飙升|历史新高|破产|违约|IPO|收购|并购|反垄断|OPEC|原油|美债收益率|美元|人民币|日元/i,
  },
];

const GLOBAL_ECONOMY_RE = [
  /\b(u\.s\.|united states|us\b|washington)\b|美国|美方|华盛顿/i,
  /\b(china|beijing|chinese)\b|中国|中方|北京/i,
  /\b(eu\b|european union|eurozone|ecb|germany|france)\b|欧盟|欧元区|欧洲|德国|法国/i,
  /\b(japan|boj|yen)\b|日本|日元/i,
  /\b(uk\b|britain|bank of england)\b|英国/i,
  /\b(russia|ukraine|israel|iran|india|opec|taiwan)\b|俄罗斯|乌克兰|以色列|伊朗|印度|台湾|中东/i,
];

const MAGNITUDE_RE = /(\$\s*\d+(?:\.\d+)?\s*(?:bn|billion|tn|trillion)|€\s*\d+|£\s*\d+|\d+(?:\.\d+)?\s*(?:%|bps|basis points|亿|万亿))/i;

function clamp(num, min, max) {
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function scoreCluster(cluster, referenceNowMs) {
  const items = cluster.items;
  const distinctSources = new Map();
  let hasEn = false;
  let hasZh = false;
  let maxAuthority = 0;
  let hasOfficial = false;
  let topFeedCount = 0;
  let combinedText = "";

  for (const it of items) {
    const srcKey = it.source.toLowerCase();
    if (!distinctSources.has(srcKey)) {
      distinctSources.set(srcKey, it);
    } else if ((it.summary || "").length > (distinctSources.get(srcKey).summary || "").length) {
      distinctSources.set(srcKey, it);
    }
    if (it.lang === "en") hasEn = true;
    if (it.lang === "zh") hasZh = true;
    if (it.authority > maxAuthority) maxAuthority = it.authority;
    if (it.isOfficial) hasOfficial = true;
    if (it.isTopFeed) topFeedCount++;
    combinedText += ` ${it.title} ${it.summary || ""}`;
  }

  // --- Impact Score (0-100, weight 60%) ---
  const impactReasons = [];
  const isRoutineOfficial = ROUTINE_OFFICIAL_RE.test(combinedText);
  const authPts = clamp(((maxAuthority - 50) / 50) * 38, 18, 38);
  let impact = authPts;
  if (hasOfficial && !isRoutineOfficial) {
    impact += 12;
    impactReasons.push("央行或官方一手公告");
  } else if (hasOfficial && isRoutineOfficial) {
    impact -= 10;
    impactReasons.push("常规行政/监管公告");
  } else if (maxAuthority >= 92) {
    impactReasons.push("一线权威信源首发");
  } else {
    impactReasons.push("主流财经/时政媒体");
  }

  // Add top 2 matching impact domain tiers (diminishing returns for second)
  const matchedTiers = HIGH_IMPACT_TIERS.filter((t) => t.re.test(combinedText))
    .sort((a, b) => b.pts - a.pts);
  if (matchedTiers.length > 0) {
    const firstPts = isRoutineOfficial ? Math.round(matchedTiers[0].pts * 0.45) : matchedTiers[0].pts;
    impact += firstPts;
    impactReasons.push(matchedTiers[0].label);
  }
  if (matchedTiers.length > 1 && !isRoutineOfficial) {
    impact += Math.round(matchedTiers[1].pts * 0.55);
    impactReasons.push(matchedTiers[1].label);
  }

  // Cross-economy spillover bonus
  const econHits = GLOBAL_ECONOMY_RE.filter((re) => re.test(combinedText)).length;
  if (econHits >= 2) {
    impact += Math.min(14, econHits * 4 + 2);
    impactReasons.push(`牵涉 ${econHits} 个主要经济体/热点地区`);
  }

  // Quantitative magnitude bonus
  if (MAGNITUDE_RE.test(combinedText)) {
    impact += 7;
    impactReasons.push("含明确量化金额或幅度");
  }

  // Cross-source corroboration reinforces impact credibility
  const srcCount = distinctSources.size;
  if (srcCount >= 3) {
    impact += 9;
  } else if (srcCount === 2) {
    impact += 5;
  }

  const impactScore = clamp(impact, 36, 98);

  // --- Heat Score (0-100, weight 40%) ---
  const heatReasons = [];
  let sourceHeat = 28;
  if (srcCount === 2) sourceHeat = 48;
  else if (srcCount === 3) sourceHeat = 60;
  else if (srcCount === 4) sourceHeat = 68;
  else if (srcCount >= 5) sourceHeat = 74;

  if (srcCount >= 2) {
    heatReasons.push(`${srcCount} 家独立信源印证`);
  } else {
    heatReasons.push("单一首发信源追踪");
  }

  let heat = sourceHeat;
  if (hasEn && hasZh) {
    heat += 10;
    heatReasons.push("中英文信源共振");
  }

  // Recency decay relative to the latest reference time in that day
  const latestMs = Date.parse(cluster.latestAt);
  const ageHours = Number.isFinite(latestMs)
    ? Math.max(0, (referenceNowMs - latestMs) / 3600000)
    : 18;
  let recencyPts = 10;
  if (ageHours <= 3) {
    recencyPts = 22;
    heatReasons.push("近 3 小时最新进展");
  } else if (ageHours <= 8) {
    recencyPts = 18;
    heatReasons.push("近 8 小时动态");
  } else if (ageHours <= 16) {
    recencyPts = 14;
  } else if (ageHours <= 24) {
    recencyPts = 11;
  }
  heat += recencyPts;

  // Front-page / top-feed prominence
  if (topFeedCount >= 2) {
    heat += 10;
    heatReasons.push("多频道头条推荐");
  } else if (topFeedCount === 1) {
    heat += 5;
    heatReasons.push("频道要闻推荐");
  }

  const heatScore = clamp(heat, 32, 98);
  const compositeScore = Math.round(impactScore * 0.6 + heatScore * 0.4);

  // Pick best Chinese representative (if authoritative ZH exists) and best EN original
  const zhCandidates = items.filter((i) => i.lang === "zh").sort((a, b) => b.authority - a.authority);
  const enCandidates = items.filter((i) => i.lang === "en").sort((a, b) => b.authority - a.authority);
  const primaryZh = zhCandidates[0] || null;
  const primaryEn = enCandidates[0] || null;
  const anchor = cluster.anchor;

  // Category vote across cluster
  let fVotes = 0;
  let pVotes = 0;
  for (const it of items) {
    if (it.category === "finance") fVotes += it.authority;
    else pVotes += it.authority;
  }
  const category = fVotes >= pVotes ? "finance" : "politics";

  // Build ordered corroborating sources list (unique publisher, highest authority first)
  const sourcesList = [...distinctSources.values()]
    .sort((a, b) => b.authority - a.authority)
    .map((s) => ({
      name: s.source,
      lang: s.lang,
      url: s.url,
      publishedAt: s.publishedAt,
      isOfficial: Boolean(s.isOfficial),
    }));

  // Pick best summary (prefer richer non-empty text)
  const bestZhSummary = zhCandidates.find((c) => c.summary && c.summary.length >= 24)?.summary || "";
  const bestEnSummary = enCandidates.find((c) => c.summary && c.summary.length >= 24)?.summary || "";

  // Stable ID from anchor URL hash
  const idSeed = `${anchor.source}|${anchor.url}|${cluster.latestAt.slice(0, 10)}`;
  let hash = 5381;
  for (let i = 0; i < idSeed.length; i++) {
    hash = ((hash << 5) + hash) ^ idSeed.charCodeAt(i);
  }
  const id = `gb-${(hash >>> 0).toString(36)}`;

  const primaryLang = primaryZh && (!primaryEn || primaryZh.authority >= primaryEn.authority - 9) ? "zh" : "en";
  const chosenPrimary = primaryLang === "zh" ? primaryZh : primaryEn || anchor;

  const zhTitleRaw = primaryZh ? primaryZh.title : "";
  const enTitleRaw = primaryEn
    ? primaryEn.title
    : zhTitleRaw && !/[\u4e00-\u9fff]/.test(zhTitleRaw)
      ? zhTitleRaw
      : "";

  return {
    id,
    category,
    titleZh: zhTitleRaw,
    originalTitle: enTitleRaw,
    primaryLang,
    summaryZh: bestZhSummary,
    summaryOriginal: bestEnSummary,
    primarySource: chosenPrimary.source,
    primaryUrl: chosenPrimary.url,
    publishedAt: cluster.latestAt,
    day: toBeijingDate(cluster.latestAt),
    impactScore,
    heatScore,
    compositeScore,
    sourceCount: srcCount,
    crossLang: hasEn && hasZh,
    isOfficial: hasOfficial,
    impactReasons,
    heatReasons,
    sources: sourcesList,
  };
}

/**
 * Balanced Daily Top-20 selection (~50% finance / ~50% politics).
 * Backfills from the opposite side if one category has fewer than 10 stories.
 */
export function selectBalancedTop(scoredStories, totalTarget = 20, financeTarget = 10) {
  const byComp = (a, b) => {
    if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
    if (b.impactScore !== a.impactScore) return b.impactScore - a.impactScore;
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  };

  const finance = scoredStories.filter((s) => s.category === "finance").sort(byComp);
  const politics = scoredStories.filter((s) => s.category === "politics").sort(byComp);
  const politicsTarget = totalTarget - financeTarget;

  const pickedFinance = finance.slice(0, financeTarget);
  const pickedPolitics = politics.slice(0, politicsTarget);

  const selected = [...pickedFinance, ...pickedPolitics];
  const usedIds = new Set(selected.map((s) => s.id));

  if (selected.length < totalTarget) {
    const leftovers = [...finance.slice(financeTarget), ...politics.slice(politicsTarget)]
      .filter((s) => !usedIds.has(s.id))
      .sort(byComp);
    selected.push(...leftovers.slice(0, totalTarget - selected.length));
  }

  return selected.sort(byComp);
}
