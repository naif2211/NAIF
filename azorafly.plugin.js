// AzoraFly (ازورا مانجا) - Harbor Plugin

const BASE = "https://azorafly.com";
const API = "https://api.azorafly.com";
const STORAGE = "https://storage.azorafly.com";
const PER_PAGE = 24;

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

// تحويل الروابط النسبية وفك وسيط i0-i3.wp.com إلى رابط storage.azorafly.com المباشر
function abs(url) {
  if (!url) return undefined;
  let u = String(url).trim();
  if (!u) return undefined;

  const photon = /^https?:\/\/i[0-3]\.wp\.com\/([^?#]+)/i.exec(u);
  if (photon) u = "https://" + photon[1];

  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/public/")) return STORAGE + u;
  if (u.startsWith("public/")) return STORAGE + "/" + u;
  if (u.startsWith("/")) return BASE + u;
  return BASE + "/" + u;
}

// طلب HTTP عبر harbor.http مع إعادة محاولة تلقائية لأخطاء 502/503/504/429
async function httpText(url, headers, retries) {
  const maxAttempts = retries || 3;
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
        await delay(600 * attempt);
        continue;
      }
      throw lastErr;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await delay(600 * attempt);
        continue;
      }
    }
  }
  throw lastErr || new Error("Request failed: " + url);
}

async function httpJson(url) {
  const text = await httpText(url, API_HEADERS, 3);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

function cleanHtml(str) {
  if (!str) return undefined;
  const cleaned = String(str)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned || undefined;
}

function normalizeStatus(raw) {
  const s = String(raw || "").toLowerCase();
  if (s.includes("ongoing") || s.includes("مستمر")) return "Ongoing";
  if (s.includes("completed") || s.includes("مكتمل")) return "Completed";
  if (s.includes("hiatus") || s.includes("متوقف")) return "Hiatus";
  if (s.includes("drop") || s.includes("cancel") || s.includes("ملغي")) return "Cancelled";
  if (s.includes("coming") || s.includes("قريبا")) return "Upcoming";
  return raw ? String(raw) : undefined;
}

function mapPostsToSummaries(payload) {
  const list =
    (payload && payload.posts) ||
    (payload && payload.data && payload.data.posts) ||
    (payload && payload.data) ||
    (Array.isArray(payload) ? payload : []);

  const out = [];
  const seen = {};

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item) continue;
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

// خطة بديلة: سحب قائمة الأعمال من HTML إذا فشل الـ API
function scrapeSummariesFromHtml(html) {
  const doc = harbor.parseHtml(html);
  const links = doc.querySelectorAll('a[href*="/series/"]');
  const out = [];
  const seen = {};

  for (let i = 0; i < links.length; i++) {
    const a = links[i];
    const href = a.attr("href") || "";
    const m = /\/series\/([^/?#]+)\/?$/i.exec(href);
    if (!m) continue;

    const slug = decodeURIComponent(m[1]);
    if (seen[slug]) continue;

    const img = a.querySelector("img");
    const title = (a.attr("title") || (img && img.attr("alt")) || a.text() || "").trim();
    const cover = img ? abs(img.attr("data-src") || img.attr("src")) : undefined;

    if (!title || !cover) continue;
    seen[slug] = true;
    out.push({ id: slug, title: title, cover: cover });
  }
  return out;
}

async function querySeries(params) {
  const qs = [];
  for (const key in params) {
    if (params[key] !== undefined && params[key] !== null && params[key] !== "") {
      qs.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key])));
    }
  }
  const url = API + "/api/query?" + qs.join("&");

  try {
    const data = await httpJson(url);
    const items = mapPostsToSummaries(data);
    if (items.length > 0) return items;
  } catch (e) {
    // ننتقل للبديل عبر HTML
  }

  // بديل عبر صفحات الموقع (SSR)
  const fallbackUrl = params.searchTerm
    ? BASE + "/series?searchTerm=" + encodeURIComponent(params.searchTerm) + "&page=" + (params.page || 1)
    : BASE + (params.page && params.page > 1 ? "/series?page=" + params.page : "/");

  const html = await httpText(fallbackUrl, HTML_HEADERS, 2);
  return scrapeSummariesFromHtml(html);
}

async function fetchPost(slug) {
  const cleanSlug = String(slug)
    .replace(/^https?:\/\/[^/]+\/series\//i, "")
    .replace(/^\/+|\/+$/g, "");

  const data = await httpJson(API + "/api/post?postSlug=" + encodeURIComponent(cleanSlug));
  return (data && (data.post || data.data)) || data || null;
}

function parseChapterNumber(ch) {
  if (ch.number !== undefined && ch.number !== null && ch.number !== "") {
    return String(ch.number);
  }
  if (ch.chapterNumber !== undefined && ch.chapterNumber !== null && ch.chapterNumber !== "") {
    return String(ch.chapterNumber);
  }
  const src = String(ch.slug || ch.title || "");
  const m = /(\d+(?:\.\d+)?)/.exec(src);
  return m ? m[1] : null;
}

function extractImagesFromPayload(payload) {
  if (!payload) return [];
  const ch = payload.chapter || payload.data || payload;
  let imgs = ch.images || ch.pages || (Array.isArray(ch) ? ch : []);
  if (!Array.isArray(imgs) || imgs.length === 0) return [];

  // ترتيب الصور حسب order إن وجد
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
    /nocover|favicon|logo|avatar|banner|discord|icon/i.test(u);

  const add = (raw) => {
    const full = abs(raw);
    if (!full || seen[full] || isIgnored(full)) return;
    seen[full] = true;
    urls.push(full);
  };

  // 1. البحث عن مصفوفة images داخل سكربتات الصفحة
  const arrMatch = /"images"\s*:\s*\[([\s\S]*?)\]/.exec(html);
  if (arrMatch) {
    const matches = arrMatch[1].match(/https?:\/\/[^"'\\\s<>]+/g) || [];
    for (let i = 0; i < matches.length; i++) add(matches[i]);
  }
  if (urls.length > 0) return urls;

  // 2. سحب الصور من وسوم <img> في القارئ
  const doc = harbor.parseHtml(html);
  const imgs = doc.querySelectorAll("main img, article img, img");
  for (let i = 0; i < imgs.length; i++) {
    const raw = imgs[i].attr("data-src") || imgs[i].attr("src") || "";
    if (/storage\.azorafly\.com|\/upload\//i.test(raw)) {
      add(raw);
    }
  }
  return urls;
}

const plugin = {
  id: "azorafly",
  name: "Az
