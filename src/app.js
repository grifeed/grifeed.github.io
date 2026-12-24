// GRIFEED minimal reader interactions (zero external dependencies)

(() => {
  const THEME_KEY = "grifeed_theme";

  function showToast(message) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.hidden = true;
    }, 2600);
  }

  function applyTheme(scheme) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (scheme === "light" || scheme === "dark") {
      if (meta) meta.content = scheme;
      document.documentElement.dataset.theme = scheme;
    } else {
      const def = document.documentElement.dataset.defaultTheme;
      if (def === "light" || def === "dark") {
        if (meta) meta.content = def;
        document.documentElement.dataset.theme = def;
      } else {
        if (meta) meta.content = "light dark";
        document.documentElement.dataset.theme = window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
      }
    }
  }

  function toggleTheme() {
    const current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const target = current === "dark" ? "light" : "dark";
    const osScheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    try {
      if (target === osScheme) {
        localStorage.removeItem(THEME_KEY);
      } else {
        localStorage.setItem(THEME_KEY, target);
      }
    } catch {}
    applyTheme(target);
  }

  document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
    btn.addEventListener("click", toggleTheme);
  });

  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY) applyTheme(e.newValue);
  });

  // Fallback reading progress bar when CSS scroll-timeline is unsupported
  const progressBar = document.getElementById("reading-progress-bar");
  if (progressBar && !(window.CSS && CSS.supports && CSS.supports("animation-timeline", "scroll()"))) {
    let ticking = false;
    const updateProgress = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      progressBar.style.transform = `scaleX(${ratio})`;
      ticking = false;
    };
    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(updateProgress);
        }
      },
      { passive: true }
    );
    updateProgress();
  }

  // Share buttons
  document.querySelectorAll("[data-native-share]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const title = btn.dataset.shareTitle || document.title;
      const text = btn.dataset.shareText || "";
      const url = btn.dataset.shareUrl || location.href;
      if (navigator.share) {
        try {
          await navigator.share({ title, text, url });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
      }
      copyText(url);
    });
  });

  document.querySelectorAll("[data-copy-url]").forEach((btn) => {
    btn.addEventListener("click", () => copyText(btn.dataset.copyUrl || location.href));
  });

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Tautan disalin");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
        showToast("Tautan disalin");
      } catch {
        showToast("Gagal menyalin tautan");
      }
      ta.remove();
    }
  }

  // YouTube click-to-load facade
  document.querySelectorAll(".video-facade[data-youtube-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.youtubeId || "";
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return;
      const title = btn.dataset.videoTitle || "Video YouTube";
      const wrap = document.createElement("div");
      wrap.className = "video-iframe-wrap";
      const iframe = document.createElement("iframe");
      iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
      iframe.title = title;
      iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
      iframe.allowFullscreen = true;
      iframe.loading = "lazy";
      wrap.appendChild(iframe);
      btn.replaceWith(wrap);
    });
  });

  // Lazy local search on /cari/
  const searchInput = document.getElementById("search-input");
  const searchResults = document.getElementById("search-results");
  const searchStatus = document.getElementById("search-status");

  if (searchInput && searchResults && searchStatus) {
    let indexCache = null;

    async function loadIndex() {
      if (indexCache) return indexCache;
      searchStatus.textContent = "Memuat arsip...";
      try {
        const res = await fetch("/search-index.json", { cache: "no-cache" });
        if (!res.ok) throw new Error("Gagal");
        indexCache = await res.json();
        return indexCache;
      } catch {
        searchStatus.textContent = "Gagal memuat indeks pencarian.";
        return [];
      }
    }

    function escapeDom(str) {
      const div = document.createElement("div");
      div.textContent = String(str ?? "");
      return div.innerHTML;
    }

    function renderResults(items, query) {
      searchResults.innerHTML = "";
      searchStatus.textContent = query
        ? `${items.length} hasil untuk “${query}”.`
        : `${items.length} tulisan tersedia.`;

      if (items.length === 0) {
        searchResults.innerHTML = `<div class="empty-state"><p>Tidak ada tulisan yang cocok.</p></div>`;
        return;
      }

      const frag = document.createDocumentFragment();
      for (const item of items) {
        const article = document.createElement("article");
        article.className = `story-row${item.cover ? "" : " no-media"}`;
        const thumb = item.cover
          ? `<a href="${escapeDom(item.url)}" class="story-row-media" tabindex="-1" aria-hidden="true">
               <img src="${escapeDom(item.cover)}" alt="${escapeDom(item.title)}" width="1200" height="675" loading="lazy" decoding="async">
             </a>`
          : "";
        article.innerHTML = `
          <div class="story-row-body">
            <div class="meta-line">
              ${item.category ? `<span class="meta-cat">${escapeDom(item.category)}</span><span class="sep">·</span>` : ""}
              <span>${escapeDom(item.date)}</span>
              <span class="sep">·</span>
              <span>${Number(item.readingTime) || 1} mnt baca</span>
            </div>
            <h3 class="story-row-title"><a href="${escapeDom(item.url)}">${escapeDom(item.title)}</a></h3>
            ${item.excerpt ? `<p class="story-row-excerpt">${escapeDom(item.excerpt)}</p>` : ""}
          </div>
          ${thumb}`;
        frag.appendChild(article);
      }
      searchResults.appendChild(frag);
    }

    let debounce;
    const runSearch = async () => {
      const q = searchInput.value.trim();
      const index = await loadIndex();
      if (!q) { renderResults(index, ""); return; }
      const lower = q.toLowerCase();
      const matched = index.filter((item) =>
        [item.title, item.excerpt, item.category, Array.isArray(item.tags) ? item.tags.join(" ") : ""]
          .join(" ")
          .toLowerCase()
          .includes(lower)
      );
      renderResults(matched, q);
    };

    searchInput.addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(runSearch, 100);
    });

    runSearch();
  }
})();
