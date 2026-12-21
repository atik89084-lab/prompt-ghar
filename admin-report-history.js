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
  deleteDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const HISTORY_COLLECTION = "reportHistory";

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshHistoryBtn = document.getElementById("refreshHistoryBtn");
const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navReportsBadge = document.getElementById("navReportsBadge");
const navHistoryBadge = document.getElementById("navHistoryBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");

const totalHistoryStat = document.getElementById("totalHistoryStat");
const deletedHistoryStat = document.getElementById("deletedHistoryStat");
const dismissedHistoryStat = document.getElementById("dismissedHistoryStat");

const filterTabs = document.getElementById("historyFilterTabs");
const dateFilterInput = document.getElementById("historyDateFilter");
const clearDateBtn = document.getElementById("clearHistoryDateBtn");
const searchInput = document.getElementById("historySearchInput");
const toastEl = document.getElementById("historyToast");
const listContainer = document.getElementById("historyListContainer");

const detailModal = document.getElementById("historyDetailModal");
const detailBody = document.getElementById("historyDetailBody");
const closeDetailModalBtn = document.getElementById("closeDetailModalBtn");
const closeDetailModalFootBtn = document.getElementById("closeDetailModalFootBtn");
const modalDeleteBtn = document.getElementById("modalDeleteHistoryBtn");

let historyItems = [];
let activeFilter = "all";
let selectedDateStr = "";
let searchQuery = "";
let activeModalRecordId = "";
let isAuthorizedAdmin = false;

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
  toastEl.className = `history-toast ${type}`;
  toastEl.textContent = message;
  toastEl.classList.remove("hidden");
}

function toMs(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return Number.isFinite(ts) ? ts : 0;
  if (typeof ts?.toMillis === "function") return ts.toMillis() || 0;
  if (typeof ts?.seconds === "number") return ts.seconds * 1000;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDateTime(ts) {
  const ms = toMs(ts);
  if (!ms) return "—";
  return new Date(ms).toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getLocalDateKey(ts) {
  const ms = toMs(ts);
  if (!ms) return "";
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function kickOutUnauthorized(hasSession = false) {
  isAuthorizedAdmin = false;
  if (adminContent) adminContent.classList.add("hidden");
  if (adminGuardBox) adminGuardBox.classList.remove("hidden");
  if (hasSession) {
    try {
      await signOut(auth);
    } catch (_) {}
  }
  window.location.replace("admin-login.html");
}

async function verifyAdminUser(user) {
  if (!user) return null;
  const snap = await getDoc(doc(db, "users", user.uid));
  if (!snap.exists()) return null;
  const data = snap.data() || {};
  const roleStr = String(data.role || "").toLowerCase();
  const allowed = roleStr === "admin" || data.isAdmin === true;
  return allowed ? data : null;
}
async function loadBadges() {
  try {
    const [postsSnap, usersSnap, reportsSnap, walletSnap] = await Promise.all([
      getDocs(collection(db, "prompts")),
      getDocs(collection(db, "users")),
      getDocs(collection(db, "reports")),
      getDocs(collection(db, "walletRequests"))
    ]);

    if (navPostsBadge) navPostsBadge.textContent = String(postsSnap.size);
    if (navUsersBadge) navUsersBadge.textContent = String(usersSnap.size);
    if (navReportsBadge) navReportsBadge.textContent = String(reportsSnap.size);

    let pendingWallet = 0;
    walletSnap.forEach((d) => {
      if (String(d.data()?.status || "pending").toLowerCase() === "pending") {
        pendingWallet += 1;
      }
    });
    if (navWalletBadge) navWalletBadge.textContent = String(pendingWallet);
  } catch (_) {}
}

function updateStats() {
  const total = historyItems.length;
  const deleted = historyItems.filter((h) => h.status === "action_taken").length;
  const dismissed = historyItems.filter((h) => h.status === "dismissed").length;

  if (totalHistoryStat) totalHistoryStat.textContent = String(total);
  if (deletedHistoryStat) deletedHistoryStat.textContent = String(deleted);
  if (dismissedHistoryStat) dismissedHistoryStat.textContent = String(dismissed);
  if (navHistoryBadge) navHistoryBadge.textContent = String(total);
}

function renderHistoryList() {
  if (!listContainer || !isAuthorizedAdmin) return;

  const q = searchQuery.trim().toLowerCase();
  const filtered = historyItems.filter((item) => {
    const st = item.status || "dismissed";
    if (activeFilter !== "all" && st !== activeFilter) return false;

    if (selectedDateStr) {
      const actionDateKey = getLocalDateKey(item.resolvedAt || item.reportedAt);
      if (actionDateKey !== selectedDateStr) return false;
    }

    if (!q) return true;
    const hay = [
      item.postTitle,
      item.postId,
      item.reporterName,
      item.reporterId,
      item.postAuthorName,
      item.reason,
      item.details,
      item.adminNote
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    listContainer.innerHTML = `<div class="history-empty-box">No matching history records found.</div>`;
    return;
  }

  listContainer.innerHTML = filtered
    .map((item) => {
      const st = item.status || "dismissed";
      const badgeText = st === "action_taken" ? "Post Deleted" : "Dismissed";
      const reporterName = item.reporterName || item.reporterId || "Unknown User";

      return `
        <article class="history-item-card" data-history-id="${escapeHtml(item.id)}">
          <div class="history-item-top">
            <div>
              <h3 class="history-item-title">Post: ${escapeHtml(item.postTitle || "Untitled Post")}</h3>
              <div class="history-item-meta">
                <span><strong>Reported By:</strong> <span class="hist-reporter-highlight">${escapeHtml(reporterName)}</span></span>
                <span><strong>Reason:</strong> ${escapeHtml(item.reason || "Policy violation")}</span>
                <span><strong>Action Date:</strong> ${escapeHtml(formatDateTime(item.resolvedAt || item.reportedAt))}</span>
              </div>
            </div>
            <span class="hist-status-badge ${escapeHtml(st)}">${escapeHtml(badgeText)}</span>
          </div>

          <div class="history-item-footer">
            <span>Click card to view full details</span>
            <div class="history-card-btns">
              <button type="button" class="hist-detail-btn" data-open-detail="${escapeHtml(item.id)}">
                <i class="fa-regular fa-eye"></i> Details
              </button>
              <button type="button" class="hist-delete-btn" data-delete-history="${escapeHtml(item.id)}">
                <i class="fa-solid fa-trash-can"></i> Delete
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function openHistoryDetailModal(recordId) {
  if (!isAuthorizedAdmin) return;
  const item = historyItems.find((h) => h.id === recordId);
  if (!item || !detailModal || !detailBody) return;

  activeModalRecordId = item.id;
  const st = item.status || "dismissed";
  const actionLabel =
    st === "action_taken"
      ? "Post Deleted & Users Notified"
      : "Dismissed & Archived";

  const reporterName = item.reporterName || item.reporterId || "Unknown User";
  const reporterHtml = item.reporterId
    ? `<a href="profile.html?uid=${encodeURIComponent(item.reporterId)}" target="_blank">${escapeHtml(reporterName)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.72rem;"></i></a>`
    : escapeHtml(reporterName);

  const creatorName = item.postAuthorName || item.postAuthorId || "";
  const creatorHtml = creatorName
    ? item.postAuthorId
      ? `<a href="profile.html?uid=${encodeURIComponent(item.postAuthorId)}" target="_blank">${escapeHtml(creatorName)} <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.72rem;"></i></a>`
      : escapeHtml(creatorName)
    : "Not available";

  detailBody.innerHTML = `
    <div class="hist-detail-row">
      <span class="hist-detail-label">Action Taken</span>
      <span class="hist-detail-val">${escapeHtml(actionLabel)}</span>
    </div>
    <div class="hist-detail-row">
      <span class="hist-detail-label">Post Title &amp; ID</span>
      <span class="hist-detail-val">${escapeHtml(item.postTitle || "Untitled Post")} — <code>${escapeHtml(item.postId || "—")}</code></span>
    </div>
    <div class="hist-detail-row">
      <span class="hist-detail-label">Reported By</span>
      <span class="hist-detail-val">${reporterHtml}</span>
    </div>
    <div class="hist-detail-row">
      <span class="hist-detail-label">Post Creator</span>
      <span class="hist-detail-val">${creatorHtml}</span>
    </div>
    <div class="hist-detail-row">
      <span class="hist-detail-label">Report Reason</span>
      <span class="hist-detail-val">${escapeHtml(item.reason || "Policy violation")}</span>
    </div>
    <div class="hist-detail-row">
      <span class="hist-detail-label">Reporter Details</span>
      <span class="hist-detail-val">${escapeHtml(item.details || "No extra details provided.")}</span>
    </div>
    <div class="hist-detail-row">
      <span class="hist-detail-label">Admin Note</span>
      <span class="hist-detail-val">${escapeHtml(item.adminNote || "No admin note added.")}</span>
    </div>
    <div class="hist-detail-row">
      <span class="hist-detail-label">Reported Time &amp; Action Time</span>
      <span class="hist-detail-val">Reported: ${escapeHtml(formatDateTime(item.reportedAt))} • Action: ${escapeHtml(formatDateTime(item.resolvedAt))}</span>
    </div>
  `;

  detailModal.classList.remove("hidden");
}

function closeHistoryDetailModal() {
  activeModalRecordId = "";
  detailModal?.classList.add("hidden");
}

async function deleteHistoryRecord(recordId) {
  if (!isAuthorizedAdmin || !recordId) return;
  const confirmed = window.confirm("Are you sure you want to permanently delete this history record?");
  if (!confirmed) return;

  try {
    await deleteDoc(doc(db, HISTORY_COLLECTION, recordId));
    if (activeModalRecordId === recordId) {
      closeHistoryDetailModal();
    }
    historyItems = historyItems.filter((h) => h.id !== recordId);
    updateStats();
    renderHistoryList();
    showToast("success", "History record deleted.");
  } catch (err) {
    console.error("Failed to delete history record:", err);
    showToast("error", "Could not delete history record. Check Firestore permissions.");
  }
}

async function loadHistory() {
  if (!isAuthorizedAdmin) return;
  if (refreshHistoryBtn) refreshHistoryBtn.disabled = true;
  try {
    const snap = await getDocs(collection(db, HISTORY_COLLECTION));
    historyItems = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    historyItems.sort((a, b) => toMs(b.resolvedAt || b.reportedAt) - toMs(a.resolvedAt || a.reportedAt));
    updateStats();
    renderHistoryList();
  } catch (err) {
    console.error("Error loading history:", err);
    showToast("error", "Failed to load report history.");
  } finally {
    if (refreshHistoryBtn) refreshHistoryBtn.disabled = false;
  }
}

filterTabs?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-filter]");
  if (!btn) return;
  activeFilter = btn.dataset.filter || "all";
  filterTabs.querySelectorAll("[data-filter]").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderHistoryList();
});

dateFilterInput?.addEventListener("change", (e) => {
  selectedDateStr = e.target.value || "";
  renderHistoryList();
});

clearDateBtn?.addEventListener("click", () => {
  selectedDateStr = "";
  if (dateFilterInput) dateFilterInput.value = "";
  renderHistoryList();
});

searchInput?.addEventListener("input", (e) => {
  searchQuery = e.target.value || "";
  renderHistoryList();
});

listContainer?.addEventListener("click", async (e) => {
  if (!isAuthorizedAdmin) return;

  const delBtn = e.target.closest("[data-delete-history]");
  if (delBtn) {
    e.stopPropagation();
    await deleteHistoryRecord(delBtn.dataset.deleteHistory);
    return;
  }

  const detailBtn = e.target.closest("[data-open-detail]");
  if (detailBtn) {
    e.stopPropagation();
    openHistoryDetailModal(detailBtn.dataset.openDetail);
    return;
  }

  const card = e.target.closest("[data-history-id]");
  if (card) {
    openHistoryDetailModal(card.dataset.historyId);
  }
});

modalDeleteBtn?.addEventListener("click", async () => {
  if (activeModalRecordId) {
    await deleteHistoryRecord(activeModalRecordId);
  }
});

closeDetailModalBtn?.addEventListener("click", closeHistoryDetailModal);
closeDetailModalFootBtn?.addEventListener("click", closeHistoryDetailModal);
detailModal?.addEventListener("click", (e) => {
  if (e.target === detailModal) closeHistoryDetailModal();
});

refreshHistoryBtn?.addEventListener("click", async () => {
  if (!isAuthorizedAdmin) return;
  await Promise.all([loadHistory(), loadBadges()]);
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
    const adminData = await verifyAdminUser(user);
    if (!adminData) {
      await kickOutUnauthorized(true);
      return;
    }

    isAuthorizedAdmin = true;
    const label = adminData.name || adminData.displayName || user.email || "Admin";
    if (adminDisplayName) adminDisplayName.textContent = label;
    adminProfileChip?.classList.remove("hidden");

    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");

    await Promise.all([loadBadges(), loadHistory()]);
  } catch (err) {
    console.error("History admin guard error:", err);
    await kickOutUnauthorized(true);
  }
});
