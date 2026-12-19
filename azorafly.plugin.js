// AzoraFly (ازورا مانجا) - Harbor Plugin v1.0.3

const BASE = "https://azorafly.com";
const API = "https://api.azorafly.com";
const STORAGE = "https://storage.azorafly.com";
const PER_PAGE = 18;

const API_HEADERS = {
  Referer: BASE + "/",
  Origin: BASE,
  Accept: "application/json, text/plain, */*",
};

const HTML_HEADERS = {
  Referer: BASE + "/",
  Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
};

function delay(ms) {
  if (typeof setTimeout !== "function") return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeEntities(str) {
  if (!str) return "";
  return String(str)
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function decodeJsString(inner) {
  try {
    const safe = inner.replace(/\\(x[0-9a-fA-F]{2}|.)/g, (m, g) =>
      g[0] === "x" ? "\\u00" + g.slice(1) : m
    );
    return JSON.parse('"' + safe + '"');
  } catch (e) {
    return inner
      .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function cleanHtml(str) {
  if (!str) return undefined;
  const cleaned = decodeEntities(
    String(str)
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned || undefined;
}

// تحويل الروابط النسبية وفك وسيط i0-i3.wp.com إلى storage.azorafly.com المباشر
function abs(url) {
  if (!url) return undefined;
  let u = decodeEntities(String(url)).trim();
  if (!u || u.startsWith("data:")) return undefined;

  const photon = /^https?:\/\/i[0-3]\.wp\.com\/([^?#]+)/i.exec(u);
  if (photon) u = "https://" + photon[1];

  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/public/") || u.startsWith("/upload/")) return STORAGE + u;
  if (u.startsWith("public/") || u.startsWith("upload/")) return STORAGE + "/" + u;
  if (u.startsWith("/")) return BASE + u;
  return BASE + "/" + u;
}

function firstImgSrc(img) {
  if (!img) return undefined;
  const direct =
    img.attr("data-src") ||
    img.attr("data-lazy-src") ||
    img.attr("src") ||
    "";
  if (direct && !direct.startsWith("data:") && !/nocover/i.test(direct)) {
    return abs(direct);
  }
  const srcset = img.attr("srcset") || img.attr("data-srcset") || "";
  if (srcset) {
    const first = srcset.split(",")[0].trim().split(/\s+/)[0];
    if (first) return abs(first);
  }
  return abs(direct);
}

async function httpText(url, headers, retries) {
  const maxAttempts = retries || 2;
  let lastErr;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await harbor.http(url, {
        responseType: "text",
        headers: headers || HTML_HEADERS,
      });

      if (res && res.ok) return res.body || "";

      const status = res ? res.status : 0;
      lastErr = new Error("HTTP " + status + " for " + url);

      if ((status === 429 || status === 502 || status === 503 || status === 504) && attempt < maxAttempts) {
        await delay(500 * attempt);
        continue;
      }
      throw lastErr;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await delay(500 * attempt);
        continue;
      }
    }
  }
  throw lastErr || new Error("Request failed: " + url);
}

async function httpJsonSafe(url, retries) {
  try {
    const text = await httpText(url, API_HEADERS, retries || 1);
    if (!text) return null;
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

// --- أدوات تحليل بيانات TanStack Router (Seroval) المدمجة داخل HTML ---

function getTsrChunk(html) {
  const idx = html.indexOf("$_TSR.router=");
  return idx !== -1 ? html.slice(idx) : html;
}

function sliceBalanced(str, startIdx, openCh, closeCh) {
  let depth = 0;
  let inStr = false;
  let quote = "";
  let esc = false;

  for (let i = startIdx; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === "\\") {
        esc = true;
        continue;
      }
      if (ch === quote) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = true;
      quote = ch;
      continue;
    }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return str.slice(startIdx, i + 1);
    }
  }
  return "";
}

// تحليل الحقول المباشرة داخل كائن Seroval مثل {id:697,slug:"...",isLocked:!1}
function parseShallowSerovalObject(objStr) {
  const out = {};
  if (!objStr || objStr[0] !== "{") return out;

  let i = 1;
  const len = objStr.length - 1;

  const skipWs = () => {
    while (i < len && (objStr[i] === " " || objStr[i] === "\n" || objStr[i] === "\r" || objStr[i] === "\t")) i++;
  };

  while (i < len) {
    skipWs();
    if (objStr[i] === ",") {
      i++;
      continue;
    }
    if (i >= len || objStr[i] === "}") break;

    // قراءة اسم المفتاح (مع أو بدون علامات تنصيص)
    let key = "";
    if (objStr[i] === '"' || objStr[i] === "'") {
      const q = objStr[i++];
      const start = i;
      while (i < len && objStr[i] !== q) {
        if (objStr[i] === "\\") i++;
        i++;
      }
      key = decodeJsString(objStr.slice(start, i));
      if (objStr[i] === q) i++;
    } else {
      const start = i;
      while (i < len && /[A-Za-z0-9_$]/.test(objStr[i])) i++;
      key = objStr.slice(start, i);
    }

    skipWs();
    if (objStr[i] !== ":") break;
    i++;
    skipWs();

    // تخطي البادئة $R[123]=
    if (objStr[i] === "$" && objStr[i + 1] === "R" && objStr[i + 2] === "[") {
      const eqIdx = objStr.indexOf("=", i);
      if (eqIdx !== -1 && eqIdx < i + 16) {
        i = eqIdx + 1;
        skipWs();
      }
    }

    if (!key) break;

    // قراءة القيمة
    const ch = objStr[i];
    if (ch === '"' || ch === "'") {
      const q = objStr[i++];
      const start = i;
      while (i < len && objStr[i] !== q) {
        if (objStr[i] === "\\") i++;
        i++;
      }
      out[key] = decodeJsString(objStr.slice(start, i));
      if (objStr[i] === q) i++;
    } else if (ch === "{") {
      const nested = sliceBalanced(objStr, i, "{", "}");
      i += nested ? nested.length : 1;
    } else if (ch === "[") {
      const nested = sliceBalanced(objStr, i, "[", "]");
      i += nested ? nested.length : 1;
    } else {
      const start = i;
      while (i < len && objStr[i] !== "," && objStr[i] !== "}") i++;
      const raw = objStr.slice(start, i).trim();
      if (raw === "!0" || raw === "true") out[key] = true;
      else if (raw === "!1" || raw === "false") out[key] = false;
      else if (raw === "null" || raw === "void 0" || raw === "undefined") out[key] = null;
      else if (/^-?\d+(?:\.\d+)?$/.test(raw)) out[key] = Number(raw);
      else out[key] = raw;
    }
  }
  return out;
}

function findSerovalObject(tsr, keyName, mustContain) {
  const re = new RegExp("(?:^|[{,])\\s*\"?" + keyName + "\"?\\s*:\\s*(?:\\$R\\[\\d+\\]\\s*=\\s*)?\\{", "g");
  let m;
  while ((m = re.exec(tsr)) !== null) {
    const braceIdx = m.index + m[0].length - 1;
    const block = sliceBalanced(tsr, braceIdx, "{", "}");
    if (block && (!mustContain || block.indexOf(mustContain) !== -1)) {
      return block;
    }
  }
  return "";
}

function findSerovalArrays(tsr, keyName) {
  const re = new RegExp("(?:^|[{,])\\s*\"?" + keyName + "\"?\\s*:\\s*(?:\\$R\\[\\d+\\]\\s*=\\s*)?\\[", "g");
  const blocks = [];
  let m;
  while ((m = re.exec(tsr)) !== null) {
    const bracketIdx = m.index + m[0].length - 1;
    const block = sliceBalanced(tsr, bracketIdx, "[", "]");
    if (block) blocks.push(block);
  }
  return blocks;
}

function splitTopLevelObjects(arrStr) {
  const objs = [];
  if (!arrStr || arrStr[0] !== "[") return objs;
  let i = 1;
  const len = arrStr.length - 1;
  let inStr = false;
  let quote = "";
  let esc = false;

  while (i < len) {
    const ch = arrStr[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === quote) inStr = false;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = true;
      quote = ch;
      i++;
      continue;
    }
    if (ch === "{") {
      const block = sliceBalanced(arrStr, i, "{", "}");
      if (block) {
        objs.push(block);
        i += block.length;
        continue;
      }
    }
    i++;
  }
  return objs;
}

// --- دوال مساعدة لبيانات المانجا والفصول ---

function normalizeStatus(raw) {
  const s = String(raw || "").toLowerCase();
  if (s.includes("ongoing") || s.includes("مستمر")) return "Ongoing";
  if (s.includes("completed") || s.includes("مكتمل")) return "Completed";
  if (s.includes("hiatus") || s.includes("متوقف")) return "Hiatus";
  if (s.includes("drop") || s.includes("cancel") || s.includes("ملغي")) return "Cancelled";
  if (s.includes("coming") || s.includes("قريبا")) return "Upcoming";
  return raw ? String(raw).trim() : undefined;
}

function cleanSlugInput(id) {
  return String(id || "")
    .replace(/^https?:\/\/[^/]+\/series\//i, "")
    .replace(/^\/?series\//i, "")
    .replace(/^\/+|\/+$/g, "")
    .split("/")[0];
}

function parseChapterNumber(ch) {
  if (ch && typeof ch === "object") {
    if (ch.number !== undefined && ch.number !== null && ch.number !== "") {
      return String(ch.number);
    }
    if (ch.chapterNumber !== undefined && ch.chapterNumber !== null && ch.chapterNumber !== "") {
      return String(ch.chapterNumber);
    }
  }
  const src = typeof ch === "string" ? ch : String((ch && (ch.slug || ch.title)) || "");
  const m = /(\d+(?:\.\d+)?)/.exec(src);
  return m ? m[1] : null;
}

function mapPostsToSummaries(payload) {
  const list =
    (payload && payload.posts) ||
    (payload && payload.series) ||
    (payload && payload.data && (payload.data.posts || payload.data.series || payload.data.items)) ||
    (payload && payload.data) ||
    (payload && payload.items) ||
    (payload && payload.results) ||
    (Array.isArray(payload) ? payload : []);

  if (!Array.isArray(list)) return [];

  const out = [];
  const seen = {};

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== "object") continue;
    const slug = String(item.slug || item.postSlug || item.id || "").trim();
    const title = String(item.postTitle || item.title || item.name || "").trim();
    if (!slug || !title || seen[slug]) continue;
    seen[slug] = true;

    out.push({
      id: slug,
      title: title,
      cover: abs(item.featuredImage || item.cover || item.thumbnail || item.image),
    });
  }
  return out;
}

function extractSerovalSeriesList(html) {
  const tsr = getTsrChunk(html);
  const arrayKeys = ["posts", "series", "results", "items"];

  for (let k = 0; k < arrayKeys.length; k++) {
    const arrays = findSerovalArrays(tsr, arrayKeys[k]);
    for (let a = 0; a < arrays.length; a++) {
      const objs = splitTopLevelObjects(arrays[a]);
      if (objs.length === 0) continue;

      const parsed = objs.map(parseShallowSerovalObject);
      const items = mapPostsToSummaries(parsed);
      if (items.length > 0) return items;
    }
  }
  return [];
}

function scrapeSummariesFromHtml(html) {
  const serovalItems = extractSerovalSeriesList(html);
  if (serovalItems.length > 0) return serovalItems;

  const doc = harbor.parseHtml(html);
  const root = doc.querySelector("main") || doc;
  const links = root.querySelectorAll('a[href*="/series/"]');

  const order = [];
  const bySlug = {};

  for (let i = 0; i < links.length; i++) {
    const a = links[i];
    if (a.attr("data-recommendation-item") === "true") continue;

    const href = a.attr("href") || "";
    const m = /\/series\/([^/?#]+)\/?$/i.exec(href);
    if (!m) continue;

    let slug = m[1];
    try {
      slug = decodeURIComponent(slug);
    } catch (e) {}

    if (!bySlug[slug]) {
      bySlug[slug] = { id: slug, title: "", cover: undefined };
      order.push(slug);
    }

    const entry = bySlug[slug];
    const img = a.querySelector("img");

    if (img && !entry.cover) {
      const src = firstImgSrc(img);
      if (src) entry.cover = src;
    }

    if (!entry.title) {
      const candidate = (
        a.attr("title") ||
        (img && img.attr("alt")) ||
        a.text() ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim();
      if (candidate && candidate !== "كوميك" && candidate !== "رواية") {
        entry.title = candidate;
      }
    }
  }

  const out = [];
  for (let i = 0; i < order.length; i++) {
    const item = bySlug[order[i]];
    if (item && item.title) out.push(item);
  }
  return out;
}

// كاش مؤقت لصفحة العمل لمشاركة نفس الطلب بين detail() و chapters()
let cachedSlug = "";
let cachedTime = 0;
let cachedPromise = null;

function fetchSeriesPage(slug) {
  const now = Date.now();
  if (cachedSlug === slug && cachedPromise && now - cachedTime < 15000) {
    return cachedPromise;
  }
  cachedSlug = slug;
  cachedTime = now;
  cachedPromise = httpText(BASE + "/series/" + encodeURIComponent(slug), HTML_HEADERS, 2).catch((err) => {
    if (cachedSlug === slug) cachedPromise = null;
    throw err;
  });
  return cachedPromise;
}

function mapRawChapters(rawChapters, seriesSlug) {
  const out = [];
  const seen = {};

  for (let i = 0; i < rawChapters.length; i++) {
    const ch = rawChapters[i];
    if (!ch || typeof ch !== "object") continue;

    const chSlug = String(ch.slug || ch.id || "").trim();
    if (!chSlug || seen[chSlug]) continue;
    seen[chSlug] = true;

    const num = parseChapterNumber(ch);
    const isLocked = Boolean(
      ch.isLocked ||
      ch.isLockedByCoins ||
      ch.isPermanentlyLocked ||
      ch.isPaid ||
      (ch.finalPrice && Number(ch.finalPrice) > 0) ||
      (ch.price && Number(ch.price) > 0)
    );
    const rawTitle = ch.title ? String(ch.title).trim() : "";
    const title = isLocked
      ? rawTitle
        ? "🔒 " + rawTitle
        : "🔒 مقفل بعملات"
      : rawTitle || undefined;

    out.push({
      id: ch.id ? seriesSlug + "/" + chSlug + "::" + ch.id : seriesSlug + "/" + chSlug,
      chapter: num,
      title: title,
      volume: ch.volume ? String(ch.volume) : null,
      pages: Array.isArray(ch.images) ? ch.images.length : 0,
      language: "ar",
      publishAt: ch.createdAt || ch.updatedAt || ch.date || undefined,
    });
  }
  return out;
}

function extractImagesFromPayload(payload) {
  if (!payload) return [];
  const ch = payload.chapter || payload.data || payload;
  const imgs = ch.images || ch.pages || (Array.isArray(ch) ? ch : []);
  if (!Array.isArray(imgs) || imgs.length === 0) return [];

  const sorted = imgs.slice().sort((a, b) => {
    const oa = a && typeof a === "object" && a.order !== undefined ? Number(a.order) : 0;
    const ob = b && typeof b === "object" && b.order !== undefined ? Number(b.order) : 0;
    return oa - ob;
  });

  const urls = [];
  const seen = {};
  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    const raw = typeof item === "string" ? item : item && (item.url || item.image || item.src);
    const full = abs(raw);
    if (full && !seen[full]) {
      seen[full] = true;
      urls.push(full);
    }
  }
  return urls;
}

function extractImagesFromChapterHtml(html) {
  const urls = [];
  const seen = {};
  const isIgnored = (u) =>
    /nocover|favicon|logo|avatar|banner|discord|icon|c925c7f3-2310-4e90-9b62-7fae04fe1c36|09271f61-c767-4665-a908-51c83e5ff36d|\/chapter\/featured\//i.test(u);

  const add = (raw) => {
    const full = abs(raw);
    if (!full || seen[full] || isIgnored(full)) return;
    seen[full] = true;
    urls.push(full);
  };

  // 1. استخراج الصور من مصفوفة images أو pages داخل Seroval ($_TSR.router)
  const tsr = getTsrChunk(html);
  const imgKeys = ["images", "pages", "chapterImages"];

  for (let k = 0; k < imgKeys.length; k++) {
    const arrays = findSerovalArrays(tsr, imgKeys[k]);
    for (let a = 0; a < arrays.length; a++) {
      const objs = splitTopLevelObjects(arrays[a]);
      if (objs.length > 0) {
        const parsed = objs.map(parseShallowSerovalObject);
        const extracted = extractImagesFromPayload(parsed);
        for (let j = 0; j < extracted.length; j++) add(extracted[j]);
        if (urls.length > 0) return urls;
      } else {
        // مصفوفة نصوص مباشرة ["https://...", ...]
        const matches = arrays[a].match(/"(https?:\/\/[^"\\]+)"/g) || [];
        for (let j = 0; j < matches.length; j++) {
          add(decodeJsString(matches[j].slice(1, -1)));
        }
        if (urls.length > 0) return urls;
      }
    }
  }

  // 2. بديل: سحب الصور من وسوم <img> داخل القارئ
  const doc = harbor.parseHtml(html);
  const imgs = (doc.querySelector("main") || doc).querySelectorAll("img");
  for (let i = 0; i < imgs.length; i++) {
    const src = firstImgSrc(imgs[i]);
    if (src && /storage\.azorafly\.com|\/upload\//i.test(src)) {
      add(src);
    }
  }
  return urls;
}

const plugin = {
  id: "azorafly",
  name: "AzoraFly",

  async popular(offset, tagId) {
    const page = Math.floor((offset || 0) / PER_PAGE) + 1;

    // 1. محاولة سريعة من الـ API
    const apiUrl =
      API +
      "/api/query?page=" +
      page +
      "&perPage=" +
      PER_PAGE +
      "&orderBy=updatedAt&orderDirection=desc" +
      (tagId ? "&genreIds=" + encodeURIComponent(tagId) : "");
    const apiData = await httpJsonSafe(apiUrl, 2);
    const apiItems = mapPostsToSummaries(apiData);
    if (apiItems.length > 0) return apiItems;

    // 2. بديل من صفحة قائمة المانجا (/series)
    const seriesUrl =
      BASE +
      "/series?page=" +
      page +
      (tagId ? "&genres=%2B" + encodeURIComponent(tagId) : "");
    const html = await httpText(seriesUrl, HTML_HEADERS, 2);
    return scrapeSummariesFromHtml(html);
  },

  async search(query, offset, tagId) {
    const q = String(query || "").trim();
    if (!q) return this.popular(offset, tagId);

    const page = Math.floor((offset || 0) / PER_PAGE) + 1;

    // 1. محاولة سريعة عبر الـ API
    const apiUrl =
      API +
      "/api/query?page=" +
      page +
      "&perPage=" +
      PER_PAGE +
      "&searchTerm=" +
      encodeURIComponent(q) +
      (tagId ? "&genreIds=" + encodeURIComponent(tagId) : "");
    const apiData = await httpJsonSafe(apiUrl, 1);
    const apiItems = mapPostsToSummaries(apiData);
    if (apiItems.length > 0) return apiItems;

    // 2. بديل مباشر من صفحة البحث في الموقع
    const searchUrl =
      BASE +
      "/series?searchTerm=" +
      encodeURIComponent(q) +
      "&page=" +
      page +
      (tagId ? "&genres=%2B" + encodeURIComponent(tagId) : "");
    const html = await httpText(searchUrl, HTML_HEADERS, 2);
    return scrapeSummariesFromHtml(html);
  },

  async detail(id) {
    const slug = cleanSlugInput(id);
    const html = await fetchSeriesPage(slug);
    const tsr = getTsrChunk(html);

    // 1. استخراج مباشر ودقيق من كائن post داخل Seroval
    const postBlock = findSerovalObject(tsr, "post", "postTitle:");
    if (postBlock) {
      const post = parseShallowSerovalObject(postBlock);
      const lastChBlock = findSerovalObject(tsr, "lastChapter", "number:");
      const lastChObj = lastChBlock ? parseShallowSerovalObject(lastChBlock) : null;
      const lastNum = lastChObj ? parseChapterNumber(lastChObj) : null;

      return {
        id: post.slug || slug,
        title: String(post.postTitle || post.title || slug).trim(),
        altTitle: post.alternativeTitles ? String(post.alternativeTitles).trim() : undefined,
        cover: abs(post.featuredImage || post.cover || post.image),
        description: cleanHtml(post.postContent || post.description || post.summary),
        status: normalizeStatus(post.seriesStatus || post.status),
        author: post.author ? String(post.author).trim() : undefined,
        lastChapter: lastNum !== null ? "الفصل " + lastNum : undefined,
      };
    }

    // 2. بديل عبر DOM في حال تغير شكل الصفحة
    const doc = harbor.parseHtml(html);
    const title = (
      doc.querySelector('h1 [itemprop="name"]')?.text() ||
      doc.querySelector("h1")?.text() ||
      slug
    )
      .replace(/\s+/g, " ")
      .trim();

    const coverEl = doc.querySelector('img[alt^="Cover of"]') || doc.querySelector("main img");
    const descEl = doc.querySelector('[itemprop="description"]');

    return {
      id: slug,
      title: title,
      cover: firstImgSrc(coverEl),
      description: cleanHtml(descEl ? descEl.text() : undefined),
    };
  },

  async chapters(id) {
    const slug = cleanSlugInput(id);
    const html = await fetchSeriesPage(slug);
    const tsr = getTsrChunk(html);

    const postBlock = findSerovalObject(tsr, "post", "postTitle:");
    const post = postBlock ? parseShallowSerovalObject(postBlock) : {};
    const seriesSlug = post.slug || slug;

    // 1. استخراج جميع الفصول مباشرة من initialChapters داخل Seroval
    let rawChapters = [];
    const chArrays = findSerovalArrays(tsr, "initialChapters");
    if (chArrays.length > 0) {
      rawChapters = splitTopLevelObjects(chArrays[0]).map(parseShallowSerovalObject);
    }

    // إذا كان العدد الكلي للفصول أكبر مما في initialChapters، نكمل من الـ API
    const totalMatch = /\btotalChapterCount\s*:\s*(\d+)/.exec(tsr);
    const totalCount = totalMatch ? Number(totalMatch[1]) : 0;

    if (post.id && (rawChapters.length === 0 || (totalCount > 0 && rawChapters.length < totalCount))) {
      const chPayload = await httpJsonSafe(
        API + "/api/chapters?postId=" + encodeURIComponent(post.id) + "&skip=0&take=2500&order=desc",
        1
      );
      const fetched =
        (chPayload && chPayload.post && chPayload.post.chapters) ||
        (chPayload && chPayload.chapters) ||
        (chPayload && chPayload.data) ||
        (Array.isArray(chPayload) ? chPayload : []);
      if (fetched.length > rawChapters.length) {
        rawChapters = fetched;
      }
    }

    if (rawChapters.length > 0) {
      return mapRawChapters(rawChapters, seriesSlug);
    }

    // 2. بديل أخير: سحب الفصول من روابط الصفحة (مع تجاهل زر "اقرأ الكوميك")
    const doc = harbor.parseHtml(html);
    const panel = doc.querySelector('[data-series-tab-panel="chapters"]') || doc.querySelector("main") || doc;
    const links = panel.querySelectorAll('a[href*="/series/"]');
    const out = [];
    const seen = {};

    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      const href = a.attr("href") || "";
      const m = /\/series\/([^/?#]+)\/([^/?#]+)\/?$/i.exec(href);
      if (!m) continue;

      const chSlug = decodeURIComponent(m[2]);
      if (seen[chSlug]) continue;
      seen[chSlug] = true;

      const timeEl = a.querySelector("time");
      out.push({
        id: seriesSlug + "/" + chSlug,
        chapter: parseChapterNumber(chSlug),
        title: undefined,
        volume: null,
        pages: 0,
        language: "ar",
        publishAt: timeEl ? timeEl.attr("datetime") || undefined : undefined,
      });
    }
    return out;
  },

  async pageUrls(chapterId) {
    const parts = String(chapterId || "").split("::");
    const pathPart = parts[0].replace(/^\/+|\/+$/g, "");
    const numId = parts[1] || "";
    const segs = pathPart.split("/");
    const seriesSlug = segs[0] || "";
    const chapterSlug = segs[1] || pathPart;

    // 1. قراءة صفحة الفصل مباشرة واستخراج الصور من Seroval أو القارئ
    try {
      const html = await httpText(BASE + "/series/" + pathPart, HTML_HEADERS, 2);
      const urls = extractImagesFromChapterHtml(html);
      if (urls.length > 0) return urls;
    } catch (e) {}

    // 2. بديل عبر الـ API إن كانت الصور تُجلب من طرف المتصفح فقط
    if (numId) {
      const data = await httpJsonSafe(API + "/api/chapter?chapterId=" + encodeURIComponent(numId), 1);
      const urls = extractImagesFromPayload(data);
      if (urls.length > 0) return urls;
    }

    if (seriesSlug && chapterSlug) {
      const data = await httpJsonSafe(
        API +
          "/api/chapter?postSlug=" +
          encodeURIComponent(seriesSlug) +
          "&chapterSlug=" +
          encodeURIComponent(chapterSlug),
        1
      );
      const urls = extractImagesFromPayload(data);
      if (urls.length > 0) return urls;
    }

    return [];
  },

  async tags() {
    const data = await httpJsonSafe(API + "/api/genres", 1);
    const list = (data && (data.genres || data.data)) || (Array.isArray(data) ? data : []);
    if (list.length > 0) {
      return list
        .map((g) => ({
          id: String(g.id || g.slug || ""),
          name: String(g.name || "").trim(),
          group: "التصنيف",
        }))
        .filter((t) => t.id && t.name);
    }

    try {
      const html = await httpText(BASE + "/series", HTML_HEADERS, 1);
      const tsr = getTsrChunk(html);
      const genreArrays = findSerovalArrays(tsr, "genres");
      for (let i = 0; i < genreArrays.length; i++) {
        const objs = splitTopLevelObjects(genreArrays[i]).map(parseShallowSerovalObject);
        const mapped = objs
          .map((g) => ({
            id: g.id !== undefined && g.id !== null ? String(g.id) : "",
            name: String(g.name || "").trim(),
            group: "التصنيف",
          }))
          .filter((t) => t.id && t.name);
        if (mapped.length > 3) return mapped;
      }
    } catch (e) {}

    return [];
  },
};
