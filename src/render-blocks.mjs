// Shared safe rendering utilities for GRIFEED (zero dependencies).
// Enforces strict HTML escaping, URL protocol allowlisting, and block validation.

const MONTHS_ID = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des"
];

const MONTHS_ID_LONG = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeXml(value) {
  return escapeHtml(value);
}

export function validateHexColor(value, fallback) {
  const str = String(value ?? "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(str) ? str.toUpperCase() : fallback;
}

export function slugify(text, fallback = "artikel") {
  const cleaned = String(text ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || fallback;
}

export function safeUrl(raw, { allowRelative = false } = {}) {
  const str = String(raw ?? "").trim();
  if (!str) return "";
  if (allowRelative && str.startsWith("/") && !str.startsWith("//")) {
    return str;
  }
  try {
    const parsed = new URL(str);
    if (["https:", "http:", "mailto:"].includes(parsed.protocol)) {
      return parsed.href;
    }
  } catch {
    return "";
  }
  return "";
}

export function extractYouTubeId(raw) {
  const str = String(raw ?? "").trim();
  if (!str) return "";
  if (/^[A-Za-z0-9_-]{11}$/.test(str)) return str;
  try {
    const u = new URL(str);
    const host = u.hostname.replace(/^www\./, "").replace(/^m\./, "");
    if (host === "youtu.be") {
      const id = u.pathname.slice(1).split("/")[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : "";
    }
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const v = u.searchParams.get("v");
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      const marker = parts.findIndex((p) => p === "embed" || p === "shorts" || p === "live");
      if (marker !== -1 && parts[marker + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[marker + 1])) {
        return parts[marker + 1];
      }
    }
  } catch {
    return "";
  }
  return "";
}

// Strict token-based inline HTML sanitizer.
// Allowed: <strong>, <b>, <em>, <i>, <u>, <code>, <br>, <a href="...">
export function sanitizeInlineHtml(input) {
  const raw = String(input ?? "");
  const tokenRegex = /(<\/?(?:strong|b|em|i|u|code|br|a)(?:\s+[^>]*)?>)/gi;
  const parts = raw.split(tokenRegex);
  const stack = [];
  let out = "";

  for (const part of parts) {
    if (!part) continue;
    const match = part.match(/^<(\/?)(strong|b|em|i|u|code|br|a)(?:\s+([^>]*))?>$/i);
    if (!match) {
      // Escape plain text (including any disallowed tags that slipped in)
      out += escapeHtml(part);
      continue;
    }

    const isClose = match[1] === "/";
    let tag = match[2].toLowerCase();
    if (tag === "b") tag = "strong";
    if (tag === "i") tag = "em";
    const attrs = match[3] ?? "";

    if (tag === "br") {
      if (!isClose) out += "<br>";
      continue;
    }

    if (!isClose) {
      if (tag === "a") {
        const hrefMatch = attrs.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
        const candidate = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "") : "";
        const unescapedCandidate = candidate
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'");
        const cleanHref = safeUrl(unescapedCandidate, { allowRelative: true });
        if (!cleanHref) continue;
        const isExternal = /^https?:\/\//i.test(cleanHref);
        out += isExternal
          ? `<a href="${escapeHtml(cleanHref)}" target="_blank" rel="noopener noreferrer">`
          : `<a href="${escapeHtml(cleanHref)}">`;
        stack.push("a");
      } else {
        out += `<${tag}>`;
        stack.push(tag);
      }
    } else {
      const idx = stack.lastIndexOf(tag);
      if (idx !== -1) {
        while (stack.length > idx) {
          out += `</${stack.pop()}>`;
        }
      }
    }
  }

  while (stack.length > 0) {
    out += `</${stack.pop()}>`;
  }

  return out;
}

export function stripHtml(input) {
  return String(input ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export function renderBlocks(blocks, { eagerFirstImage = false } = {}) {
  if (!Array.isArray(blocks)) return "";
  let firstImageSeen = false;
  const htmlParts = [];

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;

    switch (block.type) {
      case "paragraph": {
        const content = sanitizeInlineHtml(block.html ?? block.text ?? "");
        if (stripHtml(content)) {
          htmlParts.push(`<p>${content}</p>`);
        }
        break;
      }

      case "heading": {
        const text = String(block.text ?? "").trim();
        if (!text) break;
        const level = Number(block.level) === 3 ? 3 : 2;
        const id = slugify(text, "bagian");
        htmlParts.push(`<h${level} id="${escapeHtml(id)}">${escapeHtml(text)}</h${level}>`);
        break;
      }

      case "image": {
        const src = safeUrl(block.src, { allowRelative: true });
        if (!src) break;
        const alt = String(block.alt ?? "").trim();
        const caption = String(block.caption ?? "").trim();
        const w = Number.isFinite(Number(block.width)) && Number(block.width) > 0 ? Math.round(Number(block.width)) : 0;
        const h = Number.isFinite(Number(block.height)) && Number(block.height) > 0 ? Math.round(Number(block.height)) : 0;
        const isEager = eagerFirstImage && !firstImageSeen;
        firstImageSeen = true;
        const dimAttrs = w && h ? ` width="${w}" height="${h}"` : "";
        const loadAttrs = isEager
          ? ` fetchpriority="high" decoding="sync"`
          : ` loading="lazy" decoding="async"`;
        htmlParts.push(
          `<figure class="article-figure">` +
            `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${dimAttrs}${loadAttrs}>` +
            (caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : "") +
          `</figure>`
        );
        break;
      }

      case "quote": {
        const text = String(block.text ?? "").trim();
        if (!text) break;
        const cite = String(block.cite ?? "").trim();
        htmlParts.push(
          `<blockquote class="article-quote">` +
            `<p>${escapeHtml(text)}</p>` +
            (cite ? `<cite>— ${escapeHtml(cite)}</cite>` : "") +
          `</blockquote>`
        );
        break;
      }

      case "list": {
        const items = Array.isArray(block.items)
          ? block.items.map((item) => sanitizeInlineHtml(item)).filter((item) => stripHtml(item))
          : [];
        if (items.length === 0) break;
        const tag = block.style === "ordered" ? "ol" : "ul";
        htmlParts.push(`<${tag}>${items.map((i) => `<li>${i}</li>`).join("")}</${tag}>`);
        break;
      }

      case "callout": {
        const title = String(block.title ?? "").trim();
        const text = sanitizeInlineHtml(block.html ?? block.text ?? "");
        if (!title && !stripHtml(text)) break;
        htmlParts.push(
          `<aside class="article-callout" role="note">` +
            (title ? `<p class="article-callout-title">${escapeHtml(title)}</p>` : "") +
            (stripHtml(text) ? `<p class="article-callout-body">${text}</p>` : "") +
          `</aside>`
        );
        break;
      }

      case "divider": {
        htmlParts.push(`<hr class="article-divider">`);
        break;
      }

      case "youtube": {
        const videoId = extractYouTubeId(block.url ?? block.videoId ?? "");
        if (!videoId) break;
        const title = String(block.title ?? "Putar video YouTube").trim();
        const caption = String(block.caption ?? "").trim();
        const thumbUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
        htmlParts.push(
          `<figure class="article-figure article-video">` +
            `<button type="button" class="video-facade" data-youtube-id="${escapeHtml(videoId)}" data-video-title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">` +
              `<img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(title)}" width="480" height="360" loading="lazy" decoding="async">` +
              `<span class="video-facade-overlay" aria-hidden="true">` +
                `<span class="video-play-btn">` +
                  `<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>` +
                `</span>` +
              `</span>` +
            `</button>` +
            (caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : "") +
          `</figure>`
        );
        break;
      }

      default:
        break;
    }
  }

  return htmlParts.join("\n");
}

export function estimateReadingTime(blocks) {
  if (!Array.isArray(blocks)) return 1;
  let words = 0;
  for (const b of blocks) {
    if (!b) continue;
    const text = [
      b.html ? stripHtml(b.html) : "",
      b.text ?? "",
      b.title ?? "",
      b.caption ?? "",
      Array.isArray(b.items) ? b.items.map((x) => stripHtml(x)).join(" ") : ""
    ].join(" ");
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    words += tokens.length;
  }
  return Math.max(1, Math.ceil(words / 200));
}

export function formatDateId(iso, { long = false } = {}) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  // Format reliably in Asia/Jakarta (WIB)
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "numeric",
      day: "numeric"
    }).formatToParts(date);
    const y = Number(parts.find((p) => p.type === "year")?.value);
    const m = Number(parts.find((p) => p.type === "month")?.value) - 1;
    const d = Number(parts.find((p) => p.type === "day")?.value);
    const months = long ? MONTHS_ID_LONG : MONTHS_ID;
    return `${d} ${months[m] ?? ""} ${y}`.trim();
  } catch {
    const months = long ? MONTHS_ID_LONG : MONTHS_ID;
    return `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}`;
  }
}

export function formatRssDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? new Date().toUTCString() : date.toUTCString();
}
