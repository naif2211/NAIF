/**
 * AzoraFly Plugin
 * تحقّق من قسم CONFIG في الأعلى ومطابقة طريقة التصدير (module.exports / export default)
 * مع أحد الملفات الشغالة حالياً في مستودعك naif2211/NAIF.
 */

const CONFIG = {
  id: "azorafly",
  name: "AzoraFly",
  baseUrl: "https://azorafly.com",
  apiUrl: "https://api.azorafly.com",
  lang: "ar",
  version: "1.0.0",

  // عدّل المسارات هنا فقط إذا اختلفت في تبويب Network بالمتصفح
  endpoints: {
    popular: "/api/query?page={page}&perPage=24&orderBy=totalViews&orderDirection=desc",
    latest: "/api/query?page={page}&perPage=24&orderBy=updatedAt&orderDirection=desc",
    search: "/api/query?page={page}&perPage=24&searchTerm={query}",
    detail: "/api/post?postSlug={slug}",
    chapters: "/api/chapters?postId={id}&skip=0&take=9999&order=desc",
    pages: "/api/chapter?chapterId={chapterId}",
  },

  headers: {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Referer: "https://azorafly.com/",
    Origin: "https://azorafly.com",
    Accept: "application/json, text/plain, */*",
  },
};

// دالة انتظار بسيطة لإعادة المحاولة
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// دالة جلب بيانات مع إعادة محاولة تلقائية لأخطاء Cloudflare / السيرفر (502, 503, 504, 429)
async function fetchJsonWithRetry(url, retries = 3, delayMs = 800) {
  let lastError;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: CONFIG.headers,
      });

      if ([429, 502, 503, 504].includes(response.status) && attempt < retries) {
        await sleep(delayMs * attempt);
        continue;
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} on ${url}`);
      }

      return await response.json();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await sleep(delayMs * attempt);
      }
    }
  }

  throw lastError || new Error(`Failed to fetch: ${url}`);
}

// تحويل الروابط النسبية للصور إلى روابط كاملة
function normalizeImageUrl(url) {
  if (!url) return "";
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (url.startsWith("//")) return `https:${url}`;
  return `${CONFIG.baseUrl}${url.startsWith("/") ? "" : "/"}${url}`;
}

// استخراج قائمة الأعمال بشكل مرن حسب هيكل الاستجابة
function extractSeriesList(payload) {
  const list =
    payload?.posts ||
    payload?.data?.posts ||
    payload?.data ||
    payload?.results ||
    (Array.isArray(payload) ? payload : []);

  return list
    .map((item) => {
      const slug = item.slug || item.postSlug || String(item.id || "");
      return {
        id: slug,
        slug,
        title: (item.postTitle || item.title || item.name || "").trim(),
        cover: normalizeImageUrl(
          item.featuredImage || item.cover || item.thumbnail || item.image
        ),
        url: `${CONFIG.baseUrl}/series/${slug}`,
      };
    })
    .filter((item) => item.id && item.title);
}

// تحويل حالة العمل لنص موحّد
function normalizeStatus(rawStatus) {
  const value = String(rawStatus || "").toLowerCase();
  if (value.includes("ongoing") || value.includes("مستمر")) return "Ongoing";
  if (value.includes("completed") || value.includes("مكتمل")) return "Completed";
  if (value.includes("hiatus") || value.includes("متوقف")) return "Hiatus";
  if (value.includes("dropped") || value.includes("cancelled")) return "Cancelled";
  return "Unknown";
}

// استخراج رقم الفصل (يدعم الفصول العشرية مثل 61.5)
function parseChapterNumber(chapter) {
  if (chapter.number !== undefined && chapter.number !== null) {
    const num = Number(chapter.number);
    if (!Number.isNaN(num)) return num;
  }
  const text = String(chapter.slug || chapter.title || "");
  const match = text.match(/(\d+(?:\.\d+)?)/);
  return match ? parseFloat(match[1]) : 0;
}

const AzoraFlyPlugin = {
  id: CONFIG.id,
  name: CONFIG.name,
  version: CONFIG.version,
  lang: CONFIG.lang,
  baseUrl: CONFIG.baseUrl,

  // 1. الأعمال الشائعة
  async popular(page = 1) {
    const path = CONFIG.endpoints.popular.replace("{page}", String(page));
    const data = await fetchJsonWithRetry(`${CONFIG.apiUrl}${path}`);
    return extractSeriesList(data);
  },

  // (اختياري) آخر التحديثات
  async latest(page = 1) {
    const path = CONFIG.endpoints.latest.replace("{page}", String(page));
    const data = await fetchJsonWithRetry(`${CONFIG.apiUrl}${path}`);
    return extractSeriesList(data);
  },

  // 2. البحث
  async search(query, page = 1) {
    const path = CONFIG.endpoints.search
      .replace("{page}", String(page))
      .replace("{query}", encodeURIComponent(query || ""));
    const data = await fetchJsonWithRetry(`${CONFIG.apiUrl}${path}`);
    return extractSeriesList(data);
  },

  // 3. تفاصيل العمل
  async detail(seriesIdOrUrl) {
    const slug = String(seriesIdOrUrl)
      .replace(/^https?:\/\/[^/]+\/series\//i, "")
      .replace(/\/+$/, "");

    const path = CONFIG.endpoints.detail.replace("{slug}", encodeURIComponent(slug));
    const payload = await fetchJsonWithRetry(`${CONFIG.apiUrl}${path}`);
    const post = payload?.post || payload?.data || payload || {};

    const genres = Array.isArray(post.genres)
      ? post.genres.map((g) => (typeof g === "string" ? g : g.name)).filter(Boolean)
      : [];

    return {
      id: String(post.id || slug),
      slug: post.slug || slug,
      title: (post.postTitle || post.title || "").trim(),
      cover: normalizeImageUrl(post.featuredImage || post.cover || post.image),
      description: String(post.postContent || post.description || post.summary || "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
      author: post.author || "",
      artist: post.artist || "",
      status: normalizeStatus(post.seriesStatus || post.status),
      genres,
      url: `${CONFIG.baseUrl}/series/${post.slug || slug}`,
    };
  },

  // 4. قائمة الفصول
  async chapters(seriesIdOrUrl) {
    const detailData = await this.detail(seriesIdOrUrl);
    const path = CONFIG.endpoints.chapters.replace(
      "{id}",
      encodeURIComponent(detailData.id)
    );
    const payload = await fetchJsonWithRetry(`${CONFIG.apiUrl}${path}`);

    const rawChapters =
      payload?.post?.chapters ||
      payload?.chapters ||
      payload?.data ||
      (Array.isArray(payload) ? payload : []);

    return rawChapters.map((ch) => {
      const number = parseChapterNumber(ch);
      const isLocked = Boolean(ch.isLocked || (ch.price && Number(ch.price) > 0));
      const baseTitle = ch.title ? `الفصل ${number} - ${ch.title}` : `الفصل ${number}`;

      return {
        id: String(ch.id || ch.slug),
        slug: ch.slug || String(ch.id),
        number,
        title: isLocked ? `🔒 ${baseTitle}` : baseTitle,
        date: ch.createdAt || ch.updatedAt || ch.date || "",
        isLocked,
        url: `${CONFIG.baseUrl}/series/${detailData.slug}/${ch.slug || ch.id}`,
      };
    });
  },

  // 5. صور صفحات الفصل
  async pageUrls(chapterIdOrUrl) {
    const chapterId = String(chapterIdOrUrl).split("/").filter(Boolean).pop();
    const path = CONFIG.endpoints.pages.replace(
      "{chapterId}",
      encodeURIComponent(chapterId)
    );
    const payload = await fetchJsonWithRetry(`${CONFIG.apiUrl}${path}`);

    const chapter = payload?.chapter || payload?.data || payload || {};
    const rawImages = chapter.images || chapter.pages || [];

    return rawImages
      .map((img) => {
        if (typeof img === "string") return normalizeImageUrl(img);
        return normalizeImageUrl(img?.url || img?.image || img?.src || "");
      })
      .filter(Boolean);
  },
};

// دعم التصدير بصيغة CommonJS و Global (عدّل السطرين حسب طريقة مصادرك الأخرى)
if (typeof module !== "undefined" && module.exports) {
  module.exports = AzoraFlyPlugin;
}
