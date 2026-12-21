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
  setDoc,
  deleteDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;
const LEDGER_COLLECTION = "statsSummary";
const LEDGER_DOC_ID = "platformLedger";
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshWithdrawHistoryBtn = document.getElementById("refreshWithdrawHistoryBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");

const whApprovedUsd = document.getElementById("whApprovedUsd");
const whApprovedBdt = document.getElementById("whApprovedBdt");
const whApprovedCount = document.getElementById("whApprovedCount");
const whExpiredCount = document.getElementById("whExpiredCount");
const whTotalCount = document.getElementById("whTotalCount");

const whFilterGroup = document.getElementById("whFilterGroup");
const whSearchInput = document.getElementById("whSearchInput");
const whFromDate = document.getElementById("whFromDate");
const whToDate = document.getElementById("whToDate");
const whClearDatesBtn = document.getElementById("whClearDatesBtn");
const whDeleteOver90Btn = document.getElementById("whDeleteOver90Btn");
const whDeleteOver90Label = document.getElementById("whDeleteOver90Label");
const whStatusMsg = document.getElementById("whStatusMsg");
const withdrawHistoryList = document.getElementById("withdrawHistoryList");

let allWalletRequests = [];
let historyWithdrawRequests = [];
let usersMap = new Map();
let activeFilter = "all";
let searchQuery = "";
let fromDateStr = "";
let toDateStr = "";
let isDeleting = false;
let cachedPostsCount = 0;
let cachedUsersCount = 0;

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatus(msg, type = "") {
  if (!whStatusMsg) return;
  whStatusMsg.textContent = msg;
  whStatusMsg.className = "wh-status-msg";
  if (type) whStatusMsg.classList.add(type);
}

function toSafeNum(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "string") {
    const cleaned = val.replace(/[^0-9.-]+/g, "");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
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
  if (!isAdmin) return null;
  return data;
}

function resolveUserPhoto(userData = {}, reqData = {}) {
  return (
    userData?.photo?.trim() ||
    userData?.photoURL?.trim() ||
    userData?.avatarUrl?.trim() ||
    userData?.profilePic?.trim() ||
    reqData?.userPhoto?.trim() ||
    reqData?.photoURL?.trim() ||
    ""
  );
}

function resolveUserName(userData = {}, reqData = {}) {
  return (
    userData?.name?.trim() ||
    userData?.displayName?.trim() ||
    reqData?.userName?.trim() ||
    reqData?.userEmail?.trim() ||
    reqData?.uid ||
    "User"
  );
}

function extractAmounts(item = {}) {
  const stars = Math.max(0, Math.floor(Number(item.starsDeducted ?? item.stars ?? 0) || 0));
  const explicitUsd = Number(item.usdAmount ?? item.amountUsd ?? item.usd);
  const explicitBdt = Number(item.bdtAmount ?? item.amountBdt ?? item.amount);

  if (Number.isFinite(explicitUsd) && explicitUsd > 0) {
    const usd = Number(explicitUsd.toFixed(2));
    const bdt =
      Number.isFinite(explicitBdt) && explicitBdt > 0
        ? Number(explicitBdt.toFixed(2))
        : Number((usd * USD_TO_BDT).toFixed(2));
    return { usd, bdt, stars };
  }

  if (Number.isFinite(explicitBdt) && explicitBdt > 0) {
    const bdt = Number(explicitBdt.toFixed(2));
    const usd = Number((bdt / USD_TO_BDT).toFixed(2));
    return { usd, bdt, stars };
  }

  if (stars > 0) {
    const usd = Number((stars * STAR_VALUE_USD).toFixed(2));
    const bdt = Number((usd * USD_TO_BDT).toFixed(2));
    return { usd, bdt, stars };
  }

  return { usd: 0, bdt: 0, stars };
}

function formatUsd(val) {
  const num = Number(val) || 0;
  return `$${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function formatBdt(val) {
  const num = Number(val) || 0;
  const formatted = num.toLocaleString("en-US", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  });
  return `${formatted} BDT`;
}

function toTimestampMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof val === "object") {
    if (typeof val.toMillis === "function") return val.toMillis();
    if (typeof val.seconds === "number") return val.seconds * 1000;
  }
  return 0;
}

function getRecordTimeMs(req = {}) {
  return toTimestampMs(req.reviewedAt || req.updatedAt || req.createdAt);
}

function isOlderThan90Days(req = {}, nowMs = Date.now()) {
  const ms = getRecordTimeMs(req);
  if (!ms) return false;
  return nowMs - ms > NINETY_DAYS_MS;
}

function formatDateTime(val) {
  const ms = toTimestampMs(val);
  if (!ms) return "Just now";
  return new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function parseStartOfDayMs(dateInputStr) {
  if (!dateInputStr) return null;
  const parts = dateInputStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

function parseEndOfDayMs(dateInputStr) {
  if (!dateInputStr) return null;
  const parts = dateInputStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
}

function isApprovedWithdrawStatus(status = "") {
  const st = String(status || "").toLowerCase().trim();
  return st === "approved" || st === "completed" || st === "paid";
}

async function safeGetCollectionDocs(colName) {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } catch (err) {
    console.warn(`Failed reading ${colName}:`, err);
    return [];
  }
}

async function preserveApprovedWithdrawsInLedger(recordsToDelete = []) {
  const approvedTargets = recordsToDelete.filter((item) =>
    isApprovedWithdrawStatus(item.status)
  );
  if (!approvedTargets.length) return;

  try {
    const ledgerRef = doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID);
    const ledgerSnap = await getDoc(ledgerRef);
    const existing = ledgerSnap.exists() ? ledgerSnap.data() || {} : {};

    let addUsd = 0;
    let addBdt = 0;
    approvedTargets.forEach((item) => {
      const { usd, bdt } = extractAmounts(item);
      addUsd += usd;
      addBdt += bdt;
    });

    const currentLedgerUsd = toSafeNum(existing.withdrawApprovedUsd ?? 0);
    const currentLedgerBdt = toSafeNum(existing.withdrawApprovedBdt ?? 0);
    const currentLedgerCount = Math.floor(toSafeNum(existing.withdrawApprovedCount ?? 0));

    const allCurrentApproved = historyWithdrawRequests.filter((item) =>
      isApprovedWithdrawStatus(item.status)
    );
    let visibleUsd = 0;
    let visibleBdt = 0;
    allCurrentApproved.forEach((item) => {
      const { usd, bdt } = extractAmounts(item);
      visibleUsd += usd;
      visibleBdt += bdt;
    });

    const nextUsd = Math.max(
      currentLedgerUsd,
      Number(visibleUsd.toFixed(2)),
      Number(addUsd.toFixed(2))
    );
    const nextBdt = Math.max(
      currentLedgerBdt,
      Number(visibleBdt.toFixed(2)),
      Number(addBdt.toFixed(2))
    );
    const nextCount = Math.max(
      currentLedgerCount,
      allCurrentApproved.length,
      approvedTargets.length
    );

    await setDoc(
      ledgerRef,
      {
        withdrawApprovedUsd: nextUsd,
        withdrawApprovedBdt: nextBdt,
        withdrawApprovedCount: nextCount,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Could not preserve approved withdraws in ledger:", err);
  }
}

function getFilteredHistory() {
  const q = searchQuery.trim().toLowerCase();
  const startMs = parseStartOfDayMs(fromDateStr);
  const endMs = parseEndOfDayMs(toDateStr);
  const nowMs = Date.now();

  return historyWithdrawRequests.filter((req) => {
    const st = String(req.status || "").toLowerCase();
    const isApproved = isApprovedWithdrawStatus(st);
    const isRejected = st === "rejected";
    const over90 = isOlderThan90Days(req, nowMs);

    if (activeFilter === "approved" && !isApproved) return false;
    if (activeFilter === "rejected" && !isRejected) return false;
    if (activeFilter === "over90" && !over90) return false;

    const recMs = getRecordTimeMs(req);
    if (startMs !== null && recMs < startMs) return false;
    if (endMs !== null && recMs > endMs) return false;

    if (!q) return true;

    const uData = usersMap.get(req.uid) || {};
    const displayName = resolveUserName(uData, req);
    const receiver =
      req.receiverAccount || req.receiverNumber || req.accountNumber || req.walletNumber || "";

    const haystack = [
      displayName,
      req.userName,
      req.userEmail,
      req.uid,
      req.method,
      req.methodLabel,
      receiver,
      req.starsDeducted,
      req.refundedStars,
      req.rejectReason,
      req.rejectionReason,
      req.adminNote,
      req.id
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(q);
  });
}

function updateSummaryAndBadges(filteredList, postsCount, usersCount) {
  const nowMs = Date.now();
  let approvedUsd = 0;
  let approvedBdt = 0;
  let approvedCount = 0;

  filteredList.forEach((item) => {
    const { usd, bdt } = extractAmounts(item);
    if (isApprovedWithdrawStatus(item.status)) {
      approvedCount += 1;
      approvedUsd += usd;
      approvedBdt += bdt;
    }
  });

  const over90Items = historyWithdrawRequests.filter((r) => isOlderThan90Days(r, nowMs));
  const pendingBadgeCount = allWalletRequests.filter(
    (r) => String(r.status || "pending").toLowerCase() === "pending"
  ).length;

  if (whApprovedUsd) whApprovedUsd.textContent = formatUsd(approvedUsd);
  if (whApprovedBdt) {
    whApprovedBdt.textContent = `${formatBdt(approvedBdt)} • $1 = ${USD_TO_BDT} BDT`;
  }
  if (whApprovedCount) whApprovedCount.textContent = String(approvedCount);
  if (whExpiredCount) whExpiredCount.textContent = String(over90Items.length);
  if (whTotalCount) whTotalCount.textContent = String(filteredList.length);

  if (whDeleteOver90Label) {
    whDeleteOver90Label.textContent = `Delete 90+ Days Old (${over90Items.length})`;
  }
  if (whDeleteOver90Btn) {
    whDeleteOver90Btn.disabled = over90Items.length === 0 || isDeleting;
  }

  if (navPostsBadge) navPostsBadge.textContent = String(postsCount);
  if (navUsersBadge) navUsersBadge.textContent = String(usersCount);
  if (navWalletBadge) navWalletBadge.textContent = String(pendingBadgeCount);
}
function renderWithdrawHistory(postsCount = 0, usersCount = 0) {
  const list = getFilteredHistory();
  updateSummaryAndBadges(list, postsCount, usersCount);

  if (!withdrawHistoryList) return;

  if (!list.length) {
    withdrawHistoryList.innerHTML = `<div class="wh-empty-box">No withdrawal history found for the selected filter or date range.</div>`;
    return;
  }

  const nowMs = Date.now();

  withdrawHistoryList.innerHTML = list
    .map((req) => {
      const statusClass = isApprovedWithdrawStatus(req.status) ? "approved" : "rejected";
      const statusLabel = statusClass === "approved" ? "approved" : "rejected";
      const over90 = isOlderThan90Days(req, nowMs);

      const { usd, bdt, stars } = extractAmounts(req);
      const refundedStars = Math.max(0, Math.floor(Number(req.refundedStars ?? 0) || 0));
      const isRefunded = Boolean(req.starsRefunded) || refundedStars > 0;
      const starSummary =
        statusClass === "rejected" && isRefunded
          ? `${stars} Stars • Refunded ${refundedStars || stars}`
          : `${stars} Earned Stars`;

      const uData = usersMap.get(req.uid) || {};
      const userLabel = resolveUserName(uData, req);
      const userPhoto = resolveUserPhoto(uData, req);
      const profileHref = req.uid
        ? `profile.html?uid=${encodeURIComponent(req.uid)}`
        : "profile.html";

      const methodLabel = req.methodLabel || req.method || req.paymentMethod || "Wallet";
      const receiverLabel =
        req.receiverAccount || req.receiverNumber || req.accountNumber || req.walletNumber || "—";
      const timeLabel = formatDateTime(req.reviewedAt || req.createdAt);
      const rejectReason = escapeHTML(
        req.rejectReason || req.rejectionReason || req.adminNote || req.note || ""
      );
      const rejectReasonHtml =
        statusClass === "rejected"
          ? `<div class="wh-user-sub" style="color:#f87171;margin-top:6px;"><strong>Reject Reason:</strong> ${rejectReason || "Rejected by admin."}</div>`
          : "";

      const avatarContent = userPhoto
        ? `<img src="${escapeHTML(userPhoto)}" alt="${escapeHTML(userLabel)}" class="wh-avatar-img" />`
        : `<i class="fa-regular fa-user"></i>`;

      const over90Badge = over90
        ? `<span class="wh-expired-tag">90+ Days Old</span>`
        : "";

      return `
        <article class="wh-item-card" data-id="${escapeHTML(req.id)}">
          <div class="wh-item-top">
            <div class="wh-user-box">
              <a href="${escapeHTML(profileHref)}" class="wh-avatar-link" title="View ${escapeHTML(userLabel)}'s Profile">
                ${avatarContent}
              </a>
              <div>
                <a href="${escapeHTML(profileHref)}" class="wh-user-name-link" title="Open User Profile">
                  ${escapeHTML(userLabel)}
                </a>
                <div class="wh-user-sub">${escapeHTML(req.userEmail || req.uid || "")} • ${escapeHTML(timeLabel)}</div>
              </div>
            </div>
            <div class="wh-badges-wrap">
              ${over90Badge}
              <span class="wh-status-pill ${escapeHTML(statusClass)}">${escapeHTML(statusLabel)}</span>
            </div>
          </div>

          <div class="wh-meta-grid">
            <div>
              <span class="wh-meta-label">Amount</span>
              <span class="wh-meta-val gold">${escapeHTML(formatUsd(usd))} (${escapeHTML(formatBdt(bdt))})</span>
            </div>
            <div>
              <span class="wh-meta-label">Method &amp; Receiver</span>
              <span class="wh-meta-val">${escapeHTML(methodLabel)} • ${escapeHTML(receiverLabel)}</span>
            </div>
            <div>
              <span class="wh-meta-label">Stars</span>
              <span class="wh-meta-val">${escapeHTML(starSummary)}</span>
            </div>
          </div>

          ${rejectReasonHtml}

          <div class="wh-card-footer">
            <button
              type="button"
              class="wh-delete-btn delete-history-btn"
              data-id="${escapeHTML(req.id)}"
              ${isDeleting ? "disabled" : ""}
            >
              <i class="fa-solid fa-trash"></i>
              <span>Delete</span>
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

async function loadWithdrawHistoryData() {
  const [walletReqs, posts, users] = await Promise.all([
    safeGetCollectionDocs("walletRequests"),
    safeGetCollectionDocs("prompts"),
    safeGetCollectionDocs("users")
  ]);

  cachedPostsCount = posts.length;
  cachedUsersCount = users.length;
  usersMap = new Map(users.map((u) => [u.id, u]));
  allWalletRequests = walletReqs;

  historyWithdrawRequests = walletReqs
    .filter((r) => {
      if (String(r.type || "").toLowerCase() !== "withdraw") return false;
      const st = String(r.status || "pending").toLowerCase();
      return st !== "pending";
    })
    .sort((a, b) => getRecordTimeMs(b) - getRecordTimeMs(a));

  renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
}

whFilterGroup?.addEventListener("click", (e) => {
  const btn = e.target.closest(".wh-filter-btn");
  if (!btn) return;

  activeFilter = btn.dataset.filter || "all";
  whFilterGroup.querySelectorAll(".wh-filter-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
});

whSearchInput?.addEventListener("input", () => {
  searchQuery = whSearchInput.value || "";
  renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
});

whFromDate?.addEventListener("change", () => {
  fromDateStr = whFromDate.value || "";
  renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
});

whToDate?.addEventListener("change", () => {
  toDateStr = whToDate.value || "";
  renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
});

whClearDatesBtn?.addEventListener("click", () => {
  fromDateStr = "";
  toDateStr = "";
  if (whFromDate) whFromDate.value = "";
  if (whToDate) whToDate.value = "";
  renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
  setStatus("Date filter cleared.");
});

withdrawHistoryList?.addEventListener("click", async (e) => {
  const delBtn = e.target.closest(".delete-history-btn");
  if (!delBtn || isDeleting) return;

  const docId = delBtn.dataset.id || "";
  if (!docId) return;

  const target = historyWithdrawRequests.find((r) => r.id === docId);
  const oldFlag = target && isOlderThan90Days(target) ? " (90+ days old)" : "";
  const ok = window.confirm(`Delete this withdrawal history record${oldFlag} permanently?`);
  if (!ok) return;

  isDeleting = true;
  renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
  setStatus("Deleting record...");

  try {
    if (target) {
      await preserveApprovedWithdrawsInLedger([target]);
    }
    await deleteDoc(doc(db, "walletRequests", docId));
    isDeleting = false;
    await loadWithdrawHistoryData();
    setStatus("Record permanently deleted.", "success");
  } catch (err) {
    console.error("Failed deleting withdraw history record:", err);
    isDeleting = false;
    renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
    setStatus("Failed to delete record. Check admin delete permissions.", "error");
  }
});

whDeleteOver90Btn?.addEventListener("click", async () => {
  if (isDeleting) return;
  const nowMs = Date.now();
  const expiredItems = historyWithdrawRequests.filter((r) => isOlderThan90Days(r, nowMs));
  if (!expiredItems.length) return;

  const ok = window.confirm(
    `Permanently delete ${expiredItems.length} withdrawal history record(s) older than 90 days?`
  );
  if (!ok) return;

  isDeleting = true;
  renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
  setStatus(`Deleting ${expiredItems.length} record(s) older than 90 days...`);

  try {
    await preserveApprovedWithdrawsInLedger(expiredItems);
    await Promise.all(expiredItems.map((item) => deleteDoc(doc(db, "walletRequests", item.id))));
    isDeleting = false;
    await loadWithdrawHistoryData();
    setStatus(`Deleted ${expiredItems.length} record(s) older than 90 days.`, "success");
  } catch (err) {
    console.error("Bulk delete failed:", err);
    isDeleting = false;
    renderWithdrawHistory(cachedPostsCount, cachedUsersCount);
    setStatus("Could not delete all 90+ day old records. Check admin permissions.", "error");
  }
});

refreshWithdrawHistoryBtn?.addEventListener("click", async () => {
  await loadWithdrawHistoryData();
  setStatus("Refreshed withdrawal history.", "success");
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

    await loadWithdrawHistoryData();
  } catch (err) {
    console.error("Admin withdraw history guard error:", err);
    await kickOutUnauthorized(true);
  }
});
