import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  doc,
  onSnapshot,
  collection,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;
const RETENTION_DAYS = 90;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const withdrawHistoryCountBadge = document.getElementById("withdrawHistoryCountBadge");
const withdrawTotalRequestsCount = document.getElementById("withdrawTotalRequestsCount");
const withdrawRequestsBreakdown = document.getElementById("withdrawRequestsBreakdown");
const withdrawTotalAmountUsd = document.getElementById("withdrawTotalAmountUsd");
const withdrawTotalAmountBdt = document.getElementById("withdrawTotalAmountBdt");

const withdrawHistoryFilters = document.getElementById("withdrawHistoryFilters");
const withdrawHistorySearch = document.getElementById("withdrawHistorySearch");
const withdrawFromDate = document.getElementById("withdrawFromDate");
const withdrawToDate = document.getElementById("withdrawToDate");
const withdrawClearDatesBtn = document.getElementById("withdrawClearDatesBtn");
const withdrawHistoryStatus = document.getElementById("withdrawHistoryStatus");
const withdrawHistoryList = document.getElementById("withdrawHistoryList");

let currentUser = null;
let unsubUserDoc = null;
let unsubHistoryQuery = null;
let allWithdrawRecords = [];
let activeStatusFilter = "all";
let searchQuery = "";
let fromDateStr = "";
let toDateStr = "";

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveHeaderPhoto(user, data = {}) {
  return (
    data?.photo?.trim() ||
    data?.photoURL?.trim() ||
    data?.avatarUrl?.trim() ||
    data?.profilePic?.trim() ||
    user?.photoURL?.trim() ||
    ""
  );
}

function applyHeaderAvatar(photoUrl = "", altName = "Member") {
  if (!headerAvatar) return;
  if (photoUrl) {
    headerAvatar.src = photoUrl;
    headerAvatar.alt = altName;
    headerAvatar.classList.remove("hidden");
    headerProfileFallbackIcon?.classList.add("hidden");
  } else {
    headerAvatar.src = "";
    headerAvatar.classList.add("hidden");
    headerProfileFallbackIcon?.classList.remove("hidden");
  }
}

function setStatus(msg, type = "") {
  if (!withdrawHistoryStatus) return;
  withdrawHistoryStatus.textContent = msg;
  withdrawHistoryStatus.className = "status-text";
  if (type) withdrawHistoryStatus.classList.add(type);
}

function toTimestampMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (val instanceof Date) return val.getTime();
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val?.seconds === "number") return val.seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDateTime(ms) {
  if (!ms) return "Just now";
  return new Date(ms).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatBdt(val) {
  const num = Number(val) || 0;
  const formatted = num.toLocaleString("en-US", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  });
  return `${formatted} BDT`;
}

function getRecordUsdAndBdt(item = {}) {
  const starsDeducted = Number(item.starsDeducted ?? item.stars ?? 0);
  let usd = Number(item.usdAmount ?? item.amountUsd ?? item.usd ?? 0);
  let bdt = Number(item.bdtAmount ?? item.amountBdt ?? item.amount ?? item.bdt ?? 0);

  if (!usd && starsDeducted > 0) {
    usd = Number((starsDeducted * STAR_VALUE_USD).toFixed(2));
  }
  if (!usd && bdt > 0) {
    usd = Number((bdt / USD_TO_BDT).toFixed(2));
  }
  if (!bdt && usd > 0) {
    bdt = Number((usd * USD_TO_BDT).toFixed(2));
  }

  return {
    usd: Number.isFinite(usd) ? Math.max(0, usd) : 0,
    bdt: Number.isFinite(bdt) ? Math.max(0, bdt) : 0,
    stars: Number.isFinite(starsDeducted) ? Math.max(0, Math.floor(starsDeducted)) : 0
  };
}

function isWithinLast3Months(ms) {
  if (!ms) return true;
  return Date.now() - ms <= RETENTION_MS;
}

function startOfDayMs(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

function endOfDayMs(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
}

function getFilteredRecords() {
  const fromMs = startOfDayMs(fromDateStr);
  const toMs = endOfDayMs(toDateStr);
  const q = searchQuery.trim().toLowerCase();

  return allWithdrawRecords.filter((item) => {
    const reqType = String(item.type || "").toLowerCase();
    if (reqType !== "withdraw") return false;

    if (!isWithinLast3Months(item._createdMs)) return false;

    const status = String(item.status || "pending").toLowerCase();
    if (activeStatusFilter !== "all" && status !== activeStatusFilter) {
      return false;
    }

    if (fromMs !== null && item._createdMs < fromMs) return false;
    if (toMs !== null && item._createdMs > toMs) return false;

    if (q) {
      const hay = [
        item.method,
        item.methodLabel,
        item.paymentMethod,
        item.receiverAccount,
        item.receiverNumber,
        item.accountNumber,
        item.walletNumber,
        item.rejectReason,
        item.rejectionReason,
        item.adminNote,
        item.note,
        status
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function updateSummaryCards(filtered = []) {
  let totalUsd = 0;
  let totalBdt = 0;
  let approvedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;

  filtered.forEach((item) => {
    const { usd, bdt } = getRecordUsdAndBdt(item);
    totalUsd += usd;
    totalBdt += bdt;

    const st = String(item.status || "pending").toLowerCase();
    if (st === "approved" || st === "completed" || st === "paid") {
      approvedCount += 1;
    } else if (st === "rejected") {
      rejectedCount += 1;
    } else {
      pendingCount += 1;
    }
  });

  const roundedUsd = Number(totalUsd.toFixed(2));
  const roundedBdt = Number(totalBdt.toFixed(2));

  if (withdrawTotalRequestsCount) {
    withdrawTotalRequestsCount.textContent = String(filtered.length);
  }
  if (withdrawRequestsBreakdown) {
    withdrawRequestsBreakdown.textContent = `${approvedCount} Approved • ${pendingCount} Pending • ${rejectedCount} Rejected`;
  }
  if (withdrawTotalAmountUsd) {
    withdrawTotalAmountUsd.textContent = `$${roundedUsd.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }
  if (withdrawTotalAmountBdt) {
    withdrawTotalAmountBdt.textContent = `${formatBdt(roundedBdt)} • Rate: $1 = ${USD_TO_BDT} BDT`;
  }
}
function renderWithdrawHistory() {
  if (!withdrawHistoryList) return;

  if (!currentUser) {
    if (withdrawHistoryCountBadge) withdrawHistoryCountBadge.textContent = "0 records";
    updateSummaryCards([]);
    withdrawHistoryList.innerHTML = `
      <div class="empty-box" style="padding:18px 10px;">
        <p>Sign in to view your withdrawal history.</p>
      </div>
    `;
    return;
  }

  const filtered = getFilteredRecords();
  updateSummaryCards(filtered);

  if (withdrawHistoryCountBadge) {
    withdrawHistoryCountBadge.textContent = `${filtered.length} ${filtered.length === 1 ? "record" : "records"}`;
  }

  if (!filtered.length) {
    withdrawHistoryList.innerHTML = `
      <div class="empty-box" style="padding:18px 10px;">
        <p>No withdrawal records match your current filter (last 90 days).</p>
      </div>
    `;
    return;
  }

  withdrawHistoryList.innerHTML = filtered
    .map((item) => {
      const statusRaw = String(item.status || "pending").toLowerCase();
      const statusClass = ["pending", "approved", "completed", "rejected"].includes(statusRaw)
        ? statusRaw
        : "pending";
      const statusLabel = statusRaw.charAt(0).toUpperCase() + statusRaw.slice(1);

      const { usd, bdt, stars } = getRecordUsdAndBdt(item);
      const method = escapeHTML(item.methodLabel || item.method || item.paymentMethod || "Wallet");
      const receiver = escapeHTML(
        item.receiverAccount || item.receiverNumber || item.accountNumber || item.walletNumber || "—"
      );
      const note = escapeHTML(item.adminNote || item.note || "");
      const rejectReasonText = escapeHTML(
        item.rejectReason || item.rejectionReason || item.adminNote || item.note || ""
      );
      const dateText = escapeHTML(formatDateTime(item._createdMs));

      const refundedStars = Number(item.refundedStars ?? 0);
      const isRefunded = Boolean(item.starsRefunded) || refundedStars > 0;
      const starBadgeText =
        statusClass === "rejected" && isRefunded
          ? `${(refundedStars || stars).toLocaleString("en-US")} Earned Stars Refunded`
          : `${stars.toLocaleString("en-US")} Earned Stars`;

      const rejectReasonBlock =
        statusClass === "rejected"
          ? `
            <div class="history-reject-box">
              <strong>Reject Reason:</strong>
              <span>${rejectReasonText || "Rejected by admin. Please verify your receiving account details and try again."}</span>
            </div>
          `
          : note
            ? `<div class="history-amount-sub"><strong>Note:</strong> ${note}</div>`
            : "";

      return `
        <article class="history-item-card">
          <div class="history-item-top">
            <div>
              <div class="history-amount-main">-$${usd.toFixed(2)}</div>
              <div class="history-amount-sub">${formatBdt(bdt)} • ${method}</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="history-stars-tag ${statusClass === "rejected" && isRefunded ? "refunded" : ""}">
                <i class="fa-solid fa-star"></i>
                <span>${escapeHTML(starBadgeText)}</span>
              </span>
              <span class="status-pill-sm ${statusClass}">${escapeHTML(statusLabel)}</span>
            </div>
          </div>

          <div class="history-meta-row">
            <span><strong>Receiver:</strong> ${receiver}</span>
            <span>${dateText}</span>
          </div>

          ${rejectReasonBlock}
        </article>
      `;
    })
    .join("");
}

withdrawHistoryFilters?.addEventListener("click", (e) => {
  const btn = e.target.closest(".history-filter-btn");
  if (!btn) return;
  activeStatusFilter = btn.dataset.status || "all";
  withdrawHistoryFilters.querySelectorAll(".history-filter-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderWithdrawHistory();
});

withdrawHistorySearch?.addEventListener("input", () => {
  searchQuery = withdrawHistorySearch.value || "";
  renderWithdrawHistory();
});

withdrawFromDate?.addEventListener("change", () => {
  fromDateStr = withdrawFromDate.value || "";
  renderWithdrawHistory();
});

withdrawToDate?.addEventListener("change", () => {
  toDateStr = withdrawToDate.value || "";
  renderWithdrawHistory();
});

withdrawClearDatesBtn?.addEventListener("click", () => {
  fromDateStr = "";
  toDateStr = "";
  if (withdrawFromDate) withdrawFromDate.value = "";
  if (withdrawToDate) withdrawToDate.value = "";
  renderWithdrawHistory();
});

function subscribeToWithdrawHistory(uid) {
  if (typeof unsubHistoryQuery === "function") {
    unsubHistoryQuery();
    unsubHistoryQuery = null;
  }

  setStatus("Loading withdrawal history...");

  const q = query(collection(db, "walletRequests"), where("uid", "==", uid));
  unsubHistoryQuery = onSnapshot(
    q,
    (snap) => {
      const rows = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() || {};
        const createdMs =
          toTimestampMs(data.createdAt) ||
          toTimestampMs(data.reviewedAt) ||
          toTimestampMs(data.submittedAt) ||
          toTimestampMs(data.timestamp) ||
          0;
        rows.push({
          id: docSnap.id,
          ...data,
          _createdMs: createdMs
        });
      });

      rows.sort((a, b) => b._createdMs - a._createdMs);
      allWithdrawRecords = rows;
      setStatus("");
      renderWithdrawHistory();
    },
    (err) => {
      console.error("Failed loading withdraw history:", err);
      setStatus("Could not load withdrawal history.", "error");
    }
  );
}

async function handleHistoryLogout() {
  try {
    if (typeof unsubUserDoc === "function") {
      unsubUserDoc();
      unsubUserDoc = null;
    }
    if (typeof unsubHistoryQuery === "function") {
      unsubHistoryQuery();
      unsubHistoryQuery = null;
    }
    await logoutUser();
    window.location.href = "login.html";
  } catch (err) {
    console.error("Logout failed:", err);
  }
}

logoutBtn?.addEventListener("click", handleHistoryLogout);
drawerLogoutBtn?.addEventListener("click", handleHistoryLogout);

watchAuth((user) => {
  currentUser = user;
  allWithdrawRecords = [];

  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }
  if (typeof unsubHistoryQuery === "function") {
    unsubHistoryQuery();
    unsubHistoryQuery = null;
  }

  if (!user) {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    applyHeaderAvatar("", "Member");
    setStatus("Please sign in to view your withdrawal history.");
    renderWithdrawHistory();
    return;
  }

  guestActions?.classList.add("hidden");
  userActions?.classList.remove("hidden");
  const fallbackName = user.displayName || user.email?.split("@")[0] || "Member";
  if (headerUserName) headerUserName.textContent = fallbackName;
  applyHeaderAvatar(resolveHeaderPhoto(user, {}), fallbackName);

  unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    const resolvedName = data.name?.trim() || data.displayName?.trim() || fallbackName;
    if (headerUserName) headerUserName.textContent = resolvedName;
    applyHeaderAvatar(resolveHeaderPhoto(user, data), resolvedName);
  });

  subscribeToWithdrawHistory(user.uid);
});

import "./notif-badge.js";
import "./notif-alert.js";
