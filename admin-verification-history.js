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
  writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshHistoryBtn = document.getElementById("refreshHistoryBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const histTotalCount = document.getElementById("histTotalCount");
const histApprovedCount = document.getElementById("histApprovedCount");
const histRejectedCount = document.getElementById("histRejectedCount");
const histRevenueUsd = document.getElementById("histRevenueUsd");
const histRevenueBdt = document.getElementById("histRevenueBdt");
const histRefundedUsd = document.getElementById("histRefundedUsd");
const histRefundedBdt = document.getElementById("histRefundedBdt");

const filterButtons = Array.from(document.querySelectorAll(".history-filter-btn"));
const quickDateButtons = Array.from(document.querySelectorAll("[data-range]"));
const historySearchInput = document.getElementById("historySearchInput");
const historyFromDate = document.getElementById("historyFromDate");
const historyToDate = document.getElementById("historyToDate");
const clearDateFilterBtn = document.getElementById("clearDateFilterBtn");
const verificationHistoryList = document.getElementById("verificationHistoryList");

let historyItems = [];
let usersMap = new Map();
let activeDecisionFilter = "all";
let searchTerm = "";
let fromDateStr = "";
let toDateStr = "";
let activeQuickRange = "";

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function toMs(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return Number.isFinite(ts) ? ts : 0;
  if (typeof ts === "string") {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof ts?.toMillis === "function") return ts.toMillis();
  if (typeof ts?.seconds === "number") return ts.seconds * 1000;
  return 0;
}

function formatDateTime(ts) {
  const ms = toMs(ts);
  if (!ms) return "Just now";
  return new Date(ms).toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function toInputDateValue(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getRecordMs(item) {
  return (
    toMs(item?.createdAt) ||
    toMs(item?.approvedAt) ||
    toMs(item?.rejectedAt) ||
    toMs(item?.updatedAt) ||
    0
  );
}

function matchesDateRange(item) {
  if (!fromDateStr && !toDateStr) return true;
  const recMs = getRecordMs(item);
  if (!recMs) return false;

  if (fromDateStr) {
    const startMs = new Date(`${fromDateStr}T00:00:00`).getTime();
    if (Number.isFinite(startMs) && recMs < startMs) return false;
  }

  if (toDateStr) {
    const endMs = new Date(`${toDateStr}T23:59:59.999`).getTime();
    if (Number.isFinite(endMs) && recMs > endMs) return false;
  }

  return true;
}

function getFilteredHistory() {
  const q = searchTerm.trim().toLowerCase();
  return historyItems.filter((item) => {
    const decision = String(item?.decision || item?.status || "").toLowerCase();
    if (activeDecisionFilter !== "all" && decision !== activeDecisionFilter) {
      return false;
    }

    if (!matchesDateRange(item)) {
      return false;
    }

    if (!q) return true;
    const uDoc = usersMap.get(item?.userId || "") || {};
    const haystack = [
      item?.fullName,
      uDoc?.name,
      uDoc?.displayName,
      item?.userEmail,
      item?.category,
      item?.note,
      item?.rejectReason,
      item?.actionByName,
      item?.userId
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

function ensureClearFilteredButton() {
  if (!clearDateFilterBtn || !clearDateFilterBtn.parentElement) return null;
  let clearHistBtn = document.getElementById("clearFilteredHistoryBtn");
  if (!clearHistBtn) {
    clearHistBtn = document.createElement("button");
    clearHistBtn.type = "button";
    clearHistBtn.id = "clearFilteredHistoryBtn";
    clearHistBtn.className = "quick-date-btn";
    clearHistBtn.style.cssText =
      "border-color: rgba(248, 113, 113, 0.38); color: #fca5a5;";
    clearHistBtn.innerHTML = `<i class="fa-regular fa-trash-can"></i> Delete Shown`;
    clearHistBtn.addEventListener("click", async () => {
      const visibleItems = getFilteredHistory();
      if (!visibleItems.length) return;
      const confirmed = window.confirm(
        `Are you sure you want to permanently delete ${visibleItems.length} shown history record(s)?`
      );
      if (!confirmed) return;

      clearHistBtn.disabled = true;
      try {
        const batch = writeBatch(db);
        visibleItems.forEach((rec) => {
          if (rec?.id) {
            batch.delete(doc(db, "verificationHistory", rec.id));
          }
        });
        await batch.commit();
        const deletedIds = new Set(visibleItems.map((x) => x.id));
        historyItems = historyItems.filter((x) => !deletedIds.has(x.id));
        renderHistory();
      } catch (err) {
        console.error("Failed to delete shown history records:", err);
        alert("Could not delete history records. Check Firestore rules.");
      } finally {
        clearHistBtn.disabled = false;
      }
    });
    clearDateFilterBtn.insertAdjacentElement("afterend", clearHistBtn);
  }
  return clearHistBtn;
}

function updateSummaryStats(list) {
  const approvedList = list.filter(
    (x) => String(x?.decision || x?.status || "").toLowerCase() === "approved"
  );
  const rejectedList = list.filter(
    (x) => String(x?.decision || x?.status || "").toLowerCase() === "rejected"
  );

  const revenueUsd = approvedList.reduce((acc, item) => {
    const fee = Number(item?.feeUsd ?? 1);
    return acc + (Number.isFinite(fee) && fee > 0 ? fee : 1);
  }, 0);

  const refundedUsd = rejectedList.reduce((acc, item) => {
    if (item?.refunded === false) return acc;
    const amt = Number(item?.refundedUsd ?? item?.feeUsd ?? 1);
    return acc + (Number.isFinite(amt) && amt > 0 ? amt : 1);
  }, 0);

  const revenueBdt = Number((revenueUsd * USD_TO_BDT).toFixed(2));
  const refundedBdt = Number((refundedUsd * USD_TO_BDT).toFixed(2));

  if (histTotalCount) histTotalCount.textContent = String(list.length);
  if (histApprovedCount) histApprovedCount.textContent = String(approvedList.length);
  if (histRejectedCount) histRejectedCount.textContent = String(rejectedList.length);

  if (histRevenueUsd) {
    histRevenueUsd.textContent = `$${revenueUsd.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }
  if (histRevenueBdt) {
    histRevenueBdt.textContent = `${revenueBdt.toLocaleString("en-US")} BDT • $1 = 133 BDT`;
  }

  if (histRefundedUsd) {
    histRefundedUsd.textContent = `$${refundedUsd.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }
  if (histRefundedBdt) {
    histRefundedBdt.textContent = `${refundedBdt.toLocaleString("en-US")} BDT • Rejected requests`;
  }
}

function renderHistory() {
  if (!verificationHistoryList) return;
  const clearHistBtn = ensureClearFilteredButton();
  const filtered = getFilteredHistory();
  updateSummaryStats(filtered);

  if (clearHistBtn) {
    clearHistBtn.classList.toggle("hidden", filtered.length === 0);
  }

  if (!filtered.length) {
    verificationHistoryList.innerHTML = `
      <div class="empty-state">
        No verification history records match your selected filters or date range.
      </div>
    `;
    return;
  }

  verificationHistoryList.innerHTML = filtered
    .map((item) => {
      const uid = item?.userId || "";
      const uDoc = usersMap.get(uid) || {};
      const name =
        item?.fullName ||
        uDoc?.displayName ||
        uDoc?.name ||
        (item?.userEmail ? item.userEmail.split("@")[0] : "") ||
        "Member";
      const photo = uDoc?.photo || uDoc?.photoURL || item?.userPhoto || "";
      const initial = name.trim().charAt(0).toUpperCase() || "M";
      const profileHref = uid ? `profile.html?uid=${encodeURIComponent(uid)}` : "profile.html";

      const decision = String(item?.decision || item?.status || "approved").toLowerCase();
      const isApproved = decision === "approved";
      const feeUsd = Number(item?.feeUsd ?? 1);
      const validFee = Number.isFinite(feeUsd) && feeUsd > 0 ? feeUsd : 1;
      const safeProof =
        item?.proofLink && /^https?:\/\//i.test(String(item.proofLink).trim())
          ? String(item.proofLink).trim()
          : "";

      const avatarHtml = photo
        ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(name)}" />`
        : `<span>${escapeHtml(initial)}</span>`;

      const expMs = toMs(item?.expiresAt);
      const expiryInfo =
        isApproved && expMs > 0 ? ` • Expires: ${formatDateTime(expMs)}` : "";
      const refundInfo =
        !isApproved && item?.refunded !== false
          ? ` • Refunded: $${Number(item?.refundedUsd ?? validFee).toFixed(2)}`
          : "";

      return `
        <article class="history-card" data-history-id="${escapeHtml(item.id)}">
          <div class="history-top">
            <div class="applicant-wrap">
              <a href="${escapeHtml(profileHref)}" class="applicant-avatar">${avatarHtml}</a>
              <div>
                <div class="applicant-name-row">
                  <a href="${escapeHtml(profileHref)}">${escapeHtml(name)}</a>
                  <span class="cat-tag">${escapeHtml(item?.category || "Prompt Creator")}</span>
                </div>
                <div class="meta-row">
                  <span><i class="fa-regular fa-envelope"></i> ${escapeHtml(item?.userEmail || "No email")}</span>
                  <span><i class="fa-regular fa-clock"></i> ${escapeHtml(formatDateTime(getRecordMs(item)))}</span>
                  <span><i class="fa-solid fa-tag"></i> $${validFee.toFixed(2)} (${(validFee * USD_TO_BDT).toLocaleString("en-US")} BDT) • ${escapeHtml(item?.planLabel || "1 Month")}</span>
                </div>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="decision-pill ${isApproved ? "approved" : "rejected"}">${escapeHtml(decision)}</span>
              <button
                type="button"
                class="quick-date-btn delete-history-btn"
                data-delete-id="${escapeHtml(item.id)}"
                title="Delete History Record"
                style="border-color: rgba(248, 113, 113, 0.35); color: #fca5a5;"
              >
                <i class="fa-regular fa-trash-can"></i>
                <span>Delete</span>
              </button>
            </div>
          </div>

          ${item?.note ? `<div class="note-box">${escapeHtml(item.note)}</div>` : ""}

          ${
            safeProof
              ? `<a href="${escapeHtml(safeProof)}" target="_blank" rel="noopener noreferrer" class="proof-link">
                   <i class="fa-solid fa-arrow-up-right-from-square"></i>
                   <span>${escapeHtml(safeProof)}</span>
                 </a>`
              : ""
          }

          ${
            !isApproved && item?.rejectReason
              ? `<div class="reject-reason-text"><strong>Reject Reason:</strong> ${escapeHtml(item.rejectReason)}</div>`
              : ""
          }

          <div class="finance-tag">
            Reviewed by: <strong>${escapeHtml(item?.actionByName || "Prompt Ghor Team")}</strong>${escapeHtml(expiryInfo)}${escapeHtml(refundInfo)}
          </div>
        </article>
      `;
    })
    .join("");
}

verificationHistoryList?.addEventListener("click", async (e) => {
  const delBtn = e.target.closest("[data-delete-id]");
  if (!delBtn) return;

  const historyId = delBtn.getAttribute("data-delete-id");
  if (!historyId) return;

  const confirmed = window.confirm("Are you sure you want to delete this history record?");
  if (!confirmed) return;

  delBtn.disabled = true;
  try {
    await deleteDoc(doc(db, "verificationHistory", historyId));
    historyItems = historyItems.filter((item) => item.id !== historyId);
    renderHistory();
  } catch (err) {
    console.error("Failed to delete history record:", err);
    alert("Could not delete history record. Check Firestore rules.");
    delBtn.disabled = false;
  }
});

async function loadHistoryData() {
  if (refreshHistoryBtn) refreshHistoryBtn.disabled = true;
  try {
    const [histSnap, usersSnap] = await Promise.all([
      getDocs(collection(db, "verificationHistory")),
      getDocs(collection(db, "users"))
    ]);

    usersMap = new Map();
    usersSnap.docs.forEach((d) => {
      usersMap.set(d.id, d.data() || {});
    });

    historyItems = histSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() || {}) }))
      .sort((a, b) => getRecordMs(b) - getRecordMs(a));

    renderHistory();
  } catch (err) {
    console.error("Failed to load verification history:", err);
    if (verificationHistoryList) {
      verificationHistoryList.innerHTML = `
        <div class="empty-state">Could not load verification history. Check Firestore rules.</div>
      `;
    }
  } finally {
    if (refreshHistoryBtn) refreshHistoryBtn.disabled = false;
  }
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
  const isAdmin = data.role === "admin" || data.isAdmin === true;
  return isAdmin ? data : null;
}

filterButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    filterButtons.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeDecisionFilter = btn.dataset.filter || "all";
    renderHistory();
  });
});

historySearchInput?.addEventListener("input", (e) => {
  searchTerm = e.target.value || "";
  renderHistory();
});

historyFromDate?.addEventListener("change", (e) => {
  activeQuickRange = "";
  quickDateButtons.forEach((b) => b.classList.remove("active"));
  fromDateStr = e.target.value || "";
  renderHistory();
});

historyToDate?.addEventListener("change", (e) => {
  activeQuickRange = "";
  quickDateButtons.forEach((b) => b.classList.remove("active"));
  toDateStr = e.target.value || "";
  renderHistory();
});

quickDateButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const range = btn.dataset.range || "";
    const now = new Date();
    const todayStr = toInputDateValue(now);

    if (range === "today") {
      fromDateStr = todayStr;
      toDateStr = todayStr;
    } else if (range === "7d") {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      fromDateStr = toInputDateValue(start);
      toDateStr = todayStr;
    } else if (range === "30d") {
      const start = new Date(now);
      start.setDate(now.getDate() - 29);
      fromDateStr = toInputDateValue(start);
      toDateStr = todayStr;
    }

    activeQuickRange = range;
    quickDateButtons.forEach((b) => b.classList.toggle("active", b === btn));
    if (historyFromDate) historyFromDate.value = fromDateStr;
    if (historyToDate) historyToDate.value = toDateStr;
    renderHistory();
  });
});

clearDateFilterBtn?.addEventListener("click", () => {
  fromDateStr = "";
  toDateStr = "";
  activeQuickRange = "";
  if (historyFromDate) historyFromDate.value = "";
  if (historyToDate) historyToDate.value = "";
  quickDateButtons.forEach((b) => b.classList.remove("active"));
  renderHistory();
});

refreshHistoryBtn?.addEventListener("click", async () => {
  await loadHistoryData();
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

    const label = adminData.name || adminData.displayName || user.email || "Admin";
    if (adminDisplayName) adminDisplayName.textContent = label;
    adminProfileChip?.classList.remove("hidden");

    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");
    await loadHistoryData();
  } catch (err) {
    console.error("Admin history guard error:", err);
    await kickOutUnauthorized(true);
  }
});
