# GRIFEED (`grifeed.github.io`)

Webblog **mobile-first** berstandar editorial bersih dengan **Panel Admin Visual PWA** di `/admin/`. Seluruh penulisan artikel, unggah foto (otomatis dikompres ke WebP di ponsel), manajemen media, kategori, tagline, warna aksen, dan halaman *Tentang* dilakukan secara **100% visual tanpa kode dan tanpa command**.

---

## Rilis Pertama (100% Klik di Browser Web GitHub)

1. Buka [github.com](https://github.com) lalu buat repositori **Public** bernama persis:
   `grifeed.github.io` *(di bawah akun/organisasi `grifeed`)*.
2. Unggah seluruh isi folder proyek ini ke repositori tersebut melalui **Add file → Upload files** (pastikan folder `.github/workflows/deploy.yml`, `content/`, `media/`, `src/`, `admin/`, dan `.nojekyll` ikut terunggah).
   > Jika browser tidak mengizinkan drag folder tersembunyi `.github`, buat file tersebut lewat tombol **Add file → Create new file**, ketik path `.github/workflows/deploy.yml`, lalu tempel isinya.
3. Buka **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Tunggu ~1 menit pada tab **Actions** sampai centang hijau selesai — blog langsung aktif di **`https://grifeed.github.io`**.
5. Buat 1 *Fine-Grained Personal Access Token*:
   - **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
   - *Repository access:* **Only select repositories → `grifeed.github.io`**
   - *Repository permissions:* **Contents → Read and write** *(opsional: **Actions → Read-only** untuk indikator status Live di Admin)*
6. Buka **`https://grifeed.github.io/admin`** di ponsel Anda → masukkan token sekali → pilih **Add to Home Screen / Tambahkan ke Layar Utama**.

Selesai! Selanjutnya seluruh kegiatan blogging dilakukan secara visual dari ponsel.

---

## Arsitektur Ringkas
- **`content/`** — Data terstruktur (`settings.json`, `categories.json`, `posts/*.json`).
- **`media/`** — Gambar WebP ringan hasil kompresi otomatis dari HP.
- **`src/`** — Mesin perakit HTML statis *zero-dependency* (`build.mjs`, `render-blocks.mjs`, `styles.css`, `app.js`).
- **`admin/`** — Aplikasi web **Admin Visual PWA** dengan *Visual Block Editor* & *commit atomik* GitHub Git Data API.
- **`.github/workflows/deploy.yml`** — Build & deploy otomatis ke GitHub Pages setiap kali Anda menekan *Terbitkan* atau *Simpan*.
