// Harbor manga source for ESHADOW (shadowss.net)
// Extracts catalog, details, chapters, and signed reader pages via /api/img proxy.

const BASE = "https://shadowss.net";
const PAGE_SIZE = 24;

function clean(value) {
  return value == null ? "" : String(value).replace(/\s+/g, " ").trim();
}

function abs(url) {
  if (!url) return undefined;
  const value = String(url).trim();
  if (!value || /^(?:data|blob|javascript):/i.test(value)) return undefined;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("//")) return "https:" + value;
  if (value.startsWith("/")) return BASE + value;
  return BASE + "/" + value;
}

function norm(value) {
  return clean(value)
    .toLocaleLowerCase()
    .replace(/[إأآ]/g, "ا")
    .replace(/[ًٌٍَُِّْـ]/g, "")
    .replace(/[ى]/g, "ي")
    .replace(/ة/g, "ه");
}

async function request(pathOrUrl, options) {
  const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : BASE + pathOrUrl;
  const response = await harbor.http(url, Object.assign({
    responseType: "text",
    timeoutMs: 30000,
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      Referer: BASE + "/"
    }
  }, options || {}));
  if (!response || response.ok === false) {
    throw new Error("ESHADOW HTTP " + (response ? response.status : "error") + " for " + url);
  }
  return String(response.body || "");
}

function extractNextFlight(html) {
  const text = String(html || "");
  const marker = "self.__next_f.push([1,";
  const parts = [];
  let pos = 0;

  while ((pos = text.indexOf(marker, pos)) !== -1) {
    let i = pos + marker.length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] !== '"') {
      pos = i;
      continue;
    }
    let j = i + 1;
    let escaped = false;
    while (j < text.length) {
      const ch = text[j];
      if (escaped) {
        escaped = false;
        j++;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        j++;
        continue;
      }
      if (ch === '"') break;
      j++;
    }
    if (j >= text.length) break;
    try {
      parts.push(JSON.parse(text.slice(i, j + 1)));
    } catch (_) {}
    pos = j + 1;
  }
  return parts.join("");
}

function readBalancedObject(text, startIndex) {
  if (startIndex < 0 || text[startIndex] !== "{") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(startIndex, i + 1));
        } catch (_) {
          return null;
        }
      }
    }
  }
  return null;
}

function extractMangaObject(flight, slug) {
  const keys = ['"manga":{', '"initialManga":{', '"series":{'];
  for (const key of keys) {
    let idx = 0;
    while ((idx = flight.indexOf(key, idx)) !== -1) {
      const obj = readBalancedObject(flight, idx + key.length - 1);
      if (obj && obj.slug && (!slug || obj.slug === slug)) return obj;
      idx += key.length;
    }
  }

  if (slug) {
    const needle = '"slug":"' + slug + '"';
    let idx = 0;
    while ((idx = flight.indexOf(needle, idx)) !== -1) {
      const start = flight.lastIndexOf('{"id":', idx);
      if (start !== -1 && idx - start < 160) {
        const obj = readBalancedObject(flight, start);
        if (obj && obj.slug === slug) return obj;
      }
      idx += needle.length;
    }
  }
  return null;
}

function isNovelType(typeValue) {
  const t = clean(typeValue).toLowerCase();
  return t === "novel" || t === "رواية" || t === "light-novel" || t === "web-novel";
}

function extractCatalogFromFlight(flight) {
  const items = [];
  const seen = new Set();
  let idx = 0;

  while ((idx = flight.indexOf('{"id":"', idx)) !== -1) {
    const obj = readBalancedObject(flight, idx);
    idx += 7;
    if (!obj || !obj.slug || !obj.title) continue;
    if (obj.mangaId || isNovelType(obj.type)) continue;
    if (typeof obj.cover !== "string" && !obj.type) continue;

    const id = clean(obj.slug);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    items.push({
      id,
      title: clean(obj.title),
      cover: abs(obj.cover),
      altTitles: Array.isArray(obj.altTitles) ? obj.altTitles.map(clean).filter(Boolean) : []
    });
  }
  return items;
}

function slugFromMangaHref(href) {
  const path = (abs(href) || "").replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0];
  const match = path.match(/^\/manga\/([^/]+)\/?$/i);
  return match ? decodeURIComponent(match[1]) : null;
}

function extractCatalogFromDom(html) {
  const doc = harbor.parseHtml(html);
  const items = [];
  const seen = new Set();

  for (const link of doc.querySelectorAll("a[href*='/manga/']")) {
    const id = slugFromMangaHref(link.attr("href"));
    if (!id || seen.has(id)) continue;

    const cardText = clean(link.text());
    if (/رواية/.test(cardText) && !/مانجا|مانهوا|مانها/.test(cardText)) continue;

    const img = link.querySelector("img");
    const title = clean(
      link.querySelector("h2, h3, h4, p")?.text() ||
      link.attr("title") ||
      img?.attr("alt") ||
      cardText
    );
    if (!title) continue;

    let cover = img?.attr("src") || img?.attr("data-src");
    if (cover && cover.includes("/api/img?src=")) {
      try {
        const parsed = new URL(abs(cover));
        const inner = parsed.searchParams.get("src");
        if (inner) cover = inner;
      } catch (_) {}
    }

    seen.add(id);
    items.push({ id, title, cover: abs(cover), altTitles: [] });
  }
  return items;
}

function parseCatalog(html) {
  const flight = extractNextFlight(html);
  const fromFlight = extractCatalogFromFlight(flight);
  if (fromFlight.length) return fromFlight;
  return extractCatalogFromDom(html);
}

function stripAlt(items) {
  return items.map(({ id, title, cover }) => ({ id, title, cover }));
}

function unwrapMediaUrl(rawUrl) {
  const value = clean(rawUrl).replace(/&amp;/g, "&").replace(/\\u0026/gi, "&");
  if (!value) return "";
  if (value.includes("/api/img?")) {
    try {
      const parsed = new URL(abs(value));
      const inner = parsed.searchParams.get("src");
      if (inner) return abs(inner) || "";
    } catch (_) {}
  }
  return abs(value) || "";
}

function mediaBasePath(url) {
  try {
    return new URL(abs(url)).pathname;
  } catch (_) {
    return String(url || "").split("?")[0];
  }
}

function toImgProxyUrl(signedUrl) {
  const full = unwrapMediaUrl(signedUrl);
  if (!full) return "";
  try {
    const parsed = new URL(full);
    return BASE + "/api/img?src=" + encodeURIComponent(parsed.pathname + parsed.search) + "&w=1400&q=85";
  } catch (_) {
    return full;
  }
}

function collectSignedChapterUrls(html, flight) {
  const signedByPath = new Map();
  const ordered = [];
  const seen = new Set();

  const register = (raw) => {
    const full = unwrapMediaUrl(raw);
    if (!full || !full.includes("/api/media/chapters/")) return;
    if (!/[?&]s=[a-f0-9]+/i.test(full)) return;
    const base = mediaBasePath(full);
    if (!signedByPath.has(base)) signedByPath.set(base, full);
    if (!seen.has(full)) {
      seen.add(full);
      ordered.push(full);
    }
  };

  const sources = [flight, html];
  const directRe = /(?:https?:\/\/shadowss\.net)?\/api\/media\/chapters\/[^\s"'<>\\?]+\?[^\s"'<>\\]*?\bs=[a-f0-9]+[^\s"'<>\\]*/gi;
  const proxyRe = /(?:https?:\/\/shadowss\.net)?\/api\/img\?src=[^\s"'<>\\]+/gi;

  for (const src of sources) {
    if (!src) continue;
    directRe.lastIndex = 0;
    proxyRe.lastIndex = 0;
    let m;
    while ((m = directRe.exec(src)) !== null) register(m[0]);
    while ((m = proxyRe.exec(src)) !== null) register(m[0]);
  }

  return { signedByPath, ordered };
}

function formatChapterTitle(number, rawTitle) {
  const title = clean(rawTitle);
  const numStr = String(number);
  if (!title || new RegExp("^(?:chapter|الفصل|فصل)\\s*" + numStr.replace(".", "\\.") + "$", "i").test(title)) {
    return "الفصل " + numStr;
  }
  return "الفصل " + numStr + " — " + title;
}

function parseChapterId(chapterId) {
  const raw = String(chapterId || "").trim();
  const path = raw.replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
  const parts = path.split("/");
  if (parts[0] === "read" && parts.length >= 3) {
    return { mangaSlug: decodeURIComponent(parts[1]), chapterSlug: decodeURIComponent(parts[2]) };
  }
  if (parts.length >= 2) {
    return { mangaSlug: decodeURIComponent(parts[0]), chapterSlug: decodeURIComponent(parts[1]) };
  }
  return null;
}

const plugin = {
  id: "eshadow",
  name: "ESHADOW",
  version: "1.0.0",

  async popular(offset) {
    const start = Math.max(0, Number(offset) || 0);
    const page = Math.floor(start / PAGE_SIZE) + 1;
    const paths = page === 1
      ? ["/browse?sort=popular", "/browse", "/"]
      : ["/browse?sort=popular&page=" + page, "/browse?page=" + page];

    for (const path of paths) {
      try {
        const items = parseCatalog(await request(path));
        if (items.length) return stripAlt(items);
      } catch (_) {}
    }
    return [];
  },

  async search(query, offset) {
    const term = clean(query);
    if (!term) return this.popular(offset);

    const start = Math.max(0, Number(offset) || 0);
    const page = Math.floor(start / PAGE_SIZE) + 1;
    const qNorm = norm(term);

    const matchesQuery = (item) => {
      if (norm(item.title).includes(qNorm) || norm(item.id).includes(qNorm)) return true;
      return (item.altTitles || []).some((alt) => norm(alt).includes(qNorm));
    };

    const searchPaths = [
      "/browse?q=" + encodeURIComponent(term) + (page > 1 ? "&page=" + page : ""),
      "/browse?search=" + encodeURIComponent(term) + (page > 1 ? "&page=" + page : "")
    ];

    for (const path of searchPaths) {
      try {
        const items = parseCatalog(await request(path));
        if (!items.length) continue;
        const filtered = items.filter(matchesQuery);
        if (filtered.length) return stripAlt(filtered);
      } catch (_) {}
    }

    if (start > 0) return [];
    const merged = new Map();
    for (const path of ["/browse", "/"]) {
      try {
        for (const item of parseCatalog(await request(path))) {
          if (!merged.has(item.id)) merged.set(item.id, item);
        }
      } catch (_) {}
    }
    return stripAlt(Array.from(merged.values()).filter(matchesQuery));
  },

  async detail(id) {
    const slug = clean(id).replace(/^.*\/manga\//i, "").replace(/^\/+|\/+$/g, "");
    const html = await request("/manga/" + encodeURIComponent(slug));
    const flight = extractNextFlight(html);
    const manga = extractMangaObject(flight, slug);

    if (manga) {
      const chapters = Array.isArray(manga.chapters) ? manga.chapters : [];
      return {
        id: slug,
        title: clean(manga.title) || slug,
        altTitle: Array.isArray(manga.altTitles) && manga.altTitles.length
          ? manga.altTitles.map(clean).filter(Boolean).join("، ")
          : undefined,
        cover: abs(manga.cover),
        description: clean(manga.description) || undefined,
        author: clean(manga.author) || undefined,
        artist: clean(manga.artist) || undefined,
        status: clean(manga.status) || undefined,
        genres: Array.isArray(manga.genres) ? manga.genres.map(clean).filter(Boolean) : [],
        lastChapter: chapters.length ? formatChapterTitle(chapters[0].number, chapters[0].title) : undefined
      };
    }

    const doc = harbor.parseHtml(html);
    return {
      id: slug,
      title: clean(doc.querySelector("h1")?.text()) || slug,
      cover: abs(doc.querySelector("meta[property='og:image']")?.attr("content")),
      description: clean(doc.querySelector("meta[name='description']")?.attr("content")) || undefined
    };
  },

  async chapters(id) {
    const slug = clean(id).replace(/^.*\/manga\//i, "").replace(/^\/+|\/+$/g, "");
    const html = await request("/manga/" + encodeURIComponent(slug));
    const flight = extractNextFlight(html);
    const manga = extractMangaObject(flight, slug);
    const results = [];
    const seen = new Set();

    if (manga && Array.isArray(manga.chapters)) {
      for (const ch of manga.chapters) {
        if (!ch || !ch.slug || ch.number == null) continue;
        const chapterId = slug + "/" + ch.slug;
        if (seen.has(chapterId)) continue;
        seen.add(chapterId);

        const lang = clean(ch.language).toLowerCase() || "ar";
        results.push({
          id: chapterId,
          chapter: String(ch.number),
          title: formatChapterTitle(ch.number, ch.title),
          volume: null,
          pages: Number(ch.pageCount) || (Array.isArray(ch.pages) ? ch.pages.length : 0),
          language: lang,
          date: ch.publishedAt || undefined
        });
      }
    }

    if (!results.length) {
      const doc = harbor.parseHtml(html);
      for (const a of doc.querySelectorAll("a[href*='/read/" + slug + "/']")) {
        const parsed = parseChapterId(a.attr("href"));
        if (!parsed) continue;
        const chapterId = parsed.mangaSlug + "/" + parsed.chapterSlug;
        if (seen.has(chapterId)) continue;
        const numMatch = parsed.chapterSlug.match(/(\d+(?:\.\d+)?)/) || clean(a.text()).match(/(\d+(?:\.\d+)?)/);
        if (!numMatch) continue;
        seen.add(chapterId);
        results.push({
          id: chapterId,
          chapter: numMatch[1],
          title: clean(a.text()) || "الفصل " + numMatch[1],
          volume: null,
          pages: 0,
          language: /-en$/i.test(parsed.chapterSlug) ? "en" : "ar"
        });
      }
    }

    results.sort((a, b) => {
      const diff = (parseFloat(b.chapter) || 0) - (parseFloat(a.chapter) || 0);
      if (diff !== 0) return diff;
      if (a.language === b.language) return 0;
      return a.language === "ar" ? -1 : 1;
    });

    return results;
  },

  async pageUrls(chapterId) {
    const parsed = parseChapterId(chapterId);
    if (!parsed) throw new Error("Invalid ESHADOW chapter ID: " + chapterId);

    const chapterPath = "/read/" + encodeURIComponent(parsed.mangaSlug) + "/" + encodeURIComponent(parsed.chapterSlug);
    const html = await request(chapterPath);
    const flight = extractNextFlight(html);
    const { signedByPath, ordered } = collectSignedChapterUrls(html, flight);

    const manga = extractMangaObject(flight, parsed.mangaSlug);
    const chapter = manga && Array.isArray(manga.chapters)
      ? manga.chapters.find((c) => c && c.slug === parsed.chapterSlug)
      : null;

    if (chapter && Array.isArray(chapter.pages) && chapter.pages.length) {
      return chapter.pages
        .map((pagePath) => {
          const signed = signedByPath.get(mediaBasePath(pagePath));
          return signed ? toImgProxyUrl(signed) : abs(pagePath);
        })
        .filter(Boolean);
    }

    if (ordered.length) return ordered.map(toImgProxyUrl).filter(Boolean);

    const doc = harbor.parseHtml(html);
    const fallback = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll("[data-page-index] img")) {
      const url = toImgProxyUrl(img.attr("src") || img.attr("data-src"));
      if (url && !seen.has(url)) {
        seen.add(url);
        fallback.push(url);
      }
    }
    return fallback;
  }
};

return plugin;
