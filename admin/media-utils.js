// Client-side image resizer & WebP compressor for GRIFEED Admin.
// Shrinks camera/gallery photos right on the phone before uploading to GitHub.

export function slugifyFilename(name) {
  const base = String(name ?? "gambar")
    .replace(/\.[^/.]+$/, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 40) || "gambar";
  const stamp = Date.now().toString(36).slice(-5);
  return `${base}-${stamp}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function readImageDimensions(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve({
      width: img.naturalWidth || 1200,
      height: img.naturalHeight || 675
    });
    img.onerror = () => resolve({ width: 1200, height: 675 });
    img.src = src;
  });
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("File gambar tidak dapat dibaca."));
    };
    img.src = url;
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx !== -1 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Gagal mengonversi gambar."));
    reader.readAsDataURL(blob);
  });
}

export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(String(str ?? ""));
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUtf8(b64) {
  const clean = String(b64 ?? "").replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

/**
 * Compresses an uploaded image file to WebP (with JPEG fallback) capped at maxWidth.
 * SVG files are kept crisp as-is up to 250 KB.
 */
export async function optimizeImageFile(file, { maxWidth = 1400, quality = 0.82 } = {}) {
  if (!file || !file.type.startsWith("image/")) {
    throw new Error("Pilih file gambar yang valid (JPG, PNG, WebP, atau SVG).");
  }

  if (file.type === "image/svg+xml") {
    if (file.size > 250 * 1024) {
      throw new Error("Ukuran file SVG terlalu besar (maks 250 KB).");
    }
    const base64 = await blobToBase64(file);
    return {
      filename: `${slugifyFilename(file.name)}.svg`,
      repoPath: `media/${slugifyFilename(file.name)}.svg`,
      mime: "image/svg+xml",
      width: 1200,
      height: 675,
      size: file.size,
      originalSize: file.size,
      base64,
      previewUrl: URL.createObjectURL(file)
    };
  }

  const img = await loadImageFromFile(file);
  const natW = img.naturalWidth || 1200;
  const natH = img.naturalHeight || 675;
  const scale = natW > maxWidth ? maxWidth / natW : 1;
  const targetW = Math.max(1, Math.round(natW * scale));
  const targetH = Math.max(1, Math.round(natH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let blob = await canvasToBlob(canvas, "image/webp", quality);
  let ext = "webp";
  let mime = "image/webp";

  // Fallback for older browsers without WebP encoding support
  if (!blob || blob.type !== "image/webp") {
    blob = await canvasToBlob(canvas, "image/jpeg", 0.84);
    ext = "jpg";
    mime = "image/jpeg";
  }
  if (!blob) {
    throw new Error("Gagal mengompres gambar di perangkat ini.");
  }

  const name = `${slugifyFilename(file.name)}.${ext}`;
  const base64 = await blobToBase64(blob);
  const previewUrl = URL.createObjectURL(blob);

  return {
    filename: name,
    repoPath: `media/${name}`,
    mime,
    width: targetW,
    height: targetH,
    size: blob.size,
    originalSize: file.size,
    base64,
    previewUrl
  };
}
