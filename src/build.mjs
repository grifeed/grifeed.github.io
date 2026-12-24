// GRIFEED zero-dependency static site generator — Swiss-Editorial Edition.
// Generates balanced mobile-first & desktop editorial pages, TOC, RSS 2.0, sitemap, and search index.

import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  existsSync,
  readdirSync,
  cpSync
} from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  escapeHtml,
  escapeXml,
  validateHexColor,
  slugify,
  safeUrl,
  renderBlocks,
  extractToc,
  estimateReadingTime,
  formatDateId,
  formatRssDate
} from "./render-blocks.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const CONTENT_DIR = join(ROOT, "content");
const POSTS_DIR = join(CONTENT_DIR, "posts");
const MEDIA_DIR = join(ROOT, "media");
const ADMIN_DIR = join(ROOT, "admin");
const DIST_DIR = join(ROOT, "dist");

function readJson(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function writeOutput(relPath, content) {
  const fullPath = join(DIST_DIR, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

const ICONS = {
  home: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/></svg>`,
  grid: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg>`,
  search: `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
  user: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>`,
  sun: `<svg class="icon-sun" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
  moon: `<svg class="icon-moon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  share: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8h16v-8"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg>`,
  link: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  arrowLeft: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>`,
  arrowRight: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`,
  rss: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1" fill="currentColor"/></svg>`
};

function generateFaviconSvg(siteName, highlightHex) {
  const initial = escapeXml((siteName || "G").trim().charAt(0).toUpperCase() || "G");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" fill="#09090B"/>
  <text x="27" y="46" text-anchor="middle" fill="#FAFAFA" font-family="Georgia, serif" font-size="40" font-weight="700">${initial}</text>
  <rect x="44" y="39" width="7" height="7" fill="${highlightHex}"/>
</svg>\n`;
}

function generateOgDefaultSvg(siteName, tagline, highlightHex) {
  const safeName = escapeXml(siteName || "GRIFEED");
  const safeTag = escapeXml(tagline || "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">
  <rect width="1200" height="630" fill="#FFFFFF"/>
  <rect x="64" y="64" width="1072" height="2" fill="#09090B"/>
  <rect x="64" y="564" width="1072" height="2" fill="#E4E4E7"/>
  <text x="64" y="320" fill="#09090B" font-family="Georgia, serif" font-size="112" font-weight="700" letter-spacing="4">${safeName}</text>
  <rect x="64" y="356" width="84" height="5" fill="${highlightHex}"/>
  <text x="64" y="424" fill="#52525B" font-family="system-ui, -apple-system, sans-serif" font-size="30">${safeTag.slice(0, 68)}</text>
</svg>\n`;
}

function loadSettings() {
  const raw = readJson(join(CONTENT_DIR, "settings.json"), {});
  const siteUrl = String(raw.siteUrl || "https://grifeed.github.io").replace(/\/+$/, "");
  const featuresRaw = raw.features && typeof raw.features === "object" ? raw.features : {};
  return {
    siteName: String(raw.siteName || "GRIFEED").trim(),
    siteUrl,
    tagline: String(raw.tagline || "").trim(),
    description: String(raw.description || "").trim(),
    language: String(raw.language || "id").trim(),
    themeDefault: ["auto", "light", "dark"].includes(raw.themeDefault) ? raw.themeDefault : "auto",
    fontPairing: ["editorial", "modern", "classic"].includes(raw.fontPairing) ? raw.fontPairing : "editorial",
    accentLight: validateHexColor(raw.accentLight, "#09090B"),
    accentDark: validateHexColor(raw.accentDark, "#FAFAFA"),
    highlightLight: validateHexColor(raw.highlightLight, "#B91C1C"),
    highlightDark: validateHexColor(raw.highlightDark, "#EF4444"),
    ogImage: safeUrl(raw.ogImage, { allowRelative: true }) || "/assets/og-default.svg",
    footerNote: String(raw.footerNote || "").trim(),
    features: {
      showTagline: featuresRaw.showTagline !== false,
      showEditionDate: featuresRaw.showEditionDate !== false,
      showReadingTime: featuresRaw.showReadingTime !== false,
      showAuthorBox: featuresRaw.showAuthorBox !== false,
      showToc: featuresRaw.showToc !== false,
      showRelated: featuresRaw.showRelated !== false
    },
    author: {
      name: String(raw.author?.name || "Redaksi GRIFEED").trim(),
      role: String(raw.author?.role || "").trim(),
      bio: String(raw.author?.bio || "").trim(),
      avatar: safeUrl(raw.author?.avatar, { allowRelative: true })
    },
    about: {
      title: String(raw.about?.title || `Tentang ${raw.siteName || "GRIFEED"}`).trim(),
      lead: String(raw.about?.lead || "").trim(),
      blocks: Array.isArray(raw.about?.blocks) ? raw.about.blocks : []
    },
    social: raw.social && typeof raw.social === "object" ? raw.social : {},
    postsPerPage: Math.min(24, Math.max(4, Number(raw.postsPerPage) || 12))
  };
}

function loadCategories() {
  const raw = readJson(join(CONTENT_DIR, "categories.json"), []);
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const list = [];
  for (const item of raw) {
    if (!item || !item.name) continue;
    const slug = slugify(item.slug || item.name, "umum");
    if (seen.has(slug)) continue;
    seen.add(slug);
    list.push({
      slug,
      name: String(item.name).trim(),
      description: String(item.description || "").trim()
    });
  }
  return list;
}

function loadPosts(categoryMap) {
  if (!existsSync(POSTS_DIR)) return [];
  const files = readdirSync(POSTS_DIR).filter((f) => f.endsWith(".json"));
  const posts = [];
  const seenSlugs = new Set();

  for (const file of files) {
    let raw;
    try {
      raw = JSON.parse(readFileSync(join(POSTS_DIR, file), "utf8"));
    } catch (err) {
      console.warn(`[warn] Gagal membaca ${file}: ${err.message}`);
      continue;
    }
    if (!raw || raw.status !== "published") continue;
    const slug = slugify(raw.slug || file.replace(/\.json$/i, ""), "");
    if (!slug || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);

    const catSlug = slugify(raw.category || "", "");
    const category = categoryMap.get(catSlug) || (catSlug ? { slug: catSlug, name: raw.category, description: "" } : null);
    const tags = Array.isArray(raw.tags)
      ? [...new Set(raw.tags.map((t) => String(t).trim()).filter(Boolean))].map((name) => ({
          name,
          slug: slugify(name, "tag")
        }))
      : [];

    const coverSrc = safeUrl(raw.cover?.src, { allowRelative: true });
    const cover = coverSrc
      ? {
          src: coverSrc,
          alt: String(raw.cover?.alt || raw.title || "").trim(),
          width: Number(raw.cover?.width) > 0 ? Math.round(Number(raw.cover.width)) : 1200,
          height: Number(raw.cover?.height) > 0 ? Math.round(Number(raw.cover.height)) : 675
        }
      : null;

    const blocks = Array.isArray(raw.blocks) ? raw.blocks : [];
    const publishedAt = raw.publishedAt || new Date().toISOString();
    const updatedAt = raw.updatedAt || publishedAt;

    posts.push({
      slug,
      url: `/post/${slug}/`,
      title: String(raw.title || "Tanpa Judul").trim(),
      excerpt: String(raw.excerpt || "").trim(),
      category,
      tags,
      cover,
      featured: Boolean(raw.featured),
      publishedAt,
      updatedAt,
      readingTime: estimateReadingTime(blocks),
      blocks
    });
  }

  posts.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
  return posts;
}

function absoluteUrl(settings, pathOrUrl) {
  if (!pathOrUrl) return settings.siteUrl;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${settings.siteUrl}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
}

function getFontLinks(pairing) {
  if (pairing === "modern") {
    return `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">`;
  }
  if (pairing === "classic") {
    return `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400..700;1,6..72,400..600&display=swap" rel="stylesheet">`;
  }
  return `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Newsreader:ital,opsz,wght@0,6..72,400..700;1,6..72,400..500&display=swap" rel="stylesheet">`;
}

function renderSocialLinks(social) {
  const entries = [
    ["email", "Email", (v) => (v.startsWith("mailto:") ? v : `mailto:${v}`)],
    ["instagram", "Instagram", (v) => (v.startsWith("http") ? v : `https://instagram.com/${v.replace(/^@/, "")}`)],
    ["x", "X", (v) => (v.startsWith("http") ? v : `https://x.com/${v.replace(/^@/, "")}`)],
    ["threads", "Threads", (v) => (v.startsWith("http") ? v : `https://www.threads.net/@${v.replace(/^@/, "")}`)],
    ["youtube", "YouTube", (v) => v],
    ["linkedin", "LinkedIn", (v) => v],
    ["github", "GitHub", (v) => (v.startsWith("http") ? v : `https://github.com/${v.replace(/^@/, "")}`)]
  ];
  return entries
    .map(([key, label, format]) => {
      const raw = String(social?.[key] ?? "").trim();
      if (!raw) return "";
      const href = safeUrl(format(raw));
      if (!href) return "";
      const isMail = href.startsWith("mailto:");
      return `<a href="${escapeHtml(href)}" class="footer-link"${isMail ? "" : ` target="_blank" rel="noopener noreferrer"`}>${escapeHtml(label)}</a>`;
    })
    .filter(Boolean)
    .join("");
}

function renderLayout({
  settings,
  title,
  description,
  canonicalPath,
  ogImage,
  ogType = "website",
  activeNav = "home",
  showProgress = false,
  jsonLd = null,
  bodyHtml
}) {
  const fullTitle = title ? `${title} — ${settings.siteName}` : `${settings.siteName}${settings.tagline ? ` — ${settings.tagline}` : ""}`;
  const desc = description || settings.description || settings.tagline || settings.siteName;
  const canonicalUrl = absoluteUrl(settings, canonicalPath || "/");
  const imageUrl = absoluteUrl(settings, ogImage || settings.ogImage);

  const themeBootstrap = `(function(){try{var s=localStorage.getItem('grifeed_theme');var d='${settings.themeDefault}';var m=document.querySelector('meta[name="color-scheme"]');if(s==='light'||s==='dark'){if(m)m.content=s;document.documentElement.dataset.theme=s;}else if(d==='light'||d==='dark'){if(m)m.content=d;document.documentElement.dataset.theme=d;}else{if(m)m.content='light dark';document.documentElement.dataset.theme=window.matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';}}catch(e){}})();`;

  const socialLinks = renderSocialLinks(settings.social);

  return `<!doctype html>
<html lang="${escapeHtml(settings.language)}" data-default-theme="${escapeHtml(settings.themeDefault)}" data-font="${escapeHtml(settings.fontPairing)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(fullTitle)}</title>
  <meta name="description" content="${escapeHtml(desc)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <link rel="alternate" type="application/rss+xml" title="${escapeHtml(settings.siteName)} RSS Feed" href="/rss.xml">
  <meta property="og:site_name" content="${escapeHtml(settings.siteName)}">
  <meta property="og:type" content="${escapeHtml(ogType)}">
  <meta property="og:title" content="${escapeHtml(title || settings.siteName)}">
  <meta property="og:description" content="${escapeHtml(desc)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(imageUrl)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title || settings.siteName)}">
  <meta name="twitter:description" content="${escapeHtml(desc)}">
  <meta name="twitter:image" content="${escapeHtml(imageUrl)}">
  <meta name="theme-color" content="#FFFFFF" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#09090B" media="(prefers-color-scheme: dark)">
  ${getFontLinks(settings.fontPairing)}
  <style>:root{--accent:${settings.accentLight};--highlight:${settings.highlightLight};}[data-theme="dark"]{--accent:${settings.accentDark};--highlight:${settings.highlightDark};}</style>
  <script>${themeBootstrap}</script>
  <link rel="stylesheet" href="/assets/styles.css">
  ${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>` : ""}
</head>
<body>
  <a class="skip-link" href="#main">Lewati ke konten</a>
  ${showProgress ? `<div class="reading-progress" aria-hidden="true"><div class="reading-progress-bar" id="reading-progress-bar"></div></div>` : ""}

  <header class="site-header">
    <div class="container header-inner">
      <a href="/" class="brand" aria-label="${escapeHtml(settings.siteName)} Beranda">
        <span class="brand-word">${escapeHtml(settings.siteName)}</span><span class="brand-mark" aria-hidden="true">.</span>
      </a>

      <nav class="desktop-nav" aria-label="Navigasi utama">
        <a href="/"${activeNav === "home" ? ` aria-current="page"` : ""}>Beranda</a>
        <a href="/kategori/"${activeNav === "categories" ? ` aria-current="page"` : ""}>Indeks</a>
        <a href="/tentang/"${activeNav === "about" ? ` aria-current="page"` : ""}>Tentang</a>
      </nav>

      <div class="header-actions">
        <a href="/cari/" class="icon-btn" aria-label="Cari artikel"${activeNav === "search" ? ` aria-current="page"` : ""}>${ICONS.search}</a>
        <button type="button" class="icon-btn theme-toggle" data-theme-toggle aria-label="Ubah tema terang atau gelap">
          ${ICONS.sun}${ICONS.moon}
        </button>
      </div>
    </div>
  </header>

  <main id="main" class="site-main">
    ${bodyHtml}
  </main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <div class="footer-left">
        <a href="/" class="footer-brand">${escapeHtml(settings.siteName)}<span class="brand-mark">.</span></a>
        ${settings.footerNote ? `<p class="footer-note">${escapeHtml(settings.footerNote)}</p>` : ""}
      </div>
      <div class="footer-links">
        <a href="/kategori/" class="footer-link">Indeks</a>
        <a href="/tentang/" class="footer-link">Tentang</a>
        <a href="/rss.xml" class="footer-link">${ICONS.rss}<span>RSS</span></a>
        ${socialLinks}
      </div>
      <p class="footer-copy">© ${new Date().getFullYear()} ${escapeHtml(settings.siteName)}</p>
    </div>
  </footer>

  <nav class="bottom-nav" aria-label="Navigasi mobile">
    <a href="/" class="bottom-nav-item"${activeNav === "home" ? ` aria-current="page"` : ""}>
      ${ICONS.home}<span>Beranda</span>
    </a>
    <a href="/kategori/" class="bottom-nav-item"${activeNav === "categories" ? ` aria-current="page"` : ""}>
      ${ICONS.grid}<span>Indeks</span>
    </a>
    <a href="/cari/" class="bottom-nav-item"${activeNav === "search" ? ` aria-current="page"` : ""}>
      ${ICONS.search}<span>Cari</span>
    </a>
    <a href="/tentang/" class="bottom-nav-item"${activeNav === "about" ? ` aria-current="page"` : ""}>
      ${ICONS.user}<span>Tentang</span>
    </a>
  </nav>

  <div class="toast" id="toast" role="status" aria-live="polite" hidden></div>
  <script src="/assets/app.js" defer></script>
</body>
</html>\n`;
}

function renderStoryRow(post, settings) {
  const thumb = post.cover
    ? `<a href="${escapeHtml(post.url)}" class="story-row-media" tabindex="-1" aria-hidden="true">
         <img src="${escapeHtml(post.cover.src)}" alt="${escapeHtml(post.cover.alt)}" width="${post.cover.width}" height="${post.cover.height}" loading="lazy" decoding="async">
       </a>`
    : "";

  const metaParts = [
    post.category ? `<a href="/kategori/${escapeHtml(post.category.slug)}/" class="meta-cat">${escapeHtml(post.category.name)}</a>` : "",
    `<time datetime="${escapeHtml(post.publishedAt)}">${escapeHtml(formatDateId(post.publishedAt))}</time>`,
    settings.features.showReadingTime ? `<span>${post.readingTime} mnt baca</span>` : ""
  ].filter(Boolean);

  return `<article class="story-row${post.cover ? "" : " no-media"}">
    <div class="story-row-body">
      <div class="meta-line">${metaParts.join(`<span class="sep">·</span>`)}</div>
      <h3 class="story-row-title"><a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a></h3>
      ${post.excerpt ? `<p class="story-row-excerpt">${escapeHtml(post.excerpt)}</p>` : ""}
    </div>
    ${thumb}
  </article>`;
}

function renderLeadStory(post, settings) {
  const media = post.cover
    ? `<a href="${escapeHtml(post.url)}" class="lead-media" tabindex="-1" aria-hidden="true">
         <img src="${escapeHtml(post.cover.src)}" alt="${escapeHtml(post.cover.alt)}" width="${post.cover.width}" height="${post.cover.height}" fetchpriority="high" decoding="sync">
       </a>`
    : "";
  const metaParts = [
    `<span class="meta-lead-flag">Utama</span>`,
    post.category ? `<a href="/kategori/${escapeHtml(post.category.slug)}/" class="meta-cat">${escapeHtml(post.category.name)}</a>` : "",
    `<time datetime="${escapeHtml(post.publishedAt)}">${escapeHtml(formatDateId(post.publishedAt, { long: true }))}</time>`,
    settings.features.showReadingTime ? `<span>${post.readingTime} mnt baca</span>` : ""
  ].filter(Boolean);

  return `<article class="lead-story">
    ${media}
    <div class="lead-body">
      <div class="meta-line">${metaParts.join(`<span class="sep">·</span>`)}</div>
      <h2 class="lead-title"><a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a></h2>
      ${post.excerpt ? `<p class="lead-excerpt">${escapeHtml(post.excerpt)}</p>` : ""}
      <a href="${escapeHtml(post.url)}" class="read-link">Baca selengkapnya ${ICONS.arrowRight}</a>
    </div>
  </article>`;
}

function renderCategoryTabs(categories, activeSlug = "all") {
  if (!categories.length) return "";
  const tabs = [
    `<a href="/" class="tab-link"${activeSlug === "all" ? ` aria-current="page"` : ""}>Semua</a>`,
    ...categories.map(
      (cat) => `<a href="/kategori/${escapeHtml(cat.slug)}/" class="tab-link"${activeSlug === cat.slug ? ` aria-current="page"` : ""}>${escapeHtml(cat.name)}</a>`
    )
  ];
  return `<nav class="category-tabs" aria-label="Filter kategori">${tabs.join("")}</nav>`;
}

function renderSidebar(settings, categories, posts) {
  const catCounts = new Map();
  const tagMap = new Map();
  for (const p of posts) {
    if (p.category) catCounts.set(p.category.slug, (catCounts.get(p.category.slug) || 0) + 1);
    for (const t of p.tags) {
      if (!tagMap.has(t.slug)) tagMap.set(t.slug, { name: t.name, count: 0 });
      tagMap.get(t.slug).count++;
    }
  }
  const topTags = [...tagMap.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 12);

  return `<aside class="editorial-rail" aria-label="Indeks publikasi">
    <section class="rail-block">
      <h2 class="rail-title">Rubrik</h2>
      <ul class="rail-list">
        ${categories
          .map(
            (cat) => `<li><a href="/kategori/${escapeHtml(cat.slug)}/"><span>${escapeHtml(cat.name)}</span><span class="rail-count">${catCounts.get(cat.slug) || 0}</span></a></li>`
          )
          .join("")}
      </ul>
    </section>

    ${topTags.length
      ? `<section class="rail-block">
           <h2 class="rail-title">Topik</h2>
           <div class="rail-tags">
             ${topTags.map(([slug, t]) => `<a href="/tag/${escapeHtml(slug)}/" class="tag-inline">#${escapeHtml(t.name)}</a>`).join("")}
           </div>
         </section>`
      : ""}

    <section class="rail-block">
      <h2 class="rail-title">Tentang</h2>
      <p class="rail-copy">${escapeHtml(settings.description || settings.about.lead || "")}</p>
      <div class="rail-links">
        <a href="/tentang/">Profil lengkap ${ICONS.arrowRight}</a>
        <a href="/rss.xml">${ICONS.rss} Berlangganan RSS</a>
      </div>
    </section>
  </aside>`;
}

function renderPagination(currentPage, totalPages) {
  if (totalPages <= 1) return "";
  const prevHref = currentPage === 2 ? "/" : `/halaman/${currentPage - 1}/`;
  const nextHref = `/halaman/${currentPage + 1}/`;
  return `<nav class="pagination" aria-label="Navigasi halaman">
    ${currentPage > 1 ? `<a href="${prevHref}" class="page-btn">${ICONS.arrowLeft}<span>Terbaru</span></a>` : `<span></span>`}
    <span class="page-indicator">${currentPage} / ${totalPages}</span>
    ${currentPage < totalPages ? `<a href="${nextHref}" class="page-btn"><span>Berikutnya</span>${ICONS.arrowRight}</a>` : `<span></span>`}
  </nav>`;
}

function buildHomePages(settings, categories, posts) {
  const perPage = settings.postsPerPage;
  const featuredPost = posts.find((p) => p.featured) || posts[0] || null;
  const restPosts = featuredPost ? posts.filter((p) => p.slug !== featuredPost.slug) : [];
  const totalPages = Math.max(1, Math.ceil(restPosts.length / perPage));
  const editionDate = formatDateId(posts[0]?.publishedAt || new Date().toISOString(), { long: true });

  for (let page = 1; page <= totalPages; page++) {
    const start = (page - 1) * perPage;
    const slice = restPosts.slice(start, start + perPage);
    const isFirst = page === 1;
    const canonicalPath = isFirst ? "/" : `/halaman/${page}/`;

    const masthead = isFirst && (settings.features.showTagline || settings.features.showEditionDate)
      ? `<div class="masthead-bar">
           <h1 class="sr-only">${escapeHtml(settings.siteName)}</h1>
           ${settings.features.showTagline && settings.tagline ? `<p class="masthead-tagline">${escapeHtml(settings.tagline)}</p>` : `<span></span>`}
           ${settings.features.showEditionDate ? `<p class="masthead-date">Edisi ${escapeHtml(editionDate)}</p>` : ""}
         </div>`
      : isFirst
      ? `<h1 class="sr-only">${escapeHtml(settings.siteName)}</h1>`
      : `<header class="archive-header"><h1 class="archive-title">Arsip — Halaman ${page}</h1></header>`;

    const feedHtml = slice.length > 0
      ? `<section class="feed-block" aria-label="Tulisan terbaru">
           <div class="section-rule">
             <h2 class="section-label">${isFirst ? "Terbaru" : "Daftar Tulisan"}</h2>
             <span class="section-count">${restPosts.length} arsip</span>
           </div>
           <div class="story-list">
             ${slice.map((p) => renderStoryRow(p, settings)).join("\n")}
           </div>
         </section>`
      : (!featuredPost
        ? `<div class="empty-state"><p>Belum ada artikel yang diterbitkan.</p><p class="empty-sub">Buka <a href="/admin/">panel Admin</a> untuk mulai menulis.</p></div>`
        : "");

    const bodyHtml = `<div class="container page-container">
      ${masthead}
      ${renderCategoryTabs(categories, "all")}
      <div class="home-layout">
        <div class="home-main">
          ${isFirst && featuredPost ? renderLeadStory(featuredPost, settings) : ""}
          ${feedHtml}
          ${renderPagination(page, totalPages)}
        </div>
        ${renderSidebar(settings, categories, posts)}
      </div>
    </div>`;

    writeOutput(
      isFirst ? "index.html" : `halaman/${page}/index.html`,
      renderLayout({
        settings,
        title: isFirst ? "" : `Halaman ${page}`,
        canonicalPath,
        activeNav: "home",
        jsonLd: isFirst
          ? {
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: settings.siteName,
              description: settings.description || settings.tagline,
              url: `${settings.siteUrl}/`
            }
          : null,
        bodyHtml
      })
    );
  }
}

function buildPostPages(settings, posts) {
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const newerPost = i > 0 ? posts[i - 1] : null;
    const olderPost = i < posts.length - 1 ? posts[i + 1] : null;
    const related = settings.features.showRelated
      ? posts
          .filter((p) => p.slug !== post.slug && (p.category?.slug === post.category?.slug || p.tags.some((t) => post.tags.some((pt) => pt.slug === t.slug))))
          .slice(0, 3)
      : [];

    const tocItems = settings.features.showToc ? extractToc(post.blocks) : [];
    const tocHtml = tocItems.length >= 2
      ? `<details class="article-toc">
           <summary>Daftar Isi (${tocItems.length})</summary>
           <ol>
             ${tocItems.map((it) => `<li class="toc-lv-${it.level}"><a href="#${escapeHtml(it.id)}">${escapeHtml(it.text)}</a></li>`).join("")}
           </ol>
         </details>`
      : "";

    const coverHtml = post.cover
      ? `<figure class="article-cover">
           <img src="${escapeHtml(post.cover.src)}" alt="${escapeHtml(post.cover.alt)}" width="${post.cover.width}" height="${post.cover.height}" fetchpriority="high" decoding="sync">
         </figure>`
      : "";

    const articleFullUrl = absoluteUrl(settings, post.url);
    const waShare = `https://wa.me/?text=${encodeURIComponent(`${post.title} — ${articleFullUrl}`)}`;
    const xShare = `https://x.com/intent/tweet?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(articleFullUrl)}`;

    const shareInline = `<div class="share-inline" aria-label="Bagikan artikel">
      <button type="button" class="share-chip" data-native-share data-share-title="${escapeHtml(post.title)}" data-share-text="${escapeHtml(post.excerpt || post.title)}" data-share-url="${escapeHtml(articleFullUrl)}">${ICONS.share}<span>Bagikan</span></button>
      <button type="button" class="share-chip" data-copy-url="${escapeHtml(articleFullUrl)}">${ICONS.link}<span>Salin</span></button>
    </div>`;

    const authorHtml = settings.features.showAuthorBox
      ? `<div class="byline-row">
           <div class="byline-person">
             ${settings.author.avatar ? `<img class="author-avatar" src="${escapeHtml(settings.author.avatar)}" alt="${escapeHtml(settings.author.name)}" width="36" height="36" decoding="async">` : `<span class="author-monogram" aria-hidden="true">${escapeHtml(settings.author.name.charAt(0).toUpperCase())}</span>`}
             <div>
               <p class="author-name">${escapeHtml(settings.author.name)}</p>
               ${settings.author.role ? `<p class="author-role">${escapeHtml(settings.author.role)}</p>` : ""}
             </div>
           </div>
           ${shareInline}
         </div>`
      : `<div class="byline-row">${shareInline}</div>`;

    const tagHtml = post.tags.length
      ? `<div class="tag-row" aria-label="Topik">${post.tags
          .map((t) => `<a href="/tag/${escapeHtml(t.slug)}/" class="tag-inline">#${escapeHtml(t.name)}</a>`)
          .join("")}</div>`
      : "";

    const shareFooter = `<section class="share-panel" aria-label="Sebarkan tulisan">
      <span class="share-panel-label">Bagikan tulisan</span>
      <div class="share-panel-btns">
        <button type="button" class="btn-outline" data-native-share data-share-title="${escapeHtml(post.title)}" data-share-text="${escapeHtml(post.excerpt || post.title)}" data-share-url="${escapeHtml(articleFullUrl)}">${ICONS.share}<span>Bagikan</span></button>
        <a href="${escapeHtml(waShare)}" class="btn-outline" target="_blank" rel="noopener noreferrer">WhatsApp</a>
        <a href="${escapeHtml(xShare)}" class="btn-outline" target="_blank" rel="noopener noreferrer">X</a>
        <button type="button" class="btn-outline" data-copy-url="${escapeHtml(articleFullUrl)}">${ICONS.link}<span>Salin Tautan</span></button>
      </div>
    </section>`;

    // Balanced prev/next (never leaves an awkward empty left column)
    let navHtml = "";
    if (newerPost && olderPost) {
      navHtml = `<nav class="post-nav" aria-label="Navigasi antar artikel">
        <a href="${escapeHtml(newerPost.url)}" class="post-nav-item"><span class="post-nav-label">${ICONS.arrowLeft} Lebih baru</span><span class="post-nav-title">${escapeHtml(newerPost.title)}</span></a>
        <a href="${escapeHtml(olderPost.url)}" class="post-nav-item is-next"><span class="post-nav-label">Sebelumnya ${ICONS.arrowRight}</span><span class="post-nav-title">${escapeHtml(olderPost.title)}</span></a>
      </nav>`;
    } else if (newerPost || olderPost) {
      const target = newerPost || olderPost;
      const isNewer = Boolean(newerPost);
      navHtml = `<nav class="post-nav is-single" aria-label="Navigasi antar artikel">
        <a href="${escapeHtml(target.url)}" class="post-nav-item">
          <span class="post-nav-label">${isNewer ? `${ICONS.arrowLeft} Lebih baru` : `Tulisan sebelumnya ${ICONS.arrowRight}`}</span>
          <span class="post-nav-title">${escapeHtml(target.title)}</span>
        </a>
      </nav>`;
    }

    const relatedHtml = related.length
      ? `<section class="related-block" aria-label="Bacaan terkait">
           <div class="section-rule"><h2 class="section-label">Bacaan Terkait</h2></div>
           <div class="story-list">${related.map((p) => renderStoryRow(p, settings)).join("\n")}</div>
         </section>`
      : "";

    const metaTop = [
      post.category ? `<a href="/kategori/${escapeHtml(post.category.slug)}/" class="meta-cat">${escapeHtml(post.category.name)}</a>` : "",
      `<time datetime="${escapeHtml(post.publishedAt)}">${escapeHtml(formatDateId(post.publishedAt, { long: true }))}</time>`,
      settings.features.showReadingTime ? `<span>${post.readingTime} menit baca</span>` : ""
    ].filter(Boolean);

    const bodyHtml = `<article class="container article-container">
      <header class="article-header">
        <div class="meta-line">${metaTop.join(`<span class="sep">·</span>`)}</div>
        <h1 class="article-title">${escapeHtml(post.title)}</h1>
        ${post.excerpt ? `<p class="article-excerpt">${escapeHtml(post.excerpt)}</p>` : ""}
        ${authorHtml}
      </header>

      ${coverHtml}
      ${tocHtml}

      <div class="prose">
        ${renderBlocks(post.blocks, { eagerFirstImage: !post.cover })}
      </div>

      ${tagHtml}
      ${shareFooter}
      ${navHtml}
      ${relatedHtml}
    </article>`;

    const jsonLd = {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: post.title,
      description: post.excerpt || settings.description,
      image: [absoluteUrl(settings, post.cover?.src || settings.ogImage)],
      datePublished: post.publishedAt,
      dateModified: post.updatedAt,
      author: { "@type": "Person", name: settings.author.name },
      publisher: { "@type": "Organization", name: settings.siteName },
      mainEntityOfPage: articleFullUrl
    };

    writeOutput(
      `post/${post.slug}/index.html`,
      renderLayout({
        settings,
        title: post.title,
        description: post.excerpt || settings.description,
        canonicalPath: post.url,
        ogImage: post.cover?.src || settings.ogImage,
        ogType: "article",
        activeNav: "home",
        showProgress: true,
        jsonLd,
        bodyHtml
      })
    );
  }
}

function buildCategoryPages(settings, categories, posts) {
  const counts = new Map();
  for (const post of posts) {
    if (post.category) counts.set(post.category.slug, (counts.get(post.category.slug) || 0) + 1);
  }

  const allCats = [...categories];
  const known = new Set(allCats.map((c) => c.slug));
  for (const post of posts) {
    if (post.category && !known.has(post.category.slug)) {
      known.add(post.category.slug);
      allCats.push(post.category);
    }
  }

  const indexList = allCats.length
    ? `<div class="index-list">
         ${allCats
           .map(
             (cat) => `<a href="/kategori/${escapeHtml(cat.slug)}/" class="index-row">
               <div class="index-row-main">
                 <h2>${escapeHtml(cat.name)}</h2>
                 ${cat.description ? `<p>${escapeHtml(cat.description)}</p>` : ""}
               </div>
               <span class="index-row-count">${counts.get(cat.slug) || 0} tulisan</span>
             </a>`
           )
           .join("\n")}
       </div>`
    : `<div class="empty-state"><p>Belum ada rubrik.</p></div>`;

  writeOutput(
    "kategori/index.html",
    renderLayout({
      settings,
      title: "Indeks & Rubrik",
      description: `Arsip lengkap tulisan berdasarkan rubrik di ${settings.siteName}.`,
      canonicalPath: "/kategori/",
      activeNav: "categories",
      bodyHtml: `<div class="container page-container">
        <div class="narrow-layout">
          <header class="archive-header">
            <h1 class="archive-title">Indeks</h1>
            <p class="archive-sub">${posts.length} tulisan terbit dalam ${allCats.length} rubrik.</p>
          </header>
          ${indexList}
        </div>
      </div>`
    })
  );

  for (const cat of allCats) {
    const filtered = posts.filter((p) => p.category?.slug === cat.slug);
    writeOutput(
      `kategori/${cat.slug}/index.html`,
      renderLayout({
        settings,
        title: cat.name,
        description: cat.description || `Arsip tulisan dalam rubrik ${cat.name}.`,
        canonicalPath: `/kategori/${cat.slug}/`,
        activeNav: "categories",
        bodyHtml: `<div class="container page-container">
          <header class="archive-header">
            <span class="meta-cat">Rubrik</span>
            <h1 class="archive-title">${escapeHtml(cat.name)}</h1>
            ${cat.description ? `<p class="archive-sub">${escapeHtml(cat.description)}</p>` : ""}
          </header>
          ${renderCategoryTabs(allCats, cat.slug)}
          <div class="home-layout">
            <div class="home-main">
              ${filtered.length
                ? `<div class="story-list">${filtered.map((p) => renderStoryRow(p, settings)).join("\n")}</div>`
                : `<div class="empty-state"><p>Belum ada tulisan pada rubrik ini.</p></div>`}
            </div>
            ${renderSidebar(settings, allCats, posts)}
          </div>
        </div>`
      })
    );
  }
}

function buildTagPages(settings, categories, posts) {
  const tagMap = new Map();
  for (const post of posts) {
    for (const tag of post.tags) {
      if (!tagMap.has(tag.slug)) tagMap.set(tag.slug, { name: tag.name, posts: [] });
      tagMap.get(tag.slug).posts.push(post);
    }
  }

  for (const [slug, data] of tagMap.entries()) {
    writeOutput(
      `tag/${slug}/index.html`,
      renderLayout({
        settings,
        title: `#${data.name}`,
        description: `Tulisan dengan topik #${data.name} di ${settings.siteName}.`,
        canonicalPath: `/tag/${slug}/`,
        activeNav: "categories",
        bodyHtml: `<div class="container page-container">
          <header class="archive-header">
            <span class="meta-cat">Topik</span>
            <h1 class="archive-title">#${escapeHtml(data.name)}</h1>
            <p class="archive-sub">${data.posts.length} tulisan ditemukan.</p>
          </header>
          <div class="home-layout">
            <div class="home-main">
              <div class="story-list">${data.posts.map((p) => renderStoryRow(p, settings)).join("\n")}</div>
            </div>
            ${renderSidebar(settings, categories, posts)}
          </div>
        </div>`
      })
    );
  }
}

function buildSearchPage(settings, posts) {
  const index = posts.map((p) => ({
    slug: p.slug,
    url: p.url,
    title: p.title,
    excerpt: p.excerpt,
    category: p.category ? p.category.name : "",
    tags: p.tags.map((t) => t.name),
    date: formatDateId(p.publishedAt),
    readingTime: p.readingTime,
    cover: p.cover ? p.cover.src : ""
  }));
  writeOutput("search-index.json", JSON.stringify(index));

  writeOutput(
    "cari/index.html",
    renderLayout({
      settings,
      title: "Cari",
      description: `Cari arsip tulisan, rubrik, atau topik di ${settings.siteName}.`,
      canonicalPath: "/cari/",
      activeNav: "search",
      bodyHtml: `<div class="container page-container">
        <div class="narrow-layout">
          <header class="archive-header">
            <h1 class="archive-title">Cari Arsip</h1>
            <p class="archive-sub">Temukan tulisan berdasarkan judul, ringkasan, rubrik, atau topik.</p>
          </header>
          <form class="search-form" role="search" onsubmit="return false;">
            <label for="search-input" class="sr-only">Kata kunci pencarian</label>
            <span class="search-form-icon">${ICONS.search}</span>
            <input id="search-input" type="search" placeholder="Ketik kata kunci..." autocomplete="off" enterkeyhint="search" autofocus>
          </form>
          <p class="search-status" id="search-status" aria-live="polite"></p>
          <div class="story-list" id="search-results"></div>
        </div>
      </div>`
    })
  );
}

function buildAboutPage(settings) {
  const authorBlock = settings.author.bio
    ? `<section class="author-card">
         ${settings.author.avatar ? `<img class="author-avatar-lg" src="${escapeHtml(settings.author.avatar)}" alt="${escapeHtml(settings.author.name)}" width="56" height="56" decoding="async">` : `<span class="author-monogram-lg" aria-hidden="true">${escapeHtml(settings.author.name.charAt(0).toUpperCase())}</span>`}
         <div>
           <p class="author-card-name">${escapeHtml(settings.author.name)}</p>
           ${settings.author.role ? `<p class="author-card-role">${escapeHtml(settings.author.role)}</p>` : ""}
           <p class="author-card-bio">${escapeHtml(settings.author.bio)}</p>
         </div>
       </section>`
    : "";

  const bodyHtml = `<article class="container article-container">
    <header class="article-header">
      <span class="meta-cat">Profil</span>
      <h1 class="article-title">${escapeHtml(settings.about.title)}</h1>
      ${settings.about.lead ? `<p class="article-excerpt">${escapeHtml(settings.about.lead)}</p>` : ""}
    </header>
    <div class="prose">
      ${renderBlocks(settings.about.blocks)}
    </div>
    ${authorBlock}
  </article>`;

  writeOutput(
    "tentang/index.html",
    renderLayout({
      settings,
      title: "Tentang",
      description: settings.about.lead || settings.description,
      canonicalPath: "/tentang/",
      activeNav: "about",
      bodyHtml
    })
  );
}

function build404Page(settings) {
  writeOutput(
    "404.html",
    renderLayout({
      settings,
      title: "Halaman Tidak Ditemukan",
      description: "Halaman yang Anda cari tidak tersedia.",
      canonicalPath: "/404.html",
      activeNav: "",
      bodyHtml: `<div class="container page-container">
        <div class="empty-state">
          <p class="error-code">404</p>
          <h1>Halaman tidak ditemukan</h1>
          <p class="empty-sub">Tautan mungkin sudah dipindahkan atau tidak tersedia.</p>
          <a href="/" class="btn-outline">Kembali ke beranda ${ICONS.arrowRight}</a>
        </div>
      </div>`
    })
  );
}

function buildRss(settings, posts) {
  const items = posts.slice(0, 30).map((p) => {
    const link = absoluteUrl(settings, p.url);
    return `  <item>
    <title>${escapeXml(p.title)}</title>
    <link>${escapeXml(link)}</link>
    <guid isPermaLink="true">${escapeXml(link)}</guid>
    <pubDate>${escapeXml(formatRssDate(p.publishedAt))}</pubDate>
    <description>${escapeXml(p.excerpt || p.title)}</description>
    ${p.category ? `<category>${escapeXml(p.category.name)}</category>` : ""}
  </item>`;
  });

  writeOutput(
    "rss.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${escapeXml(settings.siteName)}</title>
  <link>${escapeXml(`${settings.siteUrl}/`)}</link>
  <description>${escapeXml(settings.description || settings.tagline || settings.siteName)}</description>
  <language>${escapeXml(settings.language)}</language>
  <lastBuildDate>${escapeXml(formatRssDate(posts[0]?.publishedAt || new Date().toISOString()))}</lastBuildDate>
  <atom:link href="${escapeXml(`${settings.siteUrl}/rss.xml`)}" rel="self" type="application/rss+xml" />
${items.join("\n")}
</channel>
</rss>\n`
  );
}

function buildSitemapAndRobots(settings, categories, posts) {
  const urls = [
    { loc: "/", lastmod: posts[0]?.updatedAt || new Date().toISOString() },
    { loc: "/kategori/", lastmod: posts[0]?.updatedAt || new Date().toISOString() },
    { loc: "/tentang/", lastmod: posts[0]?.updatedAt || new Date().toISOString() },
    ...categories.map((c) => ({ loc: `/kategori/${c.slug}/`, lastmod: "" })),
    ...posts.map((p) => ({ loc: p.url, lastmod: p.updatedAt || p.publishedAt }))
  ];

  writeOutput(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map((u) => {
    const loc = escapeXml(absoluteUrl(settings, u.loc));
    const datePart = u.lastmod ? `<lastmod>${escapeXml(new Date(u.lastmod).toISOString().slice(0, 10))}</lastmod>` : "";
    return `  <url><loc>${loc}</loc>${datePart}</url>`;
  })
  .join("\n")}
</urlset>\n`
  );

  writeOutput(
    "robots.txt",
    `User-agent: *
Allow: /
Disallow: /admin/

Sitemap: ${settings.siteUrl}/sitemap.xml\n`
  );
}

function build() {
  const startedAt = Date.now();
  const settings = loadSettings();
  const categories = loadCategories();
  const categoryMap = new Map(categories.map((c) => [c.slug, c]));
  const posts = loadPosts(categoryMap);

  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(DIST_DIR, { recursive: true });

  writeOutput(".nojekyll", "");
  writeOutput("assets/styles.css", readFileSync(join(__dirname, "styles.css"), "utf8"));
  writeOutput("assets/app.js", readFileSync(join(__dirname, "app.js"), "utf8"));
  writeOutput("assets/favicon.svg", generateFaviconSvg(settings.siteName, settings.highlightLight));
  writeOutput("assets/og-default.svg", generateOgDefaultSvg(settings.siteName, settings.tagline, settings.highlightLight));

  if (existsSync(MEDIA_DIR)) {
    cpSync(MEDIA_DIR, join(DIST_DIR, "media"), { recursive: true });
  }
  if (existsSync(ADMIN_DIR)) {
    cpSync(ADMIN_DIR, join(DIST_DIR, "admin"), { recursive: true });
  }

  buildHomePages(settings, categories, posts);
  buildPostPages(settings, posts);
  buildCategoryPages(settings, categories, posts);
  buildTagPages(settings, categories, posts);
  buildSearchPage(settings, posts);
  buildAboutPage(settings);
  build404Page(settings);
  buildRss(settings, posts);
  buildSitemapAndRobots(settings, categories, posts);

  console.log(
    `[GRIFEED] Build selesai dalam ${Date.now() - startedAt}ms — ${posts.length} artikel terbit, ${categories.length} rubrik.`
  );
}

build();
