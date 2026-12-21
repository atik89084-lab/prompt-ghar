import { auth, db } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  getDocs,
  doc,
  getDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  startAfter
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const PAGE_SIZE = 20;

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshPostsBtn = document.getElementById("refreshPostsBtn");

const postBadgeEl =
  document.getElementById("postTotalBadge") ||
  document.getElementById("postLoadedBadge");
const postTypeFilter = document.getElementById("postTypeFilter");
const postSearchInput = document.getElementById("postSearchInput");
const adminPostsContainer = document.getElementById("adminPostsContainer");
const loadMorePostsBtn = document.getElementById("loadMorePostsBtn");

let allPosts = [];
let userCache = new Map();
let lastVisibleDoc = null;
let hasMorePosts = false;
let isLoadingBatch = false;

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function getPostType(post) {
  const raw = String(post.mediaType || "").toLowerCase();
  if (raw === "image" || raw === "video" || raw === "text") return raw;
  if (post.imageUrl || post.mediaUrl) return "image";
  if (post.videoUrl) return "video";
  return "text";
}

function getPostIndexUrl(postId) {
  return `index.html?post=${encodeURIComponent(postId)}`;
}

async function kickOutUnauthorized(hasSession = false) {
  if (hasSession) {
    try {
      await signOut(auth);
    } catch (_) {}
  }
  window.location.replace("admin-login.html");
}

async function isAuthorizedAdmin(user) {
  if (!user) return false;
  const snap = await getDoc(doc(db, "users", user.uid));
  if (!snap.exists()) return false;
  const data = snap.data() || {};
  return data.role === "admin" || data.isAdmin === true;
}

async function hydrateAuthors(posts) {
  const missingIds = new Set();

  for (const post of posts) {
    const uid = post.authorId || post.uid || post.userId || "";
    const hasName = Boolean(post.authorName || post.userName || post.displayName);
    const hasAvatar = Boolean(
      post.authorAvatar || post.authorPhoto || post.photoURL || post.userAvatar || post.avatar
    );
    if (uid && (!hasName || !hasAvatar) && !userCache.has(uid)) {
      missingIds.add(uid);
    }
  }

  if (missingIds.size > 0) {
    await Promise.all(
      Array.from(missingIds).map(async (uid) => {
        try {
          const uSnap = await getDoc(doc(db, "users", uid));
          if (uSnap.exists()) {
            userCache.set(uid, uSnap.data() || {});
          } else {
            userCache.set(uid, {});
          }
        } catch (_) {
          userCache.set(uid, {});
        }
      })
    );
  }

  return posts.map((post) => {
    const uid = post.authorId || post.uid || post.userId || "";
    const cachedUser = uid ? userCache.get(uid) || {} : {};
    const authorName =
      post.authorName ||
      post.userName ||
      post.displayName ||
      cachedUser.name ||
      cachedUser.displayName ||
      uid ||
      "Unknown User";

    const authorAvatar =
      post.authorAvatar ||
      post.authorPhoto ||
      post.photoURL ||
      post.userAvatar ||
      post.avatar ||
      cachedUser.photoURL ||
      cachedUser.avatar ||
      cachedUser.photo ||
      "";

    return {
      ...post,
      _authorName: authorName,
      _authorAvatar: authorAvatar
    };
  });
}

function updateLoadMoreButton() {
  if (!loadMorePostsBtn) return;
  loadMorePostsBtn.classList.toggle("hidden", !hasMorePosts);
  loadMorePostsBtn.disabled = isLoadingBatch;
}

function renderPosts() {
  if (!adminPostsContainer) return;

  const q = (postSearchInput?.value || "").trim().toLowerCase();
  const selectedType = (postTypeFilter?.value || "all").toLowerCase();

  const filtered = allPosts.filter((post) => {
    const type = getPostType(post);
    if (selectedType !== "all" && type !== selectedType) return false;

    const id = String(post.id || "").toLowerCase();
    const title = String(post.title || post.caption || "").toLowerCase();
    const prompt = String(post.prompt || post.text || "").toLowerCase();
    const author = String(post._authorName || "").toLowerCase();

    return !q || id.includes(q) || title.includes(q) || prompt.includes(q) || author.includes(q);
  });

  if (postBadgeEl) {
    postBadgeEl.textContent = String(allPosts.length);
  }

  updateLoadMoreButton();

  if (!filtered.length) {
    adminPostsContainer.innerHTML = `<p class="panel-empty">No matching posts found.</p>`;
    return;
  }

  adminPostsContainer.innerHTML = filtered
    .map((post) => {
      const postUrl = escapeHtml(getPostIndexUrl(post.id));
      const title = escapeHtml(post.title || post.caption || "Untitled Post");
      const rawPrompt = String(post.prompt || post.text || "");
      const promptSnippet = escapeHtml(rawPrompt.slice(0, 120));
      const authorName = escapeHtml(post._authorName || "Unknown User");
      const avatarUrl = escapeHtml(post._authorAvatar || "");
      const initial = escapeHtml((post._authorName || "U").trim().charAt(0).toUpperCase() || "U");
      const type = escapeHtml(getPostType(post));

      const avatarHtml = avatarUrl
        ? `<img src="${avatarUrl}" alt="${authorName}" class="post-author-avatar" onerror="this.style.display='none'; this.nextElementSibling.style.display='grid';" /><span class="post-author-fallback" style="display:none;">${initial}</span>`
        : `<span class="post-author-fallback">${initial}</span>`;

      return `
        <div class="admin-row-item clickable-post-row" data-open-post="${postUrl}" title="Click to open post in index.html">
          <div class="admin-row-meta">
            <div class="admin-row-title">${title}</div>
            <div class="post-author-row">
              ${avatarHtml}
              <span class="post-author-name">${authorName}</span>
              <span class="admin-row-sub">• ${type} • ID: ${escapeHtml(post.id)}</span>
            </div>
            ${promptSnippet ? `<div class="admin-row-sub">${promptSnippet}${rawPrompt.length > 120 ? "..." : ""}</div>` : ""}
          </div>
          <div class="admin-row-actions">
            <a href="${postUrl}" class="btn-open-post" onclick="event.stopPropagation()">
              <i class="fa-solid fa-arrow-up-right-from-square"></i> Open
            </a>
            <button type="button" class="btn-delete" data-delete-post="${escapeHtml(post.id)}">
              <i class="fa-solid fa-trash"></i> Delete
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

async function fetchPostsPage(reset = false) {
  if (isLoadingBatch) return;
  isLoadingBatch = true;
  updateLoadMoreButton();

  try {
    if (reset) {
      allPosts = [];
      lastVisibleDoc = null;
      hasMorePosts = false;
      if (adminPostsContainer) {
        adminPostsContainer.innerHTML = `<p class="panel-empty">Loading posts...</p>`;
      }
    }

    const baseCol = collection(db, "prompts");
    let snap;

    try {
      const qRef = lastVisibleDoc && !reset
        ? query(baseCol, orderBy("createdAt", "desc"), startAfter(lastVisibleDoc), limit(PAGE_SIZE))
        : query(baseCol, orderBy("createdAt", "desc"), limit(PAGE_SIZE));
      snap = await getDocs(qRef);
    } catch (_) {
      const fallbackRef = lastVisibleDoc && !reset
        ? query(baseCol, startAfter(lastVisibleDoc), limit(PAGE_SIZE))
        : query(baseCol, limit(PAGE_SIZE));
      snap = await getDocs(fallbackRef);
    }

    const rawBatch = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const hydratedBatch = await hydrateAuthors(rawBatch);

    const existingIds = new Set(allPosts.map((p) => p.id));
    for (const item of hydratedBatch) {
      if (!existingIds.has(item.id)) {
        allPosts.push(item);
      }
    }

    lastVisibleDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : lastVisibleDoc;
    hasMorePosts = snap.docs.length === PAGE_SIZE;

    renderPosts();
  } catch (err) {
    console.error("Failed to load posts:", err);
    if (!allPosts.length && adminPostsContainer) {
      adminPostsContainer.innerHTML = `<p class="panel-empty">Failed to load posts.</p>`;
    }
  } finally {
    isLoadingBatch = false;
    updateLoadMoreButton();
  }
}

async function loadPosts() {
  await fetchPostsPage(true);
}

postSearchInput?.addEventListener("input", renderPosts);
postTypeFilter?.addEventListener("change", renderPosts);

refreshPostsBtn?.addEventListener("click", async () => {
  await loadPosts();
});

loadMorePostsBtn?.addEventListener("click", async () => {
  await fetchPostsPage(false);
});

adminLogoutBtn?.addEventListener("click", async () => {
  await kickOutUnauthorized(true);
});

adminPostsContainer?.addEventListener("click", async (e) => {
  const deleteBtn = e.target.closest("[data-delete-post]");
  if (deleteBtn) {
    e.stopPropagation();
    const postId = deleteBtn.getAttribute("data-delete-post");
    if (!postId) return;
    if (!confirm("Delete this post permanently?")) return;

    deleteBtn.disabled = true;
    try {
      await deleteDoc(doc(db, "prompts", postId));
      allPosts = allPosts.filter((p) => p.id !== postId);
      renderPosts();
    } catch (err) {
      console.error("Failed to delete post:", err);
      alert("Could not delete post. Check admin permission or connection.");
      deleteBtn.disabled = false;
    }
    return;
  }

  const openLink = e.target.closest("a[href]");
  if (openLink) return;

  const row = e.target.closest("[data-open-post]");
  if (row) {
    const targetUrl = row.getAttribute("data-open-post");
    if (targetUrl) {
      window.location.href = targetUrl;
    }
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    await kickOutUnauthorized(false);
    return;
  }

  try {
    const allowed = await isAuthorizedAdmin(user);
    if (!allowed) {
      await kickOutUnauthorized(true);
      return;
    }

    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");
    await loadPosts();
  } catch (err) {
    console.error("Post manage auth error:", err);
    await kickOutUnauthorized(true);
  }
});
