// Harbor manga source for Olympus Staff / Team-X (Arabic).
// Uses the public HTML pages and public AJAX search endpoint.
const BASE = "https://olympustaff.com";
const PAGE_SIZE = 24;

function clean(value) {
  return value == null ? "" : String(value).replace(/\\s+/g, " ").trim();
}
function absolute(value) {
  if (!value) return undefined;
  const raw = String(value).trim();
  if (!raw || /^(data:|blob:|javascript:)/i.test(raw)) return undefined;
  try {
    const url = new URL(raw, BASE + "/");
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (url.hostname !== "olympustaff.com" && !url.hostname.endsWith(".olympustaff.com")) return undefined;
    return url.href;
  } catch (_) { return undefined; }
}
function attr(el, names) {
  for (const name of names) {
    const value = el && el.attr(name);
    if (value) return value;
  }
  return "";
}
async function request(urlOrPath, options) {
  const url = /^https?:\\/\\//i.test(String(urlOrPath)) ? String(urlOrPath) : new URL(String(urlOrPath), BASE).href;
  const opts = Object.assign({
    responseType: "text",
    timeoutMs: 30000,
    headers: { "User-Agent": "Mozilla/5.0", "Referer": BASE + "/" }
  }, options || {});
  const response = await harbor.http(url, opts);
  if (!response || response.ok === false) throw new Error("Olympus Staff HTTP error: " + (response ? response.status : "no response"));
  return response.body || "";
}
async function getDoc(path, options) {
  return harbor.parseHtml(await request(path, options));
}
function seriesId(href) {
  try {
    const parts = new URL(href, BASE).pathname.split("/").filter(Boolean);
    if (parts[0] === "index.php") parts.shift();
    return parts[0] === "series" && parts.length === 2 ? decodeURIComponent(parts[1]) : null;
  } catch (_) { return null; }
}
function chapterInfo(href) {
  try {
    const parts = new URL(href, BASE).pathname.split("/").filter(Boolean);
    if (parts[0] === "index.php") parts.shift();
    if (parts[0] !== "series" || parts.length < 3) return null;
    return { mangaId: decodeURIComponent(parts[1]), chapterId: decodeURIComponent(parts[2]), url: new URL(href, BASE).href };
  } catch (_) { return null; }
}
function imageValue(img) {
  return absolute(attr(img, ["data-src", "data-lazy-src", "data-original", "data-image", "data-url", "src"]));
}
function parseCards(doc) {
  const out = [], seen = new Set();
  for (const a of doc.querySelectorAll('a[href*="/series/"]')) {
    const id = seriesId(attr(a, ["href"]));
    if (!id || seen.has(id)) continue;
    const root = a.parentElement || a;
    const img = a.querySelector("img") || root.querySelector("img") ||
      root.parentElement?.querySelector("img");
    const title = clean(a.querySelector("h1,h2,h3,h4")?.text()) ||
      clean(attr(a, ["title", "aria-label"])) ||
      clean(attr(img, ["alt", "title"])) || clean(a.text());
    if (!title) continue;
    out.push({ id, title, cover: imageValue(img) });
    seen.add(id);
  }
  return out;
}
function parseChapters(doc, mangaId) {
  const out = [], seen = new Set();
  const selectors = [
    "#chaptersContainer .chapter-link[href]",
    "a.chapter-link[href]",
    'a[href*="/series/' + mangaId + '/"]'
  ];
  for (const selector of selectors) {
    for (const a of doc.querySelectorAll(selector)) {
      const info = chapterInfo(attr(a, ["href"]));
      if (!info || info.mangaId !== String(mangaId) || seen.has(info.url)) continue;
      const raw = clean(a.querySelector(".chapter-number,.chapter-title")?.text()) ||
        clean(a.text()) || clean(attr(a, ["title", "aria-label"]));
      const match = raw.match(/(?:الفصل|chapter|ch\\.?|episode)?\\s*#?\\s*(\\d+(?:\\.\\d+)?)/i);
      const number = match ? match[1] : info.chapterId;
      out.push({
        id: info.url,
        chapter: number,
        title: raw || ("الفصل " + number),
        volume: null,
        pages: 0,
        language: "ar"
      });
      seen.add(info.url);
    }
    if (out.length) break;
  }
  out.sort((a, b) => (parseFloat(b.chapter) || 0) - (parseFloat(a.chapter) || 0));
  return out;
}
function parseReaderImages(doc) {
  const out = [], seen = new Set();
  const selectors = [
    ".image_list img.manga-chapter-img",
    ".image_list img",
    ".reader img",
    ".reading-area img",
    ".chapter-content img",
    ".reading-content img",
    "img.manga-chapter-img"
  ];
  for (const selector of selectors) {
    for (const img of doc.querySelectorAll(selector)) {
      const url = imageValue(img);
      if (!url || seen.has(url) || /logo|avatar|icon|banner/i.test(url)) continue;
      out.push(url);
      seen.add(url);
    }
    if (out.length) return out;
  }
  return out;
}
function paginationPages(doc) {
  let max = 1;
  for (const a of doc.querySelectorAll('a[href*="page="]')) {
    try {
      const n = Number(new URL(attr(a, ["href"]), BASE).searchParams.get("page"));
      if (Number.isFinite(n) && n > max) max = n;
    } catch (_) {}
  }
  return Math.min(max, 30);
}
function detailId(value) {
  const raw = String(value || "");
  return seriesId(raw) || raw.replace(/^\\/+|\\/+$/g, "");
}

const plugin = {
  id: "olympustaff",
  name: "Olympus Staff",

  async popular(offset) {
    const page = Math.floor(Math.max(0, Number(offset) || 0) / PAGE_SIZE) + 1;
    const paths = page === 1
      ? ["/", "/index.php", "/manga/"]
      : ["/?page=" + page, "/index.php?page=" + page, "/manga/?page=" + page];
    for (const path of paths) {
      try {
        const found = parseCards(await getDoc(path));
        if (found.length) return found;
      } catch (_) {}
    }
    return [];
  },

  async search(query, offset) {
    const term = clean(query);
    if (!term) return this.popular(offset);
    const page = Math.floor(Math.max(0, Number(offset) || 0) / PAGE_SIZE) + 1;
    try {
      const doc = await getDoc("/ajax/search?keyword=" + encodeURIComponent(term) + "&page=" + page, {
        headers: {
          "User-Agent": "Mozilla/5.0",
          "Referer": BASE + "/",
          "X-Requested-With": "XMLHttpRequest"
        }
      });
      const results = parseCards(doc);
      if (results.length) return results;
    } catch (_) {}
    try {
      const doc = await getDoc("/?s=" + encodeURIComponent(term) + "&page=" + page);
      const results = parseCards(doc);
      if (results.length) return results;
    } catch (_) {}
    return [];
  },

  async detail(id) {
    const mangaId = detailId(id);
    if (!mangaId || mangaId.includes("/")) throw new Error("Invalid Olympus Staff manga ID");
    const doc = await getDoc("/index.php/series/" + encodeURIComponent(mangaId));
    const title = clean(doc.querySelector("h1")?.text()) ||
      clean(doc.querySelector('meta[property="og:title"]')?.attr("content")) || mangaId;
    const cover = absolute(doc.querySelector('meta[property="og:image"]')?.attr("content")) ||
      imageValue(doc.querySelector(".manga-image img, .summary_image img, img[alt*='Manga']"));
    const description = clean(doc.querySelector(".summary__content, .description, .manga-description, .post-content")?.text());
    return {
      id: mangaId,
      title,
      cover,
      description: description || undefined,
      lastChapter: parseChapters(doc, mangaId)[0]?.title
    };
  },

  async chapters(id) {
    const mangaId = detailId(id);
    const first = await getDoc("/series/" + encodeURIComponent(mangaId));
    let chapters = parseChapters(first, mangaId);
    const pages = paginationPages(first);
    if (pages > 1) {
      for (let page = 2; page <= pages; page++) {
        try {
          const extra = parseChapters(await getDoc("/index.php/series/" + encodeURIComponent(mangaId) + "?page=" + page), mangaId);
          const seen = new Set(chapters.map(ch => ch.id));
          for (const ch of extra) if (!seen.has(ch.id)) {
            chapters.push(ch);
            seen.add(ch.id);
          }
        } catch (_) {}
      }
    }
    chapters.sort((a, b) => (parseFloat(b.chapter) || 0) - (parseFloat(a.chapter) || 0));
    return chapters;
  },

  async pageUrls(chapterId) {
    const info = chapterInfo(chapterId);
    if (!info) throw new Error("Invalid Olympus Staff chapter URL");
    const doc = await getDoc(info.url);
    const images = parseReaderImages(doc);
    if (!images.length) throw new Error("لم يتم العثور على صور الفصل؛ قد يكون الفصل مدفوعاً أو أن الموقع غيّر قارئ الصور.");
    return images;
  }
};

return plugin;