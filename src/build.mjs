// GRIFEED zero-dependency static site generator.
// Reads content/*.json, renders safe semantic HTML, RSS 2.0, sitemap, search index, and copies assets.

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

// Inline SVG icons (sharp, zero extra requests)
const ICONS = {
  home: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/></svg>`,
  grid: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`,
  search: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
  user: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>`,
  sun: `<svg class="icon-sun" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
  moon: `<svg class="icon-moon" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  share: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>`,
  link: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  arrowLeft: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>`,
  arrowRight: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`,
  rss: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1" fill="currentColor"/></svg>`
};

function generateFaviconSvg(siteName, accentHex) {
  const initial = escapeXml((siteName || "G").trim().charAt(0).toUpperCase() || "G");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="16" fill="#161614"/>
  <circle cx="48" cy="16" r="7" fill="${accentHex}"/>
  <text x="32" y="45" text-anchor="middle" fill="#FAFAF8" font-family="system-ui, -apple-system, sans-serif" font-size="34" font-weight="800">${initial}</text>
</svg>\n`;
}

function generateOgDefaultSvg(siteName, tagline, accentHex) {
  const safeName = escapeXml(siteName || "GRIFEED");
  const safeTag = escapeXml(tagline || "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">
  <rect width="1200" height="630" fill="#FAFAF8"/>
  <circle cx="1010" cy="170" r="170" fill="${accentHex}" opacity="0.14"/>
  <circle cx="1010" cy="170" r="96" fill="${accentHex}"/>
  <rect x="84" y="84" width="1032" height="462" rx="32" fill="none" stroke="#E7E5DF" stroke-width="2"/>
  <text x="148" y="315" fill="#161614" font-family="system-ui, -apple-system, sans-serif" font-size="96" font-weight="800" letter-spacing="6">${safeName}</text>
  <rect x="148" y="352" width="120" height="8" rx="4" fill="${accentHex}"/>
  <text x="148" y="418" fill="#5F5E59" font-family="system-ui, -apple-system, sans-serif" font-size="32" font-weight="500">${safeTag.slice(0, 62)}</text>
</svg>\n`;
}

function loadSettings() {
  const raw = readJson(join(CONTENT_DIR, "settings.json"), {});
  const siteUrl = String(raw.siteUrl || "https://grifeed.github.io").replace(/\/+$/, "");
  return {
    siteName: String(raw.siteName || "GRIFEED").trim(),
    siteUrl,
    tagline: String(raw.tagline || "").trim(),
    description: String(raw.description || "").trim(),
    language: String(raw.language || "id").trim(),
    themeDefault: ["auto", "light", "dark"].includes(raw.themeDefault) ? raw.themeDefault : "auto",
    accentLight: validateHexColor(raw.accentLight, "#C2410C"),
    accentDark: validateHexColor(raw.accentDark, "#F97316"),
    ogImage: safeUrl(raw.ogImage, { allowRelative: true }) || "/assets/og-default.svg",
    footerNote: String(raw.footerNote || "").trim(),
    author: {
      name: String(raw.author?.name || "Redaksi GRIFEED").trim(),
      role: String(raw.author?.role || "").trim(),
      avatar: safeUrl(raw.author?.avatar, { allowRelative: true })
    },
    about: {
      title: String(raw.about?.title || `Tentang ${raw.siteName || "GRIFEED"}`).trim(),
      lead: String(raw.about?.lead || "").trim(),
      blocks: Array.isArray(raw.about?.blocks) ? raw.about.blocks : []
    },
    social: raw.social && typeof raw.social === "object" ? raw.social : {},
    postsPerPage: Math.min(24, Math.max(4, Number(raw.postsPerPage) || 10))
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

  // Zero-FOUC theme bootstrap script (syncs <meta name="color-scheme"> + data-theme)
  const themeBootstrap = `(function(){try{var s=localStorage.getItem('grifeed_theme');var d='${settings.themeDefault}';var m=document.querySelector('meta[name="color-scheme"]');if(s==='light'||s==='dark'){if(m)m.content=s;document.documentElement.dataset.theme=s;}else if(d==='light'||d==='dark'){if(m)m.content=d;document.documentElement.dataset.theme=d;}else{if(m)m.content='light dark';document.documentElement.dataset.theme=window.matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light';}}catch(e){}})();`;

  const socialLinks = renderSocialLinks(settings.social);

  return `<!doctype html>
<html lang="${escapeHtml(settings.language)}" data-default-theme="${escapeHtml(settings.themeDefault)}">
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
  <meta name="theme-color" content="#FAFAF8" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#111110" media="(prefers-color-scheme: dark)">
  <style>:root{--accent:${settings.accentLight};}[data-theme="dark"]{--accent:${settings.accentDark};}</style>
  <script>${themeBootstrap}</script>
  <link rel="stylesheet" href="/assets/styles.css">
  ${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>` : ""}
</head>
<body>
  <a class="skip-link" href="#main">Lewati ke konten utama</a>
  ${showProgress ? `<div class="reading-progress" aria-hidden="true"><div class="reading-progress-bar" id="reading-progress-bar"></div></div>` : ""}

  <header class="site-header">
    <div class="container header-inner">
      <a href="/" class="brand" aria-label="${escapeHtml(settings.siteName)} Beranda">
        <span class="brand-dot" aria-hidden="true"></span>
        <span class="brand-text">${escapeHtml(settings.siteName)}</span>
      </a>

      <nav class="desktop-nav" aria-label="Navigasi utama">
        <a href="/"${activeNav === "home" ? ` aria-current="page"` : ""}>Beranda</a>
        <a href="/kategori/"${activeNav === "categories" ? ` aria-current="page"` : ""}>Kategori</a>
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
      <div class="footer-brand">
        <p class="footer-title">${escapeHtml(settings.siteName)}</p>
        ${settings.footerNote ? `<p class="footer-note">${escapeHtml(settings.footerNote)}</p>` : ""}
      </div>
      <div class="footer-links">
        <a href="/rss.xml" class="footer-link">${ICONS.rss}<span>RSS</span></a>
        <a href="/tentang/" class="footer-link"><span>Tentang</span></a>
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
      ${ICONS.grid}<span>Kategori</span>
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

function renderSocialLinks(social) {
  const entries = [
    ["email", "Email", (v) => (v.startsWith("mailto:") ? v : `mailto:${v}`)],
    ["instagram", "Instagram", (v) => (v.startsWith("http") ? v : `https://instagram.com/${v.replace(/^@/, "")}`)],
    ["x", "X", (v) => (v.startsWith("http") ? v : `https://x.com/${v.replace(/^@/, "")}`)],
    ["threads", "Threads", (v) => (v.startsWith("http") ? v : `https://www.threads.net/@${v.replace(/^@/, "")}`)],
    ["youtube", "YouTube", (v) => v]
  ];
  return entries
    .map(([key, label, format]) => {
      const raw = String(social?.[key] ?? "").trim();
      if (!raw) return "";
      const href = safeUrl(format(raw));
      if (!href) return "";
      const isMail = href.startsWith("mailto:");
      return `<a href="${escapeHtml(href)}" class="footer-link"${isMail ? "" : ` target="_blank" rel="noopener noreferrer"`}><span>${escapeHtml(label)}</span></a>`;
    })
    .filter(Boolean)
    .join("");
}

function renderPostCard(post) {
  const thumb = post.cover
    ? `<a href="${escapeHtml(post.url)}" class="post-card-media" tabindex="-1" aria-hidden="true">
         <img src="${escapeHtml(post.cover.src)}" alt="${escapeHtml(post.cover.alt)}" width="${post.cover.width}" height="${post.cover.height}" loading="lazy" decoding="async">
       </a>`
    : "";
  const catBadge = post.category
    ? `<a href="/kategori/${escapeHtml(post.category.slug)}/" class="eyebrow">${escapeHtml(post.category.name)}</a>`
    : "";

  return `<article class="post-card">
    ${thumb}
    <div class="post-card-body">
      <div class="post-meta-row">
        ${catBadge}
        <time datetime="${escapeHtml(post.publishedAt)}">${escapeHtml(formatDateId(post.publishedAt))}</time>
      </div>
      <h2 class="post-card-title">
        <a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a>
      </h2>
      ${post.excerpt ? `<p class="post-card-excerpt">${escapeHtml(post.excerpt)}</p>` : ""}
      <p class="post-card-foot">${post.readingTime} menit baca</p>
    </div>
  </article>`;
}

function renderFeaturedHero(post) {
  const media = post.cover
    ? `<a href="${escapeHtml(post.url)}" class="hero-media" tabindex="-1" aria-hidden="true">
         <img src="${escapeHtml(post.cover.src)}" alt="${escapeHtml(post.cover.alt)}" width="${post.cover.width}" height="${post.cover.height}" fetchpriority="high" decoding="sync">
       </a>`
    : "";
  return `<section class="hero-card" aria-label="Artikel pilihan">
    ${media}
    <div class="hero-body">
      <div class="post-meta-row">
        <span class="badge-accent">Pilihan</span>
        ${post.category ? `<a href="/kategori/${escapeHtml(post.category.slug)}/" class="eyebrow">${escapeHtml(post.category.name)}</a>` : ""}
        <time datetime="${escapeHtml(post.publishedAt)}">${escapeHtml(formatDateId(post.publishedAt))}</time>
      </div>
      <h2 class="hero-title">
        <a href="${escapeHtml(post.url)}">${escapeHtml(post.title)}</a>
      </h2>
      ${post.excerpt ? `<p class="hero-excerpt">${escapeHtml(post.excerpt)}</p>` : ""}
      <div class="hero-actions">
        <a href="${escapeHtml(post.url)}" class="btn-read">Baca artikel ${ICONS.arrowRight}</a>
        <span class="hero-time">${post.readingTime} menit baca</span>
      </div>
    </div>
  </section>`;
}

function renderCategoryStrip(categories, activeSlug = "all") {
  if (!categories.length) return "";
  const chips = [
    `<a href="/" class="chip"${activeSlug === "all" ? ` aria-current="page"` : ""}>Semua</a>`,
    ...categories.map(
      (cat) => `<a href="/kategori/${escapeHtml(cat.slug)}/" class="chip"${activeSlug === cat.slug ? ` aria-current="page"` : ""}>${escapeHtml(cat.name)}</a>`
    )
  ];
  return `<nav class="category-strip" aria-label="Filter kategori">${chips.join("")}</nav>`;
}

function renderPagination(currentPage, totalPages) {
  if (totalPages <= 1) return "";
  const prevHref = currentPage === 2 ? "/" : `/halaman/${currentPage - 1}/`;
  const nextHref = `/halaman/${currentPage + 1}/`;
  return `<nav class="pagination" aria-label="Navigasi halaman">
    ${currentPage > 1 ? `<a href="${prevHref}" class="page-btn">${ICONS.arrowLeft}<span>Terbaru</span></a>` : `<span class="page-spacer"></span>`}
    <span class="page-indicator">Halaman ${currentPage} dari ${totalPages}</span>
    ${currentPage < totalPages ? `<a href="${nextHref}" class="page-btn"><span>Berikutnya</span>${ICONS.arrowRight}</a>` : `<span class="page-spacer"></span>`}
  </nav>`;
}

function buildHomePages(settings, categories, posts) {
  const perPage = settings.postsPerPage;
  const featuredPost = posts.find((p) => p.featured) || posts[0] || null;
  const restPosts = featuredPost ? posts.filter((p) => p.slug !== featuredPost.slug) : [];
  const totalPages = Math.max(1, Math.ceil(restPosts.length / perPage));

  for (let page = 1; page <= totalPages; page++) {
    const start = (page - 1) * perPage;
    const slice = restPosts.slice(start, start + perPage);
    const isFirst = page === 1;
    const canonicalPath = isFirst ? "/" : `/halaman/${page}/`;

    const intro = isFirst
      ? `<section class="site-intro">
           <h1 class="sr-only">${escapeHtml(settings.siteName)}</h1>
           ${settings.tagline ? `<p class="site-tagline">${escapeHtml(settings.tagline)}</p>` : ""}
         </section>`
      : `<section class="archive-header">
           <h1 class="archive-title">Arsip Halaman ${page}</h1>
         </section>`;

    const bodyHtml = `<div class="container page-container">
      ${intro}
      ${renderCategoryStrip(categories, "all")}
      ${isFirst && featuredPost ? renderFeaturedHero(featuredPost) : ""}
      ${slice.length > 0
        ? `<section class="feed-section" aria-label="Artikel terbaru">
             <div class="section-head">
               <h2 class="section-label">${isFirst ? "Terbaru" : "Daftar Artikel"}</h2>
             </div>
             <div class="post-grid">
               ${slice.map(renderPostCard).join("\n")}
             </div>
           </section>`
        : (!featuredPost ? `<div class="empty-state"><p>Belum ada artikel yang diterbitkan.</p><p class="empty-sub">Masuk ke <a href="/admin/">panel Admin</a> untuk menulis artikel pertama Anda.</p></div>` : "")}
      ${renderPagination(page, totalPages)}
    </div>`;

    const html = renderLayout({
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
    });

    writeOutput(isFirst ? "index.html" : `halaman/${page}/index.html`, html);
  }
}

function buildPostPages(settings, posts) {
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const newerPost = i > 0 ? posts[i - 1] : null;
    const olderPost = i < posts.length - 1 ? posts[i + 1] : null;
    const related = posts
      .filter((p) => p.slug !== post.slug && (p.category?.slug === post.category?.slug || p.tags.some((t) => post.tags.some((pt) => pt.slug === t.slug))))
      .slice(0, 2);

    const coverHtml = post.cover
      ? `<figure class="article-cover">
           <img src="${escapeHtml(post.cover.src)}" alt="${escapeHtml(post.cover.alt)}" width="${post.cover.width}" height="${post.cover.height}" fetchpriority="high" decoding="sync">
         </figure>`
      : "";

    const tagHtml = post.tags.length
      ? `<div class="tag-list" aria-label="Tag">${post.tags
          .map((t) => `<a href="/tag/${escapeHtml(t.slug)}/" class="tag-chip">#${escapeHtml(t.name)}</a>`)
          .join("")}</div>`
      : "";

    const articleFullUrl = absoluteUrl(settings, post.url);
    const waShare = `https://wa.me/?text=${encodeURIComponent(`${post.title} — ${articleFullUrl}`)}`;
    const xShare = `https://x.com/intent/tweet?text=${encodeURIComponent(post.title)}&url=${encodeURIComponent(articleFullUrl)}`;

    const shareHtml = `<section class="share-bar" aria-label="Bagikan artikel">
      <p class="share-label">Bagikan tulisan ini</p>
      <div class="share-actions">
        <button type="button" class="share-btn share-btn-primary" data-native-share data-share-title="${escapeHtml(post.title)}" data-share-text="${escapeHtml(post.excerpt || post.title)}" data-share-url="${escapeHtml(articleFullUrl)}">
          ${ICONS.share}<span>Bagikan</span>
        </button>
        <a href="${escapeHtml(waShare)}" class="share-btn" target="_blank" rel="noopener noreferrer">WhatsApp</a>
        <a href="${escapeHtml(xShare)}" class="share-btn" target="_blank" rel="noopener noreferrer">X</a>
        <button type="button" class="share-btn" data-copy-url="${escapeHtml(articleFullUrl)}">
          ${ICONS.link}<span>Salin</span>
        </button>
      </div>
    </section>`;

    const navHtml = newerPost || olderPost
      ? `<nav class="post-nav" aria-label="Navigasi antar artikel">
           ${newerPost ? `<a href="${escapeHtml(newerPost.url)}" class="post-nav-card"><span class="post-nav-label">${ICONS.arrowLeft} Lebih baru</span><span class="post-nav-title">${escapeHtml(newerPost.title)}</span></a>` : `<div></div>`}
           ${olderPost ? `<a href="${escapeHtml(olderPost.url)}" class="post-nav-card post-nav-next"><span class="post-nav-label">Sebelumnya ${ICONS.arrowRight}</span><span class="post-nav-title">${escapeHtml(olderPost.title)}</span></a>` : `<div></div>`}
         </nav>`
      : "";

    const relatedHtml = related.length
      ? `<section class="related-section" aria-label="Bacaan terkait">
           <h2 class="section-label">Bacaan terkait</h2>
           <div class="post-grid">${related.map(renderPostCard).join("\n")}</div>
         </section>`
      : "";

    const bodyHtml = `<article class="container article-container">
      <header class="article-header">
        <div class="article-meta-top">
          ${post.category ? `<a href="/kategori/${escapeHtml(post.category.slug)}/" class="eyebrow">${escapeHtml(post.category.name)}</a>` : ""}
          <span aria-hidden="true">·</span>
          <time datetime="${escapeHtml(post.publishedAt)}">${escapeHtml(formatDateId(post.publishedAt, { long: true }))}</time>
          <span aria-hidden="true">·</span>
          <span>${post.readingTime} menit baca</span>
        </div>
        <h1 class="article-title">${escapeHtml(post.title)}</h1>
        ${post.excerpt ? `<p class="article-excerpt">${escapeHtml(post.excerpt)}</p>` : ""}
        <div class="article-author">
          ${settings.author.avatar ? `<img class="author-avatar" src="${escapeHtml(settings.author.avatar)}" alt="${escapeHtml(settings.author.name)}" width="36" height="36" decoding="async">` : `<span class="author-monogram" aria-hidden="true">${escapeHtml(settings.author.name.charAt(0).toUpperCase())}</span>`}
          <div>
            <p class="author-name">${escapeHtml(settings.author.name)}</p>
            ${settings.author.role ? `<p class="author-role">${escapeHtml(settings.author.role)}</p>` : ""}
          </div>
        </div>
      </header>

      ${coverHtml}

      <div class="prose">
        ${renderBlocks(post.blocks, { eagerFirstImage: !post.cover })}
      </div>

      ${tagHtml}
      ${shareHtml}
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

    const html = renderLayout({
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
    });

    writeOutput(`post/${post.slug}/index.html`, html);
  }
}

function buildCategoryPages(settings, categories, posts) {
  const counts = new Map();
  for (const post of posts) {
    if (post.category) {
      counts.set(post.category.slug, (counts.get(post.category.slug) || 0) + 1);
    }
  }

  // Ensure any category referenced by a post is also indexed
  const allCats = [...categories];
  const knownSlugs = new Set(allCats.map((c) => c.slug));
  for (const post of posts) {
    if (post.category && !knownSlugs.has(post.category.slug)) {
      knownSlugs.add(post.category.slug);
      allCats.push(post.category);
    }
  }

  const indexCards = allCats.length
    ? `<div class="cat-index-grid">
         ${allCats
           .map(
             (cat) => `<a href="/kategori/${escapeHtml(cat.slug)}/" class="cat-index-card">
               <div class="cat-index-top">
                 <h2>${escapeHtml(cat.name)}</h2>
                 <span class="cat-count">${counts.get(cat.slug) || 0}</span>
               </div>
               ${cat.description ? `<p>${escapeHtml(cat.description)}</p>` : ""}
             </a>`
           )
           .join("\n")}
       </div>`
    : `<div class="empty-state"><p>Belum ada kategori.</p></div>`;

  writeOutput(
    "kategori/index.html",
    renderLayout({
      settings,
      title: "Kategori",
      description: `Jelajahi semua kategori tulisan di ${settings.siteName}.`,
      canonicalPath: "/kategori/",
      activeNav: "categories",
      bodyHtml: `<div class="container page-container">
        <header class="archive-header">
          <h1 class="archive-title">Kategori</h1>
          <p class="archive-sub">Pilih topik bacaan yang ingin Anda jelajahi.</p>
        </header>
        ${indexCards}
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
        description: cat.description || `Kumpulan tulisan dalam kategori ${cat.name}.`,
        canonicalPath: `/kategori/${cat.slug}/`,
        activeNav: "categories",
        bodyHtml: `<div class="container page-container">
          <header class="archive-header">
            <span class="eyebrow">Kategori</span>
            <h1 class="archive-title">${escapeHtml(cat.name)}</h1>
            ${cat.description ? `<p class="archive-sub">${escapeHtml(cat.description)}</p>` : ""}
          </header>
          ${renderCategoryStrip(allCats, cat.slug)}
          ${filtered.length
            ? `<div class="post-grid">${filtered.map(renderPostCard).join("\n")}</div>`
            : `<div class="empty-state"><p>Belum ada artikel di kategori ini.</p></div>`}
        </div>`
      })
    );
  }
}

function buildTagPages(settings, posts) {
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
        description: `Artikel dengan tag #${data.name} di ${settings.siteName}.`,
        canonicalPath: `/tag/${slug}/`,
        activeNav: "categories",
        bodyHtml: `<div class="container page-container">
          <header class="archive-header">
            <span class="eyebrow">Tag</span>
            <h1 class="archive-title">#${escapeHtml(data.name)}</h1>
            <p class="archive-sub">${data.posts.length} artikel ditemukan.</p>
          </header>
          <div class="post-grid">${data.posts.map(renderPostCard).join("\n")}</div>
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
      title: "Cari Artikel",
      description: `Cari artikel, kategori, atau tag di ${settings.siteName}.`,
      canonicalPath: "/cari/",
      activeNav: "search",
      bodyHtml: `<div class="container page-container">
        <header class="archive-header">
          <h1 class="archive-title">Cari</h1>
          <p class="archive-sub">Temukan artikel berdasarkan judul, ringkasan, kategori, atau tag.</p>
        </header>
        <form class="search-form" role="search" onsubmit="return false;">
          <label for="search-input" class="sr-only">Kata kunci pencarian</label>
          <span class="search-form-icon">${ICONS.search}</span>
          <input id="search-input" type="search" placeholder="Ketik kata kunci..." autocomplete="off" enterkeyhint="search" autofocus>
        </form>
        <p class="search-status" id="search-status" aria-live="polite"></p>
        <div class="post-grid" id="search-results"></div>
      </div>`
    })
  );
}

function buildAboutPage(settings) {
  const bodyHtml = `<article class="container article-container">
    <header class="article-header">
      <span class="eyebrow">Profil</span>
      <h1 class="article-title">${escapeHtml(settings.about.title)}</h1>
      ${settings.about.lead ? `<p class="article-excerpt">${escapeHtml(settings.about.lead)}</p>` : ""}
    </header>
    <div class="prose">
      ${renderBlocks(settings.about.blocks)}
    </div>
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
          <p class="empty-sub">Tautan mungkin sudah berubah atau artikel telah dipindahkan.</p>
          <a href="/" class="btn-read">Kembali ke beranda ${ICONS.arrowRight}</a>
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

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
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
</rss>\n`;
  writeOutput("rss.xml", xml);
}

function buildSitemapAndRobots(settings, categories, posts) {
  const urls = [
    { loc: "/", lastmod: posts[0]?.updatedAt || new Date().toISOString() },
    { loc: "/kategori/", lastmod: posts[0]?.updatedAt || new Date().toISOString() },
    { loc: "/tentang/", lastmod: posts[0]?.updatedAt || new Date().toISOString() },
    ...categories.map((c) => ({ loc: `/kategori/${c.slug}/`, lastmod: "" })),
    ...posts.map((p) => ({ loc: p.url, lastmod: p.updatedAt || p.publishedAt }))
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map((u) => {
    const loc = escapeXml(absoluteUrl(settings, u.loc));
    const datePart = u.lastmod ? `<lastmod>${escapeXml(new Date(u.lastmod).toISOString().slice(0, 10))}</lastmod>` : "";
    return `  <url><loc>${loc}</loc>${datePart}</url>`;
  })
  .join("\n")}
</urlset>\n`;
  writeOutput("sitemap.xml", xml);

  const robots = `User-agent: *
Allow: /
Disallow: /admin/

Sitemap: ${settings.siteUrl}/sitemap.xml\n`;
  writeOutput("robots.txt", robots);
}

function build() {
  const startedAt = Date.now();
  const settings = loadSettings();
  const categories = loadCategories();
  const categoryMap = new Map(categories.map((c) => [c.slug, c]));
  const posts = loadPosts(categoryMap);

  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(DIST_DIR, { recursive: true });

  // Static assets
  writeOutput(".nojekyll", "");
  writeOutput("assets/styles.css", readFileSync(join(__dirname, "styles.css"), "utf8"));
  writeOutput("assets/app.js", readFileSync(join(__dirname, "app.js"), "utf8"));
  writeOutput("assets/favicon.svg", generateFaviconSvg(settings.siteName, settings.accentLight));
  writeOutput("assets/og-default.svg", generateOgDefaultSvg(settings.siteName, settings.tagline, settings.accentLight));

  if (existsSync(MEDIA_DIR)) {
    cpSync(MEDIA_DIR, join(DIST_DIR, "media"), { recursive: true });
  }
  if (existsSync(ADMIN_DIR)) {
    cpSync(ADMIN_DIR, join(DIST_DIR, "admin"), { recursive: true });
  }

  buildHomePages(settings, categories, posts);
  buildPostPages(settings, posts);
  buildCategoryPages(settings, categories, posts);
  buildTagPages(settings, posts);
  buildSearchPage(settings, posts);
  buildAboutPage(settings);
  build404Page(settings);
  buildRss(settings, posts);
  buildSitemapAndRobots(settings, categories, posts);

  console.log(
    `[GRIFEED] Build selesai dalam ${Date.now() - startedAt}ms — ${posts.length} artikel terbit, ${categories.length} kategori.`
  );
}

build();
