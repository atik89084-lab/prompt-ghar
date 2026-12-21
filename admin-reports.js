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
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const HISTORY_COLLECTION = "reportHistory";

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshReportsBtn = document.getElementById("refreshReportsBtn");
const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navReportsBadge = document.getElementById("navReportsBadge");
const navHistoryBadge = document.getElementById("navHistoryBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");
const heroHistoryBadge = document.getElementById("heroHistoryBadge");

const activeReportsStat = document.getElementById("activeReportsStat");
const historyCountStat = document.getElementById("historyCountStat");
const deletedCountStat = document.getElementById("deletedCountStat");

const searchInput = document.getElementById("reportSearchInput");
const toastEl = document.getElementById("reportsActionToast");
const listContainer = document.getElementById("reportsListContainer");

let activeReports = [];
let historyRecords = [];
let usersById = new Map();
let searchQuery = "";
let currentAdminUser = null;

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showToast(type, message) {
  if (!toastEl) return;
  toastEl.className = `reports-toast ${type}`;
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
}

function formatDate(ts) {
  if (!ts) return "Just now";
  const ms =
    typeof ts === "number"
      ? ts
      : typeof ts?.toMillis === "function"
      ? ts.toMillis()
      : typeof ts?.seconds === "number"
      ? ts.seconds * 1000
      : Date.parse(ts);
  if (!Number.isFinite(ms) || ms <= 0) return "Just now";
  return new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function resolveReporterName(report) {
  if (report?.reporterName && String(report.reporterName).trim()) {
    return String(report.reporterName).trim();
  }
  const u = report?.reporterId ? usersById.get(report.reporterId) : null;
  if (u) {
    const n = u.name || u.displayName || u.email;
    if (n) return String(n).trim();
  }
  if (report?.reporterEmail) return String(report.reporterEmail).trim();
  return report?.reporterId || "Unknown User";
}

function resolveCreatorName(report) {
  if (report?.postAuthorName && String(report.postAuthorName).trim()) {
    return String(report.postAuthorName).trim();
  }
  const u = report?.postAuthorId ? usersById.get(report.postAuthorId) : null;
  if (u) {
    const n = u.name || u.displayName || u.email;
    if (n) return String(n).trim();
  }
  return "";
}

function renderProfileLink(uid, label) {
  const safeLabel = escapeHtml(label);
  if (!uid) return `<span class="reporter-profile-link">${safeLabel}</span>`;
  const href = `profile.html?uid=${encodeURIComponent(uid)}`;
  return `<a href="${href}" target="_blank" class="reporter-profile-link" title="View User Profile">${safeLabel} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.7rem;"></i></a>`;
}

async function kickOutUnauthorized(hasSession = false) {
  if (hasSession) {
    try {
      await signOut(auth);
    } catch (_) {}
  }
  window.location.replace("admin-login.html");
}

async function getAdminProfile(user) {
  if (!user) return null;
  const snap = await getDoc(doc(db, "users", user.uid));
  if (!snap.exists()) return null;
  const data = snap.data() || {};
  const roleStr = String(data.role || "").toLowerCase();
  const isAdmin = roleStr === "admin" || data.isAdmin === true;
  if (!isAdmin) return null;
  return data;
}
async function loadNavAndUsers() {
  try {
    const [postsSnap, usersSnap, walletSnap, histSnap] = await Promise.all([
      getDocs(collection(db, "prompts")),
      getDocs(collection(db, "users")),
      getDocs(collection(db, "walletRequests")),
      getDocs(collection(db, HISTORY_COLLECTION))
    ]);

    usersById = new Map();
    usersSnap.forEach((d) => usersById.set(d.id, d.data() || {}));

    historyRecords = histSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    const deletedCount = historyRecords.filter((h) => h.status === "action_taken").length;

    if (navPostsBadge) navPostsBadge.textContent = String(postsSnap.size);
    if (navUsersBadge) navUsersBadge.textContent = String(usersSnap.size);
    if (navHistoryBadge) navHistoryBadge.textContent = String(historyRecords.length);
    if (heroHistoryBadge) heroHistoryBadge.textContent = String(historyRecords.length);
    if (historyCountStat) historyCountStat.textContent = String(historyRecords.length);
    if (deletedCountStat) deletedCountStat.textContent = String(deletedCount);

    let pendingWallet = 0;
    walletSnap.forEach((d) => {
      if (String(d.data()?.status || "pending").toLowerCase() === "pending") {
        pendingWallet += 1;
      }
    });
    if (navWalletBadge) navWalletBadge.textContent = String(pendingWallet);
  } catch (_) {}
}

function updateActiveStat() {
  const count = activeReports.length;
  if (activeReportsStat) activeReportsStat.textContent = String(count);
  if (navReportsBadge) navReportsBadge.textContent = String(count);
}

function renderActiveReports() {
  if (!listContainer) return;

  const q = searchQuery.trim().toLowerCase();
  const filtered = activeReports.filter((r) => {
    if (!q) return true;
    const reporterName = resolveReporterName(r);
    const creatorName = resolveCreatorName(r);
    const hay = [
      r.postTitle,
      r.postId,
      r.reason,
      r.details,
      reporterName,
      r.reporterEmail,
      creatorName
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    listContainer.innerHTML = `<div class="reports-empty-box">No active reports in queue.</div>`;
    return;
  }

  listContainer.innerHTML = filtered
    .map((r) => {
      const reporterName = resolveReporterName(r);
      const creatorName = resolveCreatorName(r);

      return `
        <article class="report-item-card" data-report-id="${escapeHtml(r.id)}">
          <div class="report-item-top">
            <div>
              <h3 class="report-item-title">Post: ${escapeHtml(r.postTitle || "Untitled Post")}</h3>
              <div class="report-item-meta">
                <span><strong>Reported By:</strong> ${renderProfileLink(r.reporterId, reporterName)}</span>
                <span><strong>Post ID:</strong> ${escapeHtml(r.postId || "—")}</span>
                ${creatorName ? `<span><strong>Creator:</strong> ${renderProfileLink(r.postAuthorId, creatorName)}</span>` : ""}
                <span><strong>Time:</strong> ${escapeHtml(formatDate(r.createdAt))}</span>
              </div>
            </div>
            <span class="report-badge">Pending</span>
          </div>

          <div class="report-details-box">
            <div class="report-reason-line"><i class="fa-solid fa-triangle-exclamation"></i> Reason: ${escapeHtml(r.reason || "Policy violation")}</div>
            ${r.details ? `<div><strong>Details:</strong> ${escapeHtml(r.details)}</div>` : ""}
          </div>

          <div>
            <input
              type="text"
              class="report-note-input"
              id="note-${escapeHtml(r.id)}"
              placeholder="Optional note for notification & history (e.g., Violated community guidelines)..."
            />
          </div>

          <div class="report-item-actions">
            <a href="comment.html?id=${encodeURIComponent(r.postId || "")}" target="_blank" class="btn-view-post">
              <i class="fa-regular fa-eye"></i>
              <span>Inspect Post</span>
            </a>
            <button type="button" class="btn-dismiss-report" data-action="dismiss" data-id="${escapeHtml(r.id)}">
              <i class="fa-solid fa-xmark"></i>
              <span>Dismiss &amp; Archive</span>
            </button>
            <button type="button" class="btn-delete-notify" data-action="delete_notify" data-id="${escapeHtml(r.id)}">
              <i class="fa-solid fa-trash-can"></i>
              <span>Delete Post &amp; Notify</span>
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

async function loadActiveReports() {
  if (refreshReportsBtn) refreshReportsBtn.disabled = true;
  try {
    const snap = await getDocs(collection(db, "reports"));
    activeReports = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    activeReports.sort((a, b) => {
      const aMs = typeof a.createdAt?.toMillis === "function" ? a.createdAt.toMillis() : 0;
      const bMs = typeof b.createdAt?.toMillis === "function" ? b.createdAt.toMillis() : 0;
      return bMs - aMs;
    });
    updateActiveStat();
    renderActiveReports();
  } catch (err) {
    console.error("Error loading reports:", err);
    showToast("error", "Could not load reports. Check Firestore rules for reports collection.");
  } finally {
    if (refreshReportsBtn) refreshReportsBtn.disabled = false;
  }
}

async function sendUserNotification(targetUid, payload) {
  if (!targetUid) return;
  try {
    await addDoc(collection(db, "users", targetUid, "notifications"), {
      ...payload,
      read: false,
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.warn(`Failed to notify user ${targetUid}:`, err);
  }
}

async function archiveAndRemoveFromQueue(report, status, adminNote, postDeleted = false) {
  const reporterName = resolveReporterName(report);
  const creatorName = resolveCreatorName(report);

  await addDoc(collection(db, HISTORY_COLLECTION), {
    originalReportId: report.id,
    postId: report.postId || "",
    postTitle: report.postTitle || "Untitled Post",
    postAuthorId: report.postAuthorId || "",
    postAuthorName: creatorName,
    reporterId: report.reporterId || "",
    reporterName,
    reporterEmail: report.reporterEmail || "",
    reason: report.reason || "Policy violation",
    details: report.details || "",
    reportedAt: report.createdAt || null,
    status,
    postDeleted,
    adminNote,
    resolvedBy: currentAdminUser?.uid || "",
    resolvedAt: serverTimestamp()
  });

  await deleteDoc(doc(db, "reports", report.id));
}

async function handleDeleteAndNotify(reportId) {
  const report = activeReports.find((r) => r.id === reportId);
  if (!report || !report.postId) return;

  const noteInput = document.getElementById(`note-${reportId}`);
  const adminNote = (noteInput?.value || "").trim();
  const postTitle = report.postTitle || "Reported Post";
  const reporterName = resolveReporterName(report);

  const confirmed = window.confirm(
    `Delete post "${postTitle}" (${report.postId}), notify ${reporterName}, and move this report to History?`
  );
  if (!confirmed) return;

  const cardEl = listContainer?.querySelector(`[data-report-id="${reportId}"]`);
  cardEl?.querySelectorAll("button").forEach((b) => (b.disabled = true));

  try {
    let postAuthorId = report.postAuthorId || "";
    if (!postAuthorId) {
      const postSnap = await getDoc(doc(db, "prompts", report.postId));
      if (postSnap.exists()) {
        postAuthorId = postSnap.data()?.authorId || "";
      }
    }

    try {
      await deleteDoc(doc(db, "prompts", report.postId));
    } catch (delErr) {
      if (delErr?.code !== "not-found") throw delErr;
    }

    const reasonText = adminNote || report.reason || "Policy violation";

    await sendUserNotification(report.reporterId, {
      type: "report_resolved",
      title: "Report Action Taken",
      message: `Your report on "${postTitle}" was reviewed and the post has been removed.`,
      postId: report.postId,
      reportId
    });

    if (postAuthorId && postAuthorId !== report.reporterId) {
      await sendUserNotification(postAuthorId, {
        type: "post_removed",
        title: "Post Removed by Admin",
        message: `Your post "${postTitle}" was removed due to a report (${reasonText}).`,
        postId: report.postId,
        reportId
      });
    }

    await archiveAndRemoveFromQueue(
      { ...report, postAuthorId },
      "action_taken",
      adminNote,
      true
    );

    showToast("success", `Post "${postTitle}" deleted, user notified, and moved to Report History.`);
    await Promise.all([loadActiveReports(), loadNavAndUsers()]);
  } catch (err) {
    console.error("Delete & notify failed:", err);
    showToast("error", "Failed to delete post or archive report. Check Firestore permissions.");
    cardEl?.querySelectorAll("button").forEach((b) => (b.disabled = false));
  }
}

async function handleDismissReport(reportId) {
  const report = activeReports.find((r) => r.id === reportId);
  if (!report) return;

  const noteInput = document.getElementById(`note-${reportId}`);
  const adminNote = (noteInput?.value || "").trim();

  const cardEl = listContainer?.querySelector(`[data-report-id="${reportId}"]`);
  cardEl?.querySelectorAll("button").forEach((b) => (b.disabled = true));

  try {
    await archiveAndRemoveFromQueue(report, "dismissed", adminNote, false);
    showToast("success", "Report moved to Report History.");
    await Promise.all([loadActiveReports(), loadNavAndUsers()]);
  } catch (err) {
    console.error("Dismiss failed:", err);
    showToast("error", "Could not move report to history.");
    cardEl?.querySelectorAll("button").forEach((b) => (b.disabled = false));
  }
}

searchInput?.addEventListener("input", (e) => {
  searchQuery = e.target.value || "";
  renderActiveReports();
});

listContainer?.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  const id = btn.dataset.id;
  if (!id) return;
  if (action === "delete_notify") {
    await handleDeleteAndNotify(id);
  } else if (action === "dismiss") {
    await handleDismissReport(id);
  }
});

refreshReportsBtn?.addEventListener("click", async () => {
  await Promise.all([loadActiveReports(), loadNavAndUsers()]);
});

adminLogoutBtn?.addEventListener("click", async () => {
  await kickOutUnauthorized(true);
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    await kickOutUnauthorized(false);
    return;
  }

  try {
    const adminData = await getAdminProfile(user);
    if (!adminData) {
      await kickOutUnauthorized(true);
      return;
    }

    currentAdminUser = user;
    const label = adminData.name || adminData.displayName || user.email || "Admin";
    if (adminDisplayName) adminDisplayName.textContent = label;
    adminProfileChip?.classList.remove("hidden");

    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");

    await Promise.all([loadNavAndUsers(), loadActiveReports()]);
  } catch (err) {
    console.error("Admin guard error:", err);
    await kickOutUnauthorized(true);
  }
});
