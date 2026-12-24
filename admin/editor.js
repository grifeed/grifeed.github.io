// GRIFEED Visual Block Editor helpers (sanitization, block factory, preview renderer).

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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
  if (allowRelative && str.startsWith("/") && !str.startsWith("//")) return str;
  try {
    const parsed = new URL(str);
    if (["https:", "http:", "mailto:"].includes(parsed.protocol)) return parsed.href;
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
        const candidate = (hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "") : "")
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'");
        const cleanHref = safeUrl(candidate, { allowRelative: true });
        if (!cleanHref) continue;
        out += /^https?:\/\//i.test(cleanHref)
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
        while (stack.length > idx) out += `</${stack.pop()}>`;
      }
    }
  }
  while (stack.length > 0) out += `</${stack.pop()}>`;
  return out;
}

export function createBlock(type) {
  switch (type) {
    case "heading":
      return { type: "heading", level: 2, text: "" };
    case "image":
      return { type: "image", src: "", alt: "", caption: "", width: 1200, height: 675 };
    case "quote":
      return { type: "quote", text: "", cite: "" };
    case "list":
      return { type: "list", style: "unordered", items: [""] };
    case "callout":
      return { type: "callout", title: "Catatan", text: "" };
    case "youtube":
      return { type: "youtube", url: "", title: "", caption: "" };
    case "divider":
      return { type: "divider" };
    case "paragraph":
    default:
      return { type: "paragraph", html: "" };
  }
}

export const BLOCK_LABELS = {
  paragraph: "Paragraf",
  heading: "Subjudul",
  image: "Gambar",
  quote: "Kutipan",
  list: "Daftar",
  callout: "Kotak Sorotan",
  youtube: "Video YouTube",
  divider: "Garis Pemisah"
};

export function normalizeRichContent(el) {
  if (!el) return "";
  return sanitizeInlineHtml(el.innerHTML.replace(/<div><br><\/div>/gi, "<br>").replace(/<div>/gi, "<br>").replace(/<\/div>/gi, ""));
}

export function renderPreviewHtml(post, resolveMediaUrl) {
  const parts = [];
  if (post.cover?.src) {
    const imgSrc = resolveMediaUrl(post.cover.src);
    parts.push(`<img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(post.cover.alt || post.title)}">`);
  }
  parts.push(`<h2 style="margin:8px 0 6px;font-size:1.55rem;line-height:1.2;">${escapeHtml(post.title || "Tanpa Judul")}</h2>`);
  if (post.excerpt) {
    parts.push(`<p style="color:var(--text-muted);margin:0 0 18px;">${escapeHtml(post.excerpt)}</p>`);
  }

  for (const b of post.blocks || []) {
    if (!b) continue;
    switch (b.type) {
      case "paragraph": {
        const clean = sanitizeInlineHtml(b.html || "");
        if (clean.replace(/<[^>]*>/g, "").trim()) parts.push(`<p>${clean}</p>`);
        break;
      }
      case "heading": {
        if (String(b.text || "").trim()) {
          const tag = Number(b.level) === 3 ? "h4" : "h3";
          parts.push(`<${tag} style="margin:20px 0 6px;">${escapeHtml(b.text)}</${tag}>`);
        }
        break;
      }
      case "image": {
        if (b.src) {
          parts.push(
            `<figure style="margin:14px 0;"><img src="${escapeHtml(resolveMediaUrl(b.src))}" alt="${escapeHtml(b.alt || "")}">` +
            (b.caption ? `<figcaption style="text-align:center;font-size:.82rem;color:var(--text-muted);">${escapeHtml(b.caption)}</figcaption>` : "") +
            `</figure>`
          );
        }
        break;
      }
      case "quote": {
        if (String(b.text || "").trim()) {
          parts.push(
            `<blockquote><p style="margin:0;">${escapeHtml(b.text)}</p>` +
            (b.cite ? `<cite style="display:block;margin-top:6px;font-style:normal;font-size:.85rem;color:var(--text-muted);">— ${escapeHtml(b.cite)}</cite>` : "") +
            `</blockquote>`
          );
        }
        break;
      }
      case "list": {
        const items = (b.items || []).map((x) => sanitizeInlineHtml(x)).filter((x) => x.replace(/<[^>]*>/g, "").trim());
        if (items.length) {
          const tag = b.style === "ordered" ? "ol" : "ul";
          parts.push(`<${tag}>${items.map((x) => `<li>${x}</li>`).join("")}</${tag}>`);
        }
        break;
      }
      case "callout": {
        if (String(b.title || "").trim() || String(b.text || "").trim()) {
          parts.push(
            `<div class="preview-callout">` +
            (b.title ? `<strong style="color:var(--accent);display:block;margin-bottom:4px;">${escapeHtml(b.title)}</strong>` : "") +
            `<span>${sanitizeInlineHtml(b.text || "")}</span></div>`
          );
        }
        break;
      }
      case "youtube": {
        const id = extractYouTubeId(b.url);
        if (id) {
          parts.push(
            `<figure style="margin:14px 0;"><img src="https://i.ytimg.com/vi/${escapeHtml(id)}/hqdefault.jpg" alt="Pratinjau Video YouTube">` +
            `<figcaption style="text-align:center;font-size:.82rem;color:var(--text-muted);">Video YouTube (${escapeHtml(id)})${b.caption ? ` — ${escapeHtml(b.caption)}` : ""}</figcaption></figure>`
          );
        }
        break;
      }
      case "divider":
        parts.push(`<hr>`);
        break;
      default:
        break;
    }
  }
  return parts.join("\n");
}
