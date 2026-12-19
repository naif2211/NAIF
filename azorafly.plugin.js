// Harbor manga source for Azora Manga (azorafly.com)
// Verified against live HTML (VComics shell, JSON-LD & SSR reader metadata).

const BASE = "https://azorafly.com";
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

function norm(value) {
  return clean(value)
    .toLocaleLowerCase()
    .replace(/[إأآ]/g, "ا")
    .replace(/[ًٌٍَُِّْـ]/g, "")
    .replace(/[ى]/g, "ي")
    .replace(/ة/g, "ه");
}

function abs(url) {
  if (!url) return undefined;
  let value = String(url).trim();
  if (!value || /^(?:data|blob|javascript):/i.test(value)) return undefined;
  // Unwrap WordPress Photon proxy (i0-i3.wp.com) to direct storage URL
  const photon = value.match(/^https?:\/\/i[0-3]\.wp\.com\/([^?#]+)/i);
  if (photon) return "https://" + photon[1];
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("//")) return "https:" + value;
  if (value.startsWith("/")) return BASE + value;
  return BASE + "/" + value;
}

function attr(el, names) {
  for (const name of names) {
    const val = el && el.attr(name);
    if (val) return val;
  }
  return "";
}

function imageOf(img) {
  if (!img) return undefined;
  const raw = attr(img, [
    "data-src",
    "data-lazy-src",
    "data-original",
    "data-url",
    "data-image",
    "src"
  ]);
  if (raw) return abs(raw);
  const srcset = attr(img, ["srcset"]);
  if (srcset) {
    const first = srcset.split(",")[0]?.trim().split(/\s+/)[0];
    return abs(first);
  }
  return undefined;
}

async function requestHtml(pathOrUrl) {
  const url = /^https?:\/\//i.test(String(pathOrUrl))
    ? String(pathOrUrl)
    : BASE + pathOrUrl;
  const res = await harbor.http(url, {
    responseType: "text",
    timeoutMs: 30000,
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Referer: BASE + "/"
    }
  });
  if (typeof res === "string") return res;
  if (!res || res.ok === false) {
    throw new Error("Azora HTTP " + (res ? res.status : "error") + " for " + url);
  }
  return String(res.body || "");
}

async function getDoc(pathOrUrl) {
  const html = await requestHtml(pathOrUrl);
  const doc = await harbor.parseHtml(html);
  return { doc, html };
}

function seriesIdFromHref(href) {
  if (!href) return null;
  const path = String(href)
    .replace(/^https?:\/\/[^/]+/i, "")
    .split(/[?#]/)[0];
  const m = path.match(/^\/series\/([^/]+)\/?$/i);
  return m ? safeDecode(m[1]) : null;
}

function chapterFromHref(href) {
  if (!href) return null;
  const path = String(href)
    .replace(/^https?:\/\/[^/]+/i, "")
    .split(/[?#]/)[0]
    .replace(/\/+$/, "");
  const m = path.match(/^\/series\/([^/]+)\/([^/]+)$/i);
  if (!m) return null;
  return {
    seriesSlug: safeDecode(m[1]),
    chapterSlug: safeDecode(m[2]),
    url: BASE + path
  };
}

function chapterNumberFromSlug(chapterSlug, fallbackText) {
  const fromSlug = String(chapterSlug || "").match(/(\d+(?:\.\d+)?)/);
  if (fromSlug) return fromSlug[1];
  const fromText = clean(fallbackText).match(/(\d+(?:\.\d+)?)/);
  return fromText ? fromText[1] : "0";
}

function extractJsonLd(doc) {
  const items = [];
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.text() || "");
      if (Array.isArray(data?.["@graph"])) {
        items.push(...data["@graph"]);
      } else if (data && typeof data === "object") {
        items.push(data);
      }
    } catch (_) {}
  }
  return items;
}

function extractSeriesCards(doc) {
  const map = new Map();

  for (const a of doc.querySelectorAll('a[href*="/series/"]')) {
    const href = attr(a, ["href"]);
    const id = seriesIdFromHref(href);
    if (!id) continue;

    const img =
      a.querySelector("img") ||
      a.parentElement?.querySelector("img") ||
      a.parentElement?.parentElement?.querySelector("img");
    const cover = imageOf(img);
    const title = clean(
      attr(a, ["title", "aria-label"]) ||
        attr(img, ["alt", "title"]) ||
        a.querySelector("h2, h3, h4")?.text() ||
        a.text()
    );

    if (!map.has(id)) {
      map.set(id, { id, title: title || id, cover });
    } else {
      const existing = map.get(id);
      if (!existing.cover && cover) existing.cover = cover;
      if ((!existing.title || existing.title === id) && title) {
        existing.title = title;
      }
    }
  }

  return Array.from(map.values()).filter((x) => x.title);
}

const plugin = {
  id: "azorafly",
  name: "Azora Manga",
  version: "1.0.1",

  async popular(offset, tagId) {
    const page = Math.floor(Math.max(0, Number(offset) || 0) / PAGE_SIZE) + 1;
    let path;
    if (tagId) {
      path = "/series?genres=" + encodeURIComponent(tagId) + "&page=" + page;
    } else {
      path = page === 1 ? "/" : "/series?page=" + page;
    }
    const { doc } = await getDoc(path);
    return extractSeriesCards(doc);
  },

  async search(query, offset, tagId) {
    const q = clean(query);
    if (!q) return this.popular(offset, tagId);

    const page = Math.floor(Math.max(0, Number(offset) || 0) / PAGE_SIZE) + 1;
    let path =
      "/series?searchTerm=" + encodeURIComponent(q) + "&page=" + page;
    if (tagId) path += "&genres=" + encodeURIComponent(tagId);

    try {
      const { doc } = await getDoc(path);
      const found = extractSeriesCards(doc);
      if (found.length) return found;
    } catch (_) {}

    if (page > 1) return [];
    const all = await this.popular(0, tagId);
    const qNorm = norm(q);
    return all.filter(
      (x) => norm(x.title).includes(qNorm) || norm(x.id).includes(qNorm)
    );
  },

  async detail(id) {
    const slug = safeDecode(
      clean(id).replace(/^.*\/series\//i, "").replace(/^\/+|\/+$/g, "")
    );
    const { doc } = await getDoc("/series/" + encodeURIComponent(slug));

    const graph = extractJsonLd(doc);
    const comic = graph.find((x) => x && x["@type"] === "ComicSeries");

    const title =
      clean(comic?.name) ||
      clean(doc.querySelector("h1 [itemprop='name']")?.text()) ||
      clean(doc.querySelector("h1")?.text()) ||
      slug;

    const cover =
      abs(comic?.image) ||
      imageOf(doc.querySelector("img[itemprop='image']")) ||
      abs(doc.querySelector("meta[property='og:image']")?.attr("content"));

    const description =
      clean(doc.querySelector("[itemprop='description']")?.text()) ||
      clean(comic?.description) ||
      clean(doc.querySelector("meta[name='description']")?.attr("content"));

    let status;
    const dts = doc.querySelectorAll("dl dt");
    const dds = doc.querySelectorAll("dl dd");
    for (let i = 0; i < dts.length && i < dds.length; i++) {
      if (clean(dts[i].text()).includes("الحالة")) {
        status = clean(dds[i].text());
        break;
      }
    }

    const firstChap = doc.querySelector(
      "section[data-series-tab-panel='chapters'] a[href*='/series/']"
    );

    return {
      id: slug,
      title,
      altTitle: Array.isArray(comic?.alternateName)
        ? clean(comic.alternateName.join("، "))
        : undefined,
      cover,
      description: description || undefined,
      status: status || undefined,
      genres: Array.isArray(comic?.genre) ? comic.genre.map(clean).filter(Boolean) : [],
      lastChapter: firstChap
        ? clean(firstChap.querySelector("span")?.text() || firstChap.text())
        : undefined
    };
  },

  async chapters(id) {
    const slug = safeDecode(
      clean(id).replace(/^.*\/series\//i, "").replace(/^\/+|\/+$/g, "")
    );
    const { doc } = await getDoc("/series/" + encodeURIComponent(slug));

    const scope =
      doc.querySelector("section[data-series-tab-panel='chapters']") || doc;
    const seen = new Set();
    const out = [];

    for (const a of scope.querySelectorAll("a")) {
      const parsed = chapterFromHref(attr(a, ["href"]));
      if (!parsed || parsed.seriesSlug !== slug || seen.has(parsed.url)) continue;

      const numText = clean(a.querySelector("span")?.text());
      const subTitle = clean(a.querySelector(".line-clamp-1")?.text());
      const number = chapterNumberFromSlug(parsed.chapterSlug, numText);
      const title = subTitle
        ? (numText || "الفصل " + number) + " — " + subTitle
        : numText || "الفصل " + number;

      seen.add(parsed.url);
      out.push({
        id: parsed.url,
        chapter: number,
        title,
        volume: null,
        pages: 0,
        language: "ar"
      });
    }

    out.sort((a, b) => (parseFloat(b.chapter) || 0) - (parseFloat(a.chapter) || 0));
    return out;
  },

  async pageUrls(chapterId) {
    let url = String(chapterId || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      url = url.startsWith("/series/")
        ? BASE + url
        : BASE + "/series/" + url.replace(/^\/+/, "");
    }

    const { doc } = await getDoc(url);
    const seen = new Set();
    const urls = [];

    const add = (raw) => {
      const u = abs(raw);
      if (u && !seen.has(u)) {
        seen.add(u);
        urls.push(u);
      }
    };

    // 1. Direct SSR storage URLs from reader metadata
    for (const meta of doc.querySelectorAll(
      "section[itemprop='articleBody'] meta[itemprop='image']"
    )) {
      add(attr(meta, ["content"]));
    }
    if (urls.length) return urls;

    // 2. Fallback to rendered reader <img> tags
    for (const img of doc.querySelectorAll("img[data-reader-page-image='true']")) {
      add(imageOf(img));
    }
    return urls;
  },

  async tags() {
    const { doc } = await getDoc("/series");
    const seen = new Set();
    const out = [];

    for (const a of doc.querySelectorAll("a[href*='genres=']")) {
      const href = attr(a, ["href"]);
      const m = href.match(/[?&]genres=([^&]+)/);
      if (!m) continue;
      const id = safeDecode(m[1]);
      const name = clean(a.text());
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name, group: "التصنيف" });
    }
    return out;
  }
};

return plugin;
