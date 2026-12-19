// Harbor manga source for Azora Manga (azorafly.com)
// Hybrid VComics API (api.azorafly.com) + HTML SSR fallback.

const BASE = "https://azorafly.com";
const API = "https://api.azorafly.com";
const PAGE_SIZE = 24;

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
  Referer: BASE + "/",
  Origin: BASE
};

function clean(v) {
  return v == null ? "" : String(v).replace(/\s+/g, " ").trim();
}

function safeDecode(v) {
  try {
    return decodeURIComponent(String(v || ""));
  } catch (_) {
    return String(v || "");
  }
}

function abs(url) {
  if (!url) return undefined;
  const s = String(url).trim();
  if (!s || /^(?:data|blob|javascript):/i.test(s)) return undefined;
  const photon = s.match(/^https?:\/\/i[0-3]\.wp\.com\/([^?#]+)/i);
  if (photon) return "https://" + photon[1];
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return "https:" + s;
  if (s.startsWith("/")) return BASE + s;
  return BASE + "/" + s;
}

async function fetchText(url, extraHeaders) {
  const res = await harbor.http(url, {
    responseType: "text",
    timeoutMs: 15000,
    headers: Object.assign({}, HEADERS, extraHeaders || {})
  });
  if (typeof res === "string") return res;
  if (!res || res.ok === false) {
    throw new Error("HTTP " + (res ? res.status : "error") + " for " + url);
  }
  return String(res.body || "");
}

async function fetchJson(path) {
  const url = /^https?:\/\//i.test(path) ? path : API + path;
  const text = await fetchText(url, { Accept: "application/json" });
  return JSON.parse(text);
}

function mapApiSeries(item) {
  if (!item || !item.slug) return null;
  return {
    id: String(item.slug),
    title: clean(item.postTitle || item.title || item.name) || String(item.slug),
    cover: abs(item.featuredImage || item.cover || item.thumbnail)
  };
}

function extractSeriesFromHtml(doc) {
  const map = new Map();
  for (const a of doc.querySelectorAll('a[href*="/series/"]')) {
    const href = a.attr("href") || "";
    const path = href.replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0];
    const m = path.match(/^\/series\/([^/]+)\/?$/i);
    if (!m) continue;
    const id = safeDecode(m[1]);
    const img =
      a.querySelector("img") ||
      a.parentElement?.querySelector("img");
    const cover = abs(
      img?.attr("data-src") || img?.attr("data-original") || img?.attr("src")
    );
    const title = clean(
      a.attr("title") || img?.attr("alt") || a.text()
    );
    if (!map.has(id)) {
      map.set(id, { id, title: title || id, cover });
    } else {
      const prev = map.get(id);
      if (!prev.cover && cover) prev.cover = cover;
      if (prev.title === id && title) prev.title = title;
    }
  }
  return Array.from(map.values());
}

function chapterNumber(slug, text) {
  const m1 = String(slug || "").match(/(\d+(?:\.\d+)?)/);
  if (m1) return m1[1];
  const m2 = clean(text).match(/(\d+(?:\.\d+)?)/);
  return m2 ? m2[1] : "0";
}

const plugin = {
  id: "azorafly",
  name: "Azora Manga",
  version: "1.0.2",

  async popular(offset, tagId) {
    const page = Math.floor(Math.max(0, Number(offset) || 0) / PAGE_SIZE) + 1;

    // 1. VComics API
    try {
      let q = `/api/query?page=${page}&perPage=${PAGE_SIZE}&orderBy=updatedAt&orderDirection=desc`;
      if (tagId) q += "&genreIds=" + encodeURIComponent(tagId);
      const data = await fetchJson(q);
      const list = Array.isArray(data?.posts)
        ? data.posts
        : Array.isArray(data?.data)
        ? data.data
        : [];
      const mapped = list.map(mapApiSeries).filter(Boolean);
      if (mapped.length) return mapped;
    } catch (_) {}

    // 2. HTML fallback
    const path = tagId
      ? `/series?genres=${encodeURIComponent(tagId)}&page=${page}`
      : page === 1
      ? "/"
      : `/series?page=${page}`;
    const doc = await harbor.parseHtml(await fetchText(BASE + path));
    return extractSeriesFromHtml(doc);
  },

  async search(query, offset, tagId) {
    const q = clean(query);
    if (!q) return this.popular(offset, tagId);
    const page = Math.floor(Math.max(0, Number(offset) || 0) / PAGE_SIZE) + 1;

    // 1. VComics API search
    try {
      let apiPath = `/api/query?page=${page}&perPage=${PAGE_SIZE}&searchTerm=${encodeURIComponent(q)}`;
      if (tagId) apiPath += "&genreIds=" + encodeURIComponent(tagId);
      const data = await fetchJson(apiPath);
      const list = Array.isArray(data?.posts)
        ? data.posts
        : Array.isArray(data?.data)
        ? data.data
        : [];
      const mapped = list.map(mapApiSeries).filter(Boolean);
      if (mapped.length) return mapped;
    } catch (_) {}

    // 2. HTML fallback
    const doc = await harbor.parseHtml(
      await fetchText(`${BASE}/series?searchTerm=${encodeURIComponent(q)}&page=${page}`)
    );
    return extractSeriesFromHtml(doc);
  },

  async detail(id) {
    const slug = safeDecode(
      clean(id).replace(/^.*\/series\//i, "").replace(/^\/+|\/+$/g, "")
    );

    // 1. VComics API detail
    try {
      const data = await fetchJson(`/api/post?postSlug=${encodeURIComponent(slug)}`);
      const post = data?.post || data;
      if (post && (post.postTitle || post.title)) {
        return {
          id: slug,
          title: clean(post.postTitle || post.title),
          altTitle: clean(post.alternativeTitles) || undefined,
          cover: abs(post.featuredImage || post.cover),
          description: clean(post.postContent || post.description) || undefined,
          author: clean(post.author) || undefined,
          artist: clean(post.artist) || undefined,
          status: clean(post.seriesStatus || post.status) || undefined,
          genres: Array.isArray(post.genres)
            ? post.genres.map((g) => clean(g?.name || g)).filter(Boolean)
            : []
        };
      }
    } catch (_) {}

    // 2. HTML fallback
    const doc = await harbor.parseHtml(
      await fetchText(`${BASE}/series/${encodeURIComponent(slug)}`)
    );
    const title =
      clean(doc.querySelector("h1 [itemprop='name']")?.text()) ||
      clean(doc.querySelector("h1")?.text()) ||
      slug;
    return {
      id: slug,
      title,
      cover: abs(
        doc.querySelector("img[itemprop='image']")?.attr("src") ||
          doc.querySelector("meta[property='og:image']")?.attr("content")
      ),
      description:
        clean(doc.querySelector("[itemprop='description']")?.text()) || undefined
    };
  },

  async chapters(id) {
    const slug = safeDecode(
      clean(id).replace(/^.*\/series\//i, "").replace(/^\/+|\/+$/g, "")
    );

    // 1. VComics API chapters
    try {
      const postData = await fetchJson(`/api/post?postSlug=${encodeURIComponent(slug)}`);
      const post = postData?.post || postData;
      const postId = post?.id;
      let rawChapters = Array.isArray(post?.chapters) ? post.chapters : [];

      if (postId && rawChapters.length < (post?.chapterCount || 0)) {
        const chData = await fetchJson(
          `/api/chapters?postId=${encodeURIComponent(postId)}&skip=0&take=500&order=desc`
        );
        const fetched = Array.isArray(chData?.post?.chapters)
          ? chData.post.chapters
          : Array.isArray(chData?.chapters)
          ? chData.chapters
          : [];
        if (fetched.length > rawChapters.length) rawChapters = fetched;
      }

      if (rawChapters.length) {
        return rawChapters
          .filter((c) => c && c.slug)
          .map((c) => {
            const num = String(c.number ?? chapterNumber(c.slug, c.title));
            const sub = clean(c.title);
            return {
              id: `${BASE}/series/${encodeURIComponent(slug)}/${encodeURIComponent(c.slug)}`,
              chapter: num,
              title: sub ? `الفصل ${num} — ${sub}` : `الفصل ${num}`,
              volume: null,
              pages: 0,
              language: "ar"
            };
          })
          .sort((a, b) => (parseFloat(b.chapter) || 0) - (parseFloat(a.chapter) || 0));
      }
    } catch (_) {}

    // 2. HTML fallback
    const doc = await harbor.parseHtml(
      await fetchText(`${BASE}/series/${encodeURIComponent(slug)}`)
    );
    const scope =
      doc.querySelector("section[data-series-tab-panel='chapters']") || doc;
    const seen = new Set();
    const out = [];

    for (const a of scope.querySelectorAll("a")) {
      const href = a.attr("href") || "";
      const path = href.replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0].replace(/\/+$/, "");
      
