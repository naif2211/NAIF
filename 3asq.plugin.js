// 3asq (مانجا العاشق) - Harbor Plugin v1.0.1

const BASE = "https://3asq.online";
const PER_PAGE = 21;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const HEADERS = {
  "User-Agent": BROWSER_UA,
  Referer: BASE + "/",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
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
    .replace(/&#39;|&#x27;|&#039;/g, "'")
    .replace(/&#8211;/g, "–")
    .replace(/&#8217;/g, "’")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function abs(url) {
  if (!url) return undefined;
  let u = decodeEntities(String(url)).trim();
  if (!u || u.startsWith("data:")) return undefined;
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith("//")) return "https:" + u;
  if (u.startsWith("/")) return BASE + u;
  return BASE + "/" + u;
}

function extractImg(img) {
  if (!img) return undefined;
  const raw =
    img.attr("data-src") ||
    img.attr("data-lazy-src") ||
    img.attr("data-full-url") ||
    img.attr("src") ||
    "";
  const cleaned = String(raw).trim();
  if (cleaned && !cleaned.startsWith("data:")) return abs(cleaned);

  const srcset = String(img.attr("data-srcset") || img.attr("srcset") || "").trim();
  if (srcset) {
    const first = srcset.split(",")[0].trim().split(/\s+/)[0];
    if (first) return abs(first);
  }
  return undefined;
}

async function httpReq(url, opts, retries) {
  const maxAttempts = retries || 2;
  let lastErr;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await harbor.http(url, opts);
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

function getHtml(url) {
  return httpReq(url, { responseType: "text", headers: HEADERS }, 2);
}

function slugFromHref(href) {
  if (!href) return "";
  const m = /\/manga\/([^/?#]+)/i.exec(href);
  if (!m) return "";
  try {
    return decodeURIComponent(m[1]).replace(/^\/+|\/+$/g, "");
  } catch (e) {
    return m[1].replace(/^\/+|\/+$/g, "");
  }
}

function cleanSlugInput(id) {
  return String(id || "")
    .replace(/^https?:\/\/[^/]+\/manga\//i, "")
    .replace(/^\/?manga\//i, "")
    .replace(/^\/+|\/+$/g, "")
    .split("/")[0];
}

function findMangaLink(container) {
  if (!container) return null;
  const links = container.querySelectorAll("a");
  for (let i = 0; i < links.length; i++) {
    const href = links[i].attr("href") || "";
    if (href.indexOf("/manga/") !== -1) return links[i];
  }
  return null;
}

function normalizeStatus(raw) {
  const s = String(raw || "").toLowerCase();
  if (s.includes("ongoing") || s.includes("مستمر")) return "Ongoing";
  if (s.includes("completed") || s.includes("مكتمل") || s.includes("منتهي")) return "Completed";
  if (s.includes("hiatus") || s.includes("متوقف") || s.includes("on hold")) return "Hiatus";
  if (s.includes("cancel") || s.includes("drop") || s.includes("ملغ")) return "Cancelled";
  return raw ? String(raw).trim() : undefined;
}

function parseChapterNum(text, slug) {
  const fromText = String(text || "").replace(/,/g, ".");
  const m1 = /(\d+(?:\.\d+)?)/.exec(fromText);
  if (m1) return m1[1];
  const m2 = /(\d+(?:[.-]\d+)?)/.exec(String(slug || ""));
  return m2 ? m2[1].replace("-", ".") : null;
}

function parseArchiveCards(doc) {
  const cards = doc.querySelectorAll(".page-item-detail");
  const out = [];
  const seen = {};

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const thumbBox = card.querySelector(".item-thumb");
    const titleBox = card.querySelector(".post-title");

    const thumbLink = findMangaLink(thumbBox);
    const titleLink = findMangaLink(titleBox);
    const mainLink = thumbLink || titleLink;
    if (!mainLink) continue;

    const slug = slugFromHref(mainLink.attr("href"));
    if (!slug || seen[slug]) continue;
    seen[slug] = true;

    const img = thumbBox ? thumbBox.querySelector("img") : card.querySelector("img");
    const title = decodeEntities(
      (titleLink && titleLink.text()) ||
        mainLink.attr("title") ||
        (img && img.attr("alt")) ||
        slug
    )
      .replace(/\s+/g, " ")
      .trim();

    out.push({
      id: slug,
      title: title,
      cover: extractImg(img),
    });
  }
  return out;
}

function parseSearchCards(doc) {
  const cards = doc.querySelectorAll(".c-tabs-item__content");
  const out = [];
  const seen = {};

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const thumbBox = card.querySelector(".tab-thumb");
    const titleBox = card.querySelector(".post-title");

    const thumbLink = findMangaLink(thumbBox);
    const titleLink = findMangaLink(titleBox);
    const mainLink = thumbLink || titleLink;
    if (!mainLink) continue;

    const slug = slugFromHref(mainLink.attr("href"));
    if (!slug || seen[slug]) continue;
    seen[slug] = true;

    const img = thumbBox ? thumbBox.querySelector("img") : card.querySelector("img");
    const title = decodeEntities(
      (titleLink && titleLink.text()) ||
        mainLink.attr("title") ||
        (img && img.attr("alt")) ||
        slug
    )
      .replace(/\s+/g, " ")
      .trim();

    out.push({
      id: slug,
      title: title,
      cover: extractImg(img),
    });
  }
  return out;
}

// كاش مؤقت لصفحة العمل لمشاركة نفس الطلب بين detail() و chapters()
let cachedSlug = "";
let cachedTime = 0;
let cachedPromise = null;

function fetchMangaPage(slug) {
  const now = Date.now();
  if (cachedSlug === slug && cachedPromise && now - cachedTime < 15000) {
    return cachedPromise;
  }
  cachedSlug = slug;
  cachedTime = now;
  cachedPromise = getHtml(BASE + "/manga/" + encodeURIComponent(slug) + "/").catch((err) => {
    if (cachedSlug === slug) cachedPromise = null;
    throw err;
  });
  return cachedPromise;
}

function parseChaptersFromDoc(doc) {
  const items = doc.querySelectorAll("li.wp-manga-chapter");
  const out = [];
  const seen = {};

  for (let i = 0; i < items.length; i++) {
    const li = items[i];
    const a = findMangaLink(li) || li.querySelector("a");
    if (!a) continue;

    const href = (a.attr("href") || "").trim();
    const m = /\/manga\/([^/?#]+)\/([^/?#]+)/i.exec(href);
    if (!m) continue;

    let mSlug = m[1];
    let chSlug = m[2];
    try {
      mSlug = decodeURIComponent(mSlug);
      chSlug = decodeURIComponent(chSlug);
    } catch (e) {}

    const chId = mSlug + "/" + chSlug;
    if (seen[chId]) continue;
    seen[chId] = true;

    const rawLabel = decodeEntities(a.text() || "").replace(/\s+/g, " ").trim();
    const num = parseChapterNum(rawLabel, chSlug);
    const dateBox = li.querySelector(".chapter-release-date");
    const dateEl = dateBox ? dateBox.querySelector("i") || dateBox.querySelector("a") || dateBox : null;
    const dateText = dateEl ? decodeEntities(dateEl.text() || "").trim() : undefined;

    let title;
    const dash = /\s[-–:]\s+(.+)$/.exec(rawLabel);
    if (dash && dash[1]) {
      title = dash[1].trim();
    } else if (!num && rawLabel) {
      title = rawLabel;
    }

    out.push({
      id: chId,
      chapter: num,
      title: title,
      volume: null,
      pages: 0,
      language: "ar",
      publishAt: dateText || undefined,
    });
  }
  return out;
}

const plugin = {
  id: "3asq",
  name: "مانجا العاشق",

  async popular(offset, tagId) {
    const page = Math.floor((offset || 0) / PER_PAGE) + 1;

    if (tagId) {
      const url =
        page > 1
          ? BASE + "/manga-genre/" + encodeURIComponent(tagId) + "/page/" + page + "/?m_orderby=latest"
          : BASE + "/manga-genre/" + encodeURIComponent(tagId) + "/?m_orderby=latest";
      const html = await getHtml(url);
      return parseArchiveCards(harbor.parseHtml(html));
    }

    try {
      const url = page > 1 ? BASE + "/page/" + page + "/" : BASE + "/";
      const html = await getHtml(url);
      const items = parseArchiveCards(harbor.parseHtml(html));
      if (items.length > 0) return items;
    } catch (e) {}

    const altUrl =
      page > 1
        ? BASE + "/manga/page/" + page + "/?m_orderby=latest"
        : BASE + "/manga/?m_orderby=latest";
    const altHtml = await getHtml(altUrl);
    return parseArchiveCards(harbor.parseHtml(altHtml));
  },

  async search(query, offset, tagId) {
    const q = String(query || "").trim();
    if (!q) return this.popular(offset, tagId);

    const page = Math.floor((offset || 0) / 12) + 1;
    const baseSearch = page > 1 ? BASE + "/page/" + page + "/" : BASE + "/";
    const genreParam = tagId ? "&genre[]=" + encodeURIComponent(tagId) : "";
    const url = baseSearch + "?s=" + encodeURIComponent(q) + "&post_type=wp-manga" + genreParam;

    const html = await getHtml(url);
    const doc = harbor.parseHtml(html);
    const results = parseSearchCards(doc);
    if (results.length > 0) return results;
    return parseArchiveCards(doc);
  },

  async detail(id) {
    const slug = cleanSlugInput(id);
    const html = await fetchMangaPage(slug);
    const doc = harbor.parseHtml(html);

    let title = "";
    const h1 = doc.querySelector(".post-title h1") || doc.querySelector("h1");
    if (h1) {
      title = decodeEntities(h1.text() || "").replace(/\s+/g, " ").trim();
      const badge = h1.querySelector(".manga-title-badges");
      if (badge && badge.text()) {
        const badgeTxt = decodeEntities(badge.text()).trim();
        if (badgeTxt && title.startsWith(badgeTxt)) {
          title = title.slice(badgeTxt.length).trim();
        }
      }
    }

    const cover = extractImg(doc.querySelector(".summary_image img"));
    const descBox = doc.querySelector(".description-summary") || doc;
    const descEl = descBox.querySelector(".summary__content");
    const description = descEl
      ? decodeEntities(descEl.text() || "").replace(/\s+/g, " ").trim() || undefined
      : undefined;

    let altTitle;
    let author;
    let status;

    const metaItems = doc.querySelectorAll(".post-content_item");
    for (let i = 0; i < metaItems.length; i++) {
      const hEl = metaItems[i].querySelector(".summary-heading");
      const cEl = metaItems[i].querySelector(".summary-content");
      const heading = hEl ? String(hEl.text() || "").trim() : "";
      const content = cEl ? decodeEntities(cEl.text() || "").replace(/\s+/g, " ").trim() : "";
      if (!content) continue;

      if (/بديل|Alternative/i.test(heading)) altTitle = content;
      else if (/مؤلف|كاتب|Author/i.test(heading)) author = content;
      else if (/حالة|Status/i.test(heading)) status = normalizeStatus(content);
    }

    const firstCh = doc.querySelector("li.wp-manga-chapter a");
    const lastChapter = firstCh
      ? decodeEntities(firstCh.text() || "").replace(/\s+/g, " ").trim() || undefined
      : undefined;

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
  },

  async chapters(id) {
    const slug = cleanSlugInput(id);
    const html = await fetchMangaPage(slug);
    const doc = harbor.parseHtml(html);

    // 1. الفصول المضمّنة مباشرة في الصفحة
    const inlineChapters = parseChaptersFromDoc(doc);
    if (inlineChapters.length > 0) return inlineChapters;

    // 2. Madara AJAX القياسي: POST /manga/{slug}/ajax/chapters/
    try {
      const ajaxHtml = await httpReq(
        BASE + "/manga/" + encodeURIComponent(slug) + "/ajax/chapters/",
        {
          method: "POST",
          responseType: "text",
          headers: {
            "User-Agent": BROWSER_UA,
            Referer: BASE + "/manga/" + encodeURIComponent(slug) + "/",
            "X-Requested-With": "XMLHttpRequest",
          },
        },
        2
      );
      const ajaxChapters = parseChaptersFromDoc(harbor.parseHtml(ajaxHtml));
      if (ajaxChapters.length > 0) return ajaxChapters;
    } catch (e) {}

    // 3. بديل wp-admin/admin-ajax.php عبر post_id
    const postIdMatch =
      /data-id=["'](\d+)["']/i.exec(html) ||
      /postid-(\d+)/i.exec(html) ||
      /"manga_id"\s*:\s*"?(\d+)"?/i.exec(html);

    if (postIdMatch) {
      try {
        const ajaxHtml2 = await httpReq(
          BASE + "/wp-admin/admin-ajax.php",
          {
            method: "POST",
            responseType: "text",
            headers: {
              "User-Agent": BROWSER_UA,
              Referer: BASE + "/manga/" + encodeURIComponent(slug) + "/",
              "Content-Type": "application/x-www-form-urlencoded",
              "X-Requested-With": "XMLHttpRequest",
            },
            body: "action=manga_get_chapters&manga=" + encodeURIComponent(postIdMatch[1]),
          },
          2
        );
        return parseChaptersFromDoc(harbor.parseHtml(ajaxHtml2));
      } catch (e) {}
    }

    return [];
  },

  async pageUrls(chapterId) {
    const cleanPath = String(chapterId || "")
      .replace(/^https?:\/\/[^/]+\/manga\//i, "")
      .replace(/^\/?manga\//i, "")
      .replace(/^\/+|\/+$/g, "");

    const segs = cleanPath.split("/").filter(Boolean);
    const encodedPath = segs.map((s) => encodeURIComponent(s)).join("/");
    const url = BASE + "/manga/" + encodedPath + "/?style=list";

    const html = await getHtml(url);
    const doc = harbor.parseHtml(html);

    const container = doc.querySelector(".reading-content");
    const imgs = container ? container.querySelectorAll("img") : [];

    const urls = [];
    const seen = {};
    for (let i = 0; i < imgs.length; i++) {
      const src = extractImg(imgs[i]);
      if (src && !seen[src]) {
        seen[src] = true;
        urls.push(src);
      }
    }
    if (urls.length > 0) return urls;

    // بديل Regex لروابط صور الفصول المخزنة في WP-manga
    const re = /https?:\/\/[^"'\s<>]+\/wp-content\/uploads\/WP-manga\/data\/[^"'\s<>]+\.(?:jpe?g|png|webp)/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      const u = abs(m[0]);
      if (u && !seen[u]) {
        seen[u] = true;
        urls.push(u);
      }
    }
    return urls;
  },

  async tags() {
    try {
      const html = await getHtml(BASE + "/manga/");
      const doc = harbor.parseHtml(html);
      const links = doc.querySelectorAll("a");
      const out = [];
      const seen = {};

      for (let i = 0; i < links.length; i++) {
        const href = links[i].attr("href") || "";
        const m = /\/manga-genre\/([^/?#]+)/i.exec(href);
        if (!m) continue;
        let slug = m[1];
        try {
          slug = decodeURIComponent(slug);
        } catch (e) {}
        const name = decodeEntities(links[i].text() || "").replace(/\(\d+\)/g, "").trim();
        if (slug && name && !seen[slug]) {
          seen[slug] = true;
          out.push({ id: slug, name: name, group: "التصنيف" });
        }
      }
      return out;
    } catch (e) {
      return [];
    }
  },
};
