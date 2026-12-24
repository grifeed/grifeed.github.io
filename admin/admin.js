// GRIFEED Studio Controller — Full Mobile-First & Desktop Publishing Workflow.

import { GitHubClient } from "./github-api.js";
import { optimizeImageFile, formatBytes, readImageDimensions } from "./media-utils.js";
import {
  escapeHtml,
  slugify,
  safeUrl,
  sanitizeInlineHtml,
  createBlock,
  BLOCK_LABELS,
  normalizeRichContent,
  countWords,
  renderPreviewHtml
} from "./editor.js";

const CREDS_KEY = "grifeed_admin_creds";
const DRAFT_KEY = "grifeed_local_draft_v2";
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
  selectedPaths: new Set(),
  mediaFilter: "all",
  mediaSearch: "",
  activeTab: "posts",
  editingOriginalPath: null,
  editingSlugLocked: false,
  draft: null,
  isDirty: false,
  history: [],
  historyIdx: -1,
  insertAtIndex: null,
  pendingUploads: new Map(),
  activeRichEl: null,
  savedRange: null,
  mediaPickCallback: null,
  aboutBlocks: [],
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

// Fallback light-dismiss for native <dialog closedby="any">
if (!("closedBy" in HTMLDialogElement.prototype)) {
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
    let downOutside = false;
    dialog.addEventListener("pointerdown", (e) => { downOutside = isOutside(e, dialog); });
    dialog.addEventListener("pointerup", (e) => { if (downOutside && isOutside(e, dialog)) dialog.close(); });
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
    dlg.addEventListener("close", () => {
      const ok = dlg.returnValue === "confirm";
      dlg.returnValue = "";
      resolve(ok);
    }, { once: true });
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
      const clean = safeUrl(input.value, { allowRelative: true });
      if (!clean) { showToast("Gunakan tautan valid (awalan https://)"); return; }
      dlg.close(); finish(clean);
    };
    const onCancel = () => { dlg.close(); finish(null); };
    const onClose = () => { dlg.returnValue = ""; finish(null); };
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
  if (state.pendingUploads.has(clean)) return state.pendingUploads.get(clean).previewUrl;
  if (/^https?:\/\//i.test(src)) return src;
  return src.startsWith("/") ? src : `/${src}`;
}

function formatDateShort(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  try {
    return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" }).format(d);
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

// ---------- UNDO / REDO ----------
function pushHistory() {
  if (!state.draft) return;
  const snap = JSON.stringify(state.draft);
  if (state.history[state.historyIdx] === snap) return;
  state.history = state.history.slice(0, state.historyIdx + 1);
  state.history.push(snap);
  if (state.history.length > 25) state.history.shift();
  state.historyIdx = state.history.length - 1;
  updateUndoRedoButtons();
}

function updateUndoRedoButtons() {
  $("btn-undo").disabled = state.historyIdx <= 0;
  $("btn-redo").disabled = state.historyIdx >= state.history.length - 1;
}

function undoDraft() {
  if (state.historyIdx <= 0) return;
  state.historyIdx--;
  state.draft = JSON.parse(state.history[state.historyIdx]);
  hydrateEditor(false);
  markDirty();
}

function redoDraft() {
  if (state.historyIdx >= state.history.length - 1) return;
  state.historyIdx++;
  state.draft = JSON.parse(state.history[state.historyIdx]);
  hydrateEditor(false);
  markDirty();
}

// ---------- AUTH ----------
function saveCreds(creds) { try { localStorage.setItem(CREDS_KEY, JSON.stringify(creds)); } catch {} }
function loadCreds() { try { return JSON.parse(localStorage.getItem(CREDS_KEY) || "null"); } catch { return null; } }
function clearCreds() { try { localStorage.removeItem(CREDS_KEY); } catch {} }

async function connectWithCreds(creds) {
  const client = new GitHubClient(creds);
  const info = await client.verifyAccess();
  if (!info.canPush) throw new Error("Token tidak memiliki izin tulis ke repositori ini.");
  state.client = client;
  state.creds = { ...creds, branch: info.defaultBranch };
  saveCreds(state.creds);
  await reloadWorkspace();
  $("login-view").hidden = true;
  $("app-view").hidden = false;
  $("conn-info").textContent = `Terhubung ke ${info.fullName} (branch ${info.defaultBranch}).`;
  checkLocalDraftBanner();
  pollDeployStatus();
}

async function reloadWorkspace(showMsg = false) {
  setBusy(true, "Memuat data GRIFEED...");
  try {
    const ws = await state.client.loadWorkspace();
    state.commitSha = ws.commitSha;
    state.settings = ws.settings || {};
    state.categories = Array.isArray(ws.categories) ? ws.categories : [];
    state.posts = ws.posts || [];
    state.media = ws.media || [];
    state.selectedPaths.clear();
    const sName = state.settings.siteName || "GRIFEED";
    $("topbar-title").textContent = sName;
    $("sidebar-site-name").textContent = sName;
    renderPostsList();
    renderCategoryOptions();
    renderMediaGrid();
    renderSettingsForm();
    if (showMsg) showToast("Data terbaru dimuat");
  } finally {
    setBusy(false);
  }
}

async function pollDeployStatus(targetSha = null) {
  clearTimeout(state.deployPollTimer);
  const pills = [$("deploy-pill"), $("sidebar-deploy-tag")];
  const run = await state.client?.getLatestDeployStatus();
  if (!run) { pills.forEach((p) => { p.hidden = true; }); return; }
  pills.forEach((p) => { p.hidden = false; });
  if (run.status === "completed") {
    const cls = run.conclusion === "success" ? "status-tag live" : "status-tag failed";
    const txt = run.conclusion === "success" ? "Live" : "Gagal";
    pills.forEach((p) => { p.className = cls; p.textContent = txt; });
    if (targetSha && run.headSha === targetSha && run.conclusion === "success") {
      showToast("Perubahan sudah tayang di grifeed.github.io");
    }
  } else {
    pills.forEach((p) => { p.className = "status-tag building"; p.textContent = "Build..."; });
    state.deployPollTimer = setTimeout(() => pollDeployStatus(targetSha), 6000);
  }
}

// ---------- NAVIGATION ----------
async function switchTab(tab) {
  if (state.activeTab === "editor" && tab !== "editor" && state.isDirty) {
    const leave = await confirmDialog({
      title: "Keluar dari editor?",
      message: "Perubahan terakhir tetap tersimpan sebagai draf lokal di perangkat ini.",
      okLabel: "Keluar",
      danger: false
    });
    if (!leave) return;
  }
  state.activeTab = tab;
  document.querySelectorAll(".tab-panel").forEach((el) => { el.hidden = el.id !== `tab-${tab}`; });
  document.querySelectorAll(".nav-item, .mnav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  $("editor-inspector").classList.remove("is-open");
  if (tab === "editor" && !state.draft) startNewPost();
  if (tab === "posts") checkLocalDraftBanner();
  window.scrollTo({ top: 0, behavior: "instant" });
}

// ---------- TAB 1: POSTS ----------
function renderPostsList() {
  const pubCount = state.posts.filter((p) => p.data.status === "published").length;
  const draftCount = state.posts.filter((p) => p.data.status === "draft").length;
  const totalWords = state.posts.reduce((acc, p) => acc + countWords(p.data.blocks), 0);

  $("m-total").textContent = String(state.posts.length);
  $("m-pub").textContent = String(pubCount);
  $("m-draft").textContent = String(draftCount);
  $("m-words").textContent = totalWords.toLocaleString("id-ID");
  $("posts-summary").textContent = `${pubCount} terbit · ${draftCount} draf`;

  const q = state.postSearch.trim().toLowerCase();
  const filtered = state.posts.filter(({ data }) => {
    if (state.postFilter === "published" && data.status !== "published") return false;
    if (state.postFilter === "draft" && data.status !== "draft") return false;
    if (state.postFilter === "featured" && !data.featured) return false;
    if (q) {
      return `${data.title || ""} ${data.excerpt || ""} ${data.category || ""} ${(data.tags || []).join(" ")}`.toLowerCase().includes(q);
    }
    return true;
  });

  updateBulkBar();
  const el = $("posts-list");
  if (filtered.length === 0) {
    el.innerHTML = `<div class="empty-box">Tidak ada artikel yang cocok dengan filter ini.</div>`;
    return;
  }

  el.innerHTML = "";
  for (const item of filtered) {
    const p = item.data;
    const cat = state.categories.find((c) => c.slug === p.category);
    const isChecked = state.selectedPaths.has(item.path);
    const row = document.createElement("div");
    row.className = "post-row";
    row.innerHTML = `
      <input type="checkbox" class="row-check" aria-label="Pilih ${escapeHtml(p.title)}" ${isChecked ? "checked" : ""}>
      <div class="post-row-body">
        <div class="post-row-top">
          ${p.cover?.src ? `<img class="post-row-thumb" src="${escapeHtml(resolveMediaUrl(p.cover.src))}" alt="">` : ""}
          <div class="post-row-text">
            <h3 class="post-row-title">${escapeHtml(p.title || "Tanpa Judul")}</h3>
            <div class="post-row-meta">
              <span class="dot-status ${p.status === "published" ? "published" : ""}">${p.status === "published" ? "Terbit" : "Draf"}</span>
              ${p.featured ? `<span class="dot-status featured">Utama</span>` : ""}
              ${cat ? `<span>· ${escapeHtml(cat.name)}</span>` : ""}
              <span>· ${escapeHtml(formatDateShort(p.publishedAt))}</span>
              <span>· ${countWords(p.blocks)} kata</span>
            </div>
          </div>
        </div>
        <div class="post-row-actions">
          <button type="button" class="btn btn-secondary btn-sm" data-act="edit">Edit</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="toggle-status">${p.status === "published" ? "Jadikan Draf" : "Terbitkan"}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-act="toggle-feat">${p.featured ? "Lepas Utama" : "Jadikan Utama"}</button>
          ${p.status === "published" ? `<a href="/post/${escapeHtml(p.slug)}/" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">Lihat ↗</a>` : ""}
          <button type="button" class="btn btn-ghost btn-sm" data-act="dup">Duplikat</button>
          <button type="button" class="btn btn-danger btn-sm" data-act="del">Hapus</button>
        </div>
      </div>`;

    row.querySelector(".row-check").addEventListener("change", (e) => {
      if (e.target.checked) state.selectedPaths.add(item.path);
      else state.selectedPaths.delete(item.path);
      updateBulkBar();
    });
    row.querySelector('[data-act="edit"]').addEventListener("click", () => openEditPost(item));
    row.querySelector('[data-act="toggle-status"]').addEventListener("click", () => quickUpdatePost(item, { status: p.status === "published" ? "draft" : "published" }));
    row.querySelector('[data-act="toggle-feat"]').addEventListener("click", () => quickUpdatePost(item, { featured: !p.featured }));
    row.querySelector('[data-act="dup"]').addEventListener("click", () => duplicatePost(item));
    row.querySelector('[data-act="del"]').addEventListener("click", () => deletePosts([item]));
    el.appendChild(row);
  }
}

function updateBulkBar() {
  const n = state.selectedPaths.size;
  $("bulk-bar").hidden = n === 0;
  $("bulk-count").textContent = `${n} dipilih`;
}

async function quickUpdatePost(item, patch) {
  const next = { ...item.data, ...patch, updatedAt: new Date().toISOString() };
  setBusy(true, "Memperbarui artikel...");
  try {
    const newSha = await state.client.commitAtomic(
      `Perbarui status: ${next.title || item.path}`,
      [{ path: item.path, content: JSON.stringify(next, null, 2) + "\n", encoding: "utf-8" }],
      state.commitSha
    );
    state.commitSha = newSha;
    item.data = next;
    renderPostsList();
    showToast("Perubahan disimpan");
    pollDeployStatus(newSha);
  } catch (err) {
    showToast(err.message);
  } finally {
    setBusy(false);
  }
}

async function bulkUpdateStatus(status) {
  const targets = state.posts.filter((p) => state.selectedPaths.has(p.path));
  if (!targets.length) return;
  setBusy(true, `Memperbarui ${targets.length} artikel...`);
  try {
    const changes = targets.map((item) => ({
      path: item.path,
      content: JSON.stringify({ ...item.data, status, updatedAt: new Date().toISOString() }, null, 2) + "\n",
      encoding: "utf-8"
    }));
    const newSha = await state.client.commitAtomic(`Ubah status massal (${targets.length} artikel → ${status})`, changes, state.commitSha);
    state.commitSha = newSha;
    await reloadWorkspace();
    showToast(`${targets.length} artikel diperbarui`);
    pollDeployStatus(newSha);
  } catch (err) {
    showToast(err.message);
  } finally {
    setBusy(false);
  }
}

async function deletePosts(items) {
  if (!items.length) return;
  const ok = await confirmDialog({
    title: items.length === 1 ? "Hapus artikel ini?" : `Hapus ${items.length} artikel?`,
    message: items.length === 1 ? `“${items[0].data.title || "Tanpa Judul"}” akan dihapus permanen.` : `${items.length} artikel terpilih akan dihapus permanen.`,
    okLabel: "Hapus Permanen"
  });
  if (!ok) return;
  setBusy(true, "Menghapus artikel...");
  try {
    const newSha = await state.client.commitAtomic(
      `Hapus ${items.length} artikel`,
      items.map((it) => ({ path: it.path, delete: true })),
      state.commitSha
    );
    state.commitSha = newSha;
    const removed = new Set(items.map((it) => it.path));
    state.posts = state.posts.filter((p) => !removed.has(p.path));
    state.selectedPaths.clear();
    renderPostsList();
    showToast(`${items.length} artikel dihapus`);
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
  state.isDirty = true;
  state.pendingUploads.clear();
  state.history = []; state.historyIdx = -1;
  hydrateEditor(true);
  switchTab("editor");
  showToast("Salinan dibuka sebagai draf");
}

// ---------- TAB 2: EDITOR ----------
function startNewPost() {
  state.editingOriginalPath = null;
  state.editingSlugLocked = false;
  state.isDirty = false;
  state.pendingUploads.clear();
  state.history = []; state.historyIdx = -1;
  state.draft = {
    slug: "",
    title: "",
    excerpt: "",
    category: state.categories[0]?.slug || "catatan",
    tags: [],
    cover: null,
    status: "draft",
    featured: false,
    publishedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    blocks: [createBlock("paragraph")]
  };
  hydrateEditor(true);
}

function openEditPost(item) {
  state.editingOriginalPath = item.path;
  state.editingSlugLocked = true;
  state.isDirty = false;
  state.pendingUploads.clear();
  state.history = []; state.historyIdx = -1;
  state.draft = JSON.parse(JSON.stringify(item.data));
  if (!Array.isArray(state.draft.blocks) || !state.draft.blocks.length) state.draft.blocks = [createBlock("paragraph")];
  hydrateEditor(true);
  switchTab("editor");
}

function renderCategoryOptions() {
  const sel = $("post-category");
  sel.innerHTML = state.categories.length
    ? state.categories.map((c) => `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.name)}</option>`).join("")
    : `<option value="umum">Umum</option>`;
  if (state.draft?.category) sel.value = state.draft.category;
}

function hydrateEditor(resetHistory = true) {
  const d = state.draft;
  $("editor-mode-label").textContent = state.editingOriginalPath
    ? (d.status === "published" ? "Sunting Terbitan" : "Sunting Draf")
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
  renderBlocksInto($("blocks-container"), d.blocks, () => markDirty(), true);
  updateEditorInsights();
  if (resetHistory) pushHistory();
  $("editor-autosave-label").textContent = state.isDirty ? "Belum disimpan" : "Siap";
}

function renderCoverBox() {
  const has = Boolean(state.draft?.cover?.src);
  $("cover-preview-wrap").hidden = !has;
  $("cover-empty-wrap").hidden = has;
  $("cover-alt-input").hidden = !has;
  if (has) {
    $("cover-preview-img").src = resolveMediaUrl(state.draft.cover.src);
    $("cover-alt-input").value = state.draft.cover.alt || "";
  }
}

function markDirty() {
  state.isDirty = true;
  updateEditorInsights();
  clearTimeout(markDirty._histT);
  markDirty._histT = setTimeout(pushHistory, 650);
  clearTimeout(markDirty._saveT);
  $("editor-autosave-label").textContent = "Menyimpan draf...";
  markDirty._saveT = setTimeout(() => {
    try {
      // Only persist non-empty edits so blank visits never trigger false recovery banner
      const hasContent = Boolean((state.draft.title || "").trim() || countWords(state.draft.blocks) > 0 || state.draft.cover?.src);
      if (hasContent) {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({
          savedAt: new Date().toISOString(),
          editingOriginalPath: state.editingOriginalPath,
          draft: state.draft
        }));
        $("editor-autosave-label").textContent = "Tersimpan lokal";
      }
    } catch {
      $("editor-autosave-label").textContent = "Gagal simpan lokal";
    }
  }, 500);
}

function checkLocalDraftBanner() {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
    if (!saved?.draft || !(saved.draft.title?.trim() || countWords(saved.draft.blocks) > 0)) {
      $("local-draft-banner").hidden = true;
      return;
    }
    $("local-draft-info").textContent = `“${saved.draft.title || "Tanpa judul"}” · ${formatDateShort(saved.savedAt)}`;
    $("local-draft-banner").hidden = false;
  } catch {
    $("local-draft-banner").hidden = true;
  }
}

function clearLocalDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch {}
  $("local-draft-banner").hidden = true;
}

function updateEditorInsights() {
  const d = state.draft;
  if (!d) return;
  const words = countWords(d.blocks);
  const mins = Math.max(1, Math.ceil(words / 200));
  $("editor-word-count").textContent = `${words} kata · ${mins} mnt baca`;

  const checks = [
    ["Judul diisi (≥ 10 karakter)", (d.title || "").trim().length >= 10],
    ["Ringkasan diisi (≥ 40 karakter)", (d.excerpt || "").trim().length >= 40],
    ["Gambar sampul terpasang", Boolean(d.cover?.src)],
    ["Deskripsi gambar sampul diisi", Boolean(!d.cover?.src || (d.cover.alt || "").trim().length >= 4)],
    ["Rubrik dipilih", Boolean(d.category)]
  ];
  $("seo-checks").innerHTML = checks
    .map(([lbl, ok]) => `<li class="${ok ? "ok" : ""}"><span>${ok ? "✓" : "○"}</span><span>${escapeHtml(lbl)}</span></li>`)
    .join("");

  $("sp-title").textContent = d.title || "Judul tulisan...";
  $("sp-desc").textContent = d.excerpt || "Ringkasan artikel akan tampil di sini saat dibagikan.";
  const hasImg = Boolean(d.cover?.src);
  $("sp-img").hidden = !hasImg;
  if (hasImg) $("sp-img-el").src = resolveMediaUrl(d.cover.src);
}

// Reusable block editor renderer (used by main editor & About editor!)
function renderBlocksInto(container, blocks, onChange, allowInsertBetween = false) {
  container.innerHTML = "";
  const rerender = () => renderBlocksInto(container, blocks, onChange, allowInsertBetween);

  blocks.forEach((block, idx) => {
    if (allowInsertBetween) {
      const slot = document.createElement("div");
      slot.className = "insert-slot";
      const insBtn = document.createElement("button");
      insBtn.type = "button";
      insBtn.className = "insert-btn";
      insBtn.textContent = "+ sisip di sini";
      insBtn.addEventListener("click", () => {
        state.insertAtIndex = idx;
        $("add-block-dialog").showModal();
      });
      slot.appendChild(insBtn);
      container.appendChild(slot);
    }

    const card = document.createElement("div");
    card.className = "block-card";
    const head = document.createElement("div");
    head.className = "block-head";
    head.innerHTML = `
      <span class="block-type">${escapeHtml(BLOCK_LABELS[block.type] || block.type)}</span>
      <div class="block-ctrls">
        <button type="button" class="blk-btn" data-m="up" ${idx === 0 ? "disabled" : ""} aria-label="Naik">↑</button>
        <button type="button" class="blk-btn" data-m="dn" ${idx === blocks.length - 1 ? "disabled" : ""} aria-label="Turun">↓</button>
        <button type="button" class="blk-btn" data-m="dup" aria-label="Duplikat">⧉</button>
        <button type="button" class="blk-btn danger" data-m="del" aria-label="Hapus">✕</button>
      </div>`;
    head.querySelector('[data-m="up"]').addEventListener("click", () => {
      if (idx === 0) return;
      [blocks[idx - 1], blocks[idx]] = [blocks[idx], blocks[idx - 1]];
      rerender(); onChange();
    });
    head.querySelector('[data-m="dn"]').addEventListener("click", () => {
      if (idx >= blocks.length - 1) return;
      [blocks[idx + 1], blocks[idx]] = [blocks[idx], blocks[idx + 1]];
      rerender(); onChange();
    });
    head.querySelector('[data-m="dup"]').addEventListener("click", () => {
      blocks.splice(idx + 1, 0, JSON.parse(JSON.stringify(block)));
      rerender(); onChange();
    });
    head.querySelector('[data-m="del"]').addEventListener("click", () => {
      blocks.splice(idx, 1);
      if (blocks.length === 0) blocks.push(createBlock("paragraph"));
      rerender(); onChange();
    });

    card.append(head, buildBlockBody(block, rerender, onChange));
    container.appendChild(card);
  });
}

function attachRichHandlers(el, onUpdate) {
  el.addEventListener("focus", () => { state.activeRichEl = el; });
  el.addEventListener("mouseup", saveSelection);
  el.addEventListener("keyup", saveSelection);
  el.addEventListener("input", () => onUpdate(normalizeRichContent(el)));
  el.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain") || "";
    document.execCommand("insertText", false, text);
  });
}

function saveSelection() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) state.savedRange = sel.getRangeAt(0).cloneRange();
}

function buildBlockBody(block, rerender, onChange) {
  const wrap = document.createElement("div");
  wrap.className = "block-stack";

  if (block.type === "paragraph") {
    const ed = document.createElement("div");
    ed.className = "rich-input";
    ed.contentEditable = "true";
    ed.dataset.placeholder = "Tulis paragraf...";
    ed.innerHTML = sanitizeInlineHtml(block.html || "");
    attachRichHandlers(ed, (val) => { block.html = val; onChange(); });
    wrap.appendChild(ed);
  } else if (block.type === "heading") {
    const sel = document.createElement("select");
    sel.className = "block-select";
    sel.innerHTML = `<option value="2">Subjudul Besar (H2)</option><option value="3">Subjudul Sedang (H3)</option>`;
    sel.value = String(block.level === 3 ? 3 : 2);
    sel.addEventListener("change", () => { block.level = Number(sel.value); onChange(); });
    const inp = document.createElement("input");
    inp.type = "text"; inp.className = "block-input"; inp.placeholder = "Teks subjudul...";
    inp.value = block.text || "";
    inp.addEventListener("input", () => { block.text = inp.value; onChange(); });
    wrap.append(sel, inp);
  } else if (block.type === "image") {
    if (block.src) {
      const img = document.createElement("img");
      img.className = "block-img"; img.src = resolveMediaUrl(block.src); img.alt = block.alt || "";
      wrap.appendChild(img);
    }
    const row = document.createElement("div"); row.className = "btn-group";
    const up = document.createElement("label"); up.className = "btn btn-secondary btn-sm file-btn";
    up.textContent = block.src ? "Ganti Foto" : "Unggah dari HP";
    const finp = document.createElement("input"); finp.type = "file"; finp.accept = "image/*"; finp.hidden = true;
    finp.addEventListener("change", async () => {
      if (!finp.files?.[0]) return;
      try {
        setBusy(true, "Mengompres ke WebP...");
        const opt = await optimizeImageFile(finp.files[0]);
        state.pendingUploads.set(opt.repoPath, opt);
        block.src = `/${opt.repoPath}`; block.width = opt.width; block.height = opt.height;
        rerender(); onChange();
        showToast(`Gambar siap (${formatBytes(opt.size)})`);
      } catch (err) { showToast(err.message); } finally { setBusy(false); }
    });
    up.appendChild(finp);

    const pick = document.createElement("button"); pick.type = "button"; pick.className = "btn btn-ghost btn-sm";
    pick.textContent = "Pilih dari Media";
    pick.addEventListener("click", () => openMediaPicker(async (m) => {
      const dims = await readImageDimensions(m.src);
      block.src = m.src; block.width = dims.width; block.height = dims.height;
      rerender(); onChange();
    }));

    const lay = document.createElement("select"); lay.className = "block-select"; lay.style.width = "auto";
    lay.innerHTML = `<option value="normal">Lebar Normal</option><option value="wide">Lebar Ekstra</option>`;
    lay.value = block.layout === "wide" ? "wide" : "normal";
    lay.addEventListener("change", () => { block.layout = lay.value; onChange(); });

    row.append(up, pick, lay);
    const alt = document.createElement("input"); alt.type = "text"; alt.className = "block-input"; alt.placeholder = "Deskripsi gambar (alt text)";
    alt.value = block.alt || ""; alt.addEventListener("input", () => { block.alt = alt.value; onChange(); });
    const cap = document.createElement("input"); cap.type = "text"; cap.className = "block-input"; cap.placeholder = "Keterangan di bawah gambar (opsional)";
    cap.value = block.caption || ""; cap.addEventListener("input", () => { block.caption = cap.value; onChange(); });
    wrap.append(row, alt, cap);
  } else if (block.type === "quote") {
    const ta = document.createElement("textarea"); ta.className = "block-textarea"; ta.placeholder = "Isi kutipan...";
    ta.value = block.text || ""; ta.addEventListener("input", () => { block.text = ta.value; onChange(); });
    const cite = document.createElement("input"); cite.type = "text"; cite.className = "block-input"; cite.placeholder = "Sumber / tokoh (opsional)";
    cite.value = block.cite || ""; cite.addEventListener("input", () => { block.cite = cite.value; onChange(); });
    wrap.append(ta, cite);
  } else if (block.type === "list") {
    const sel = document.createElement("select"); sel.className = "block-select";
    sel.innerHTML = `<option value="unordered">Poin (•)</option><option value="ordered">Bernomor (1, 2, 3)</option><option value="checklist">Daftar Periksa (☐)</option>`;
    sel.value = ["unordered", "ordered", "checklist"].includes(block.style) ? block.style : "unordered";
    sel.addEventListener("change", () => {
      block.style = sel.value;
      if (sel.value === "checklist") {
        block.items = (block.items || []).map((it) => typeof it === "object" ? it : { text: String(it), checked: false });
      }
      rerender(); onChange();
    });
    wrap.appendChild(sel);
    if (!Array.isArray(block.items) || !block.items.length) block.items = [block.style === "checklist" ? { text: "", checked: false } : ""];
    block.items.forEach((it, i) => {
      const r = document.createElement("div"); r.className = "list-row";
      if (block.style === "checklist") {
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.style.width = "18px"; cb.style.height = "18px";
        cb.checked = typeof it === "object" && Boolean(it.checked);
        cb.addEventListener("change", () => {
          block.items[i] = { text: typeof it === "object" ? it.text : String(it), checked: cb.checked };
          onChange();
        });
        r.appendChild(cb);
      }
      const inp = document.createElement("input"); inp.type = "text"; inp.className = "block-input";
      inp.placeholder = `Item ${i + 1}`;
      inp.value = typeof it === "object" ? (it.text || "") : String(it).replace(/<[^>]*>/g, "");
      inp.addEventListener("input", () => {
        block.items[i] = block.style === "checklist" ? { text: inp.value, checked: Boolean(block.items[i]?.checked) } : inp.value;
        onChange();
      });
      const rm = document.createElement("button"); rm.type = "button"; rm.className = "blk-btn danger"; rm.textContent = "✕";
      rm.addEventListener("click", () => { block.items.splice(i, 1); if (!block.items.length) block.items.push(block.style === "checklist" ? { text: "", checked: false } : ""); rerender(); onChange(); });
      r.append(inp, rm);
      wrap.appendChild(r);
    });
    const add = document.createElement("button"); add.type = "button"; add.className = "btn btn-ghost btn-sm";
    add.textContent = "+ Tambah Item";
    add.addEventListener("click", () => { block.items.push(block.style === "checklist" ? { text: "", checked: false } : ""); rerender(); onChange(); });
    wrap.appendChild(add);
  } else if (block.type === "callout") {
    const tone = document.createElement("select"); tone.className = "block-select";
    tone.innerHTML = `<option value="neutral">Gaya Netral</option><option value="tip">Gaya Tips</option><option value="important">Gaya Penting (Merah)</option>`;
    tone.value = ["neutral", "tip", "important"].includes(block.tone) ? block.tone : "neutral";
    tone.addEventListener("change", () => { block.tone = tone.value; onChange(); });
    const title = document.createElement("input"); title.type = "text"; title.className = "block-input"; title.placeholder = "Judul kotak";
    title.value = block.title || ""; title.addEventListener("input", () => { block.title = title.value; onChange(); });
    const ta = document.createElement("textarea"); ta.className = "block-textarea"; ta.placeholder = "Isi catatan...";
    ta.value = block.text || ""; ta.addEventListener("input", () => { block.text = ta.value; onChange(); });
    wrap.append(tone, title, ta);
  } else if (block.type === "code") {
    const lang = document.createElement("input"); lang.type = "text"; lang.className = "block-input"; lang.placeholder = "Bahasa (mis. javascript, html, bash)";
    lang.value = block.language || ""; lang.addEventListener("input", () => { block.language = lang.value; onChange(); });
    const ta = document.createElement("textarea"); ta.className = "block-textarea mono"; ta.rows = 5; ta.placeholder = "Tempel potongan kode...";
    ta.value = block.code || ""; ta.addEventListener("input", () => { block.code = ta.value; onChange(); });
    wrap.append(lang, ta);
  } else if (block.type === "table") {
    if (!Array.isArray(block.headers) || !block.headers.length) block.headers = ["Kolom 1", "Kolom 2"];
    if (!Array.isArray(block.rows) || !block.rows.length) block.rows = [block.headers.map(() => "")];
    const tbl = document.createElement("table"); tbl.className = "table-ed";
    const thead = document.createElement("thead"); const hr = document.createElement("tr");
    block.headers.forEach((h, ci) => {
      const th = document.createElement("th");
      const inp = document.createElement("input"); inp.value = h || ""; inp.placeholder = `Header ${ci + 1}`;
      inp.addEventListener("input", () => { block.headers[ci] = inp.value; onChange(); });
      th.appendChild(inp); hr.appendChild(th);
    });
    thead.appendChild(hr); tbl.appendChild(thead);
    const tbody = document.createElement("tbody");
    block.rows.forEach((rowArr, ri) => {
      const tr = document.createElement("tr");
      block.headers.forEach((_, ci) => {
        const td = document.createElement("td");
        const inp = document.createElement("input"); inp.value = rowArr[ci] || "";
        inp.addEventListener("input", () => { block.rows[ri][ci] = inp.value; onChange(); });
        td.appendChild(inp); tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    const actions = document.createElement("div"); actions.className = "btn-group";
    const addR = document.createElement("button"); addR.type = "button"; addR.className = "btn btn-ghost btn-sm"; addR.textContent = "+ Baris";
    addR.addEventListener("click", () => { block.rows.push(block.headers.map(() => "")); rerender(); onChange(); });
    const addC = document.createElement("button"); addC.type = "button"; addC.className = "btn btn-ghost btn-sm"; addC.textContent = "+ Kolom";
    addC.addEventListener("click", () => { block.headers.push(`Kolom ${block.headers.length + 1}`); block.rows.forEach((r) => r.push("")); rerender(); onChange(); });
    const rmR = document.createElement("button"); rmR.type = "button"; rmR.className = "btn btn-ghost btn-sm"; rmR.textContent = "− Baris";
    rmR.addEventListener("click", () => { if (block.rows.length > 1) { block.rows.pop(); rerender(); onChange(); } });
    actions.append(addR, addC, rmR);
    wrap.append(tbl, actions);
  } else if (block.type === "youtube") {
    const url = document.createElement("input"); url.type = "url"; url.className = "block-input"; url.placeholder = "Tempel tautan YouTube...";
    url.value = block.url || ""; url.addEventListener("input", () => { block.url = url.value; onChange(); });
    const cap = document.createElement("input"); cap.type = "text"; cap.className = "block-input"; cap.placeholder = "Keterangan video (opsional)";
    cap.value = block.caption || ""; cap.addEventListener("input", () => { block.caption = cap.value; onChange(); });
    wrap.append(url, cap);
  } else if (block.type === "divider") {
    const hr = document.createElement("hr"); hr.style.cssText = "border:0;border-top:1px solid var(--border-strong);margin:8px 0;";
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
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(state.savedRange);
  }
  if (cmd === "link") {
    const url = await promptLinkDialog("https://");
    if (!url) return;
    el.focus();
    if (state.savedRange) { const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(state.savedRange); }
    document.execCommand("createLink", false, url);
  } else if (cmd === "code") {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      const txt = sel.toString();
      document.execCommand("insertHTML", false, `<code>${escapeHtml(txt)}</code>`);
    }
  } else if (cmd === "clear") {
    document.execCommand("removeFormat");
    document.execCommand("unlink");
  } else {
    document.execCommand(cmd);
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function syncHeaderToDraft() {
  const d = state.draft;
  d.title = $("post-title").value.trim();
  d.excerpt = $("post-excerpt").value.trim();
  d.category = $("post-category").value;
  d.tags = $("post-tags").value.split(",").map((t) => t.trim()).filter(Boolean);
  d.slug = slugify($("post-slug").value || d.title, `artikel-${Date.now().toString(36)}`);
  d.publishedAt = fromDatetimeLocalValue($("post-date").value);
  d.updatedAt = new Date().toISOString();
  d.featured = $("post-featured").checked;
  if (d.cover?.src) d.cover.alt = $("cover-alt-input").value.trim() || d.title;
}

async function saveCurrentPost(status) {
  syncHeaderToDraft();
  const d = state.draft;
  if (!d.title) { showToast("Judul artikel wajib diisi"); $("post-title").focus(); return; }
  const targetPath = `content/posts/${d.slug}.json`;
  const conflict = state.posts.find((p) => p.path === targetPath && p.path !== state.editingOriginalPath);
  if (conflict) {
    showToast(`Slug “${d.slug}” sudah dipakai artikel lain. Ubah di menu Pengaturan.`);
    return;
  }

  d.status = status;
  const used = new Set();
  if (d.cover?.src) used.add(d.cover.src.replace(/^\//, ""));
  for (const b of d.blocks) if (b.type === "image" && b.src) used.add(b.src.replace(/^\//, ""));

  const changes = [];
  for (const [rp, opt] of state.pendingUploads.entries()) {
    if (used.has(rp)) changes.push({ path: rp, content: opt.base64, encoding: "base64" });
  }
  changes.push({ path: targetPath, content: JSON.stringify(d, null, 2) + "\n", encoding: "utf-8" });
  if (state.editingOriginalPath && state.editingOriginalPath !== targetPath) {
    changes.push({ path: state.editingOriginalPath, delete: true });
  }

  setBusy(true, status === "published" ? "Menerbitkan artikel..." : "Menyimpan draf...");
  try {
    const newSha = await state.client.commitAtomic(`${status === "published" ? "Terbitkan" : "Simpan draf"}: ${d.title}`, changes, state.commitSha);
    state.commitSha = newSha;
    state.pendingUploads.clear();
    state.isDirty = false;
    clearLocalDraft();
    await reloadWorkspace();
    state.editingOriginalPath = targetPath;
    state.editingSlugLocked = true;
    showToast(status === "published" ? "Diterbitkan! Tayang dalam ~20–40 detik." : "Draf disimpan");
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
  let n = 0;
  for (const { data } of state.posts) {
    if (data.cover?.src === src || (data.blocks || []).some((b) => b.type === "image" && b.src === src)) n++;
  }
  if (state.settings?.author?.avatar === src) n++;
  return n;
}

function renderMediaGrid() {
  const q = state.mediaSearch.trim().toLowerCase();
  const list = state.media.filter((m) => {
    const u = findMediaUsage(m.src);
    if (state.mediaFilter === "used" && u === 0) return false;
    if (state.mediaFilter === "unused" && u > 0) return false;
    if (q && !m.name.toLowerCase().includes(q)) return false;
    return true;
  });

  const totalBytes = state.media.reduce((a, m) => a + (m.size || 0), 0);
  $("media-summary").textContent = `${state.media.length} file · ${formatBytes(totalBytes)}`;

  const grid = $("media-grid");
  if (!list.length) {
    grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1;">Tidak ada gambar yang sesuai.</div>`;
    return;
  }
  grid.innerHTML = "";
  for (const m of list) {
    const usage = findMediaUsage(m.src);
    const card = document.createElement("div"); card.className = "media-card";
    card.innerHTML = `
      <div class="media-thumb"><img src="${escapeHtml(m.src)}" alt="${escapeHtml(m.name)}" loading="lazy"></div>
      <div class="media-body">
        <p class="media-name" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</p>
        <p class="media-meta">${escapeHtml(formatBytes(m.size))} · ${usage ? `Dipakai (${usage})` : "Tidak terpakai"}</p>
        <div class="btn-group">
          <button type="button" class="btn btn-ghost btn-sm" data-mact="copy" style="flex:1">Salin URL</button>
          <button type="button" class="btn btn-danger btn-sm" data-mact="del">Hapus</button>
        </div>
      </div>`;
    card.querySelector('[data-mact="copy"]').addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(m.src); showToast("URL gambar disalin"); } catch { showToast(m.src); }
    });
    card.querySelector('[data-mact="del"]').addEventListener("click", () => deleteMediaItems([m], usage));
    grid.appendChild(card);
  }
}

async function deleteMediaItems(items, usageCount = 0) {
  if (!items.length) return;
  const ok = await confirmDialog({
    title: items.length === 1 ? "Hapus gambar ini?" : `Hapus ${items.length} gambar tidak terpakai?`,
    message: usageCount > 0 ? `Gambar ini sedang dipakai di ${usageCount} tempat.` : `${items.length} file akan dihapus dari repositori.`,
    okLabel: "Hapus"
  });
  if (!ok) return;
  setBusy(true, "Menghapus media...");
  try {
    const newSha = await state.client.commitAtomic(
      `Hapus ${items.length} media`,
      items.map((m) => ({ path: m.path, delete: true })),
      state.commitSha
    );
    state.commitSha = newSha;
    const removed = new Set(items.map((m) => m.path));
    state.media = state.media.filter((m) => !removed.has(m.path));
    renderMediaGrid();
    showToast(`${items.length} gambar dihapus`);
  } catch (err) { showToast(err.message); } finally { setBusy(false); }
}

function openMediaPicker(onSelect) {
  state.mediaPickCallback = onSelect;
  const grid = $("media-picker-grid"); grid.innerHTML = "";
  if (!state.media.length) {
    grid.innerHTML = `<div class="empty-box" style="grid-column:1/-1;">Pustaka media kosong. Unggah foto dari HP.</div>`;
  } else {
    for (const m of state.media) {
      const card = document.createElement("div"); card.className = "media-card";
      const btn = document.createElement("button"); btn.type = "button"; btn.className = "media-thumb";
      btn.innerHTML = `<img src="${escapeHtml(m.src)}" alt="${escapeHtml(m.name)}" loading="lazy">`;
      btn.addEventListener("click", () => { $("media-picker-dialog").close(); state.mediaPickCallback?.(m); });
      const body = document.createElement("div"); body.className = "media-body";
      body.innerHTML = `<p class="media-name">${escapeHtml(m.name)}</p>`;
      card.append(btn, body); grid.appendChild(card);
    }
  }
  $("media-picker-dialog").showModal();
}

// ---------- TAB 4: SETTINGS ----------
function renderSettingsForm() {
  const s = state.settings;
  $("set-site-name").value = s.siteName || "GRIFEED";
  $("set-posts-per-page").value = String(s.postsPerPage || 12);
  $("set-tagline").value = s.tagline || "";
  $("set-description").value = s.description || "";
  $("set-footer-note").value = s.footerNote || "";

  $("set-author-name").value = s.author?.name || "";
  $("set-author-role").value = s.author?.role || "";
  $("set-author-bio").value = s.author?.bio || "";
  renderAvatarPreview();

  $("set-font-pairing").value = s.fontPairing || "editorial";
  $("set-highlight-light").value = s.highlightLight || "#B91C1C";
  $("set-highlight-dark").value = s.highlightDark || "#EF4444";
  $("set-theme-default").value = s.themeDefault || "auto";

  const f = s.features || {};
  $("feat-tagline").checked = f.showTagline !== false;
  $("feat-edition").checked = f.showEditionDate !== false;
  $("feat-reading").checked = f.showReadingTime !== false;
  $("feat-author").checked = f.showAuthorBox !== false;
  $("feat-toc").checked = f.showToc !== false;
  $("feat-related").checked = f.showRelated !== false;

  $("set-about-title").value = s.about?.title || "Tentang GRIFEED";
  $("set-about-lead").value = s.about?.lead || "";
  state.aboutBlocks = JSON.parse(JSON.stringify(Array.isArray(s.about?.blocks) && s.about.blocks.length ? s.about.blocks : [createBlock("paragraph")]));
  renderBlocksInto($("about-blocks-editor"), state.aboutBlocks, () => {}, false);

  $("set-soc-email").value = s.social?.email || "";
  $("set-soc-instagram").value = s.social?.instagram || "";
  $("set-soc-x").value = s.social?.x || "";
  $("set-soc-threads").value = s.social?.threads || "";
  $("set-soc-youtube").value = s.social?.youtube || "";
  $("set-soc-linkedin").value = s.social?.linkedin || "";
  $("set-soc-github").value = s.social?.github || "";

  renderCategoriesEditor();
}

function renderAvatarPreview() {
  const src = state.settings.author?.avatar || "";
  $("set-avatar-preview").hidden = !src;
  $("set-avatar-fallback").hidden = Boolean(src);
  if (src) $("set-avatar-preview").src = resolveMediaUrl(src);
  $("set-avatar-fallback").textContent = (state.settings.author?.name || "R").charAt(0).toUpperCase();
}

function renderCategoriesEditor() {
  const el = $("categories-editor"); el.innerHTML = "";
  state.categories.forEach((cat, idx) => {
    const count = state.posts.filter((p) => p.data.category === cat.slug).length;
    const row = document.createElement("div"); row.className = "cat-row";
    row.innerHTML = `
      <div class="cat-row-top">
        <input type="text" class="block-input" placeholder="Nama rubrik" value="${escapeHtml(cat.name || "")}">
        <span class="status-tag">${count}</span>
        <button type="button" class="blk-btn" data-cm="up" ${idx === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="blk-btn" data-cm="dn" ${idx === state.categories.length - 1 ? "disabled" : ""}>↓</button>
        <button type="button" class="blk-btn danger" data-cm="del">✕</button>
      </div>
      <input type="text" class="block-input" placeholder="Deskripsi singkat rubrik" value="${escapeHtml(cat.description || "")}">`;
    const [nameInp, descInp] = row.querySelectorAll("input");
    nameInp.addEventListener("input", () => { cat.name = nameInp.value; cat.slug = slugify(nameInp.value, "rubrik"); });
    descInp.addEventListener("input", () => { cat.description = descInp.value; });
    row.querySelector('[data-cm="up"]').addEventListener("click", () => { [state.categories[idx - 1], state.categories[idx]] = [state.categories[idx], state.categories[idx - 1]]; renderCategoriesEditor(); });
    row.querySelector('[data-cm="dn"]').addEventListener("click", () => { [state.categories[idx + 1], state.categories[idx]] = [state.categories[idx], state.categories[idx + 1]]; renderCategoriesEditor(); });
    row.querySelector('[data-cm="del"]').addEventListener("click", () => { state.categories.splice(idx, 1); renderCategoriesEditor(); });
    el.appendChild(row);
  });
}

async function saveSettings() {
  const updated = {
    ...state.settings,
    siteName: $("set-site-name").value.trim() || "GRIFEED",
    siteUrl: state.settings.siteUrl || "https://grifeed.github.io",
    postsPerPage: Math.min(24, Math.max(4, Number($("set-posts-per-page").value) || 12)),
    tagline: $("set-tagline").value.trim(),
    description: $("set-description").value.trim(),
    footerNote: $("set-footer-note").value.trim(),
    fontPairing: $("set-font-pairing").value,
    highlightLight: $("set-highlight-light").value,
    highlightDark: $("set-highlight-dark").value,
    themeDefault: $("set-theme-default").value,
    features: {
      showTagline: $("feat-tagline").checked,
      showEditionDate: $("feat-edition").checked,
      showReadingTime: $("feat-reading").checked,
      showAuthorBox: $("feat-author").checked,
      showToc: $("feat-toc").checked,
      showRelated: $("feat-related").checked
    },
    author: {
      ...(state.settings.author || {}),
      name: $("set-author-name").value.trim() || "Redaksi GRIFEED",
      role: $("set-author-role").value.trim(),
      bio: $("set-author-bio").value.trim()
    },
    about: {
      title: $("set-about-title").value.trim() || "Tentang GRIFEED",
      lead: $("set-about-lead").value.trim(),
      blocks: state.aboutBlocks
    },
    social: {
      email: $("set-soc-email").value.trim(),
      instagram: $("set-soc-instagram").value.trim(),
      x: $("set-soc-x").value.trim(),
      threads: $("set-soc-threads").value.trim(),
      youtube: $("set-soc-youtube").value.trim(),
      linkedin: $("set-soc-linkedin").value.trim(),
      github: $("set-soc-github").value.trim()
    }
  };

  const seenCat = new Set();
  const cleanCats = [];
  for (const c of state.categories) {
    const name = String(c.name || "").trim();
    if (!name) continue;
    let slug = slugify(name, "rubrik");
    if (seenCat.has(slug)) slug = `${slug}-${seenCat.size + 1}`;
    seenCat.add(slug);
    cleanCats.push({ slug, name, description: String(c.description || "").trim() });
  }

  const changes = [
    { path: "content/settings.json", content: JSON.stringify(updated, null, 2) + "\n", encoding: "utf-8" },
    { path: "content/categories.json", content: JSON.stringify(cleanCats, null, 2) + "\n", encoding: "utf-8" }
  ];
  const avatarPath = (updated.author.avatar || "").replace(/^\//, "");
  if (avatarPath && state.pendingUploads.has(avatarPath)) {
    changes.push({ path: avatarPath, content: state.pendingUploads.get(avatarPath).base64, encoding: "base64" });
  }

  setBusy(true, "Menyimpan pengaturan...");
  try {
    const newSha = await state.client.commitAtomic("Perbarui pengaturan situs & rubrik", changes, state.commitSha);
    state.commitSha = newSha;
    state.settings = updated;
    state.categories = cleanCats;
    state.pendingUploads.delete(avatarPath);
    $("topbar-title").textContent = updated.siteName;
    $("sidebar-site-name").textContent = updated.siteName;
    renderCategoryOptions();
    renderCategoriesEditor();
    showToast("Pengaturan disimpan! Tayang dalam ~20–40 detik.");
    pollDeployStatus(newSha);
  } catch (err) {
    showToast(err.message);
  } finally {
    setBusy(false);
  }
}

function exportBackup() {
  const backup = {
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    categories: state.categories,
    posts: state.posts.map((p) => p.data)
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `grifeed-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  showToast("Cadangan JSON diunduh");
}

function toggleStudioTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = next;
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY, next); } catch {}
}

// ---------- EVENTS ----------
function bindEvents() {
  window.addEventListener("beforeunload", (e) => {
    if (state.isDirty && state.activeTab === "editor") {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("login-error"); errEl.hidden = true;
    const btn = $("login-submit"); btn.disabled = true; btn.textContent = "Menghubungkan...";
    try {
      await connectWithCreds({
        owner: $("login-owner").value.trim(),
        repo: $("login-repo").value.trim(),
        token: $("login-token").value.trim()
      });
    } catch (err) {
      errEl.textContent = err.message; errEl.hidden = false;
    } finally {
      btn.disabled = false; btn.textContent = "Masuk";
    }
  });

  document.querySelectorAll(".nav-item, .mnav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.tab === "editor" && !state.draft) startNewPost();
      switchTab(btn.dataset.tab);
    });
  });

  $("btn-sync").addEventListener("click", () => reloadWorkspace(true));
  $("btn-sync-side").addEventListener("click", () => reloadWorkspace(true));
  $("btn-theme-side").addEventListener("click", toggleStudioTheme);
  $("btn-admin-theme").addEventListener("click", toggleStudioTheme);

  $("btn-new-post-top").addEventListener("click", () => { startNewPost(); switchTab("editor"); });
  $("btn-editor-back").addEventListener("click", () => switchTab("posts"));
  $("btn-undo").addEventListener("click", undoDraft);
  $("btn-redo").addEventListener("click", redoDraft);

  $("btn-restore-draft").addEventListener("click", () => {
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      if (saved?.draft) {
        state.editingOriginalPath = saved.editingOriginalPath || null;
        state.editingSlugLocked = Boolean(state.editingOriginalPath);
        state.draft = saved.draft;
        state.isDirty = true;
        hydrateEditor(true);
        switchTab("editor");
      }
    } catch {}
  });
  $("btn-discard-draft").addEventListener("click", clearLocalDraft);

  $("admin-post-search").addEventListener("input", (e) => { state.postSearch = e.target.value; renderPostsList(); });
  document.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.postFilter = btn.dataset.filter;
      renderPostsList();
    });
  });

  $("bulk-publish").addEventListener("click", () => bulkUpdateStatus("published"));
  $("bulk-draft").addEventListener("click", () => bulkUpdateStatus("draft"));
  $("bulk-delete").addEventListener("click", () => deletePosts(state.posts.filter((p) => state.selectedPaths.has(p.path))));
  $("bulk-clear").addEventListener("click", () => { state.selectedPaths.clear(); renderPostsList(); });

  // Editor header fields
  $("post-title").addEventListener("input", () => {
    state.draft.title = $("post-title").value;
    if (!state.editingSlugLocked) {
      const s = slugify(state.draft.title, "");
      state.draft.slug = s; $("post-slug").value = s;
    }
    markDirty();
  });
  $("post-slug").addEventListener("input", () => { state.editingSlugLocked = true; state.draft.slug = slugify($("post-slug").value, ""); markDirty(); });
  $("post-excerpt").addEventListener("input", () => { state.draft.excerpt = $("post-excerpt").value; markDirty(); });
  $("post-category").addEventListener("change", () => { state.draft.category = $("post-category").value; markDirty(); });
  $("post-tags").addEventListener("input", () => { state.draft.tags = $("post-tags").value.split(",").map((t) => t.trim()).filter(Boolean); markDirty(); });
  $("post-date").addEventListener("change", () => { state.draft.publishedAt = fromDatetimeLocalValue($("post-date").value); markDirty(); });
  $("post-featured").addEventListener("change", () => { state.draft.featured = $("post-featured").checked; markDirty(); });
  $("cover-alt-input").addEventListener("input", () => { if (state.draft.cover) state.draft.cover.alt = $("cover-alt-input").value; markDirty(); });

  // Mobile Inspector Toggle
  $("btn-toggle-meta-mobile").addEventListener("click", () => $("editor-inspector").classList.add("is-open"));
  $("btn-close-inspector").addEventListener("click", () => $("editor-inspector").classList.remove("is-open"));

  // Cover actions
  const onCoverFile = async (file) => {
    if (!file) return;
    try {
      setBusy(true, "Mengompres sampul ke WebP...");
      const opt = await optimizeImageFile(file);
      state.pendingUploads.set(opt.repoPath, opt);
      state.draft.cover = { src: `/${opt.repoPath}`, alt: state.draft.title || "", width: opt.width, height: opt.height };
      renderCoverBox(); markDirty();
      showToast(`Sampul siap (${formatBytes(opt.size)})`);
    } catch (err) { showToast(err.message); } finally { setBusy(false); }
  };
  $("cover-file-input").addEventListener("change", (e) => onCoverFile(e.target.files?.[0]));
  $("cover-file-input-empty").addEventListener("change", (e) => onCoverFile(e.target.files?.[0]));
  $("btn-cover-remove").addEventListener("click", () => { state.draft.cover = null; renderCoverBox(); markDirty(); });
  const pickCover = () => openMediaPicker(async (m) => {
    const dims = await readImageDimensions(m.src);
    state.draft.cover = { src: m.src, alt: state.draft.title || "", width: dims.width, height: dims.height };
    renderCoverBox(); markDirty();
  });
  $("btn-cover-from-media").addEventListener("click", pickCover);
  $("btn-cover-from-media-2").addEventListener("click", pickCover);

  // Format bar
  document.querySelectorAll(".fmt-btn").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => applyInlineFormat(btn.dataset.cmd));
  });

  // Add block (supports inserting at index or end, and also for About editor!)
  $("btn-add-block").addEventListener("click", () => { state.insertAtIndex = null; $("add-block-dialog").showModal(); });
  $("btn-add-about-block").addEventListener("click", () => { state.insertAtIndex = "about"; $("add-block-dialog").showModal(); });
  document.querySelectorAll(".block-pick").forEach((btn) => {
    btn.addEventListener("click", () => {
      const blk = createBlock(btn.dataset.blockType);
      if (state.insertAtIndex === "about") {
        state.aboutBlocks.push(blk);
        renderBlocksInto($("about-blocks-editor"), state.aboutBlocks, () => {}, false);
      } else if (typeof state.insertAtIndex === "number") {
        state.draft.blocks.splice(state.insertAtIndex, 0, blk);
        renderBlocksInto($("blocks-container"), state.draft.blocks, markDirty, true);
        markDirty();
      } else {
        state.draft.blocks.push(blk);
        renderBlocksInto($("blocks-container"), state.draft.blocks, markDirty, true);
        markDirty();
      }
      state.insertAtIndex = null;
      $("add-block-dialog").close();
    });
  });

  $("btn-save-draft").addEventListener("click", () => saveCurrentPost("draft"));
  $("btn-publish-post").addEventListener("click", () => saveCurrentPost("published"));

  $("btn-preview-post").addEventListener("click", () => {
    syncHeaderToDraft();
    $("preview-content").innerHTML = renderPreviewHtml(state.draft, resolveMediaUrl);
    $("preview-dialog").showModal();
  });
  $("prev-mode-mobile").addEventListener("click", () => $("preview-frame-wrap").classList.add("is-mobile"));
  $("prev-mode-desktop").addEventListener("click", () => $("preview-frame-wrap").classList.remove("is-mobile"));

  // Media tab
  $("media-search").addEventListener("input", (e) => { state.mediaSearch = e.target.value; renderMediaGrid(); });
  document.querySelectorAll("[data-mfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-mfilter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.mediaFilter = btn.dataset.mfilter;
      renderMediaGrid();
    });
  });
  $("btn-clean-media").addEventListener("click", () => {
    const unused = state.media.filter((m) => findMediaUsage(m.src) === 0);
    if (!unused.length) { showToast("Semua gambar sedang terpakai"); return; }
    deleteMediaItems(unused, 0);
  });
  $("media-upload-input").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    if (!files.length) return;
    setBusy(true, `Mengompres & mengunggah ${files.length} foto...`);
    try {
      const changes = [];
      for (const f of files) {
        const opt = await optimizeImageFile(f);
        changes.push({ path: opt.repoPath, content: opt.base64, encoding: "base64" });
      }
      const newSha = await state.client.commitAtomic(`Unggah ${changes.length} media`, changes, state.commitSha);
      state.commitSha = newSha;
      await reloadWorkspace();
      showToast(`${changes.length} foto diunggah`);
    } catch (err) { showToast(err.message); } finally { setBusy(false); }
  });

  // Settings tab
  $("set-avatar-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setBusy(true, "Mengompres avatar...");
      const opt = await optimizeImageFile(file, { maxWidth: 400, quality: 0.85 });
      state.pendingUploads.set(opt.repoPath, opt);
      state.settings.author = { ...(state.settings.author || {}), avatar: `/${opt.repoPath}` };
      renderAvatarPreview();
      showToast("Foto profil siap. Klik Simpan Perubahan.");
    } catch (err) { showToast(err.message); } finally { setBusy(false); }
  });
  $("btn-avatar-clear").addEventListener("click", () => {
    state.settings.author = { ...(state.settings.author || {}), avatar: "" };
    renderAvatarPreview();
  });

  document.querySelectorAll("#accent-swatches .swatch").forEach((sw) => {
    sw.addEventListener("click", () => {
      state.settings.accentLight = sw.dataset.al;
      state.settings.accentDark = sw.dataset.ad;
      $("set-highlight-light").value = sw.dataset.hl;
      $("set-highlight-dark").value = sw.dataset.hd;
      showToast(`Preset diterapkan. Klik Simpan Perubahan.`);
    });
  });

  $("btn-add-category").addEventListener("click", () => {
    state.categories.push({ slug: "baru", name: "", description: "" });
    renderCategoriesEditor();
  });
  $("btn-save-settings").addEventListener("click", saveSettings);
  $("btn-export-backup").addEventListener("click", exportBackup);

  $("btn-logout").addEventListener("click", async () => {
    const ok = await confirmDialog({ title: "Keluar dari Studio?", message: "Token akses akan dihapus dari perangkat ini.", okLabel: "Keluar" });
    if (!ok) return;
    clearCreds(); state.client = null;
    $("app-view").hidden = true; $("login-view").hidden = false; $("login-token").value = "";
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
