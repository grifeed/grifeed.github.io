// GRIFEED Studio Visual Block Editor helpers (10 block types, safe sanitizer, preview renderer).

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
      return { type: "image", src: "", alt: "", caption: "", layout: "normal", width: 1200, height: 675 };
    case "quote":
      return { type: "quote", text: "", cite: "" };
    case "list":
      return { type: "list", style: "unordered", items: [""] };
    case "callout":
      return { type: "callout", tone: "neutral", title: "Catatan", text: "" };
    case "code":
      return { type: "code", language: "javascript", code: "" };
    case "table":
      return { type: "table", headers: ["Kolom 1", "Kolom 2"], rows: [["", ""]] };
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
  callout: "Kotak Catatan",
  code: "Kode",
  table: "Tabel",
  youtube: "Video YouTube",
  divider: "Garis Pemisah"
};

export function normalizeRichContent(el) {
  if (!el) return "";
  return sanitizeInlineHtml(
    el.innerHTML
      .replace(/<div><br><\/div>/gi, "<br>")
      .replace(/<div>/gi, "<br>")
      .replace(/<\/div>/gi, "")
  );
}

export function countWords(blocks) {
  if (!Array.isArray(blocks)) return 0;
  let total = 0;
  for (const b of blocks) {
    if (!b) continue;
    const itemText = Array.isArray(b.items)
      ? b.items.map((x) => (typeof x === "string" ? x : x?.text || "")).join(" ")
      : "";
    const rowText = Array.isArray(b.rows) ? b.rows.flat().join(" ") : "";
    const str = [b.html || "", b.text || "", b.title || "", b.caption || "", b.code || "", itemText, rowText]
      .join(" ")
      .replace(/<[^>]*>/g, " ");
    total += str.trim().split(/\s+/).filter(Boolean).length;
  }
  return total;
}

export function renderPreviewHtml(post, resolveMediaUrl) {
  const parts = [];
  if (post.cover?.src) {
    parts.push(`<img src="${escapeHtml(resolveMediaUrl(post.cover.src))}" alt="${escapeHtml(post.cover.alt || post.title)}">`);
  }
  parts.push(`<h2 style="margin:8px 0 6px;font-size:1.7rem;line-height:1.18;">${escapeHtml(post.title || "Tanpa Judul")}</h2>`);
  if (post.excerpt) {
    parts.push(`<p style="color:var(--text-muted);font-family:var(--font-sans);font-size:.96rem;margin:0 0 18px;">${escapeHtml(post.excerpt)}</p>`);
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
            (b.caption ? `<figcaption style="font-family:var(--font-sans);font-size:.8rem;color:var(--text-muted);">${escapeHtml(b.caption)}</figcaption>` : "") +
            `</figure>`
          );
        }
        break;
      }
      case "quote": {
        if (String(b.text || "").trim()) {
          parts.push(
            `<blockquote><p style="margin:0;">${escapeHtml(b.text)}</p>` +
            (b.cite ? `<cite style="display:block;margin-top:6px;font-family:var(--font-sans);font-style:normal;font-size:.76rem;text-transform:uppercase;color:var(--text-muted);">${escapeHtml(b.cite)}</cite>` : "") +
            `</blockquote>`
          );
        }
        break;
      }
      case "list": {
        const items = (b.items || []).map((x) => (typeof x === "string" ? x : x?.text || "")).filter((x) => x.replace(/<[^>]*>/g, "").trim());
        if (items.length) {
          const tag = b.style === "ordered" ? "ol" : "ul";
          parts.push(`<${tag}>${items.map((x) => `<li>${sanitizeInlineHtml(x)}</li>`).join("")}</${tag}>`);
        }
        break;
      }
      case "callout": {
        if (String(b.title || "").trim() || String(b.text || "").trim()) {
          const borderCol = b.tone === "important" ? "var(--highlight)" : "var(--text)";
          parts.push(
            `<div class="preview-callout" style="border-left-color:${borderCol};">` +
            (b.title ? `<strong style="display:block;font-size:.76rem;text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px;">${escapeHtml(b.title)}</strong>` : "") +
            `<span>${sanitizeInlineHtml(b.text || "")}</span></div>`
          );
        }
        break;
      }
      case "code": {
        if (String(b.code || "").trim()) {
          parts.push(`<pre><code>${escapeHtml(b.code)}</code></pre>`);
        }
        break;
      }
      case "table": {
        const headers = b.headers || [];
        const rows = b.rows || [];
        parts.push(
          `<table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>` +
          `<tbody>${rows.map((r) => `<tr>${headers.map((_, i) => `<td>${escapeHtml(r[i] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`
        );
        break;
      }
      case "youtube": {
        const id = extractYouTubeId(b.url);
        if (id) {
          parts.push(
            `<figure style="margin:14px 0;"><img src="https://i.ytimg.com/vi/${escapeHtml(id)}/hqdefault.jpg" alt="Video YouTube">` +
            `<figcaption style="font-family:var(--font-sans);font-size:.8rem;color:var(--text-muted);">Video YouTube (${escapeHtml(id)})${b.caption ? ` — ${escapeHtml(b.caption)}` : ""}</figcaption></figure>`
          );
        }
        break;
      }
      case "divider":
        parts.push(`<hr style="border:0;border-top:1px solid var(--border);margin:20px 0;">`);
        break;
      default:
        break;
    }
  }
  return parts.join("\n");
}
