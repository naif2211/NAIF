// AzoraFly (ازورا مانجا) - Harbor Plugin v1.0.2

const BASE = "https://azorafly.com";
const API = "https://api.azorafly.com";
const STORAGE = "https://storage.azorafly.com";
const PER_PAGE = 24;

const API_HEADERS = {
  Referer: BASE + "/",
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

function unescapeJsonStr(str) {
  if (!str) return "";
  try {
    return JSON.parse('"' + str.replace(/"/g, '\\"') + '"');
  } catch (e) {
    return String(str)
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "")
      .replace(/\\t/g, " ")
      .replace(/\\"/g, '"')
      .replace(/\\\//g, "/");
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
  if (u.startsWith("/public/")) return STORAGE + u;
  if (u.startsWith("public/")) return STORAGE + "/" + u;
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

async function httpJsonSafe(url) {
  try {
    const text = await httpText(url, API_HEADERS, 2);
    if (!text) return null;
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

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

function extractMeta(html, key) {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const r1 = new RegExp('<meta[^>]+(?:property|name)=["\']' + esc + '["\'][^>]+content=["\']([^"\']*)["\']', "i");
  const r2 = new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]+(?:property|name)=["\']' + esc + '["\']', "i");
  const m = r1.exec(html) || r2.exec(html);
  return m ? decodeEntities(m[1]).trim() : "";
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

// استخراج الأعمال من البيانات المدمجة في HTML (إن وُجدت داخل السكربتات)
function extractEmbeddedSummaries(html) {
  const norm = html.replace(/\\"/g, '"');
  const out = [];
  const seen = {};

  const patterns = [
    /"slug"\s*:\s*"([^"\\]+)"[\s\S]{0,400}?"postTitle"\s*:\s*"([^"\\]+)"[\s\S]{0,400}?"featuredImage"\s*:\s*"([^"\\]*)"/g,
    /"postTitle"\s*:\s*"([^"\\]+)"[\s\S]{0,400}?"slug"\s*:\s*"([^"\\]+)"[\s\S]{0,400}?"featuredImage"\s*:\s*"([^"\\]*)"/g,
  ];

  for (let p = 0; p < patterns.length; p++) {
    let m;
    while ((m = patterns[p].exec(norm)) !== null) {
      const slug = p === 0 ? m[1] : m[2];
      const title = unescapeJsonStr(p === 0 ? m[2] : m[1]).trim();
      const cover = abs(unescapeJsonStr(m[3]));
      if (!slug || !title || seen[slug] || /^chapter-/i.test(slug)) continue;
      seen[slug] = true;
      out.push({ id: slug, title: title, cover: cover });
    }
  }
  return out;
}

// سحب قائمة الأعمال من الـ HTML مع دمج رابط الغلاف ورابط العنوان لنفس العمل
function scrapeSummariesFromHtml(html) {
  const doc = harbor.parseHtml(html);
  const root = doc.querySelector("main") || doc;
  const links = root.querySelectorAll('a[href*="/series/"]');

  const order = [];
  const bySlug = {};

  for (let i = 0; i < links.length; i++) {
    const a = links[i];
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
    if (item && item.title) {
      out.push(item);
    }
  }

  if (out.length > 0) return out;
  return extractEmbeddedSummaries(html);
}

async function queryApiSeries(params) {
  const qs = [];
  for (const key in params) {
    if (params[key] !== undefined && params[key] !== null && params[key] !== "") {
      qs.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key])));
    }
  }
  const queryStr = qs.join("&");

  const candidates = [
    API + "/api/query?" + queryStr,
    API + "/api/posts?" + queryStr,
  ];

  for (let i = 0; i < candidates.length; i++) {
    const data = await httpJsonSafe(candidates[i]);
    const items = mapPostsToSummaries(data);
    if (items.length > 0) return items;
  }
  return [];
}

function parseChapterNumber(ch) {
  if (ch && ch.number !== undefined && ch.number !== null && ch.number !== "") {
    return String(ch.number);
  }
  if (ch && ch.chapterNumber !== undefined && ch.chapterNumber !== null && ch.chapterNumber !== "") {
    return String(ch.chapterNumber);
  }
  const src = typeof ch === "string" ? ch : String((ch && (ch.slug || ch.title)) || "");
  const m = /(\d+(?:\.\d+)?)/.exec(src);
  return m ? m[1] : null;
}

async function fetchPostApi(slug) {
  const enc = encodeURIComponent(slug);
  const candidates = [
    API + "/api/post?postSlug=" + enc,
    API + "/api/post/" + enc,
    API + "/api/series/" + enc,
  ];

  for (let i = 0; i < candidates.length; i++) {
    const data = await httpJsonSafe(candidates[i]);
    const post = (data && (data.post || data.series || data.data)) || data;
    if (post && typeof post === "object" && (post.postTitle || post.title || post.slug || post.id)) {
      return post;
    }
  }
  return null;
}

function scrapeDetailFromHtml(html, slug) {
  const doc = harbor.parseHtml(html);
  const norm = html.replace(/\\"/g, '"');

  // العنوان
  let title = "";
  const h1 = doc.querySelector("h1");
  if (h1 && h1.text()) title = h1.text().replace(/\s+/g, " ").trim();
  if (!title) {
    const jt = /"postTitle"\s*:\s*"([^"]+)"/.exec(norm);
    if (jt) title = unescapeJsonStr(jt[1]).trim();
  }
  if (!title) {
    title = extractMeta(html, "og:title")
      .replace(/\s*[-–|]\s*(Azora\s*Manga|ازورا\s*مانجا).*$/i, "")
      .trim();
  }

  // الغلاف
  let cover;
  const jc = /"featuredImage"\s*:\s*"([^"]+)"/.exec(norm);
  if (jc) cover = abs(unescapeJsonStr(jc[1]));

  if (!cover) {
    const ogImg = extractMeta(html, "og:image");
    if (ogImg && !/09271f61-c767-4665-a908-51c83e5ff36d|c925c7f3-2310-4e90-9b62-7fae04fe1c36/i.test(ogImg)) {
      cover = abs(ogImg);
    }
  }
  if (!cover) {
    const main = doc.querySelector("main") || doc;
    const imgs = main.querySelectorAll("img");
    for (let i = 0; i < imgs.length; i++) {
      const src = firstImgSrc(imgs[i]);
      if (src && /storage\.azorafly\.com|\/upload\//i.test(src) && !/logo|avatar|nocover/i.test(src)) {
        cover = src;
        break;
      }
    }
  }

  // الوصف
  let description;
  const jd = /"postContent"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(norm);
  if (jd) description = cleanHtml(unescapeJsonStr(jd[1]));
  if (!description) {
    description =
      cleanHtml(extractMeta(html, "og:description")) ||
      cleanHtml(extractMeta(html, "description"));
  }

  // الحالة والمؤلف والاسم البديل
  const js = /"seriesStatus"\s*:\s*"([^"]+)"/.exec(norm);
  let status = js ? normalizeStatus(js[1]) : undefined;
  if (!status) {
    const mainText = (doc.querySelector("main") || doc).text() || "";
    if (/مستمر|Ongoing/i.test(mainText)) status = "Ongoing";
    else if (/مكتمل|Completed/i.test(mainText)) status = "Completed";
    else if (/متوقف|Hiatus/i.test(mainText)) status = "Hiatus";
  }

  const ja = /"author"\s*:\s*"([^"]+)"/.exec(norm);
  const author = ja ? unescapeJsonStr(ja[1]).trim() || undefined : undefined;

  const jalt = /"alternativeTitles"\s*:\s*"([^"]+)"/.exec(norm);
  const altTitle = jalt ? unescapeJsonStr(jalt[1]).trim() || undefined : undefined;

  // آخر فصل
  let lastChapter;
  const chLinks = (doc.querySelector("main") || doc).querySelectorAll('a[href*="/series/"]');
  for (let i = 0; i < chLinks.length; i++) {
    const href = chLinks[i].attr("href") || "";
    const m = /\/series\/([^/?#]+)\/([^/?#]+)\/?$/i.exec(href);
    if (m) {
      const num = parseChapterNumber(m[2] + " " + (chLinks[i].text() || ""));
      lastChapter = num ? "الفصل " + num : (chLinks[i].text() || "").trim() || undefined;
      break;
    }
  }

  return {
    id: slug,
    title: title || slug,
    altTitle: altTitle,
    cover: cover,
    description: description,
    status: status,
    author: author,
    lastChapter: lastChapter,
  };
}

function scrapeChaptersFromHtml(html, slug) {
  const doc = harbor.parseHtml(html);
  const root = doc.querySelector("main") || doc;
  const links = root.querySelectorAll('a[href*="/series/"]');

  const out = [];
  const seen = {};

  for (let i = 0; i < links.length; i++) {
    const a = links[i];
    const href = a.attr("href") || "";
    const m = /\/series\/([^/?#]+)\/([^/?#]+)\/?$/i.exec(href);
    if (!m) continue;

    let linkSeriesSlug = m[1];
    let chSlug = m[2];
    try {
      linkSeriesSlug = decodeURIComponent(linkSeriesSlug);
      chSlug = decodeURIComponent(chSlug);
    } catch (e) {}

    if (linkSeriesSlug.toLowerCase() !== slug.toLowerCase()) continue;
    if (seen[chSlug]) continue;
    seen[chSlug] = true;

    const text = (a.text() || "").replace(/\s+/g, " ").trim();
    const cls = a.attr("class") || "";
    const isLocked = /paid-chapter-row|locked/i.test(cls) || Boolean(a.querySelector(".lucide-lock"));
    const num = parseChapterNumber(chSlug) || parseChapterNumber(text);
    const timeEl = a.querySelector("time");
    const publishAt = timeEl ? timeEl.attr("datetime") || undefined : undefined;

    out.push({
      id: slug + "/" + chSlug,
      chapter: num,
      title: isLocked ? "🔒 مقفل بعملات" : undefined,
      volume: null,
      pages: 0,
      language: "ar",
      publishAt: publishAt,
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
    /nocover|favicon|logo|avatar|banner|discord|icon|c925c7f3-2310-4e90-9b62-7fae04fe1c36|09271f61-c767-4665-a908-51c83e5ff36d/i.test(u);

  const add = (raw) => {
    const full = abs(raw);
    if (!full || seen[full] || isIgnored(full)) return;
    seen[full] = true;
    urls.push(full);
  };

  // 1. البحث عن مصفوفة images في السكربتات المدمجة
  const norm = html.replace(/\\"/g, '"');
  const arrMatch = /"images"\s*:\s*\[([\s\S]*?)\]/.exec(norm);
  if (arrMatch) {
    const matches = arrMatch[1].match(/https?:\/\/[^"'\\\s<>]+/g) || [];
    for (let i = 0; i < matches.length; i++) add(matches[i]);
  }
  if (urls.length > 0) return urls;

  // 2. سحب الصور من وسوم <img> داخل الصفحة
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

    const apiItems = await queryApiSeries({
      page: page,
      perPage: PER_PAGE,
      orderBy: "updatedAt",
      orderDirection: "desc",
      genreIds: tagId || undefined,
    });
    if (apiItems.length > 0) return apiItems;

    const url = tagId
      ? BASE + "/explore/" + encodeURIComponent(tagId) + "?page=" + page
      : BASE + (page > 1 ? "/latest-updates?page=" + page : "/");
    const html = await httpText(url, HTML_HEADERS, 2);
    return scrapeSummariesFromHtml(html);
  },

  async search(query, offset, tagId) {
    const q = String(query || "").trim();
    if (!q) return this.popular(offset, tagId);

    const page = Math.floor((offset || 0) / PER_PAGE) + 1;

    // 1. محاولة البحث عبر الـ API بعدة صيغ شائعة في VComics
    const apiTries = [
      { page: page, perPage: PER_PAGE, searchTerm: q, orderBy: "updatedAt", orderDirection: "desc", genreIds: tagId || undefined },
      { page: page, perPage: PER_PAGE, searchTerm: q, genreIds: tagId || undefined },
      { page: page, perPage: PER_PAGE, search: q, genreIds: tagId || undefined },
    ];
    for (let i = 0; i < apiTries.length; i++) {
      const items = await queryApiSeries(apiTries[i]);
      if (items.length > 0) return items;
    }

    // 2. خطة بديلة: سحب نتائج البحث من صفحة /series?searchTerm=...
    const html = await httpText(
      BASE + "/series?searchTerm=" + encodeURIComponent(q) + "&page=" + page,
      HTML_HEADERS,
      2
    );
    return scrapeSummariesFromHtml(html);
  },

  async detail(id) {
    const slug = cleanSlugInput(id);

    // 1. محاولة الجلب من الـ API
    const post = await fetchPostApi(slug);
    if (post && (post.postTitle || post.title)) {
      const chList = Array.isArray(post.chapters) ? post.chapters : [];
      const lastChNum = chList.length > 0 ? parseChapterNumber(chList[0]) : null;
      return {
        id: post.slug || slug,
        title: String(post.postTitle || post.title || slug).trim(),
        altTitle: post.alternativeTitles ? String(post.alternativeTitles).trim() : undefined,
        cover: abs(post.featuredImage || post.cover || post.image),
        description: cleanHtml(post.postContent || post.description || post.summary),
        status: normalizeStatus(post.seriesStatus || post.status),
        author: post.author ? String(post.author).trim() : undefined,
        lastChapter: lastChNum ? "الفصل " + lastChNum : undefined,
      };
    }

    // 2. خطة بديلة: قراءة صفحة العمل مباشرة (SSR HTML)
    const html = await httpText(BASE + "/series/" + encodeURIComponent(slug), HTML_HEADERS, 2);
    return scrapeDetailFromHtml(html, slug);
  },

  async chapters(id) {
    const slug = cleanSlugInput(id);
    const post = await fetchPostApi(slug);
    const seriesSlug = (post && post.slug) || slug;
    let rawChapters = (post && Array.isArray(post.chapters) && post.chapters) || [];
    let postId = post && post.id ? String(post.id) : "";

    let pageHtml = "";
    // إذا لم نحصل على postId من الـ API، نقرأ صفحة العمل لاستخراجه أو سحب الفصول مباشرة
    if (!postId && rawChapters.length === 0) {
      pageHtml = await httpText(BASE + "/series/" + encodeURIComponent(slug), HTML_HEADERS, 2);
      const norm = pageHtml.replace(/\\"/g, '"');
      const pidMatch = /"postId"\s*:\s*(\d+)/.exec(norm) || /"id"\s*:\s*(\d+)\s*,\s*"slug"\s*:\s*"[^"]+"/.exec(norm);
      if (pidMatch) postId = pidMatch[1];
    }

    if (postId) {
      const chPayload = await httpJsonSafe(
        API + "/api/chapters?postId=" + encodeURIComponent(postId) + "&skip=0&take=2000&order=desc"
      );
      const fetched =
        (chPayload && chPayload.post && chPayload.post.chapters) ||
        (chPayload && chPayload.chapters) ||
        (chPayload && chPayload.data) ||
        (Array.isArray(chPayload) ? chPayload : []);
      if (fetched.length >= rawChapters.length) {
        rawChapters = fetched;
      }
    }

    if (rawChapters.length > 0) {
      return rawChapters
        .map((ch) => {
          const chSlug = String(ch.slug || ch.id || "").trim();
          if (!chSlug) return null;

          const num = parseChapterNumber(ch);
          const isLocked = Boolean(ch.isLocked || ch.isPaid || (ch.price && Number(ch.price) > 0));
          const rawTitle = ch.title ? String(ch.title).trim() : "";
          const title = isLocked
            ? rawTitle
              ? "🔒 " + rawTitle
              : "🔒 مقفل بعملات"
            : rawTitle || undefined;

          return {
            id: ch.id ? seriesSlug + "/" + chSlug + "::" + ch.id : seriesSlug + "/" + chSlug,
            chapter: num,
            title: title,
            volume: ch.volume ? String(ch.volume) : null,
            pages: Array.isArray(ch.images) ? ch.images.length : 0,
            language: "ar",
            publishAt: ch.createdAt || ch.updatedAt || ch.date || undefined,
          };
        })
        .filter(Boolean);
    }

    // خطة بديلة: سحب قائمة الفصول من HTML صفحة العمل
    if (!pageHtml) {
      pageHtml = await httpText(BASE + "/series/" + encodeURIComponent(slug), HTML_HEADERS, 2);
    }
    return scrapeChaptersFromHtml(pageHtml, slug);
  },

  async pageUrls(chapterId) {
    const parts = String(chapterId || "").split("::");
    const pathPart = parts[0].replace(/^\/+|\/+$/g, "");
    const numId = parts[1] || "";
    const segs = pathPart.split("/");
    const seriesSlug = segs[0] || "";
    const chapterSlug = segs[1] || pathPart;

    if (numId) {
      const data = await httpJsonSafe(API + "/api/chapter?chapterId=" + encodeURIComponent(numId));
      const urls = extractImagesFromPayload(data);
      if (urls.length > 0) return urls;
    }

    if (seriesSlug && chapterSlug) {
      const data = await httpJsonSafe(
        API +
          "/api/chapter?postSlug=" +
          encodeURIComponent(seriesSlug) +
          "&chapterSlug=" +
          encodeURIComponent(chapterSlug)
      );
      const urls = extractImagesFromPayload(data);
      if (urls.length > 0) return urls;
    }

    const html = await httpText(BASE + "/series/" + pathPart, HTML_HEADERS, 2);
    return extractImagesFromChapterHtml(html);
  },

  async tags() {
    const data = await httpJsonSafe(API + "/api/genres");
    const list = (data && (data.genres || data.data)) || (Array.isArray(data) ? data : []);
    if (list.length > 0) {
      return list
        .map((g) => ({
          id: String(g.id || g.slug || g.name || ""),
          name: String(g.name || g.slug || "").trim(),
          group: "التصنيف",
        }))
        .filter((t) => t.id && t.name);
    }
    return [];
  },
};
