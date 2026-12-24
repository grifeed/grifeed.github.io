// GitHub REST & Git Data API client for atomic single-commit publishing.
// Sends token exclusively to https://api.github.com.

import { utf8ToBase64, base64ToUtf8 } from "./media-utils.js";

const API_BASE = "https://api.github.com";

export class GitHubClient {
  constructor({ owner, repo, branch = "main", token }) {
    this.owner = owner.trim();
    this.repo = repo.trim();
    this.branch = branch.trim() || "main";
    this.token = token.trim();
  }

  async request(path, { method = "GET", body } = {}) {
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${this.token}`,
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store"
    });
    if (res.status === 204) return null;
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const msg = data?.message || `HTTP ${res.status}`;
      const err = new Error(
        res.status === 401
          ? "Token tidak valid atau sudah kedaluwarsa."
          : res.status === 403
          ? "Izin token tidak mencukupi. Pastikan 'Contents: Read and write' aktif."
          : res.status === 404
          ? "Repositori atau file tidak ditemukan."
          : `GitHub API: ${msg}`
      );
      err.status = res.status;
      throw err;
    }
    return data;
  }

  get repoBase() {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`;
  }

  async verifyAccess() {
    const info = await this.request(this.repoBase);
    const defaultBranch = info.default_branch || this.branch;
    this.branch = defaultBranch;
    const canPush = info.permissions?.push !== false;
    return {
      fullName: info.full_name,
      defaultBranch,
      isPrivate: Boolean(info.private),
      canPush,
      htmlUrl: info.html_url
    };
  }

  async getBranchHead() {
    const ref = await this.request(`${this.repoBase}/git/ref/heads/${encodeURIComponent(this.branch)}`);
    const commitSha = ref.object.sha;
    const commit = await this.request(`${this.repoBase}/git/commits/${commitSha}`);
    return { commitSha, treeSha: commit.tree.sha };
  }

  async getTree(treeSha) {
    return this.request(`${this.repoBase}/git/trees/${treeSha}?recursive=1`);
  }

  async getBlobText(sha) {
    const blob = await this.request(`${this.repoBase}/git/blobs/${sha}`);
    return base64ToUtf8(blob.content);
  }

  async getFileJson(path, fallback = null) {
    try {
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      const file = await this.request(`${this.repoBase}/contents/${encoded}?ref=${encodeURIComponent(this.branch)}`);
      return {
        sha: file.sha,
        data: JSON.parse(base64ToUtf8(file.content))
      };
    } catch (err) {
      if (err.status === 404) return { sha: null, data: fallback };
      throw err;
    }
  }

  /**
   * Loads settings, categories, posts, and media index in minimal requests.
   */
  async loadWorkspace() {
    const { commitSha, treeSha } = await this.getBranchHead();
    const treeData = await this.getTree(treeSha);
    const items = Array.isArray(treeData?.tree) ? treeData.tree : [];

    const byPath = new Map();
    const postEntries = [];
    const mediaEntries = [];

    for (const entry of items) {
      if (entry.type !== "blob") continue;
      byPath.set(entry.path, entry);
      if (entry.path.startsWith("content/posts/") && entry.path.endsWith(".json")) {
        postEntries.push(entry);
      } else if (entry.path.startsWith("media/") && /\.(webp|png|jpe?g|gif|svg)$/i.test(entry.path)) {
        mediaEntries.push(entry);
      }
    }

    const settingsEntry = byPath.get("content/settings.json");
    const categoriesEntry = byPath.get("content/categories.json");

    const [settingsText, categoriesText, postResults] = await Promise.all([
      settingsEntry ? this.getBlobText(settingsEntry.sha) : Promise.resolve("{}"),
      categoriesEntry ? this.getBlobText(categoriesEntry.sha) : Promise.resolve("[]"),
      Promise.all(
        postEntries.map(async (entry) => {
          try {
            const text = await this.getBlobText(entry.sha);
            return { path: entry.path, sha: entry.sha, data: JSON.parse(text) };
          } catch {
            return null;
          }
        })
      )
    ]);

    const posts = postResults
      .filter(Boolean)
      .sort((a, b) => new Date(b.data.publishedAt || 0).getTime() - new Date(a.data.publishedAt || 0).getTime());

    const media = mediaEntries
      .map((entry) => ({
        path: entry.path,
        src: `/${entry.path}`,
        name: entry.path.slice("media/".length),
        size: entry.size || 0,
        sha: entry.sha
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    let settings = {};
    let categories = [];
    try { settings = JSON.parse(settingsText); } catch { settings = {}; }
    try { categories = JSON.parse(categoriesText); } catch { categories = []; }

    return { commitSha, settings, categories, posts, media };
  }

  /**
   * Commits multiple creates, updates, and deletions atomically as ONE commit.
   * Each entry in `changes`: { path, content, encoding: 'utf-8'|'base64', delete?: true }
   */
  async commitAtomic(message, changes, expectedHeadSha = null) {
    const { commitSha: headSha, treeSha: baseTreeSha } = await this.getBranchHead();
    if (expectedHeadSha && headSha !== expectedHeadSha) {
      const err = new Error("Ada perubahan terbaru dari perangkat lain. Muat ulang data terlebih dahulu.");
      err.code = "CONFLICT";
      throw err;
    }

    const treeItems = [];
    for (const ch of changes) {
      if (ch.delete) {
        treeItems.push({ path: ch.path, mode: "100644", type: "blob", sha: null });
        continue;
      }
      const b64Content = ch.encoding === "base64" ? ch.content : utf8ToBase64(ch.content);
      const blob = await this.request(`${this.repoBase}/git/blobs`, {
        method: "POST",
        body: { content: b64Content, encoding: "base64" }
      });
      treeItems.push({ path: ch.path, mode: "100644", type: "blob", sha: blob.sha });
    }

    const newTree = await this.request(`${this.repoBase}/git/trees`, {
      method: "POST",
      body: { base_tree: baseTreeSha, tree: treeItems }
    });

    const newCommit = await this.request(`${this.repoBase}/git/commits`, {
      method: "POST",
      body: { message, tree: newTree.sha, parents: [headSha] }
    });

    await this.request(`${this.repoBase}/git/refs/heads/${encodeURIComponent(this.branch)}`, {
      method: "PATCH",
      body: { sha: newCommit.sha, force: false }
    });

    return newCommit.sha;
  }

  async getLatestDeployStatus() {
    try {
      const data = await this.request(`${this.repoBase}/actions/runs?per_page=1&branch=${encodeURIComponent(this.branch)}`);
      const run = data?.workflow_runs?.[0];
      if (!run) return null;
      return {
        status: run.status,         // queued | in_progress | completed
        conclusion: run.conclusion, // success | failure | cancelled | null
        headSha: run.head_sha,
        htmlUrl: run.html_url,
        updatedAt: run.updated_at
      };
    } catch {
      // Optional permission (Actions: Read) might not be granted — degrade silently.
      return null;
    }
  }
}
