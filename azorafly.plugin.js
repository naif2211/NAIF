// Harbor manga source plugin: Azora Manga (azorafly.com)
//
// Selectors & routes verified from site HTML:
//   - popular:  /series?page=N (or / on page 1) & /series?genres=...
//   - search:   /series?searchTerm={query}&page=N
//   - detail:   /series/{slug} (itemprop + JSON-LD)
//   - chapters: /series/{slug} -> section[data-series-tab-panel="chapters"] a
//   - pages:    /series/{slug}/{chapter} -> img[data-reader-page-image="true"]
//               with fallback to section[itemprop="articleBody"] meta[itemprop="image"]

const BASE = "https://azorafly.com";

async function getDoc(path) {
  const res = await harbor.http(BASE + path, { responseType: "text" });
  if (!res.ok) throw new Error("http " + res.status + " for " + path);
  return harbor.parseHtml(res.body);
}

// Unwrap i0-i3.wp.com Photon proxy URLs if present and normalize to absolute URL
function abs(url) {
  if (!url) return undefined;
  const photon = url.match(/^https?:\/\/i[0-3]\.wp\.com\/([^?#]+)/i);
  if (photon) return "https://" + photon[1];
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("//")) return "https:" + url;
  if (url.startsWith("/")) return BASE + url;
  return BASE + "/" + url;
}

// "https://azorafly.com/series/return-of-the-mount-hua-sect-76" -> "return-of-the-mount-hua-sect-76"
function seriesIdFromHref(href) {
  const m = (href || "").match(
    /(?:https?:\/\/azorafly\.com)?\/series\/([^/?#]+)\/?(?:[?#].*)?$/i
  );
  return m ? m[1] : null;
}

// "https://azorafly.com/series/slug/chapter-192" -> "slug/chapter-192"
function chapterIdFromHref(href) {
  const m = (href || "").match(
    /(?:https?:\/\/azorafly\.com)?\/series\/([^/?#]+\/[^/?#]+)\/?(?:[?#].*)?$/i
  );
  return m ? m[1] : null;
}

// Extract numeric chapter value from slug like "chapter-192" or "chapter-61.5"
function chapterNumberFromSlug(slug, fallbackText) {
  const fromSlug = (slug || "").match(/(\d+(?:\.\d+)?)/);
  if (fromSlug) return fromSlug[1];
  const fromText = (fallbackText || "").match(/(\d+(?:\.\d+)?)/);
  return fromText ? fromText[1] : "0";
}

function extractSeriesList(doc) {
  const map = new Map();

  doc.querySelectorAll("a").forEach((link) => {
    const href = link.attr("href") || "";
    const id = seriesIdFromHref(href);
    if (!id) return;

    const img = link.querySelector("img");
    const cover = abs(
      img?.attr("data-src") ||
        img?.attr("data-original") ||
        img?.attr("src")
    );
    const title = (
      link.attr("title") ||
      img?.attr("alt") ||
      link.text() ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();

    if (!map.has(id)) {
      map.set(id, { id, title: title || id, cover });
    } else {
      const existing = map.get(id);
      if (!existing.cover && cover) existing.cover = cover;
      if (existing.title === id && title) existing.title = title;
    }
  });

  return Array.from(map.values());
}

const plugin = {
  id: "azorafly",
  name: "Azora Manga",
  version: "1.0.0",

  async popular(offset, tagId) {
    const pageSize = 24;
    const page = Math.floor(offset / pageSize) + 1;
    let path;
    if (tagId) {
      path = "/series?genres=" + encodeURIComponent(tagId) + "&page=" + page;
    } else {
      path = page === 1 ? "/" : "/series?page=" + page;
    }
    const doc = await getDoc(path);
    return extractSeriesList(doc);
  },

  async search(query, offset, tagId) {
    const pageSize = 24;
    const page = Math.floor(offset / pageSize) + 1;
    let path =
      "/series?searchTerm=" + encodeURIComponent(query) + "&page=" + page;
    if (tagId) {
      path += "&genres=" + encodeURIComponent(tagId);
    }
    const doc = await getDoc(path);
    return extractSeriesList(doc);
  },

  async detail(id) {
    const doc = await getDoc("/series/" + id);
    const title = (
      doc.querySelector("h1 [itemprop='name']")?.text() ||
      doc.querySelector("h1")?.text() ||
      ""
    ).trim();
    if (!title) return null;

    const cover = abs(
      doc.querySelector("img[itemprop='image']")?.attr("src") ||
        doc.querySelector("meta[property='og:image']")?.attr("content")
    );

    const description = (
      doc.querySelector("[itemprop='description']")?.text() ||
      doc.querySelector("meta[name='description']")?.attr("content") ||
      ""
    ).trim();

    // Parse status from the <dl> metadata list ("الحالة")
    let status;
    const dts = doc.querySelectorAll("dl dt");
    const dds = doc.querySelectorAll("dl dd");
    for (let i = 0; i < dts.length && i < dds.length; i++) {
      const label = (dts[i].text() || "").trim();
      if (label.includes("الحالة")) {
        status = (dds[i].text() || "").replace(/\s+/g, " ").trim();
        break;
      }
    }

    const firstChapterLink = doc.querySelector(
      "section[data-series-tab-panel='chapters'] a[href*='/series/']"
    );
    const lastChapter = firstChapterLink
      ? (firstChapterLink.querySelector("span")?.text() || firstChapterLink.text() || "")
          .replace(/\s+/g, " ")
          .trim()
      : undefined;

    return {
      id,
      title,
      cover,
      description,
      status,
      author: undefined,
      lastChapter,
    };
  },

  async chapters(id) {
    const doc = await getDoc("/series/" + id);
    const seen = new Set();
    const chapters = [];

    const scope =
      doc.querySelector("section[data-series-tab-panel='chapters']") || doc;

    scope.querySelectorAll("a").forEach((link) => {
      const href = link.attr("href") || "";
      const chapId = chapterIdFromHref(href);
      if (!chapId || !chapId.startsWith(id + "/") || seen.has(chapId)) return;

      const slug = chapId.split("/").pop();
      const numText = (link.querySelector("span")?.text() || "").trim();
      const subTitle = (link.querySelector(".line-clamp-1")?.text() || "").trim();
      const number = chapterNumberFromSlug(slug, numText);
      const title = subTitle
        ? (numText || "الفصل " + number) + " - " + subTitle
        : numText || "الفصل " + number;

      seen.add(chapId);
      chapters.push({
        id: chapId,
        chapter: number,
        title,
        volume: null,
        pages: 0,
        language: "ar",
      });
    });

    chapters.sort(
      (a, b) => (parseFloat(b.chapter) || 0) - (parseFloat(a.chapter) || 0)
    );

    return chapters;
  },

  async pageUrls(chapterId) {
    const doc = await getDoc("/series/" + chapterId);

    // 1. Direct reader images
    let urls = doc
      .querySelectorAll("img[data-reader-page-image='true']")
      .map((img) =>
        abs(
          img.attr("data-src") ||
            img.attr("data-original") ||
            img.attr("src")
        )
      )
      .filter(Boolean);

    // 2. Fallback to SSR metadata <meta itemprop="image"> inside articleBody
    if (!urls.length) {
      urls = doc
        .querySelectorAll("section[itemprop='articleBody'] meta[itemprop='image']")
        .map((m) => abs(m.attr("content")))
        .filter(Boolean);
    }

    return urls;
  },

  async tags() {
    const doc = await getDoc("/series");
    const seen = new Set();
    const tags = [];

    doc.querySelectorAll("a[href*='genres=']").forEach((a) => {
      const href = a.attr("href") || "";
      const m = href.match(/[?&]genres=([^&]+)/);
      if (!m) return;
      const id = decodeURIComponent(m[1]);
      const name = (a.text() || "").trim();
      if (!id || !name || seen.has(id)) return;
      seen.add(id);
      tags.push({ id, name, group: "التصنيف" });
    });

    return tags;
  },
};

return plugin;
