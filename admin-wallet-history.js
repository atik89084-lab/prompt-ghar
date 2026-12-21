import { auth, db } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  getDocs,
  doc,
  getDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;
const LEDGER_COLLECTION = "statsSummary";
const LEDGER_DOC_ID = "platformLedger";

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshWalletHistoryBtn = document.getElementById("refreshWalletHistoryBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");

const whLedgerTopupUsd = document.getElementById("whLedgerTopupUsd");
const whLedgerTopupBdt = document.getElementById("whLedgerTopupBdt");
const whLedgerStarUsd = document.getElementById("whLedgerStarUsd");
const whLedgerStarBdt = document.getElementById("whLedgerStarBdt");
const whLedgerWithdrawUsd = document.getElementById("whLedgerWithdrawUsd");
const whLedgerWithdrawBdt = document.getElementById("whLedgerWithdrawBdt");
const whGrossIncomeUsd = document.getElementById("whGrossIncomeUsd");
const whGrossIncomeBdt = document.getElementById("whGrossIncomeBdt");

const whMonthlyGrid = document.getElementById("whMonthlyGrid");
const whSelectedMonthHint = document.getElementById("whSelectedMonthHint");

const whTypeFilterGroup = document.getElementById("whTypeFilterGroup");
const whStatusFilterGroup = document.getElementById("whStatusFilterGroup");
const whSearchInput = document.getElementById("whSearchInput");
const whFromDate = document.getElementById("whFromDate");
const whToDate = document.getElementById("whToDate");
const whClearFiltersBtn = document.getElementById("whClearFiltersBtn");
const whFilteredSummaryText = document.getElementById("whFilteredSummaryText");
const whStatusMsg = document.getElementById("whStatusMsg");
const whLogsList = document.getElementById("whLogsList");

let allUnifiedLogs = [];
let usersMap = new Map();
let ledgerDocData = {};

let activeTypeFilter = "all";
let activeStatusFilter = "all";
let activeMonthKey = "";
let searchQuery = "";
let fromDateKey = "";
let toDateKey = "";
let sortOrder = "desc"; // "desc" = নতুন তারিখ আগে, "asc" = পুরোনো তারিখ আগে

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatusMsg(msg = "", type = "") {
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

function toMs(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return Number.isFinite(ts) ? ts : 0;
  if (typeof ts === "string") {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof ts === "object") {
    if (typeof ts.toMillis === "function") return ts.toMillis();
    if (typeof ts.toDate === "function") return ts.toDate().getTime();
    if (typeof ts.seconds === "number") return ts.seconds * 1000;
  }
  return 0;
}

function getRecordMs(item = {}) {
  return toMs(
    item.reviewedAt ?? item.approvedAt ?? item.rejectedAt ?? item.updatedAt ?? item.createdAt
  );
}

function formatDateTime(ts) {
  const ms = toMs(ts);
  if (!ms) return "Just now";
  return new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatLocalDateKey(ts) {
  const ms = toMs(ts);
  if (!ms) return "";
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getMonthKey(ts) {
  const ms = toMs(ts);
  if (!ms) return "";
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function formatMonthLabel(monthKey = "") {
  if (!monthKey || !monthKey.includes("-")) return monthKey || "Unknown";
  const [y, m] = monthKey.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, 1);
  return dt.toLocaleDateString([], { month: "long", year: "numeric" });
}

function hasActiveDateFilter() {
  return Boolean(fromDateKey || toDateKey);
}

function isWithinDateRange(ts, fromKey = "", toKey = "") {
  if (!fromKey && !toKey) return true;
  const key = formatLocalDateKey(ts);
  if (!key) return false;

  if (fromKey && toKey && fromKey > toKey) {
    return key >= toKey && key <= fromKey;
  }
  if (fromKey && key < fromKey) return false;
  if (toKey && key > toKey) return false;
  return true;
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

function normalizeStatus(raw = "") {
  const s = String(raw || "").toLowerCase().trim();
  if (s === "approved" || s === "completed" || s === "paid") return "approved";
  if (s === "rejected" || s === "failed" || s === "declined" || s === "cancelled") {
    return "rejected";
  }
  if (s === "pending") return "pending";
  return s || "pending";
}

function sortByDate(list = []) {
  return [...list].sort((a, b) =>
    sortOrder === "asc" ? a.timeMs - b.timeMs : b.timeMs - a.timeMs
  );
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

async function safeGetCollectionDocs(colName) {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } catch (err) {
    console.warn(`Failed reading ${colName}:`, err);
    return [];
  }
}

async function safeGetLedgerDoc() {
  try {
    const snap = await getDoc(doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID));
    return snap.exists() ? snap.data() || {} : {};
  } catch (err) {
    if (err?.code !== "permission-denied") {
      console.warn("Failed reading platform ledger:", err);
    }
    return {};
  }
}
function normalizeEntry(raw = {}, category = "topup") {
  const status = normalizeStatus(raw.status);
  const explicitUsd = toSafeNum(
    raw.usdAmount ?? raw.amountUsd ?? raw.usd ?? raw.withdrawUsd ?? raw.requestedUsd ?? 0
  );
  const explicitBdt = toSafeNum(
    raw.bdtAmount ?? raw.creditedBdt ?? raw.amountBdt ?? raw.amount ?? raw.payoutBdt ?? 0
  );
  const stars = Math.floor(
    toSafeNum(raw.starsToAdd ?? raw.starsAdded ?? raw.starsDeducted ?? raw.stars ?? 0)
  );

  let usd = 0;
  let bdt = 0;

  if (explicitUsd > 0) {
    usd = Number(explicitUsd.toFixed(2));
    bdt = explicitBdt > 0 ? Number(explicitBdt.toFixed(2)) : Number((usd * USD_TO_BDT).toFixed(2));
  } else if (explicitBdt > 0) {
    bdt = Number(explicitBdt.toFixed(2));
    usd = Number((bdt / USD_TO_BDT).toFixed(2));
  } else if (stars > 0) {
    usd = Number((stars * STAR_VALUE_USD).toFixed(2));
    bdt = Number((usd * USD_TO_BDT).toFixed(2));
  }

  const timeMs = getRecordMs(raw);

  return {
    id: raw.id || "",
    category,
    status,
    uid: String(raw.uid || "").trim(),
    userName: raw.userName || "",
    userEmail: raw.userEmail || "",
    userPhoto: raw.userPhoto || raw.userPhotoURL || raw.photoURL || "",
    usd,
    bdt,
    stars,
    methodLabel:
      raw.methodLabel ||
      raw.method ||
      raw.paymentMethod ||
      (category === "star" ? "Star Order" : "Wallet"),
    accountInfo:
      raw.trxId ||
      raw.receiverAccount ||
      raw.senderAccount ||
      raw.accountNumber ||
      raw.walletNumber ||
      "—",
    rejectReason: String(
      raw.rejectReason ?? raw.rejectedReason ?? raw.rejectionReason ?? raw.adminNote ?? ""
    ).trim(),
    timeMs,
    monthKey: getMonthKey(timeMs)
  };
}

function resolveUserInfo(item = {}) {
  const uid = item.uid || "";
  const uDoc = uid ? usersMap.get(uid) || {} : {};
  const name =
    item.userName ||
    uDoc.name ||
    uDoc.displayName ||
    item.userEmail ||
    uDoc.email ||
    uid ||
    "User";
  const email = item.userEmail || uDoc.email || "";
  const photo =
    item.userPhoto ||
    uDoc.photo ||
    uDoc.photoURL ||
    uDoc.avatarUrl ||
    uDoc.avatar ||
    "";
  const initial = String(name || "U").trim().charAt(0).toUpperCase() || "U";
  return { uid, name, email, photo, initial };
}

function getDateScopedLogs() {
  const q = searchQuery.trim().toLowerCase();

  const scoped = allUnifiedLogs.filter((item) => {
    if (!isWithinDateRange(item.timeMs, fromDateKey, toDateKey)) return false;
    if (activeMonthKey && item.monthKey !== activeMonthKey) return false;

    if (q) {
      const { uid, name, email } = resolveUserInfo(item);
      const haystack = [
        name,
        email,
        uid,
        item.id,
        item.category,
        item.methodLabel,
        item.accountInfo,
        item.rejectReason
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  return sortByDate(scoped);
}

function renderLedgerCards(scopedLogs = []) {
  const approvedTopups = scopedLogs.filter(
    (x) => x.category === "topup" && x.status === "approved"
  );
  const approvedStars = scopedLogs.filter(
    (x) => x.category === "star" && x.status === "approved"
  );
  const approvedWithdraws = scopedLogs.filter(
    (x) => x.category === "withdraw" && x.status === "approved"
  );

  const docTopupUsd = approvedTopups.reduce((s, x) => s + x.usd, 0);
  const docTopupBdt = approvedTopups.reduce((s, x) => s + x.bdt, 0);

  const docStarUsd = approvedStars.reduce((s, x) => s + x.usd, 0);
  const docStarBdt = approvedStars.reduce((s, x) => s + x.bdt, 0);
  const docStarCount = approvedStars.reduce((s, x) => s + x.stars, 0);

  const docWithdrawUsd = approvedWithdraws.reduce((s, x) => s + x.usd, 0);
  const docWithdrawBdt = approvedWithdraws.reduce((s, x) => s + x.bdt, 0);

  const useLifetimeLedger =
    !hasActiveDateFilter() && !activeMonthKey && !searchQuery.trim();

  const finalTopupUsd = useLifetimeLedger
    ? Math.max(toSafeNum(ledgerDocData.topupApprovedUsd ?? 0), Number(docTopupUsd.toFixed(2)))
    : Number(docTopupUsd.toFixed(2));
  const finalTopupBdt = useLifetimeLedger
    ? Math.max(toSafeNum(ledgerDocData.topupApprovedBdt ?? 0), Number(docTopupBdt.toFixed(2)))
    : Number(docTopupBdt.toFixed(2));
  const finalTopupCount = useLifetimeLedger
    ? Math.max(Math.floor(toSafeNum(ledgerDocData.topupApprovedCount ?? 0)), approvedTopups.length)
    : approvedTopups.length;

  const finalStarUsd = useLifetimeLedger
    ? Math.max(toSafeNum(ledgerDocData.starPurchaseUsd ?? 0), Number(docStarUsd.toFixed(2)))
    : Number(docStarUsd.toFixed(2));
  const finalStarBdt = useLifetimeLedger
    ? Math.max(toSafeNum(ledgerDocData.starPurchaseBdt ?? 0), Number(docStarBdt.toFixed(2)))
    : Number(docStarBdt.toFixed(2));
  const finalStarTotal = useLifetimeLedger
    ? Math.max(Math.floor(toSafeNum(ledgerDocData.starPurchaseStars ?? 0)), docStarCount)
    : docStarCount;

  const finalWithdrawUsd = useLifetimeLedger
    ? Math.max(
        toSafeNum(ledgerDocData.withdrawApprovedUsd ?? 0),
        Number(docWithdrawUsd.toFixed(2))
      )
    : Number(docWithdrawUsd.toFixed(2));
  const finalWithdrawBdt = useLifetimeLedger
    ? Math.max(
        toSafeNum(ledgerDocData.withdrawApprovedBdt ?? 0),
        Number(docWithdrawBdt.toFixed(2))
      )
    : Number(docWithdrawBdt.toFixed(2));
  const finalWithdrawCount = useLifetimeLedger
    ? Math.max(
        Math.floor(toSafeNum(ledgerDocData.withdrawApprovedCount ?? 0)),
        approvedWithdraws.length
      )
    : approvedWithdraws.length;

  const grossUsd = Number((finalTopupUsd + finalStarUsd).toFixed(2));
  const grossBdt = Number((finalTopupBdt + finalStarBdt).toFixed(2));
  const netUsd = Number((grossUsd - finalWithdrawUsd).toFixed(2));
  const rangeTag = hasActiveDateFilter() ? "Filtered date range" : "Lifetime approved";

  if (whLedgerTopupUsd) whLedgerTopupUsd.textContent = formatUsd(finalTopupUsd);
  if (whLedgerTopupBdt) {
    whLedgerTopupBdt.textContent = `${formatBdt(finalTopupBdt)} • ${finalTopupCount} (${rangeTag})`;
  }

  if (whLedgerStarUsd) whLedgerStarUsd.textContent = formatUsd(finalStarUsd);
  if (whLedgerStarBdt) {
    whLedgerStarBdt.textContent = `${formatBdt(finalStarBdt)} • ⭐ ${finalStarTotal.toLocaleString("en-US")}`;
  }

  if (whLedgerWithdrawUsd) whLedgerWithdrawUsd.textContent = formatUsd(finalWithdrawUsd);
  if (whLedgerWithdrawBdt) {
    whLedgerWithdrawBdt.textContent = `${formatBdt(finalWithdrawBdt)} • ${finalWithdrawCount} payouts`;
  }

  if (whGrossIncomeUsd) whGrossIncomeUsd.textContent = formatUsd(grossUsd);
  if (whGrossIncomeBdt) {
    whGrossIncomeBdt.textContent = `${formatBdt(grossBdt)} • Net: ${formatUsd(netUsd)}`;
  }
}

function renderMonthlyBreakdown(scopedLogs = []) {
  if (!whMonthlyGrid) return;

  const monthMap = new Map();

  scopedLogs.forEach((item) => {
    if (!item.monthKey || item.status !== "approved") return;

    const current = monthMap.get(item.monthKey) || {
      monthKey: item.monthKey,
      topupUsd: 0,
      starUsd: 0,
      withdrawUsd: 0,
      inflowUsd: 0,
      txCount: 0
    };

    if (item.category === "topup") {
      current.topupUsd = Number((current.topupUsd + item.usd).toFixed(2));
      current.inflowUsd = Number((current.inflowUsd + item.usd).toFixed(2));
    } else if (item.category === "star") {
      current.starUsd = Number((current.starUsd + item.usd).toFixed(2));
      current.inflowUsd = Number((current.inflowUsd + item.usd).toFixed(2));
    } else if (item.category === "withdraw") {
      current.withdrawUsd = Number((current.withdrawUsd + item.usd).toFixed(2));
    }

    current.txCount += 1;
    monthMap.set(item.monthKey, current);
  });

  const sortedMonths = Array.from(monthMap.values()).sort((a, b) =>
    sortOrder === "asc"
      ? a.monthKey.localeCompare(b.monthKey)
      : b.monthKey.localeCompare(a.monthKey)
  );

  if (whSelectedMonthHint) {
    if (activeMonthKey) {
      whSelectedMonthHint.textContent = `Month: ${formatMonthLabel(activeMonthKey)} (click again to clear)`;
    } else if (hasActiveDateFilter()) {
      whSelectedMonthHint.textContent = `Showing months in date range (${fromDateKey || "start"} → ${toDateKey || "now"})`;
    } else {
      whSelectedMonthHint.textContent = "Click a month card to filter logs by that month";
    }
  }

  if (!sortedMonths.length) {
    whMonthlyGrid.innerHTML = `<div class="wh-empty-box">No approved monthly income records for the selected date/filter.</div>`;
    return;
  }

  whMonthlyGrid.innerHTML = sortedMonths
    .map((m) => {
      const isSelected = activeMonthKey === m.monthKey;
      const inflowBdt = Number((m.inflowUsd * USD_TO_BDT).toFixed(2));
      return `
        <button
          type="button"
          class="wh-month-card ${isSelected ? "active" : ""}"
          data-month="${escapeHTML(m.monthKey)}"
        >
          <div class="wh-month-top">
            <span class="wh-month-name">${escapeHTML(formatMonthLabel(m.monthKey))}</span>
            <span class="wh-month-pill">${m.txCount} approved</span>
          </div>
          <div class="wh-month-total">${escapeHTML(formatUsd(m.inflowUsd))} (${escapeHTML(formatBdt(inflowBdt))})</div>
          <div class="wh-month-lines">
            Top-up: ${escapeHTML(formatUsd(m.topupUsd))} • Star: ${escapeHTML(formatUsd(m.starUsd))}<br />
            Withdraw: ${escapeHTML(formatUsd(m.withdrawUsd))}
          </div>
        </button>
      `;
    })
    .join("");
}

function renderFilteredLogs(scopedLogs = []) {
  if (!whLogsList) return;

  const list = sortByDate(
    scopedLogs.filter((item) => {
      if (activeTypeFilter !== "all" && item.category !== activeTypeFilter) return false;
      if (activeStatusFilter !== "all" && item.status !== activeStatusFilter) return false;
      return true;
    })
  );

  if (whFilteredSummaryText) {
    const sortText = sortOrder === "asc" ? "Oldest → Newest" : "Newest → Oldest";
    whFilteredSummaryText.textContent = `Showing ${list.length} of ${scopedLogs.length} records • Sorted: ${sortText}`;
  }

  if (!list.length) {
    whLogsList.innerHTML = `<div class="wh-empty-box">No records match your current date or filter selection.</div>`;
    return;
  }

  whLogsList.innerHTML = list
    .map((item) => {
      const { uid, name, email, photo, initial } = resolveUserInfo(item);
      const profileHref = uid ? `profile.html?uid=${encodeURIComponent(uid)}` : "profile.html";
      const timeLabel = formatDateTime(item.timeMs);

      const categoryText =
        item.category === "star"
          ? "Star Purchase"
          : item.category === "withdraw"
            ? "Withdraw"
            : "Top-up";

      const avatarHtml = photo
        ? `<img src="${escapeHTML(photo)}" alt="${escapeHTML(name)}" class="wh-avatar-img" onerror="this.remove();this.parentElement.textContent='${escapeHTML(initial)}';" />`
        : escapeHTML(initial);

      const reasonHtml =
        item.status === "rejected" && item.rejectReason
          ? `<div class="wh-user-sub" style="color:#f87171;"><strong>Reason:</strong> ${escapeHTML(item.rejectReason)}</div>`
          : "";

      const extraInfo =
        item.category === "star" && item.stars > 0
          ? `${item.stars.toLocaleString("en-US")} Stars • ${item.methodLabel}`
          : `${item.methodLabel} • ${item.accountInfo}`;

      return `
        <article class="wh-item-card" data-id="${escapeHTML(item.id)}">
          <div class="wh-item-top">
            <div class="wh-user-box">
              <a href="${escapeHTML(profileHref)}" class="wh-avatar-link" title="View User Profile">
                ${avatarHtml}
              </a>
              <div>
                <a href="${escapeHTML(profileHref)}" class="wh-user-name-link">${escapeHTML(name)}</a>
                <div class="wh-user-sub">${escapeHTML(email || uid || "N/A")} • ${escapeHTML(timeLabel)}</div>
                ${reasonHtml}
              </div>
            </div>

            <div class="wh-badges-wrap">
              <span class="wh-type-tag">${escapeHTML(categoryText)}</span>
              <span class="wh-status-pill ${escapeHTML(item.status)}">${escapeHTML(item.status)}</span>
            </div>
          </div>

          <div class="wh-meta-grid">
            <div>
              <span class="wh-meta-label">Amount</span>
              <span class="wh-meta-val gold">${escapeHTML(formatUsd(item.usd))} (${escapeHTML(formatBdt(item.bdt))})</span>
            </div>
            <div>
              <span class="wh-meta-label">Details</span>
              <span class="wh-meta-val">${escapeHTML(extraInfo)}</span>
            </div>
            <div>
              <span class="wh-meta-label">Date / Record ID</span>
              <span class="wh-meta-val">${escapeHTML(formatLocalDateKey(item.timeMs) || "—")} • ${escapeHTML(item.id)}</span>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function applyAllViews() {
  const scopedLogs = getDateScopedLogs();
  renderLedgerCards(scopedLogs);
  renderMonthlyBreakdown(scopedLogs);
  renderFilteredLogs(scopedLogs);
}

async function loadMasterWalletData() {
  const [posts, users, walletReqs, starReqs, ledger] = await Promise.all([
    safeGetCollectionDocs("prompts"),
    safeGetCollectionDocs("users"),
    safeGetCollectionDocs("walletRequests"),
    safeGetCollectionDocs("starPurchaseRequests"),
    safeGetLedgerDoc()
  ]);

  usersMap = new Map(users.map((u) => [String(u.id), u]));
  ledgerDocData = ledger;

  const pendingWalletCount = walletReqs.filter(
    (r) => normalizeStatus(r.status) === "pending"
  ).length;

  if (navPostsBadge) navPostsBadge.textContent = String(posts.length);
  if (navUsersBadge) navUsersBadge.textContent = String(users.length);
  if (navWalletBadge) navWalletBadge.textContent = String(pendingWalletCount);

  const normalizedWallet = walletReqs.map((r) =>
    normalizeEntry(
      r,
      String(r.type || "topup").toLowerCase() === "withdraw" ? "withdraw" : "topup"
    )
  );
  const normalizedStars = starReqs.map((s) => normalizeEntry(s, "star"));

  allUnifiedLogs = sortByDate([...normalizedWallet, ...normalizedStars]);
  applyAllViews();
}

whMonthlyGrid?.addEventListener("click", (e) => {
  const card = e.target.closest(".wh-month-card");
  if (!card) return;
  const picked = card.dataset.month || "";
  activeMonthKey = activeMonthKey === picked ? "" : picked;
  applyAllViews();
});

whTypeFilterGroup?.addEventListener("click", (e) => {
  const btn = e.target.closest(".wh-filter-btn");
  if (!btn) return;
  activeTypeFilter = btn.dataset.type || "all";
  whTypeFilterGroup.querySelectorAll(".wh-filter-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderFilteredLogs(getDateScopedLogs());
});

whStatusFilterGroup?.addEventListener("click", (e) => {
  const btn = e.target.closest(".wh-filter-btn");
  if (!btn) return;
  activeStatusFilter = btn.dataset.status || "all";
  whStatusFilterGroup.querySelectorAll(".wh-filter-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderFilteredLogs(getDateScopedLogs());
});

whSearchInput?.addEventListener("input", () => {
  searchQuery = whSearchInput.value || "";
  applyAllViews();
});

whFromDate?.addEventListener("change", () => {
  fromDateKey = whFromDate.value || "";
  applyAllViews();
  setStatusMsg(
    fromDateKey || toDateKey
      ? `Date filter applied (${fromDateKey || "start"} → ${toDateKey || "now"}).`
      : ""
  );
});

whToDate?.addEventListener("change", () => {
  toDateKey = whToDate.value || "";
  applyAllViews();
  setStatusMsg(
    fromDateKey || toDateKey
      ? `Date filter applied (${fromDateKey || "start"} → ${toDateKey || "now"}).`
      : ""
  );
});

whClearFiltersBtn?.addEventListener("click", () => {
  activeTypeFilter = "all";
  activeStatusFilter = "all";
  activeMonthKey = "";
  searchQuery = "";
  fromDateKey = "";
  toDateKey = "";
  sortOrder = "desc";

  if (whSearchInput) whSearchInput.value = "";
  if (whFromDate) whFromDate.value = "";
  if (whToDate) whToDate.value = "";

  whTypeFilterGroup?.querySelectorAll(".wh-filter-btn").forEach((b, idx) => {
    b.classList.toggle("active", idx === 0);
  });
  whStatusFilterGroup?.querySelectorAll(".wh-filter-btn").forEach((b, idx) => {
    b.classList.toggle("active", idx === 0);
  });

  applyAllViews();
  setStatusMsg("All date & filter selections reset.", "success");
});

whFilteredSummaryText?.addEventListener("click", () => {
  sortOrder = sortOrder === "desc" ? "asc" : "desc";
  applyAllViews();
});

refreshWalletHistoryBtn?.addEventListener("click", async () => {
  await loadMasterWalletData();
  setStatusMsg("Refreshed master ledger & monthly breakdown.", "success");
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

    await loadMasterWalletData();
  } catch (err) {
    console.error("Admin master wallet guard error:", err);
    await kickOutUnauthorized(true);
  }
});
