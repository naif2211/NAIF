// Harbor manga source for ESHADOW (shadowss.net)
// v1.0.4: Verified against live homepage & reader __next_f payloads; adds homepage
// chapter fallback, safe Arabic slug decoding, and /api/img cross-origin proxying.

const BASE = "https://shadowss.net";
const PAGE_SIZE = 24;

function clean(value) {
  return value == null ? "" : String(value).replace(/\s+/g, " ").trim();
}

function safeDecode(value) {
  try {
    return decodeURIComponent(String(value || ""));
  } catch (_) {
    return String(value || "");
  }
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

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function request(pathOrUrl, options) {
  const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : BASE + pathOrUrl;
  const response = await harbor.http(url, Object.assign({
    responseType: "text",
    timeoutMs: 30000,
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      Referer: BASE + "/"
    }
  }, options || {}));
  if (typeof response === "string") return response;
  if (!response || response.ok === false) {
    throw new Error("ESHADOW HTTP " + (response ? response.status : "error") + " for " + url);
  }
  return String(response.body || "");
}

function extractNextFlight(html) {
  const text = String(html || "");
  const marker = "__next_f.push(";
  const parts = [];
  let pos = 0;

  while ((pos = text.indexOf(marker, pos)) !== -1) {
    let i = pos + marker.length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] !== "[") {
      pos = i;
      continue;
    }
    i++;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] !== "1") {
      pos = i;
      continue;
    }
    i++;
    while (i < text.length && /[\s,]/.test(text[i])) i++;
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

function readBalanced(text, startIndex, openCh, closeCh) {
  if (startIndex < 0 || text[startIndex] !== openCh) return null;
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
    } else if (ch === openCh) {
      depth++;
    } else if (ch === closeCh) {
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

function readBalancedObject(text, startIndex) {
  return readBalanced(text, startIndex, "{", "}");
}

function readBalancedArray(text, startIndex) {
  return readBalanced(text, startIndex, "[", "]");
}

function findEnclosingObjectStart(text, pos, maxLookback) {
  const limit = Math.max(0, pos - (maxLookback || 4000));
  let depth = 0;
  let inString = false;

  for (let i = pos - 1; i >= limit; i--) {
    const ch = text[i];
    if (ch === '"') {
      let bs = 0;
      for (let k = i - 1; k >= limit && text[k] === "\\"; k--) bs++;
      if (bs % 2 === 0) inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "}") {
      depth++;
    } else if (ch === "{") {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

function resolveFlightRef(flight, ref) {
  if (typeof ref !== "string" || !/^\$[0-9a-f]+$/i.test(ref)) return null;
  const id = ref.slice(1);
  const re = new RegExp("(?:^|\\n)" + escapeRegExp(id) + ":", "g");
  let m;
  while ((m = re.exec(flight)) !== null) {
    const start = m.index + m[0].length;
    if (flight[start] === "[") return readBalancedArray(flight, start);
    if (flight[start] === "{") return readBalancedObject(flight, start);
  }
  return null;
}

function isNovelType(typeValue) {
  const t = clean(typeValue).toLowerCase();
  return t === "novel" || t === "رواية" || t === "light-novel" || t === "web-novel";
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

function toImgProxyUrl(rawUrl, width, quality) {
  const full = unwrapMediaUrl(rawUrl);
  if (!full) return undefined;
  try {
    const parsed = new URL(full);
    if (parsed.pathname.startsWith("/api/media/")) {
      return BASE + "/api/img?src=" + encodeURIComponent(parsed.pathname + parsed.search) +
        "&w=" + (width || 1400) + "&q=" + (quality || 85);
    }
    return full;
  } catch (_) {
    return full;
  }
}

function extractAllMangaObjectsFromFlight(flight) {
  const out = new Map();
  const needle = '"slug":"';
  let idx = 0;

  while ((idx = flight.indexOf(needle, idx)) !== -1) {
    const start = findEnclosingObjectStart(flight, idx, 1500);
    idx += needle.length;
    if (start === -1) continue;
    // Fast-skip chapter objects before running JSON.parse.
    if (flight.slice(start, idx).includes('"mangaId"')) continue;

    const obj = readBalancedObject(flight, start);
    if (!obj || !obj.slug || !obj.title) continue;
    if (obj.mangaId || obj.number != null || isNovelType(obj.type)) continue;
    if (typeof obj.cover !== "string" && !obj.type) continue;

    const slug = clean(obj.slug);
    if (!slug) continue;
    const prev = out.get(slug);
    const prevCount = Array.isArray(prev?.chapters) ? prev.chapters.length : -1;
    const nextCount = Array.isArray(obj.chapters) ? obj.chapters.length : -1;
    if (!prev || nextCount > prevCount) out.set(slug, obj);
  }
  return out;
}

function extractMangaObject(flight, slug) {
  const target = safeDecode(slug);
  const all = extractAllMangaObjectsFromFlight(flight);
  if (target && all.has(target)) return all.get(target);
  if (slug && all.has(slug)) return all.get(slug);

  for (const key of ['"manga":{', '"initialManga":{', '"series":{', '"work":{']) {
    let idx = 0;
    while ((idx = flight.indexOf(key, idx)) !== -1) {
      const obj = readBalancedObject(flight, idx + key.length - 1);
      if (obj && obj.slug && (!target || obj.slug === target || obj.slug === slug)) return obj;
      idx += key.length;
    }
  }
  return null;
}

function slugFromMangaHref(href) {
  const path = (abs(href) || "").replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0];
  const match = path.match(/^\/manga\/([^/]+)\/?$/i);
  return match ? safeDecode(match[1]) : null;
}

async function extractCatalogFromDom(html) {
  const doc = await harbor.parseHtml(html);
  const items = [];
  const seen = new Set();

  for (const link of doc.querySelectorAll("a")) {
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
    if (!title || /^(صفحة العمل|استكشف الكل|المزيد|الكل)$/i.test(title)) continue;

    const rawCover = img?.attr("src") || img?.attr("data-src") || "";
    seen.add(id);
    items.push({ id, title, cover: toImgProxyUrl(rawCover, 560, 80), altTitles: [] });
  }
  return items;
}

async function parseCatalog(html) {
  const flight = extractNextFlight(html);
  const merged = new Map();

  for (const [slug, obj] of extractAllMangaObjectsFromFlight(flight).entries()) {
    merged.set(slug, {
      id: slug,
      title: clean(obj.title),
      cover: toImgProxyUrl(obj.cover, 560, 80),
      altTitles: Array.isArray(obj.altTitles) ? obj.altTitles.map(clean).filter(Boolean) : []
    });
  }
  for (const item of await extractCatalogFromDom(html)) {
    if (!merged.has(item.id)) merged.set(item.id, item);
  }
  return Array.from(merged.values());
}

function stripAlt(items) {
  return items.map(({ id, title, cover }) => ({ id, title, cover }));
}

function formatChapterTitle(number, rawTitle) {
  const title = clean(rawTitle);
  const numStr = String(number);
  if (
    !title ||
    /^(?:عربي|en|pdf|قراءة|اقرأ|أحدث فصل.*|ابدأ من الفصل.*)$/i.test(title) ||
    new RegExp("^(?:chapter|الفصل|فصل)\\s*" + escapeRegExp(numStr) + "$", "i").test(title)
  ) {
    return "الفصل " + numStr;
  }
  if (/^(?:الفصل|فصل)\s*[0-9]/i.test(title)) return title;
  return "الفصل " + numStr + " — " + title;
}

function parseChapterId(chapterId) {
  const raw = String(chapterId || "").trim();
  const path = raw.replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
  const parts = path.split("/");
  if (parts[0] === "read" && parts.length >= 3) {
    return { mangaSlug: safeDecode(parts[1]), chapterSlug: safeDecode(parts[2]) };
  }
  if (parts.length >= 2) {
    return { mangaSlug: safeDecode(parts[0]), chapterSlug: safeDecode(parts[1]) };
  }
  return null;
}

function chapterNumberFromSlug(chapterSlug, fallbackText) {
  const slugMatch = String(chapterSlug || "").match(/(?:chapter|ch)[-_]?(\d+(?:\.\d+)?)/i) ||
    String(chapterSlug || "").match(/(\d+(?:\.\d+)?)/);
  if (slugMatch) return slugMatch[1];
  const textMatch = clean(fallbackText).match(/(?:الفصل|فصل|chapter)\s*(\d+(?:\.\d+)?)/i) ||
    clean(fallbackText).match(/(\d+(?:\.\d+)?)/);
  return textMatch ? textMatch[1] : null;
}

function extractChapterObjectsFromFlight(flight, manga) {
  const out = [];
  const seen = new Set();
  const mangaUuid = manga?.id;

  const pushChapter = (ch) => {
    if (!ch || typeof ch !== "object") return;
    if (!ch.slug || ch.number == null || ch.cover || ch.description) return;
    if (mangaUuid && ch.mangaId && ch.mangaId !== mangaUuid) return;
    const key = String(ch.slug);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(ch);
  };

  if (manga) {
    if (Array.isArray(manga.chapters)) {
      manga.chapters.forEach(pushChapter);
    } else if (typeof manga.chapters === "string") {
      const resolved = resolveFlightRef(flight, manga.chapters);
      if (Array.isArray(resolved)) resolved.forEach(pushChapter);
    }
  }
  if (out.length) return out;

  const arrKey = '"chapters":[';
  let idx = 0;
  while ((idx = flight.indexOf(arrKey, idx)) !== -1) {
    const arr = readBalancedArray(flight, idx + arrKey.length - 1);
    if (Array.isArray(arr)) arr.forEach(pushChapter);
    idx += arrKey.length;
  }
  if (out.length) return out;

  const numKey = '"number":';
  let pos = 0;
  while ((pos = flight.indexOf(numKey, pos)) !== -1) {
    const start = findEnclosingObjectStart(flight, pos, 600);
    if (start !== -1) {
      const obj = readBalancedObject(flight, start);
      if (obj && typeof obj.slug === "string" && (typeof obj.number === "number" || /^\d/.test(String(obj.number)))) {
        pushChapter(obj);
      }
    }
    pos += numKey.length;
  }

  return out;
}

function buildChapterList(slug, jsonChapters) {
  const results = [];
  const seen = new Set();
  for (const ch of jsonChapters) {
    if (!ch || !ch.slug || ch.number == null) continue;
    const cleanSlug = clean(ch.slug);
    const id = BASE + "/read/" + encodeURIComponent(slug) + "/" + encodeURIComponent(cleanSlug);
    if (seen.has(id)) continue;
    seen.add(id);
    const pages = Number(ch.pageCount) || (Array.isArray(ch.pages) ? ch.pages.length : 0);
    results.push({
      id,
      chapter: String(ch.number),
      title: formatChapterTitle(ch.number, ch.title),
      volume: null,
      pages,
      language: clean(ch.language).toLowerCase() || (/-en$/i.test(cleanSlug) ? "en" : "ar"),
      publishAt: ch.publishedAt || undefined
    });
  }
  return results;
}

async function extractChaptersFromPage(html, slug) {
  const flight = extractNextFlight(html);
  const manga = extractMangaObject(flight, slug);
  const fromFlight = buildChapterList(slug, extractChapterObjectsFromFlight(flight, manga));
  if (fromFlight.length) return fromFlight;

  const results = [];
  const seen = new Set();
  const addLink = (chapterSlug, num, rawTitle, lang) => {
    const cleanSlug = clean(chapterSlug);
    if (!cleanSlug || !num) return;
    const id = BASE + "/read/" + encodeURIComponent(slug) + "/" + encodeURIComponent(cleanSlug);
    if (seen.has(id)) return;
    seen.add(id);
    results.push({
      id,
      chapter: String(num),
      title: formatChapterTitle(num, rawTitle),
      volume: null,
      pages: 0,
      language: lang || (/-en$/i.test(cleanSlug) ? "en" : "ar")
    });
  };

  const doc = await harbor.parseHtml(html);
  for (const a of doc.querySelectorAll("a")) {
    const href = a.attr("href") || "";
    if (!href.includes("/read/")) continue;
    const parsed = parseChapterId(href);
    if (!parsed || parsed.mangaSlug !== slug) continue;
    const text = clean(a.text());
    const num = chapterNumberFromSlug(parsed.chapterSlug, text);
    const lang = /^en$/i.test(text) || /-en$/i.test(parsed.chapterSlug) ? "en" : "ar";
    addLink(parsed.chapterSlug, num, text, lang);
  }
  if (results.length) return results;

  const slugVariants = [slug, encodeURIComponent(slug)];
  for (const variant of slugVariants) {
    const linkRe = new RegExp("\\/read\\/" + escapeRegExp(variant) + "\\/([a-zA-Z0-9._%-]+)", "gi");
    for (const source of [flight, html]) {
      const normalized = String(source || "").replace(/\\u002f/gi, "/").replace(/\\\//g, "/");
      linkRe.lastIndex = 0;
      let m;
      while ((m = linkRe.exec(normalized)) !== null) {
        const chapterSlug = safeDecode(m[1]);
        const num = chapterNumberFromSlug(chapterSlug, "");
        addLink(chapterSlug, num, "", /-en$/i.test(chapterSlug) ? "en" : "ar");
      }
    }
  }
  return results;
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

function detailFromMangaObject(slug, manga, chapters) {
  return {
    id: slug,
    title: clean(manga.title) || slug,
    altTitle: Array.isArray(manga.altTitles) && manga.altTitles.length
      ? manga.altTitles.map(clean).filter(Boolean).join("، ")
      : undefined,
    cover: toImgProxyUrl(manga.cover, 560, 80),
    description: clean(manga.description) || undefined,
    author: clean(manga.author) || undefined,
    artist: clean(manga.artist) || undefined,
    status: clean(manga.status) || undefined,
    genres: Array.isArray(manga.genres) ? manga.genres.map(clean).filter(Boolean) : [],
    lastChapter: chapters.length ? formatChapterTitle(chapters[0].number, chapters[0].title) : undefined
  };
}

const plugin = {
  id: "eshadow",
  name: "ESHADOW",
  version: "1.0.4",

  async popular(offset) {
    const start = Math.max(0, Number(offset) || 0);
    const page = Math.floor(start / PAGE_SIZE) + 1;

    if (page === 1) {
      const merged = new Map();
      for (const path of ["/browse", "/"]) {
        try {
          for (const item of await parseCatalog(await request(path))) {
            if (!merged.has(item.id)) merged.set(item.id, item);
          }
        } catch (_) {}
      }
      return stripAlt(Array.from(merged.values()));
    }

    try {
      const page1 = await parseCatalog(await request("/browse"));
      if (page1.length < PAGE_SIZE) return [];
      const page1Ids = new Set(page1.map((x) => x.id));
      const items = (await parseCatalog(await request("/browse?page=" + page)))
        .filter((x) => !page1Ids.has(x.id));
      return stripAlt(items);
    } catch (_) {
      return [];
    }
  },

  async search(query, offset) {
    const term = clean(query);
    if (!term) return this.popular(offset);
    if ((Number(offset) || 0) > 0) return [];
    const qNorm = norm(term);

    const matchesQuery = (item) => {
      if (norm(item.title).includes(qNorm) || norm(item.id).includes(qNorm)) return true;
      return (item.altTitles || []).some((alt) => norm(alt).includes(qNorm));
    };

    const merged = new Map();
    for (const path of ["/browse?q=" + encodeURIComponent(term), "/browse", "/"]) {
      try {
        for (const item of await parseCatalog(await request(path))) {
          if (!merged.has(item.id)) merged.set(item.id, item);
        }
      } catch (_) {}
    }
    return stripAlt(Array.from(merged.values()).filter(matchesQuery));
  },

  async detail(id) {
    const slug = safeDecode(clean(id).replace(/^.*\/manga\//i, "").replace(/^\/+|\/+$/g, ""));

    for (const path of ["/manga/" + encodeURIComponent(slug), "/"]) {
      try {
        const html = await request(path);
        const flight = extractNextFlight(html);
        const manga = extractMangaObject(flight, slug);
        if (manga) {
          const chapters = extractChapterObjectsFromFlight(flight, manga);
          return detailFromMangaObject(slug, manga, chapters);
        }
        if (path.startsWith("/manga/")) {
          const doc = await harbor.parseHtml(html);
          const h1 = clean(doc.querySelector("h1")?.text());
          if (h1) {
            return {
              id: slug,
              title: h1,
              cover: toImgProxyUrl(doc.querySelector("meta[property='og:image']")?.attr("content"), 560, 80),
              description: clean(doc.querySelector("meta[name='description']")?.attr("content")) || undefined
            };
          }
        }
      } catch (_) {}
    }

    return { id: slug, title: slug };
  },

  async chapters(id) {
    const slug = safeDecode(clean(id).replace(/^.*\/manga\//i, "").replace(/^\/+|\/+$/g, ""));
    let results = [];

    // 1. Try the manga detail page first.
    try {
      const detailHtml = await request("/manga/" + encodeURIComponent(slug));
      results = await extractChaptersFromPage(detailHtml, slug);
    } catch (_) {}

    // 2. Verified fallback: homepage "/" embeds full manga.chapters arrays in __next_f.
    if (!results.length) {
      try {
        const homeHtml = await request("/");
        const homeFlight = extractNextFlight(homeHtml);
        const homeManga = extractMangaObject(homeFlight, slug);
        if (homeManga && Array.isArray(homeManga.chapters) && homeManga.chapters.length) {
          results = buildChapterList(slug, homeManga.chapters);
        }
      } catch (_) {}
    }

    // 3. Final fallback: reader page carries the full chapters array inside MangaReader props.
    if (results.length < 2) {
      const probeSlugs = [];
      if (results.length) {
        const parsed = parseChapterId(results[0].id);
        if (parsed?.chapterSlug) probeSlugs.push(parsed.chapterSlug);
      }
      probeSlugs.push("chapter-1");

      for (const probeSlug of probeSlugs) {
        try {
          const readerHtml = await request(
            "/read/" + encodeURIComponent(slug) + "/" + encodeURIComponent(probeSlug)
          );
          const fromReader = await extractChaptersFromPage(readerHtml, slug);
          if (fromReader.length > results.length) {
            results = fromReader;
            break;
          }
        } catch (_) {}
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
    const jsonChapters = extractChapterObjectsFromFlight(flight, manga);
    const chapter = jsonChapters.find((c) => c && c.slug === parsed.chapterSlug);

    if (chapter && Array.isArray(chapter.pages) && chapter.pages.length) {
      return chapter.pages
        .map((pagePath) => {
          const signed = signedByPath.get(mediaBasePath(pagePath));
          return toImgProxyUrl(signed || pagePath, 1400, 85);
        })
        .filter(Boolean);
    }

    if (ordered.length) return ordered.map((u) => toImgProxyUrl(u, 1400, 85)).filter(Boolean);

    const doc = await harbor.parseHtml(html);
    const fallback = [];
    const seen = new Set();
    for (const img of doc.querySelectorAll("img")) {
      const raw = img.attr("src") || img.attr("data-src") || "";
      if (!raw.includes("/api/media/chapters/") && !raw.includes("/api/img?")) continue;
      const url = toImgProxyUrl(raw, 1400, 85);
      if (url && !seen.has(url)) {
        seen.add(url);
        fallback.push(url);
      }
    }
    return fallback;
  }
};

return plugin;
