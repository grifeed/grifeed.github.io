// GRIFEED Visual Admin App Controller (100% mobile-first, zero-code workflow).

import { GitHubClient } from "./github-api.js";
import { optimizeImageFile, formatBytes } from "./media-utils.js";
import {
  escapeHtml,
  slugify,
  safeUrl,
  sanitizeInlineHtml,
  createBlock,
  BLOCK_LABELS,
  normalizeRichContent,
  renderPreviewHtml
} from "./editor.js";

const CREDS_KEY = "grifeed_admin_creds";
const DRAFT_KEY = "grifeed_local_draft_v1";
const THEME_KEY = "grifeed_theme";

const state = {
  client: null,
  creds: null,
  commitSha: null,
  settings: {},
  categories: [],
  posts: [],
  media: [],
  postFilter: "all",
  postSearch: "",
  activeTab: "posts",
  editingOriginalPath: null,
  editingSlugLocked: false,
  draft: null,
  pendingUploads: new Map(), // repoPath -> { base64, previewUrl, width, height, size, filename }
  activeRichEl: null,
  savedRange: null,
  mediaPickCallback: null,
  deployPollTimer: null
};

const $ = (id) => document.getElementById(id);

function showToast(message) {
  const el = $("admin-toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, 2900);
}

function setBusy(visible, text = "Memproses...") {
  $("busy-text").textContent = text;
  $("busy-overlay").hidden = !visible;
}

// Fallback light-dismiss for native <dialog closedby="any"> on browsers without support
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
    let downOutside = false;
    dialog.addEventListener("pointerdown", (e) => { downOutside = isOutside(e, dialog); });
    dialog.addEventListener("pointerup", (e) => {
      if (downOutside && isOutside(e, dialog)) dialog.close();
    });
  });
}

function confirmDialog({ title = "Konfirmasi", message, okLabel = "Ya, Lanjutkan", danger = true }) {
  return new Promise((resolve) => {
    const dlg = $("confirm-dialog");
    $("confirm-title").textContent = title;
    $("confirm-message").textContent = message;
    const okBtn = $("confirm-ok-btn");
    okBtn.textContent = okLabel;
    okBtn.className = danger ? "btn btn-danger" : "btn btn-primary";

    const onClose = () => {
      const confirmed = dlg.returnValue === "confirm";
      dlg.returnValue = "";
      resolve(confirmed);
    };
    dlg.addEventListener("close", onClose, { once: true });
    dlg.showModal();
  });
}

function promptLinkDialog(defaultUrl = "https://") {
  return new Promise((resolve) => {
    const dlg = $("link-dialog");
    const form = $("link-form");
    const input = $("link-url-input");
    const cancelBtn = $("link-cancel-btn");
    input.value = defaultUrl;

    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      form.removeEventListener("submit", onSubmit);
      cancelBtn.removeEventListener("click", onCancel);
      dlg.removeEventListener("close", onClose);
      resolve(val);
    };
    const onSubmit = (e) => {
      e.preventDefault();
      const cleaned = safeUrl(input.value, { allowRelative: true });
      if (!cleaned) {
        showToast("Masukkan tautan valid (awalan https://)");
        return;
      }
      dlg.close();
      finish(cleaned);
    };
    const onCancel = () => {
      dlg.close();
      finish(null);
    };
    const onClose = () => {
      dlg.returnValue = "";
      finish(null);
    };

    form.addEventListener("submit", onSubmit);
    cancelBtn.addEventListener("click", onCancel);
    dlg.addEventListener("close", onClose);
    dlg.showModal();
    input.focus();
    input.select();
  });
}

function resolveMediaUrl(src) {
  if (!src) return "";
  const clean = src.startsWith("/") ? src.slice(1) : src;
  if (state.pendingUploads.has(clean)) {
    return state.pendingUploads.get(clean).previewUrl;
  }
  if (/^https?:\/\//i.test(src)) return src;
  return src.startsWith("/") ? src : `/${src}`;
}

function formatDateShort(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  try {
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta"
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function toDatetimeLocalValue(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocalValue(val) {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

// ---------- AUTH ----------
function saveCreds(creds) {
  try { localStorage.setItem(CREDS_KEY, JSON.stringify(creds)); } catch {}
}

function loadCreds() {
  try {
    const raw = localStorage.getItem(CREDS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearCreds() {
  try { localStorage.removeItem(CREDS_KEY); } catch {}
}

async function connectWithCreds(creds) {
  const client = new GitHubClient(creds);
  const repoInfo = await client.verifyAccess();
  if (!repoInfo.canPush) {
    throw new Error("Token tidak memiliki izin tulis ke repositori ini.");
  }
  state.client = client;
  state.creds = { ...creds, branch: repoInfo.defaultBranch };
  saveCreds(state.creds);
  await reloadWorkspace();
  $("login-view").hidden = true;
  $("app-view").hidden = false;
  $("conn-info").textContent = `Terhubung ke ${repoInfo.fullName} (branch ${repoInfo.defaultBranch}).`;
  checkLocalDraftBanner();
  pollDeployStatus();
}

async function reloadWorkspace(showMessage = false) {
  setBusy(true, "Memuat data GRIFEED...");
  try {
    const ws = await state.client.loadWorkspace();
    state.commitSha = ws.commitSha;
    state.settings = ws.settings || {};
    state.categories = Array.isArray(ws.categories) ? ws.categories : [];
    state.posts = ws.posts || [];
    state.media = ws.media || [];
    $("topbar-title").textContent = state.settings.siteName || "GRIFEED";
    renderPostsList();
    renderCategoryOptions();
    renderMediaGrid();
    renderSettingsForm();
    if (showMessage) showToast("Data terbaru dimuat");
  } finally {
    setBusy(false);
  }
}

async function pollDeployStatus(targetSha = null) {
  clearTimeout(state.deployPollTimer);
  const pill = $("deploy-pill");
  const run = await state.client?.getLatestDeployStatus();
  if (!run) {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  if (run.status === "completed") {
    if (run.conclusion === "success") {
      pill.className = "status-pill live";
      pill.textContent = "Live";
      if (targetSha && run.headSha === targetSha) {
        showToast("Perubahan sudah tayang di GRIFEED!");
      }
    } else {
      pill.className = "status-pill failed";
      pill.textContent = "Build gagal";
    }
  } else {
    pill.className = "status-pill building";
    pill.textContent = "Memperbarui...";
    state.deployPollTimer = setTimeout(() => pollDeployStatus(targetSha), 6000);
  }
}

// ---------- TABS ----------
function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".tab-panel").forEach((el) => {
    el.hidden = el.id !== `tab-${tab}`;
  });
  document.querySelectorAll(".admin-nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  if (tab === "editor" && !state.draft) {
    startNewPost();
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

// ---------- TAB 1: POSTS ----------
function renderPostsList() {
  const listEl = $("posts-list");
  const query = state.postSearch.trim().toLowerCase();
  const filtered = state.posts.filter(({ data }) => {
    if (state.postFilter === "published" && data.status !== "published") return false;
    if (state.postFilter === "draft" && data.status !== "draft") return false;
    if (state.postFilter === "featured" && !data.featured) return false;
    if (query) {
      const hay = `${data.title || ""} ${data.excerpt || ""} ${data.category || ""} ${(data.tags || []).join(" ")}`.toLowerCase();
      return hay.includes(query);
    }
    return true;
  });

  const pubCount = state.posts.filter((p) => p.data.status === "published").length;
  const draftCount = state.posts.filter((p) => p.data.status === "draft").length;
  $("posts-summary").textContent = `${pubCount} terbit · ${draftCount} draf`;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-box"><p>Belum ada artikel yang cocok.</p></div>`;
    return;
  }

  listEl.innerHTML = "";
  for (const item of filtered) {
    const p = item.data;
    const catObj = state.categories.find((c) => c.slug === p.category);
    const card = document.createElement("article");
    card.className = "post-item";
    card.innerHTML = `
      <div class="post-item-top">
        ${p.cover?.src ? `<img class="post-item-thumb" src="${escapeHtml(resolveMediaUrl(p.cover.src))}" alt="">` : ""}
        <div class="post-item-info">
          <div class="post-item-badges">
            <span class="badge ${p.status === "published" ? "published" : "draft"}">${p.status === "published" ? "Terbit" : "Draf"}</span>
            ${p.featured ? `<span class="badge featured">Pilihan</span>` : ""}
            ${catObj ? `<span class="badge">${escapeHtml(catObj.name)}</span>` : ""}
          </div>
          <h3 class="post-item-title">${escapeHtml(p.title || "Tanpa Judul")}</h3>
          <p class="post-item-meta">${escapeHtml(formatDateShort(p.publishedAt))}</p>
        </div>
      </div>
      <div class="post-item-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-act="edit">Edit</button>
        ${p.status === "published" ? `<a href="/post/${escapeHtml(p.slug)}/" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">Lihat</a>` : ""}
        <button type="button" class="btn btn-ghost btn-sm" data-act="dup">Duplikat</button>
        <button type="button" class="btn btn-danger btn-sm" data-act="del">Hapus</button>
      </div>`;
    card.querySelector('[data-act="edit"]').addEventListener("click", () => openEditPost(item));
    card.querySelector('[data-act="dup"]').addEventListener("click", () => duplicatePost(item));
    card.querySelector('[data-act="del"]').addEventListener("click", () => deletePost(item));
    listEl.appendChild(card);
  }
}

async function deletePost(item) {
  const ok = await confirmDialog({
    title: "Hapus artikel ini?",
    message: `“${item.data.title || "Tanpa Judul"}” akan dihapus dari GRIFEED.`,
    okLabel: "Hapus Permanen"
  });
  if (!ok) return;
  setBusy(true, "Menghapus artikel...");
  try {
    const newSha = await state.client.commitAtomic(
      `Hapus artikel: ${item.data.title || item.path}`,
      [{ path: item.path, delete: true }],
      state.commitSha
    );
    state.commitSha = newSha;
    state.posts = state.posts.filter((p) => p.path !== item.path);
    renderPostsList();
    showToast("Artikel dihapus");
    pollDeployStatus(newSha);
  } catch (err) {
    showToast(err.message);
  } finally {
    setBusy(false);
  }
}

function duplicatePost(item) {
  const copy = JSON.parse(JSON.stringify(item.data));
  copy.slug = `${copy.slug}-salinan`;
  copy.title = `${copy.title} (Salinan)`;
  copy.status = "draft";
  copy.featured = false;
  copy.publishedAt = new Date().toISOString();
  state.editingOriginalPath = null;
  state.editingSlugLocked = false;
  state.draft = copy;
  state.pendingUploads.clear();
  hydrateEditor();
  switchTab("editor");
  showToast("Salinan dibuka sebagai draf baru");
}

// ---------- TAB 2: VISUAL BLOCK EDITOR ----------
function startNewPost() {
  state.editingOriginalPath = null;
  state.editingSlugLocked = false;
  state.pendingUploads.clear();
  const firstCat = state.categories[0]?.slug || "catatan";
  state.draft = {
    slug: "",
    title: "",
    excerpt: "",
    category: firstCat,
    tags: [],
    cover: null,
    status: "draft",
    featured: false,
    publishedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    blocks: [createBlock("paragraph")]
  };
  hydrateEditor();
}

function openEditPost(item) {
  state.editingOriginalPath = item.path;
  state.editingSlugLocked = true;
  state.pendingUploads.clear();
  state.draft = JSON.parse(JSON.stringify(item.data));
  if (!Array.isArray(state.draft.blocks) || state.draft.blocks.length === 0) {
    state.draft.blocks = [createBlock("paragraph")];
  }
  hydrateEditor();
  switchTab("editor");
}

function renderCategoryOptions() {
  const sel = $("post-category");
  const current = state.draft?.category || "";
  sel.innerHTML = state.categories.length
    ? state.categories.map((c) => `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.name)}</option>`).join("")
    : `<option value="umum">Umum</option>`;
  if (current) sel.value = current;
}

function hydrateEditor() {
  const d = state.draft;
  $("editor-mode-label").textContent = state.editingOriginalPath
    ? (d.status === "published" ? "Edit Terbitan" : "Edit Draf")
    : "Artikel Baru";
  $("post-title").value = d.title || "";
  $("post-excerpt").value = d.excerpt || "";
  renderCategoryOptions();
  $("post-category").value = d.category || state.categories[0]?.slug || "umum";
  $("post-tags").value = Array.isArray(d.tags) ? d.tags.join(", ") : "";
  $("post-slug").value = d.slug || "";
  $("post-date").value = toDatetimeLocalValue(d.publishedAt);
  $("post-featured").checked = Boolean(d.featured);
  renderCoverBox();
  renderBlocksEditor();
  $("editor-autosave-label").textContent = "Tersimpan otomatis di perangkat";
}

function renderCoverBox() {
  const cover = state.draft?.cover;
  const hasCover = Boolean(cover && cover.src);
  $("cover-preview-wrap").hidden = !hasCover;
  $("cover-empty-wrap").hidden = hasCover;
  $("cover-alt-input").hidden = !hasCover;
  if (hasCover) {
    $("cover-preview-img").src = resolveMediaUrl(cover.src);
    $("cover-alt-input").value = cover.alt || "";
  }
}

function scheduleLocalAutosave() {
  clearTimeout(scheduleLocalAutosave._t);
  $("editor-autosave-label").textContent = "Menyimpan...";
  scheduleLocalAutosave._t = setTimeout(() => {
    try {
      const payload = {
        savedAt: new Date().toISOString(),
        editingOriginalPath: state.editingOriginalPath,
        draft: state.draft
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
      $("editor-autosave-label").textContent = "Draf lokal tersimpan";
    } catch {
      $("editor-autosave-label").textContent = "Gagal auto-save lokal";
    }
  }, 450);
}

function checkLocalDraftBanner() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) { $("local-draft-banner").hidden = true; return; }
    const saved = JSON.parse(raw);
    if (!saved?.draft) { $("local-draft-banner").hidden = true; return; }
    $("local-draft-info").textContent = `“${saved.draft.title || "Artikel tanpa judul"}” · ${formatDateShort(saved.savedAt)}`;
    $("local-draft-banner").hidden = false;
  } catch {
    $("local-draft-banner").hidden = true;
  }
}

function clearLocalDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch {}
  $("local-draft-banner").hidden = true;
}

function renderBlocksEditor() {
  const container = $("blocks-container");
  container.innerHTML = "";
  const blocks = state.draft.blocks;

  blocks.forEach((block, idx) => {
    const card = document.createElement("div");
    card.className = "block-card";

    const head = document.createElement("div");
    head.className = "block-head";
    head.innerHTML = `
      <span class="block-type-label">${escapeHtml(BLOCK_LABELS[block.type] || block.type)}</span>
      <div class="block-controls">
        <button type="button" class="blk-btn" data-move="up" ${idx === 0 ? "disabled" : ""} aria-label="Geser ke atas">↑</button>
        <button type="button" class="blk-btn" data-move="down" ${idx === blocks.length - 1 ? "disabled" : ""} aria-label="Geser ke bawah">↓</button>
        <button type="button" class="blk-btn" data-move="dup" aria-label="Duplikat blok">⧉</button>
        <button type="button" class="blk-btn danger" data-move="del" aria-label="Hapus blok">✕</button>
      </div>`;
    head.querySelector('[data-move="up"]').addEventListener("click", () => {
      if (idx === 0) return;
      [blocks[idx - 1], blocks[idx]] = [blocks[idx], blocks[idx - 1]];
      renderBlocksEditor(); scheduleLocalAutosave();
    });
    head.querySelector('[data-move="down"]').addEventListener("click", () => {
      if (idx >= blocks.length - 1) return;
      [blocks[idx + 1], blocks[idx]] = [blocks[idx], blocks[idx + 1]];
      renderBlocksEditor(); scheduleLocalAutosave();
    });
    head.querySelector('[data-move="dup"]').addEventListener("click", () => {
      blocks.splice(idx + 1, 0, JSON.parse(JSON.stringify(block)));
      renderBlocksEditor(); scheduleLocalAutosave();
    });
    head.querySelector('[data-move="del"]').addEventListener("click", () => {
      blocks.splice(idx, 1);
      if (blocks.length === 0) blocks.push(createBlock("paragraph"));
      renderBlocksEditor(); scheduleLocalAutosave();
    });

    card.appendChild(head);
    card.appendChild(buildBlockBody(block));
    container.appendChild(card);
  });
}

function attachRichHandlers(el, onUpdate) {
  el.addEventListener("focus", () => { state.activeRichEl = el; });
  el.addEventListener("mouseup", saveCurrentRange);
  el.addEventListener("keyup", saveCurrentRange);
  el.addEventListener("input", () => {
    onUpdate(normalizeRichContent(el));
    scheduleLocalAutosave();
  });
  // Force clean plain-text paste to prevent dirty HTML from WhatsApp/Word
  el.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain") || "";
    document.execCommand("insertText", false, text);
  });
}

function saveCurrentRange() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    state.savedRange = sel.getRangeAt(0).cloneRange();
  }
}

function buildBlockBody(block) {
  const wrap = document.createElement("div");
  wrap.className = "block-row";

  if (block.type === "paragraph") {
    const ed = document.createElement("div");
    ed.className = "rich-input";
    ed.contentEditable = "true";
    ed.dataset.placeholder = "Tulis paragraf di sini...";
    ed.innerHTML = sanitizeInlineHtml(block.html || "");
    attachRichHandlers(ed, (val) => { block.html = val; });
    wrap.appendChild(ed);
  } else if (block.type === "heading") {
    const sel = document.createElement("select");
    sel.className = "block-select";
    sel.innerHTML = `<option value="2">Subjudul Besar</option><option value="3">Subjudul Sedang</option>`;
    sel.value = String(block.level === 3 ? 3 : 2);
    sel.addEventListener("change", () => { block.level = Number(sel.value); scheduleLocalAutosave(); });
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "block-input";
    inp.placeholder = "Tulis judul bagian...";
    inp.value = block.text || "";
    inp.addEventListener("input", () => { block.text = inp.value; scheduleLocalAutosave(); });
    wrap.append(sel, inp);
  } else if (block.type === "image") {
    if (block.src) {
      const img = document.createElement("img");
      img.className = "block-img-preview";
      img.src = resolveMediaUrl(block.src);
      img.alt = block.alt || "";
      wrap.appendChild(img);
    }
    const btnRow = document.createElement("div");
    btnRow.className = "banner-actions";
    const uploadLabel = document.createElement("label");
    uploadLabel.className = "btn btn-secondary btn-sm file-btn";
    uploadLabel.textContent = block.src ? "Ganti Foto" : "Unggah dari HP";
    const fileInp = document.createElement("input");
    fileInp.type = "file"; fileInp.accept = "image/*"; fileInp.hidden = true;
    fileInp.addEventListener("change", async () => {
      if (!fileInp.files?.[0]) return;
      try {
        setBusy(true, "Mengompres gambar ke WebP...");
        const opt = await optimizeImageFile(fileInp.files[0]);
        state.pendingUploads.set(opt.repoPath, opt);
        block.src = `/${opt.repoPath}`;
        block.width = opt.width;
        block.height = opt.height;
        renderBlocksEditor();
        scheduleLocalAutosave();
        showToast(`Siap diunggah (${formatBytes(opt.size)})`);
      } catch (err) {
        showToast(err.message);
      } finally {
        setBusy(false);
      }
    });
    uploadLabel.appendChild(fileInp);

    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "btn btn-ghost btn-sm";
    pickBtn.textContent = "Pilih dari Media";
    pickBtn.addEventListener("click", () => openMediaPicker((mediaItem) => {
      block.src = mediaItem.src;
      renderBlocksEditor();
      scheduleLocalAutosave();
    }));
    btnRow.append(uploadLabel, pickBtn);

    const alt = document.createElement("input");
    alt.type = "text"; alt.className = "block-input"; alt.placeholder = "Deskripsi singkat gambar (SEO)";
    alt.value = block.alt || "";
    alt.addEventListener("input", () => { block.alt = alt.value; scheduleLocalAutosave(); });

    const cap = document.createElement("input");
    cap.type = "text"; cap.className = "block-input"; cap.placeholder = "Keterangan di bawah gambar (opsional)";
    cap.value = block.caption || "";
    cap.addEventListener("input", () => { block.caption = cap.value; scheduleLocalAutosave(); });

    wrap.append(btnRow, alt, cap);
  } else if (block.type === "quote") {
    const ta = document.createElement("textarea");
    ta.className = "block-textarea"; ta.placeholder = "Tulis kutipan...";
    ta.value = block.text || "";
    ta.addEventListener("input", () => { block.text = ta.value; scheduleLocalAutosave(); });
    const cite = document.createElement("input");
    cite.type = "text"; cite.className = "block-input"; cite.placeholder = "Sumber / nama tokoh (opsional)";
    cite.value = block.cite || "";
    cite.addEventListener("input", () => { block.cite = cite.value; scheduleLocalAutosave(); });
    wrap.append(ta, cite);
  } else if (block.type === "list") {
    const sel = document.createElement("select");
    sel.className = "block-select";
    sel.innerHTML = `<option value="unordered">Daftar Poin (•)</option><option value="ordered">Daftar Bernomor (1, 2, 3)</option>`;
    sel.value = block.style === "ordered" ? "ordered" : "unordered";
    sel.addEventListener("change", () => { block.style = sel.value; scheduleLocalAutosave(); });
    wrap.appendChild(sel);

    if (!Array.isArray(block.items) || block.items.length === 0) block.items = [""];
    block.items.forEach((txt, i) => {
      const row = document.createElement("div");
      row.className = "list-item-row";
      const inp = document.createElement("input");
      inp.type = "text"; inp.className = "block-input";
      inp.placeholder = `Item ${i + 1}`;
      inp.value = String(txt).replace(/<[^>]*>/g, "");
      inp.addEventListener("input", () => { block.items[i] = inp.value; scheduleLocalAutosave(); });
      const rm = document.createElement("button");
      rm.type = "button"; rm.className = "blk-btn danger"; rm.textContent = "✕";
      rm.addEventListener("click", () => {
        block.items.splice(i, 1);
        if (block.items.length === 0) block.items.push("");
        renderBlocksEditor(); scheduleLocalAutosave();
      });
      row.append(inp, rm);
      wrap.appendChild(row);
    });
    const addItem = document.createElement("button");
    addItem.type = "button"; addItem.className = "btn btn-ghost btn-sm";
    addItem.textContent = "+ Tambah Poin";
    addItem.addEventListener("click", () => {
      block.items.push("");
      renderBlocksEditor(); scheduleLocalAutosave();
    });
    wrap.appendChild(addItem);
  } else if (block.type === "callout") {
    const title = document.createElement("input");
    title.type = "text"; title.className = "block-input"; title.placeholder = "Judul kotak sorotan";
    title.value = block.title || "";
    title.addEventListener("input", () => { block.title = title.value; scheduleLocalAutosave(); });
    const ta = document.createElement("textarea");
    ta.className = "block-textarea"; ta.placeholder = "Isi catatan penting...";
    ta.value = block.text || "";
    ta.addEventListener("input", () => { block.text = ta.value; scheduleLocalAutosave(); });
    wrap.append(title, ta);
  } else if (block.type === "youtube") {
    const url = document.createElement("input");
    url.type = "url"; url.className = "block-input"; url.placeholder = "Tempel tautan YouTube (https://youtu.be/...)";
    url.value = block.url || "";
    url.addEventListener("input", () => { block.url = url.value; scheduleLocalAutosave(); });
    const cap = document.createElement("input");
    cap.type = "text"; cap.className = "block-input"; cap.placeholder = "Keterangan video (opsional)";
    cap.value = block.caption || "";
    cap.addEventListener("input", () => { block.caption = cap.value; scheduleLocalAutosave(); });
    wrap.append(url, cap);
  } else if (block.type === "divider") {
    const hr = document.createElement("hr");
    hr.style.cssText = "border:0;border-top:1px solid var(--border-strong);margin:8px 20%;";
    wrap.appendChild(hr);
  }

  return wrap;
}

async function applyInlineFormat(cmd) {
  const el = state.activeRichEl;
  if (!el || !document.body.contains(el)) {
    showToast("Ketuk di dalam blok paragraf terlebih dahulu");
    return;
  }
  el.focus();
  if (state.savedRange) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(state.savedRange);
  }
  if (cmd === "link") {
    const url = await promptLinkDialog("https://");
    if (!url) return;
    el.focus();
    if (state.savedRange) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(state.savedRange);
    }
    document.execCommand("createLink", false, url);
  } else if (cmd === "clear") {
    document.execCommand("removeFormat");
    document.execCommand("unlink");
  } else {
    document.execCommand(cmd);
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function syncHeaderFieldsToDraft() {
  const d = state.draft;
  d.title = $("post-title").value.trim();
  d.excerpt = $("post-excerpt").value.trim();
  d.category = $("post-category").value;
  d.tags = $("post-tags").value.split(",").map((t) => t.trim()).filter(Boolean);
  d.slug = slugify($("post-slug").value || d.title, `artikel-${Date.now().toString(36)}`);
  d.publishedAt = fromDatetimeLocalValue($("post-date").value);
  d.updatedAt = new Date().toISOString();
  d.featured = $("post-featured").checked;
  if (d.cover && d.cover.src) {
    d.cover.alt = $("cover-alt-input").value.trim() || d.title;
  }
}

async function saveCurrentPost(status) {
  syncHeaderFieldsToDraft();
  const d = state.draft;
  if (!d.title) {
    showToast("Judul artikel wajib diisi");
    $("post-title").focus();
    return;
  }
  d.status = status;

  const targetPath = `content/posts/${d.slug}.json`;
  const usedPaths = new Set();
  if (d.cover?.src) usedPaths.add(d.cover.src.replace(/^\//, ""));
  for (const b of d.blocks) {
    if (b.type === "image" && b.src) usedPaths.add(b.src.replace(/^\//, ""));
  }

  const changes = [];
  for (const [repoPath, opt] of state.pendingUploads.entries()) {
    if (usedPaths.has(repoPath)) {
      changes.push({ path: repoPath, content: opt.base64, encoding: "base64" });
    }
  }
  changes.push({
    path: targetPath,
    content: JSON.stringify(d, null, 2) + "\n",
    encoding: "utf-8"
  });
  if (state.editingOriginalPath && state.editingOriginalPath !== targetPath) {
    changes.push({ path: state.editingOriginalPath, delete: true });
  }

  setBusy(true, status === "published" ? "Menerbitkan artikel ke GRIFEED..." : "Menyimpan draf...");
  try {
    const label = status === "published" ? "Terbitkan" : "Simpan draf";
    const newSha = await state.client.commitAtomic(`${label}: ${d.title}`, changes, state.commitSha);
    state.commitSha = newSha;
    state.pendingUploads.clear();
    clearLocalDraft();
    await reloadWorkspace();
    state.editingOriginalPath = targetPath;
    state.editingSlugLocked = true;
    showToast(status === "published" ? "Berhasil diterbitkan! Tayang dalam ~15–30 detik." : "Draf tersimpan di repositori");
    switchTab("posts");
    pollDeployStatus(newSha);
  } catch (err) {
    showToast(err.message);
  } finally {
    setBusy(false);
  }
}

// ---------- TAB 3: MEDIA ----------
function findMediaUsage(src) {
  let count = 0;
  for (const { data } of state.posts) {
    if (data.cover?.src === src) count++;
    else if ((data.blocks || []).some((b) => b.type === "image" && b.src === src)) count++;
  }
  return count;
}

function renderMediaGrid() {
  const grid = $("media-grid");
  $("media-summary").textContent = `${state.media.length} gambar tersimpan`;
  if (state.media.length === 0) {
    grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1;"><p>Belum ada gambar di pustaka media.</p></div>`;
    return;
  }
  grid.innerHTML = "";
  for (const m of state.media) {
    const usage = findMediaUsage(m.src);
    const card = document.createElement("div");
    card.className = "media-card";
    card.innerHTML = `
      <div class="media-thumb-btn"><img src="${escapeHtml(m.src)}" alt="${escapeHtml(m.name)}" loading="lazy"></div>
      <div class="media-card-body">
        <p class="media-name">${escapeHtml(m.name)}</p>
        <p class="media-meta">${escapeHtml(formatBytes(m.size))} · ${usage ? `Dipakai (${usage})` : "Tidak terpakai"}</p>
        <button type="button" class="btn btn-danger btn-sm" style="min-height:32px;font-size:.76rem;">Hapus</button>
      </div>`;
    card.querySelector("button").addEventListener("click", () => deleteMediaItem(m, usage));
    grid.appendChild(card);
  }
}

async function deleteMediaItem(m, usage) {
  const ok = await confirmDialog({
    title: "Hapus gambar?",
    message: usage
      ? `Gambar “${m.name}” sedang dipakai di ${usage} artikel. Menghapusnya dapat membuat gambar tersebut hilang.`
      : `Hapus “${m.name}” dari repositori?`,
    okLabel: "Hapus"
  });
  if (!ok) return;
  setBusy(true, "Menghapus gambar...");
  try {
    const newSha = await state.client.commitAtomic(
      `Hapus media: ${m.name}`,
      [{ path: m.path, delete: true }],
      state.commitSha
    );
    state.commitSha = newSha;
    state.media = state.media.filter((x) => x.path !== m.path);
    renderMediaGrid();
    showToast("Gambar dihapus");
  } catch (err) {
    showToast(err.message);
  } finally {
    setBusy(false);
  }
}

function openMediaPicker(onSelect) {
  state.mediaPickCallback = onSelect;
  const grid = $("media-picker-grid");
  grid.innerHTML = "";
  if (state.media.length === 0) {
    grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1;"><p>Pustaka media masih kosong. Unggah foto langsung dari HP.</p></div>`;
  } else {
    for (const m of state.media) {
      const card = document.createElement("div");
      card.className = "media-card";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "media-thumb-btn";
      btn.innerHTML = `<img src="${escapeHtml(m.src)}" alt="${escapeHtml(m.name)}" loading="lazy">`;
      btn.addEventListener("click", () => {
        $("media-picker-dialog").close();
        state.mediaPickCallback?.(m);
      });
      const body = document.createElement("div");
      body.className = "media-card-body";
      body.innerHTML = `<p class="media-name">${escapeHtml(m.name)}</p>`;
      card.append(btn, body);
      grid.appendChild(card);
    }
  }
  $("media-picker-dialog").showModal();
}

// ---------- TAB 4: SETTINGS ----------
function renderSettingsForm() {
  const s = state.settings;
  $("set-site-name").value = s.siteName || "GRIFEED";
  $("set-tagline").value = s.tagline || "";
  $("set-description").value = s.description || "";
  $("set-footer-note").value = s.footerNote || "";
  $("set-author-name").value = s.author?.name || "";
  $("set-author-role").value = s.author?.role || "";
  $("set-accent-light").value = s.accentLight || "#C2410C";
  $("set-accent-dark").value = s.accentDark || "#F97316";
  $("set-theme-default").value = s.themeDefault || "auto";
  $("set-about-title").value = s.about?.title || "Tentang GRIFEED";
  $("set-about-lead").value = s.about?.lead || "";

  const aboutParagraphs = (s.about?.blocks || [])
    .filter((b) => b.type === "paragraph" || b.type === "quote")
    .map((b) => (b.html ?? b.text ?? "").replace(/<[^>]*>/g, ""))
    .filter(Boolean)
    .join("\n\n");
  $("set-about-body").value = aboutParagraphs;

  $("set-soc-email").value = s.social?.email || "";
  $("set-soc-instagram").value = s.social?.instagram || "";
  $("set-soc-x").value = s.social?.x || "";
  $("set-soc-threads").value = s.social?.threads || "";
  $("set-soc-youtube").value = s.social?.youtube || "";

  renderCategoriesEditor();
}

function renderCategoriesEditor() {
  const el = $("categories-editor");
  el.innerHTML = "";
  state.categories.forEach((cat, idx) => {
    const row = document.createElement("div");
    row.className = "cat-row";
    row.innerHTML = `
      <div class="cat-row-top">
        <input type="text" class="block-input" placeholder="Nama kategori" value="${escapeHtml(cat.name || "")}">
        <button type="button" class="blk-btn danger" aria-label="Hapus kategori">✕</button>
      </div>
      <input type="text" class="block-input" placeholder="Deskripsi singkat kategori" value="${escapeHtml(cat.description || "")}">`;
    const [nameInp, descInp] = row.querySelectorAll("input");
    nameInp.addEventListener("input", () => {
      cat.name = nameInp.value;
      cat.slug = slugify(nameInp.value, "kategori");
    });
    descInp.addEventListener("input", () => { cat.description = descInp.value; });
    row.querySelector("button").addEventListener("click", () => {
      state.categories.splice(idx, 1);
      renderCategoriesEditor();
    });
    el.appendChild(row);
  });
}

async function saveSettings() {
  const aboutBlocks = $("set-about-body").value
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((text) => ({ type: "paragraph", html: escapeHtml(text) }));

  const updatedSettings = {
    ...state.settings,
    siteName: $("set-site-name").value.trim() || "GRIFEED",
    siteUrl: state.settings.siteUrl || "https://grifeed.github.io",
    tagline: $("set-tagline").value.trim(),
    description: $("set-description").value.trim(),
    footerNote: $("set-footer-note").value.trim(),
    themeDefault: $("set-theme-default").value,
    accentLight: $("set-accent-light").value,
    accentDark: $("set-accent-dark").value,
    author: {
      ...(state.settings.author || {}),
      name: $("set-author-name").value.trim() || "Redaksi GRIFEED",
      role: $("set-author-role").value.trim()
    },
    about: {
      title: $("set-about-title").value.trim() || "Tentang GRIFEED",
      lead: $("set-about-lead").value.trim(),
      blocks: aboutBlocks
    },
    social: {
      email: $("set-soc-email").value.trim(),
      instagram: $("set-soc-instagram").value.trim(),
      x: $("set-soc-x").value.trim(),
      threads: $("set-soc-threads").value.trim(),
      youtube: $("set-soc-youtube").value.trim()
    }
  };

  const cleanCats = state.categories
    .map((c) => ({ slug: slugify(c.name, "umum"), name: String(c.name || "").trim(), description: String(c.description || "").trim() }))
    .filter((c) => c.name);

  setBusy(true, "Menyimpan pengaturan situs...");
  try {
    const newSha = await state.client.commitAtomic(
      "Perbarui pengaturan situs & kategori",
      [
        { path: "content/settings.json", content: JSON.stringify(updatedSettings, null, 2) + "\n", encoding: "utf-8" },
        { path: "content/categories.json", content: JSON.stringify(cleanCats, null, 2) + "\n", encoding: "utf-8" }
      ],
      state.commitSha
    );
    state.commitSha = newSha;
    state.settings = updatedSettings;
    state.categories = cleanCats;
    $("topbar-title").textContent = updatedSettings.siteName;
    renderCategoryOptions();
    showToast("Pengaturan disimpan! Tayang dalam ~15–30 detik.");
    pollDeployStatus(newSha);
  } catch (err) {
    showToast(err.message);
  } finally {
    setBusy(false);
  }
}

// ---------- EVENTS ----------
function bindEvents() {
  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("login-error");
    errEl.hidden = true;
    const creds = {
      owner: $("login-owner").value.trim(),
      repo: $("login-repo").value.trim(),
      token: $("login-token").value.trim()
    };
    const btn = $("login-submit");
    btn.disabled = true;
    btn.textContent = "Memeriksa koneksi...";
    try {
      await connectWithCreds(creds);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = "Masuk ke Panel Visual";
    }
  });

  document.querySelectorAll(".admin-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.tab === "editor" && !state.draft) startNewPost();
      switchTab(btn.dataset.tab);
    });
  });

  $("btn-sync").addEventListener("click", () => reloadWorkspace(true));
  $("btn-new-post-top").addEventListener("click", () => {
    startNewPost();
    switchTab("editor");
  });

  $("btn-restore-draft").addEventListener("click", () => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      if (saved?.draft) {
        state.editingOriginalPath = saved.editingOriginalPath || null;
        state.editingSlugLocked = Boolean(state.editingOriginalPath);
        state.draft = saved.draft;
        hydrateEditor();
        switchTab("editor");
      }
    } catch {}
  });
  $("btn-discard-draft").addEventListener("click", clearLocalDraft);

  $("admin-post-search").addEventListener("input", (e) => {
    state.postSearch = e.target.value;
    renderPostsList();
  });
  document.querySelectorAll("[data-filter]").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("[data-filter]").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      state.postFilter = chip.dataset.filter;
      renderPostsList();
    });
  });

  // Editor header inputs
  $("post-title").addEventListener("input", () => {
    state.draft.title = $("post-title").value;
    if (!state.editingSlugLocked) {
      const s = slugify(state.draft.title, "");
      state.draft.slug = s;
      $("post-slug").value = s;
    }
    scheduleLocalAutosave();
  });
  $("post-slug").addEventListener("input", () => {
    state.editingSlugLocked = true;
    state.draft.slug = slugify($("post-slug").value, "");
    scheduleLocalAutosave();
  });
  ["post-excerpt", "post-category", "post-tags", "post-date", "post-featured"].forEach((id) => {
    $(id).addEventListener("input", scheduleLocalAutosave);
    $(id).addEventListener("change", scheduleLocalAutosave);
  });
  $("cover-alt-input").addEventListener("input", () => {
    if (state.draft.cover) state.draft.cover.alt = $("cover-alt-input").value;
    scheduleLocalAutosave();
  });

  // Cover upload / replace / remove
  const handleCoverUpload = async (file) => {
    if (!file) return;
    try {
      setBusy(true, "Mengompres sampul ke WebP...");
      const opt = await optimizeImageFile(file);
      state.pendingUploads.set(opt.repoPath, opt);
      state.draft.cover = {
        src: `/${opt.repoPath}`,
        alt: state.draft.title || "",
        width: opt.width,
        height: opt.height
      };
      renderCoverBox();
      scheduleLocalAutosave();
      showToast(`Sampul dikompres (${formatBytes(opt.size)})`);
    } catch (err) {
      showToast(err.message);
    } finally {
      setBusy(false);
    }
  };
  $("cover-file-input").addEventListener("change", (e) => handleCoverUpload(e.target.files?.[0]));
  $("btn-cover-replace").addEventListener("click", () => $("cover-file-input").click());
  $("btn-cover-remove").addEventListener("click", () => {
    state.draft.cover = null;
    renderCoverBox();
    scheduleLocalAutosave();
  });
  $("btn-cover-from-media").addEventListener("click", () => openMediaPicker((m) => {
    state.draft.cover = { src: m.src, alt: state.draft.title || "", width: 1200, height: 675 };
    renderCoverBox();
    scheduleLocalAutosave();
  }));

  // Inline formatting buttons (preserve focus & selection on mobile keyboards)
  document.querySelectorAll(".fmt-btn").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => applyInlineFormat(btn.dataset.cmd));
  });

  // Add block dialog
  $("btn-add-block").addEventListener("click", () => $("add-block-dialog").showModal());
  document.querySelectorAll(".block-pick-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.draft.blocks.push(createBlock(btn.dataset.blockType));
      $("add-block-dialog").close();
      renderBlocksEditor();
      scheduleLocalAutosave();
    });
  });

  $("btn-save-draft").addEventListener("click", () => saveCurrentPost("draft"));
  $("btn-publish-post").addEventListener("click", () => saveCurrentPost("published"));
  $("btn-preview-post").addEventListener("click", () => {
    syncHeaderFieldsToDraft();
    $("preview-content").innerHTML = renderPreviewHtml(state.draft, resolveMediaUrl);
    $("preview-dialog").showModal();
  });

  // Media tab upload
  $("media-upload-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true, "Mengompres & mengunggah foto...");
    try {
      const opt = await optimizeImageFile(file);
      const newSha = await state.client.commitAtomic(
        `Unggah media: ${opt.filename}`,
        [{ path: opt.repoPath, content: opt.base64, encoding: "base64" }],
        state.commitSha
      );
      state.commitSha = newSha;
      await reloadWorkspace();
      showToast(`Foto diunggah (${formatBytes(opt.size)})`);
    } catch (err) {
      showToast(err.message);
    } finally {
      setBusy(false);
    }
  });

  // Settings tab
  document.querySelectorAll("#accent-swatches .swatch").forEach((sw) => {
    sw.addEventListener("click", () => {
      $("set-accent-light").value = sw.dataset.light;
      $("set-accent-dark").value = sw.dataset.dark;
    });
  });
  $("btn-add-category").addEventListener("click", () => {
    state.categories.push({ slug: "baru", name: "", description: "" });
    renderCategoriesEditor();
  });
  $("btn-save-settings").addEventListener("click", saveSettings);

  $("btn-admin-theme").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = next;
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch {}
  });

  $("btn-logout").addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "Keluar dari Admin?",
      message: "Token akses akan dihapus dari perangkat ini. Anda bisa masuk kembali kapan saja.",
      okLabel: "Keluar"
    });
    if (!ok) return;
    clearCreds();
    state.client = null;
    $("app-view").hidden = true;
    $("login-view").hidden = false;
    $("login-token").value = "";
  });
}

// ---------- INIT ----------
bindEvents();
const existing = loadCreds();
if (existing?.token && existing?.owner && existing?.repo) {
  $("login-owner").value = existing.owner;
  $("login-repo").value = existing.repo;
  connectWithCreds(existing).catch((err) => {
    clearCreds();
    $("login-error").textContent = `Sesi berakhir: ${err.message}`;
    $("login-error").hidden = false;
  });
}
