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
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;
const STAR_REQ_COLLECTION = "starPurchaseRequests";
const LEDGER_COLLECTION = "statsSummary";
const LEDGER_DOC_ID = "platformLedger";
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshStarHistoryBtn = document.getElementById("refreshStarHistoryBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navStarBadge = document.getElementById("navStarBadge");

const shApprovedStars = document.getElementById("shApprovedStars");
const shApprovedRevenueSub = document.getElementById("shApprovedRevenueSub");
const shRefundedTotal = document.getElementById("shRefundedTotal");
const shRefundedSub = document.getElementById("shRefundedSub");
const shApprovedCount = document.getElementById("shApprovedCount");
const shRejectedCountSub = document.getElementById("shRejectedCountSub");
const shExpiredCount = document.getElementById("shExpiredCount");
const shTotalCount = document.getElementById("shTotalCount");

const shFilterGroup = document.getElementById("shFilterGroup");
const shSearchInput = document.getElementById("shSearchInput");
const shFromDate = document.getElementById("shFromDate");
const shToDate = document.getElementById("shToDate");
const shClearDatesBtn = document.getElementById("shClearDatesBtn");
const shDeleteOver90Btn = document.getElementById("shDeleteOver90Btn");
const shDeleteOver90Label = document.getElementById("shDeleteOver90Label");
const shStatusMsg = document.getElementById("shStatusMsg");
const starHistoryList = document.getElementById("starHistoryList");

let historyOrders = [];
let usersMap = new Map();
let activeFilter = "all";
let searchQuery = "";
let fromDateKey = "";
let toDateKey = "";
let busyId = "";
let isBulkDeleting = false;

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatusMsg(msg = "", type = "") {
  if (!shStatusMsg) return;
  shStatusMsg.textContent = msg;
  shStatusMsg.className = "sh-status-msg";
  if (type) shStatusMsg.classList.add(type);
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
  return toMs(item.reviewedAt ?? item.approvedAt ?? item.rejectedAt ?? item.createdAt);
}

function isOver90Days(item = {}) {
  const ms = getRecordMs(item);
  if (!ms) return false;
  return Date.now() - ms >= NINETY_DAYS_MS;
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
  if (s === "rejected" || s === "failed" || s === "declined") return "rejected";
  if (s === "pending") return "pending";
  return s;
}

function extractOrderDetails(item = {}) {
  const rawStars = toSafeNum(
    item.starsToAdd ?? item.starsAdded ?? item.stars ?? item.starCount ?? 0
  );
  const rawUsd = toSafeNum(item.usdAmount ?? item.amountUsd ?? item.usd ?? 0);
  const rawBdt = toSafeNum(
    item.bdtAmount ?? item.deductedWalletBdt ?? item.amountBdt ?? item.amount ?? 0
  );

  const stars =
    rawStars > 0
      ? Math.floor(rawStars)
      : rawUsd > 0
        ? Math.round(rawUsd / STAR_VALUE_USD)
        : rawBdt > 0
          ? Math.round(rawBdt / USD_TO_BDT / STAR_VALUE_USD)
          : 0;

  let usd = 0;
  let bdt = 0;

  if (rawUsd > 0) {
    usd = Number(rawUsd.toFixed(2));
    bdt = rawBdt > 0 ? Number(rawBdt.toFixed(2)) : Number((usd * USD_TO_BDT).toFixed(2));
  } else if (rawBdt > 0) {
    bdt = Number(rawBdt.toFixed(2));
    usd = Number((bdt / USD_TO_BDT).toFixed(2));
  } else if (stars > 0) {
    usd = Number((stars * STAR_VALUE_USD).toFixed(2));
    bdt = Number((usd * USD_TO_BDT).toFixed(2));
  }

  const status = normalizeStatus(item.status);
  const rawRefundUsd = toSafeNum(item.refundedUsd ?? item.refundUsd ?? 0);
  const rawRefundBdt = toSafeNum(item.refundedBdt ?? item.refundBdt ?? 0);
  const heldUsd = toSafeNum(item.heldUsd ?? 0);
  const heldBdt = toSafeNum(item.heldBdt ?? 0);

  const wasRefunded =
    status === "rejected" &&
    (item.refunded === true ||
      rawRefundUsd > 0 ||
      rawRefundBdt > 0 ||
      item.walletDeductedOnSubmit === true ||
      item.held === true ||
      heldUsd > 0 ||
      heldBdt > 0 ||
      usd > 0 ||
      bdt > 0);

  let refundedUsd = 0;
  let refundedBdt = 0;

  if (wasRefunded) {
    if (rawRefundUsd > 0) {
      refundedUsd = Number(rawRefundUsd.toFixed(2));
      refundedBdt =
        rawRefundBdt > 0
          ? Number(rawRefundBdt.toFixed(2))
          : Number((refundedUsd * USD_TO_BDT).toFixed(2));
    } else if (rawRefundBdt > 0) {
      refundedBdt = Number(rawRefundBdt.toFixed(2));
      refundedUsd = Number((refundedBdt / USD_TO_BDT).toFixed(2));
    } else if (heldUsd > 0 || heldBdt > 0) {
      refundedUsd =
        heldUsd > 0 ? Number(heldUsd.toFixed(2)) : Number((heldBdt / USD_TO_BDT).toFixed(2));
      refundedBdt =
        heldBdt > 0 ? Number(heldBdt.toFixed(2)) : Number((refundedUsd * USD_TO_BDT).toFixed(2));
    } else {
      refundedUsd = usd;
      refundedBdt = bdt;
    }
  }

  const rejectReason = String(
    item.rejectReason ?? item.rejectedReason ?? item.reason ?? item.adminNote ?? ""
  ).trim();

  return {
    stars,
    usd,
    bdt,
    wasRefunded,
    refundedUsd,
    refundedBdt,
    rejectReason
  };
}

function resolveUserInfo(item = {}) {
  const uid = String(item.uid || "").trim();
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
    item.userPhotoURL ||
    uDoc.photo ||
    uDoc.photoURL ||
    uDoc.avatar ||
    "";
  const initial = String(name || "U").trim().charAt(0).toUpperCase() || "U";
  return { uid, name, email, photo, initial };
}

function ensureStarRequestsNavButton() {
  const heroActions = document.querySelector(".sh-header-actions");
  if (!heroActions) return;

  heroActions.querySelectorAll("a").forEach((a) => {
    const href = (a.getAttribute("href") || "").toLowerCase();
    const txt = (a.textContent || "").toLowerCase();
    if (href.includes("topup") || txt.includes("top up")) {
      a.remove();
    }
  });

  const existingStarLink = Array.from(heroActions.querySelectorAll("a")).find((a) =>
    (a.getAttribute("href") || "").includes("admin-star.html")
  );

  if (existingStarLink) {
    existingStarLink.setAttribute("href", "admin-star.html");
    existingStarLink.innerHTML = `<i class="fa-solid fa-star"></i><span>Star Requests</span>`;
  } else {
    const link = document.createElement("a");
    link.href = "admin-star.html";
    link.className = "sh-action-link-btn";
    link.innerHTML = `<i class="fa-solid fa-star"></i><span>Star Requests</span>`;
    heroActions.appendChild(link);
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
  if (!isAdmin) return null;
  return data;
}

async function safeGetDocs(colName) {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } catch (err) {
    console.warn(`Failed reading ${colName}:`, err);
    return [];
  }
}

async function preserveApprovedInLedger(recordsToDelete = []) {
  const approvedTargets = recordsToDelete.filter(
    (item) => normalizeStatus(item.status) === "approved"
  );
  if (!approvedTargets.length) return;

  try {
    const ledgerRef = doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID);
    const ledgerSnap = await getDoc(ledgerRef);
    const existing = ledgerSnap.exists() ? ledgerSnap.data() || {} : {};

    let addUsd = 0;
    let addBdt = 0;
    let addStars = 0;
    approvedTargets.forEach((item) => {
      const { stars, usd, bdt } = extractOrderDetails(item);
      addUsd += usd;
      addBdt += bdt;
      addStars += stars;
    });

    const currentLedgerUsd = toSafeNum(existing.starPurchaseUsd ?? 0);
    const currentLedgerBdt = toSafeNum(existing.starPurchaseBdt ?? 0);
    const currentLedgerStars = Math.floor(toSafeNum(existing.starPurchaseStars ?? 0));
    const currentLedgerCount = Math.floor(toSafeNum(existing.starApprovedCount ?? 0));

    const allCurrentApproved = historyOrders.filter(
      (item) => normalizeStatus(item.status) === "approved"
    );
    let visibleUsd = 0;
    let visibleBdt = 0;
    let visibleStars = 0;
    allCurrentApproved.forEach((item) => {
      const { stars, usd, bdt } = extractOrderDetails(item);
      visibleUsd += usd;
      visibleBdt += bdt;
      visibleStars += stars;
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
    const nextStars = Math.max(currentLedgerStars, visibleStars, addStars);
    const nextCount = Math.max(
      currentLedgerCount,
      allCurrentApproved.length,
      approvedTargets.length
    );

    await setDoc(
      ledgerRef,
      {
        starPurchaseUsd: nextUsd,
        starPurchaseBdt: nextBdt,
        starPurchaseStars: nextStars,
        starApprovedCount: nextCount,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Could not update ledger before deleting history:", err);
  }
}

function getFilteredHistory() {
  const q = searchQuery.trim().toLowerCase();

  return historyOrders.filter((item) => {
    const status = normalizeStatus(item.status);
    const expired = isOver90Days(item);
    const tsMs = getRecordMs(item);

    if (activeFilter === "approved" && status !== "approved") return false;
    if (activeFilter === "rejected" && status !== "rejected") return false;
    if (activeFilter === "over90" && !expired) return false;

    if (!isWithinDateRange(tsMs, fromDateKey, toDateKey)) return false;

    if (q) {
      const { uid, name, email } = resolveUserInfo(item);
      const haystack = [
        name,
        email,
        uid,
        item.id,
        item.orderId,
        item.trxId,
        item.method,
        item.rejectReason
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

function updateSummaryStats(filteredItems = []) {
  let approvedStars = 0;
  let approvedUsd = 0;
  let approvedBdt = 0;
  let refundedUsd = 0;
  let refundedBdt = 0;
  let refundedOrdersCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;

  filteredItems.forEach((item) => {
    const st = normalizeStatus(item.status);
    const { stars, usd, bdt, wasRefunded, refundedUsd: rUsd, refundedBdt: rBdt } =
      extractOrderDetails(item);

    if (st === "approved") {
      approvedCount += 1;
      approvedStars += stars;
      approvedUsd += usd;
      approvedBdt += bdt;
    } else if (st === "rejected") {
      rejectedCount += 1;
      if (wasRefunded) {
        refundedOrdersCount += 1;
        refundedUsd += rUsd;
        refundedBdt += rBdt;
      }
    }
  });

  const expiredItems = historyOrders.filter((item) => isOver90Days(item));
  const expiredCount = expiredItems.length;

  if (shApprovedStars) shApprovedStars.textContent = `⭐ ${approvedStars.toLocaleString("en-US")}`;
  if (shApprovedRevenueSub) {
    shApprovedRevenueSub.textContent = `${formatUsd(approvedUsd)} • ${formatBdt(
      approvedBdt
    )} ($1 = ${USD_TO_BDT} BDT)`;
  }
  if (shRefundedTotal) {
    shRefundedTotal.textContent = formatBdt(Number(refundedBdt.toFixed(2)));
  }
  if (shRefundedSub) {
    shRefundedSub.textContent = `${formatUsd(
      Number(refundedUsd.toFixed(2))
    )} • ${refundedOrdersCount} Refunded to Wallet`;
  }
  if (shApprovedCount) shApprovedCount.textContent = String(approvedCount);
  if (shRejectedCountSub) shRejectedCountSub.textContent = `${rejectedCount} Rejected orders`;
  if (shExpiredCount) shExpiredCount.textContent = `${expiredCount} records are 90+ days old`;
  if (shTotalCount) shTotalCount.textContent = String(filteredItems.length);

  if (shDeleteOver90Label) {
    shDeleteOver90Label.textContent = `Delete 90+ Days Old (${expiredCount})`;
  }
  if (shDeleteOver90Btn) {
    shDeleteOver90Btn.disabled = expiredCount === 0 || isBulkDeleting;
  }
}
function renderHistoryList() {
  if (!starHistoryList) return;

  const list = getFilteredHistory();
  updateSummaryStats(list);

  if (!list.length) {
    starHistoryList.innerHTML = `<div class="sh-empty-box">No star history records match your current filter.</div>`;
    return;
  }

  starHistoryList.innerHTML = list
    .map((item) => {
      const status = normalizeStatus(item.status);
      const expired = isOver90Days(item);
      const { uid, name, email, photo, initial } = resolveUserInfo(item);
      const { stars, usd, bdt, wasRefunded, refundedUsd, refundedBdt, rejectReason } =
        extractOrderDetails(item);
      const timeLabel = formatDateTime(getRecordMs(item));
      const profileHref = uid ? `profile.html?uid=${encodeURIComponent(uid)}` : "profile.html";
      const isRowBusy = busyId === item.id || isBulkDeleting;

      const avatarHtml = photo
        ? `<img src="${escapeHTML(photo)}" alt="${escapeHTML(
            name
          )}" class="sh-avatar-img" onerror="this.remove();this.parentElement.textContent='${escapeHTML(
            initial
          )}';" />`
        : escapeHTML(initial);

      const expiredBadgeHtml = expired
        ? `<span class="sh-expired-tag"><i class="fa-solid fa-clock"></i> 90+ Days Old</span>`
        : "";

      const refundedBadgeHtml =
        status === "rejected" && wasRefunded
          ? `<span class="sh-status-pill refunded">Refunded</span>`
          : "";

      const refundBoxHtml =
        status === "rejected"
          ? wasRefunded
            ? `<div class="sh-refund-box"><i class="fa-solid fa-rotate-left"></i><span><strong>Refunded to Wallet:</strong> ${escapeHTML(
                formatBdt(refundedBdt)
              )} (${escapeHTML(formatUsd(refundedUsd))})</span></div>`
            : `<div class="sh-refund-box"><i class="fa-solid fa-circle-info"></i><span><strong>Refund Status:</strong> No held balance refunded.</span></div>`
          : "";

      const reasonHtml =
        status === "rejected"
          ? `<div class="sh-reason-box"><strong>Reject Reason:</strong> ${escapeHTML(
              rejectReason || "No reason provided."
            )}</div>`
          : "";

      return `
        <article class="sh-item-card" data-id="${escapeHTML(item.id)}">
          <div class="sh-item-top">
            <div class="sh-user-box">
              <a href="${escapeHTML(profileHref)}" class="sh-avatar-link" title="View User Profile">
                ${avatarHtml}
              </a>
              <div>
                <a href="${escapeHTML(profileHref)}" class="sh-user-name-link">${escapeHTML(name)}</a>
                <div class="sh-user-sub">UID: ${escapeHTML(uid || "N/A")}${
                  email ? ` • ${escapeHTML(email)}` : ""
                } • ${escapeHTML(timeLabel)}</div>
              </div>
            </div>

            <div class="sh-badges-wrap">
              ${expiredBadgeHtml}
              ${refundedBadgeHtml}
              <span class="sh-status-pill ${escapeHTML(status)}">${escapeHTML(status)}</span>
            </div>
          </div>

          <div class="sh-meta-grid">
            <div>
              <span class="sh-meta-label">Stars</span>
              <span class="sh-meta-val gold">${
                status === "approved"
                  ? `+${stars.toLocaleString("en-US")}`
                  : stars.toLocaleString("en-US")
              } Stars</span>
            </div>
            <div>
              <span class="sh-meta-label">${
                status === "rejected" && wasRefunded ? "Refunded Amount" : "USD / BDT"
              }</span>
              <span class="sh-meta-val ${
                status === "rejected" && wasRefunded ? "refund" : ""
              }">${
                status === "rejected" && wasRefunded
                  ? `${escapeHTML(formatBdt(refundedBdt))} (${escapeHTML(formatUsd(refundedUsd))})`
                  : `${escapeHTML(formatUsd(usd))} (${escapeHTML(formatBdt(bdt))})`
              }</span>
            </div>
            <div>
              <span class="sh-meta-label">Order ID</span>
              <span class="sh-meta-val">${escapeHTML(item.id)}</span>
            </div>
          </div>

          ${refundBoxHtml}
          ${reasonHtml}

          <div class="sh-card-footer">
            <button
              type="button"
              class="sh-delete-btn delete-single-btn"
              data-id="${escapeHTML(item.id)}"
              ${isRowBusy ? "disabled" : ""}
            >
              <i class="fa-regular fa-trash-can"></i>
              <span>${isRowBusy ? "Deleting..." : "Delete Record"}</span>
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

async function loadStarHistoryData() {
  ensureStarRequestsNavButton();

  const [posts, users, allStarDocs] = await Promise.all([
    safeGetDocs("prompts"),
    safeGetDocs("users"),
    safeGetDocs(STAR_REQ_COLLECTION)
  ]);

  usersMap = new Map(users.map((u) => [String(u.id), u]));

  const pendingStarCount = allStarDocs.filter(
    (d) => normalizeStatus(d.status) === "pending"
  ).length;

  if (navPostsBadge) navPostsBadge.textContent = String(posts.length);
  if (navUsersBadge) navUsersBadge.textContent = String(users.length);
  if (navStarBadge) navStarBadge.textContent = String(pendingStarCount);

  historyOrders = allStarDocs
    .filter((d) => normalizeStatus(d.status) !== "pending")
    .sort((a, b) => getRecordMs(b) - getRecordMs(a));

  renderHistoryList();
}

async function handleDeleteSingleRecord(docId) {
  if (!docId || busyId || isBulkDeleting) return;
  const confirmed = window.confirm(
    "Delete this star history record permanently from Firestore?"
  );
  if (!confirmed) return;

  const targetItem = historyOrders.find((item) => item.id === docId);

  busyId = docId;
  renderHistoryList();
  setStatusMsg("Deleting record from Firestore...");

  try {
    if (targetItem) {
      await preserveApprovedInLedger([targetItem]);
    }
    await deleteDoc(doc(db, STAR_REQ_COLLECTION, docId));
    historyOrders = historyOrders.filter((item) => item.id !== docId);
    renderHistoryList();
    setStatusMsg("Deleted record permanently.", "success");
  } catch (err) {
    console.error("Delete record failed:", err);
    setStatusMsg(err?.message || "Failed to delete record.", "error");
  } finally {
    busyId = "";
    renderHistoryList();
  }
}

async function handleDeleteAllOver90Days() {
  if (isBulkDeleting || busyId) return;
  const targets = historyOrders.filter((item) => isOver90Days(item));
  if (!targets.length) return;

  const confirmed = window.confirm(
    `Are you sure you want to permanently delete all ${targets.length} record(s) older than 90 days?`
  );
  if (!confirmed) return;

  isBulkDeleting = true;
  renderHistoryList();
  setStatusMsg(`Deleting ${targets.length} record(s) older than 90 days...`);

  try {
    await preserveApprovedInLedger(targets);

    const chunkSize = 400;
    for (let i = 0; i < targets.length; i += chunkSize) {
      const chunk = targets.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      chunk.forEach((item) => {
        batch.delete(doc(db, STAR_REQ_COLLECTION, item.id));
      });
      await batch.commit();
    }

    const deletedIds = new Set(targets.map((t) => t.id));
    historyOrders = historyOrders.filter((item) => !deletedIds.has(item.id));
    renderHistoryList();
    setStatusMsg(`Deleted ${targets.length} expired (90+ days) record(s).`, "success");
  } catch (err) {
    console.error("Bulk delete 90+ days failed:", err);
    setStatusMsg(err?.message || "Failed deleting 90+ days records.", "error");
  } finally {
    isBulkDeleting = false;
    renderHistoryList();
  }
}

shFilterGroup?.addEventListener("click", (e) => {
  const btn = e.target.closest(".sh-filter-btn");
  if (!btn) return;
  activeFilter = btn.dataset.filter || "all";
  shFilterGroup.querySelectorAll(".sh-filter-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderHistoryList();
});

shSearchInput?.addEventListener("input", () => {
  searchQuery = shSearchInput.value || "";
  renderHistoryList();
});

shFromDate?.addEventListener("change", () => {
  fromDateKey = shFromDate.value || "";
  renderHistoryList();
});

shToDate?.addEventListener("change", () => {
  toDateKey = shToDate.value || "";
  renderHistoryList();
});

shClearDatesBtn?.addEventListener("click", () => {
  if (shFromDate) shFromDate.value = "";
  if (shToDate) shToDate.value = "";
  fromDateKey = "";
  toDateKey = "";
  renderHistoryList();
});

shDeleteOver90Btn?.addEventListener("click", handleDeleteAllOver90Days);

starHistoryList?.addEventListener("click", async (e) => {
  const delBtn = e.target.closest(".delete-single-btn");
  if (!delBtn) return;
  const id = delBtn.dataset.id || "";
  await handleDeleteSingleRecord(id);
});

refreshStarHistoryBtn?.addEventListener("click", async () => {
  await loadStarHistoryData();
  setStatusMsg("Refreshed star order history.", "success");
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

    await loadStarHistoryData();
  } catch (err) {
    console.error("Admin star history guard error:", err);
    await kickOutUnauthorized(true);
  }
});
