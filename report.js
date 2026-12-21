import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  addDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import "./notif-badge.js";
import "./notif-alert.js";

const menuBtn = document.getElementById("reportMenuBtn");
const drawer = document.getElementById("reportSideDrawer");
const closeDrawerBtn = document.getElementById("closeReportDrawerBtn");
const backBtn = document.getElementById("reportBackBtn");

menuBtn?.addEventListener("click", () => drawer?.classList.remove("hidden"));
closeDrawerBtn?.addEventListener("click", () => drawer?.classList.add("hidden"));
drawer?.addEventListener("click", (e) => {
  if (e.target === drawer) drawer.classList.add("hidden");
});
backBtn?.addEventListener("click", () => {
  if (window.history.length > 1) {
    window.history.back();
  } else {
    window.location.href = "index.html";
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && drawer && !drawer.classList.contains("hidden")) {
    drawer.classList.add("hidden");
  }
});

const params = new URLSearchParams(window.location.search);
const postId = (params.get("postId") || params.get("id") || "").trim();
const initialTitle = (params.get("title") || "").trim();

const targetTitleEl = document.getElementById("reportTargetTitle");
const targetIdEl = document.getElementById("reportTargetId");
const targetAuthorRow = document.getElementById("reportTargetAuthorRow");
const targetAuthorEl = document.getElementById("reportTargetAuthor");
const viewPostLink = document.getElementById("viewReportedPostLink");
const reasonsContainer = document.getElementById("reportReasonsList");
const detailsInput = document.getElementById("reportDetailsInput");
const submitBtn = document.getElementById("submitReportBtn");
const statusMsg = document.getElementById("reportStatusMsg");

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

let currentUser = null;
let currentUserName = "";
let selectedReason = "Spam or misleading prompt";
let fetchedPostData = null;
let unsubUser = null;

if (targetIdEl) targetIdEl.textContent = postId || "Not specified";
if (targetTitleEl) targetTitleEl.textContent = initialTitle || (postId ? "Loading..." : "Untitled Post");
if (viewPostLink && postId) {
  viewPostLink.href = `comment.html?id=${encodeURIComponent(postId)}`;
}

reasonsContainer?.addEventListener("click", (e) => {
  const chip = e.target.closest("[data-reason]");
  if (!chip) return;
  selectedReason = chip.dataset.reason;
  reasonsContainer.querySelectorAll("[data-reason]").forEach((btn) => {
    btn.classList.toggle("active", btn === chip);
  });
});

function showStatus(type, text) {
  if (!statusMsg) return;
  statusMsg.className = `report-status-msg ${type}`;
  statusMsg.textContent = text;
  statusMsg.classList.remove("hidden");
}

async function loadPostDetails() {
  if (!postId) return;
  try {
    const snap = await getDoc(doc(db, "prompts", postId));
    if (snap.exists()) {
      fetchedPostData = snap.data() || {};
      const resolvedTitle = fetchedPostData.title || initialTitle || "Untitled Prompt";
      if (targetTitleEl) targetTitleEl.textContent = resolvedTitle;

      const authorName = fetchedPostData.authorName || "";
      if (authorName && targetAuthorRow && targetAuthorEl) {
        targetAuthorEl.textContent = authorName;
        targetAuthorRow.style.display = "flex";
      }
    } else if (!initialTitle && targetTitleEl) {
      targetTitleEl.textContent = "Post not found";
    }
  } catch (err) {
    console.error("Failed to fetch reported post:", err);
  }
}

loadPostDetails();
watchAuth((user) => {
  currentUser = user;
  if (typeof unsubUser === "function") {
    unsubUser();
    unsubUser = null;
  }

  if (user) {
    currentUserName = user.displayName || user.email?.split("@")[0] || "Member";
    guestActions?.classList.add("hidden");
    userActions?.classList.remove("hidden");
    unsubUser = onSnapshot(doc(db, "users", user.uid), (snap) => {
      const data = snap.exists() ? snap.data() || {} : {};
      currentUserName =
        data.name || data.displayName || user.displayName || user.email?.split("@")[0] || "Member";
      const photo = data.photo || data.photoURL || user.photoURL || "";
      if (headerAvatar) {
        if (photo) {
          headerAvatar.src = photo;
          headerAvatar.classList.remove("hidden");
          headerFallbackIcon?.classList.add("hidden");
        } else {
          headerAvatar.src = "";
          headerAvatar.classList.add("hidden");
          headerFallbackIcon?.classList.remove("hidden");
        }
      }
    });
  } else {
    currentUserName = "";
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
  }
});

drawerLogoutBtn?.addEventListener("click", async () => {
  try {
    await logoutUser();
  } catch (_) {}
  window.location.href = "login.html";
});

submitBtn?.addEventListener("click", async () => {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }
  if (!postId) {
    showStatus("error", "Missing postId in the report URL.");
    return;
  }

  submitBtn.disabled = true;
  showStatus("success", "Submitting your report...");

  const postTitleToSave =
    (fetchedPostData && fetchedPostData.title) || initialTitle || "Untitled Prompt";

  try {
    await addDoc(collection(db, "reports"), {
      postId,
      postTitle: postTitleToSave,
      postAuthorId: fetchedPostData?.authorId || "",
      postAuthorName: fetchedPostData?.authorName || "",
      reporterId: currentUser.uid,
      reporterName: currentUserName,
      reporterEmail: currentUser.email || "",
      reason: selectedReason,
      details: (detailsInput?.value || "").trim(),
      status: "pending",
      createdAt: serverTimestamp()
    });

    showStatus(
      "success",
      "Report submitted successfully. Our moderation team will review it soon."
    );
    if (detailsInput) detailsInput.value = "";
  } catch (err) {
    console.error("Failed to submit report:", err);
    showStatus("error", "Could not submit report right now. Please try again.");
    submitBtn.disabled = false;
  }
});
import "./notif-badge.js";
import "./notif-alert.js";
