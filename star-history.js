import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  doc,
  onSnapshot,
  collection,
  query,
  where,
  orderBy,
  limit
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const historyStarBalance = document.getElementById("historyStarBalance");
const historySummarySub = document.getElementById("historySummarySub");
const historyTotalOrders = document.getElementById("historyTotalOrders");
const historyOrdersBreakdown = document.getElementById("historyOrdersBreakdown");
const historyTotalStarsOrdered = document.getElementById("historyTotalStarsOrdered");
const historyStarsApprovedSub = document.getElementById("historyStarsApprovedSub");
const historyUserLabel = document.getElementById("historyUserLabel");
const historyTotalSpentSub = document.getElementById("historyTotalSpentSub");

const historyHeldBdt = document.getElementById("historyHeldBdt");
const historyHeldUsd = document.getElementById("historyHeldUsd");
const historyDeductedBdt = document.getElementById("historyDeductedBdt");
const historyDeductedUsd = document.getElementById("historyDeductedUsd");
const historyRefundedBdt = document.getElementById("historyRefundedBdt");
const historyRefundedUsd = document.getElementById("historyRefundedUsd");

const historyCountBadge = document.getElementById("historyCountBadge");
const starHistoryList = document.getElementById("starHistoryList");

let currentUser = null;
let currentProfileLabel = "Member";
let currentUserDocData = {};
let unsubUserDoc = null;
let unsubTransactions = null;
let unsubRequests = null;
let unsubAllPromptsForGifts = null;
let unsubStarNotifications = null;
let txItems = [];
let reqItems = [];
let promptGiftItems = [];
let notifGiftItems = [];
let activeStatusFilter = "all";
let activeFromDate = "";
let activeToDate = "";

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function formatDateTime(ts) {
  const ms = toMs(ts);
  if (!ms) return "Just now";
  return new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatLocalDateKey(ts) {
  const ms = toMs(ts);
  if (!ms) return "";
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isWithinDateRange(ts, fromKey = "", toKey = "") {
  if (!fromKey && !toKey) return true;
  const itemKey = formatLocalDateKey(ts);
  if (!itemKey) return false;

  if (fromKey && toKey && fromKey > toKey) {
    return itemKey >= toKey && itemKey <= fromKey;
  }
  if (fromKey && itemKey < fromKey) return false;
  if (toKey && itemKey > toKey) return false;
  return true;
}

function formatBdt(amount) {
  const num = Number(amount) || 0;
  return `${num.toLocaleString("en-US", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  })} BDT`;
}

function formatUsd(amount) {
  const num = Number(amount) || 0;
  return `$${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function isGiftEntry(item = {}) {
  const t = String(
    item._source || item.type || item.kind || item.entryType || item.category || ""
  ).toLowerCase();
  return t.includes("gift") || t === "star" || Boolean(item.giftDirection);
}

function resolveGiftDirection(item = {}, uid = "") {
  const explicit = String(item.giftDirection || item.direction || "").toLowerCase().trim();
  if (explicit === "sent" || explicit === "outgoing" || explicit === "out") return "sent";
  if (explicit === "received" || explicit === "incoming" || explicit === "in") return "received";

  const sender = String(item.senderId || item.fromUid || item.actorId || "").trim();
  const receiver = String(
    item.receiverId || item.toUid || item.recipientId || item.authorId || ""
  ).trim();

  if (uid && sender === uid && receiver && receiver !== uid) return "sent";
  if (uid && receiver === uid && sender && sender !== uid) return "received";
  return "received";
}

function extractItemMetrics(item = {}) {
  const rawStars = toSafeNum(
    item.starsAdded ??
      item.starsToAdd ??
      item.starAmount ??
      item.stars ??
      item.starCount ??
      item.count ??
      0
  );
  const rawUsd = toSafeNum(item.usdAmount ?? item.amountUsd ?? item.usd ?? 0);
  const rawBdt = toSafeNum(
    item.bdtDeducted ?? item.bdtAmount ?? item.amountBdt ?? item.amount ?? 0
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

  const rawRefundUsd = toSafeNum(item.refundedUsd ?? item.refundUsd ?? 0);
  const rawRefundBdt = toSafeNum(item.refundedBdt ?? item.refundBdt ?? 0);
  const heldUsd = toSafeNum(item.heldUsd ?? 0);
  const heldBdt = toSafeNum(item.heldBdt ?? 0);

  let refundedUsd = 0;
  let refundedBdt = 0;
  if (rawRefundUsd > 0 || rawRefundBdt > 0) {
    refundedUsd =
      rawRefundUsd > 0
        ? Number(rawRefundUsd.toFixed(2))
        : Number((rawRefundBdt / USD_TO_BDT).toFixed(2));
    refundedBdt =
      rawRefundBdt > 0
        ? Number(rawRefundBdt.toFixed(2))
        : Number((refundedUsd * USD_TO_BDT).toFixed(2));
  } else if (item.refunded === true) {
    refundedUsd = heldUsd > 0 ? Number(heldUsd.toFixed(2)) : usd;
    refundedBdt = heldBdt > 0 ? Number(heldBdt.toFixed(2)) : bdt;
  }

  const rejectReason = String(
    item.rejectReason ?? item.rejectedReason ?? item.reason ?? item.adminNote ?? ""
  ).trim();

  return {
    stars,
    usd,
    bdt,
    heldUsd: heldUsd > 0 ? Number(heldUsd.toFixed(2)) : usd,
    heldBdt: heldBdt > 0 ? Number(heldBdt.toFixed(2)) : bdt,
    refundedUsd,
    refundedBdt,
    wasRefunded: item.refunded === true || refundedUsd > 0 || refundedBdt > 0,
    rejectReason
  };
}

function normalizeStatus(rawStatus = "") {
  const s = String(rawStatus || "completed").toLowerCase().trim();
  if (s === "approved" || s === "completed" || s === "paid" || s === "sent" || s === "received") {
    return "approved";
  }
  if (s === "rejected" || s === "failed" || s === "declined") return "rejected";
  if (s === "pending") return "pending";
  return s;
}

function deduplicateHistoryItems(requests = [], transactions = [], gifts = []) {
  const map = new Map();

  [...requests, ...transactions, ...gifts].forEach((item) => {
    const key = item.orderId
      ? `order:${item.orderId}`
      : item.giftKey
        ? `gift:${item.giftKey}`
        : `${item._source || "item"}:${item.id}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
      return;
    }
    const existingStatus = normalizeStatus(existing.status);
    const nextStatus = normalizeStatus(item.status);
    if (existingStatus === "pending" && nextStatus !== "pending") {
      map.set(key, { ...existing, ...item });
    } else if (toMs(item.createdAt) > toMs(existing.createdAt)) {
      map.set(key, { ...existing, ...item });
    }
  });

  return Array.from(map.values()).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
}

function updateStatsSummary(filteredItems = []) {
  let totalOrders = filteredItems.length;
  let approvedOrders = 0;
  let rejectedOrders = 0;
  let pendingOrders = 0;
  let approvedStarsTotal = 0;
  let spentBdt = 0;
  let spentUsd = 0;

  let pendingHeldBdt = 0;
  let pendingHeldUsd = 0;
  let refundedBdtTotal = 0;
  let refundedUsdTotal = 0;

  filteredItems.forEach((item) => {
    const st = normalizeStatus(item.status);
    const {
      stars,
      usd,
      bdt,
      heldUsd,
      heldBdt,
      refundedUsd,
      refundedBdt,
      wasRefunded
    } = extractItemMetrics(item);

    if (st === "approved") {
      approvedOrders += 1;
      if (!isGiftEntry(item)) {
        approvedStarsTotal += stars;
        spentBdt += bdt;
        spentUsd += usd;
      }
    } else if (st === "rejected") {
      rejectedOrders += 1;
      if (!isGiftEntry(item) && (wasRefunded || usd > 0 || bdt > 0)) {
        const rBdt = refundedBdt > 0 ? refundedBdt : bdt;
        const rUsd = refundedUsd > 0 ? refundedUsd : usd;
        refundedBdtTotal += rBdt;
        refundedUsdTotal += rUsd;
      }
    } else if (st === "pending") {
      pendingOrders += 1;
      if (
        !isGiftEntry(item) &&
        (item.held === true || item.walletDeductedOnSubmit === true || heldBdt > 0 || heldUsd > 0)
      ) {
        pendingHeldBdt += heldBdt > 0 ? heldBdt : bdt;
        pendingHeldUsd += heldUsd > 0 ? heldUsd : usd;
      }
    }
  });

  const docHeldBdt = toSafeNum(currentUserDocData?.starHeldBdt ?? 0);
  const docHeldUsd = toSafeNum(currentUserDocData?.starHeldUsd ?? 0);
  const finalHeldBdt =
    activeStatusFilter === "all" || activeStatusFilter === "pending"
      ? docHeldBdt > 0
        ? docHeldBdt
        : Number(pendingHeldBdt.toFixed(2))
      : Number(pendingHeldBdt.toFixed(2));
  const finalHeldUsd =
    finalHeldBdt > 0
      ? docHeldUsd > 0 && finalHeldBdt === docHeldBdt
        ? docHeldUsd
        : Number((finalHeldBdt / USD_TO_BDT).toFixed(2))
      : Number(pendingHeldUsd.toFixed(2));

  if (historyTotalOrders) historyTotalOrders.textContent = String(totalOrders);
  if (historyOrdersBreakdown) {
    historyOrdersBreakdown.textContent = `${approvedOrders} Approved • ${rejectedOrders} Rejected • ${pendingOrders} Pending`;
  }

  if (historyTotalStarsOrdered) {
    historyTotalStarsOrdered.textContent = `⭐ ${approvedStarsTotal.toLocaleString("en-US")}`;
  }
  if (historyStarsApprovedSub) {
    historyStarsApprovedSub.textContent =
      activeStatusFilter === "rejected" || activeStatusFilter === "pending"
        ? `0 Approved Stars in ${activeStatusFilter}`
        : `${approvedOrders} approved ${approvedOrders === 1 ? "order" : "orders"} counted`;
  }

  if (historyUserLabel) {
    historyUserLabel.textContent = currentUser ? currentProfileLabel : "Guest";
  }
  if (historyTotalSpentSub) {
    historyTotalSpentSub.textContent = `${formatUsd(spentUsd)} • ${formatBdt(spentBdt)}`;
  }

  // Primary large text = USD ($), small subtext = BDT
  if (historyHeldBdt) historyHeldBdt.textContent = formatUsd(finalHeldUsd);
  if (historyHeldUsd) {
    historyHeldUsd.textContent = `${formatBdt(finalHeldBdt)} • Pending review`;
  }

  if (historyDeductedBdt) {
    historyDeductedBdt.textContent = formatUsd(Number(spentUsd.toFixed(2)));
  }
  if (historyDeductedUsd) {
    historyDeductedUsd.textContent = `${formatBdt(Number(spentBdt.toFixed(2)))} • Approved orders`;
  }

  if (historyRefundedBdt) {
    historyRefundedBdt.textContent = formatUsd(Number(refundedUsdTotal.toFixed(2)));
  }
  if (historyRefundedUsd) {
    historyRefundedUsd.textContent = `${formatBdt(
      Number(refundedBdtTotal.toFixed(2))
    )} • Refunded to Wallet`;
  }
}
function renderCombinedHistory() {
  if (!starHistoryList) return;

  if (!currentUser) {
    updateStatsSummary([]);
    if (historyCountBadge) historyCountBadge.textContent = "0 items";
    starHistoryList.innerHTML = `
      <div class="empty-box" style="padding:24px 12px;">
        <p>Please <a href="login.html" style="color:var(--gold);">log in</a> to view your star history.</p>
      </div>
    `;
    return;
  }

  const allGifts = [...promptGiftItems, ...notifGiftItems];
  const allCombined = deduplicateHistoryItems(reqItems, txItems, allGifts);

  const filtered = allCombined.filter((item) => {
    const st = normalizeStatus(item.status);
    if (activeStatusFilter !== "all" && st !== activeStatusFilter) {
      return false;
    }
    if (!isWithinDateRange(item.createdAt, activeFromDate, activeToDate)) {
      return false;
    }
    return true;
  });

  updateStatsSummary(filtered);

  if (historyCountBadge) {
    historyCountBadge.textContent = `${filtered.length} ${filtered.length === 1 ? "item" : "items"}`;
  }

  if (filtered.length === 0) {
    starHistoryList.innerHTML = `
      <div class="empty-box" style="padding:24px 12px;">
        <p>No star transactions match your current filter. <a href="star.html" style="color:var(--gold);">Buy stars</a> to get started.</p>
      </div>
    `;
    return;
  }

  starHistoryList.innerHTML = filtered
    .map((item) => {
      const normalized = normalizeStatus(item.status);
      const {
        stars,
        usd,
        bdt,
        heldBdt,
        heldUsd,
        refundedBdt,
        refundedUsd,
        wasRefunded,
        rejectReason
      } = extractItemMetrics(item);
      const dateLabel = formatDateTime(item.createdAt);
      const giftMode = isGiftEntry(item);

      if (giftMode) {
        const direction = resolveGiftDirection(item, currentUser?.uid || "");
        const isSent = direction === "sent";
        const partnerName = String(
          isSent
            ? item.receiverName || item.authorName || item.postTitle || ""
            : item.senderName || item.actorName || item.postTitle || ""
        ).trim();

        const titleText = isSent
          ? `Star Gift Sent${partnerName ? ` (${partnerName})` : ""}`
          : `Star Gift Received${partnerName ? ` (${partnerName})` : ""}`;

        const starColor = isSent ? "var(--gold)" : "#4ade80";
        const starPrefix = isSent ? "-" : "+";
        const rightSubText = isSent ? "Gifted to creator" : "Earned from post";

        return `
          <div class="history-row">
            <div class="history-row-left">
              <div class="history-type-icon">
                <i class="fa-solid fa-gift"></i>
              </div>
              <div>
                <div class="history-row-title">
                  <span>${escapeHTML(titleText)}</span>
                  <span class="history-status-pill approved">${escapeHTML(
                    isSent ? "sent" : "received"
                  )}</span>
                </div>
                <div class="history-row-meta">${escapeHTML(dateLabel)}</div>
              </div>
            </div>
            <div class="history-row-right">
              <div class="history-stars-delta" style="color:${starColor};">${starPrefix}⭐ ${stars.toLocaleString(
                "en-US"
              )}</div>
              <div class="history-bdt-cost">${escapeHTML(rightSubText)}</div>
            </div>
          </div>
        `;
      }

      const isApproved = normalized === "approved";
      const isPending = normalized === "pending";
      const isRejected = normalized === "rejected";

      const titleText = isPending
        ? `Star Purchase Request (${formatUsd(usd)})`
        : isRejected
          ? `Star Request Rejected (${formatUsd(usd)})`
          : `Wallet Star Purchase (${formatUsd(usd)})`;

      const starColor = isApproved ? "#4ade80" : isPending ? "var(--gold)" : "#f87171";
      const starPrefix = isApproved ? "+" : "";
      const bdtText = isApproved
        ? `-${formatUsd(usd)} • ${formatBdt(bdt)} (Deducted)`
        : isPending
          ? `${formatUsd(heldUsd > 0 ? heldUsd : usd)} • ${formatBdt(
              heldBdt > 0 ? heldBdt : bdt
            )} (Held)`
          : `${formatUsd(usd)} • ${formatBdt(bdt)}`;
      const pillClass = isPending ? "pending" : isRejected ? "rejected" : "approved";
      const iconClass = isPending
        ? "fa-solid fa-clock"
        : isRejected
          ? "fa-solid fa-xmark"
          : "fa-solid fa-star";

      let flowBadgeHtml = "";
      if (isPending && (item.held === true || item.walletDeductedOnSubmit === true || heldBdt > 0)) {
        const hBdt = heldBdt > 0 ? heldBdt : bdt;
        const hUsd = heldUsd > 0 ? heldUsd : usd;
        flowBadgeHtml = `<div class="history-flow-pill held"><i class="fa-solid fa-lock"></i><span>Held: ${escapeHTML(
          formatUsd(hUsd)
        )} <small>(${escapeHTML(formatBdt(hBdt))})</small> until review</span></div>`;
      } else if (isApproved) {
        flowBadgeHtml = `<div class="history-flow-pill deducted"><i class="fa-solid fa-circle-check"></i><span>Deducted / Settled: ${escapeHTML(
          formatUsd(usd)
        )} <small>(${escapeHTML(formatBdt(bdt))})</small></span></div>`;
      } else if (isRejected && (wasRefunded || bdt > 0 || usd > 0)) {
        const rBdt = refundedBdt > 0 ? refundedBdt : bdt;
        const rUsd = refundedUsd > 0 ? refundedUsd : usd;
        flowBadgeHtml = `<div class="history-flow-pill refunded"><i class="fa-solid fa-rotate-left"></i><span>Refunded to Wallet: ${escapeHTML(
          formatUsd(rUsd)
        )} <small>(${escapeHTML(formatBdt(rBdt))})</small></span></div>`;
      }

      const rejectReasonHtml = isRejected
        ? `<div class="history-reject-box"><strong>Reject Reason:</strong> ${escapeHTML(
            rejectReason || "No reason provided by admin."
          )}</div>`
        : "";

      return `
        <div class="history-row">
          <div class="history-row-left">
            <div class="history-type-icon">
              <i class="${iconClass}"></i>
            </div>
            <div>
              <div class="history-row-title">
                <span>${escapeHTML(titleText)}</span>
                <span class="history-status-pill ${pillClass}">${escapeHTML(normalized)}</span>
              </div>
              <div class="history-row-meta">${escapeHTML(dateLabel)}</div>
              ${flowBadgeHtml}
              ${rejectReasonHtml}
            </div>
          </div>
          <div class="history-row-right">
            <div class="history-stars-delta" style="color:${starColor};">${starPrefix}⭐ ${stars.toLocaleString(
              "en-US"
            )}</div>
            <div class="history-bdt-cost">${escapeHTML(bdtText)}</div>
          </div>
        </div>
      `;
    })
    .join("");
}

window.addEventListener("star-history-filter", (e) => {
  const detail = e?.detail || {};
  activeStatusFilter = String(detail.status || "all").toLowerCase();
  activeFromDate = String(detail.fromDate || "").trim();
  activeToDate = String(detail.toDate || "").trim();
  renderCombinedHistory();
});

function clearListeners() {
  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }
  if (typeof unsubTransactions === "function") {
    unsubTransactions();
    unsubTransactions = null;
  }
  if (typeof unsubRequests === "function") {
    unsubRequests();
    unsubRequests = null;
  }
  if (typeof unsubAllPromptsForGifts === "function") {
    unsubAllPromptsForGifts();
    unsubAllPromptsForGifts = null;
  }
  if (typeof unsubStarNotifications === "function") {
    unsubStarNotifications();
    unsubStarNotifications = null;
  }
  currentUserDocData = {};
  txItems = [];
  reqItems = [];
  promptGiftItems = [];
  notifGiftItems = [];
}

async function handleHistoryLogout() {
  try {
    clearListeners();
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
  clearListeners();

  if (!user) {
    currentProfileLabel = "Guest";
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    applyHeaderAvatar("", "Member");
    if (historyStarBalance) historyStarBalance.textContent = "⭐ 0";
    if (historySummarySub) historySummarySub.textContent = "Sign in to view your star history.";
    renderCombinedHistory();
    return;
  }

  guestActions?.classList.add("hidden");
  userActions?.classList.remove("hidden");
  const fallbackName = user.displayName || user.email?.split("@")[0] || "Member";
  currentProfileLabel = fallbackName;
  if (headerUserName) headerUserName.textContent = fallbackName;
  applyHeaderAvatar(resolveHeaderPhoto(user, {}), fallbackName);

  unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    currentUserDocData = data;
    const resolvedName = data.name?.trim() || data.displayName?.trim() || fallbackName;
    currentProfileLabel = resolvedName;
    if (headerUserName) headerUserName.textContent = resolvedName;
    applyHeaderAvatar(resolveHeaderPhoto(user, data), resolvedName);

    const stars = Number(data.starBalance ?? data.stars ?? 0) || 0;
    if (historyStarBalance) historyStarBalance.textContent = `⭐ ${stars.toLocaleString("en-US")}`;
    if (historySummarySub) historySummarySub.textContent = "Live star balance, gifts & request log";
    renderCombinedHistory();
  });

  const txQuery = query(
    collection(db, "users", user.uid, "starTransactions"),
    orderBy("createdAt", "desc"),
    limit(50)
  );

  unsubTransactions = onSnapshot(
    txQuery,
    (snap) => {
      txItems = snap.docs.map((d) => ({ id: d.id, _source: "tx", ...d.data() }));
      renderCombinedHistory();
    },
    (err) => {
      console.error("Star transactions listener error:", err);
      renderCombinedHistory();
    }
  );

  const reqQuery = query(
    collection(db, "starPurchaseRequests"),
    where("uid", "==", user.uid),
    limit(50)
  );

  unsubRequests = onSnapshot(
    reqQuery,
    (snap) => {
      reqItems = snap.docs.map((d) => ({ id: d.id, _source: "req", ...d.data() }));
      renderCombinedHistory();
    },
    (err) => {
      console.error("Star requests listener error:", err);
      renderCombinedHistory();
    }
  );

  const promptsQuery = query(collection(db, "prompts"), orderBy("createdAt", "desc"), limit(100));

  unsubAllPromptsForGifts = onSnapshot(
    promptsQuery,
    (snap) => {
      const derived = [];

      snap.docs.forEach((postSnap) => {
        const postData = postSnap.data() || {};
        const authorId = String(postData.authorId || "").trim();
        const postTitle = postData.title || "Untitled Prompt";
        const authorName = postData.authorName || "Creator";
        const starUsers =
          postData.starUsers && typeof postData.starUsers === "object" ? postData.starUsers : {};

        if (authorId === user.uid) {
          Object.entries(starUsers).forEach(([senderUid, entry]) => {
            if (!entry || senderUid === user.uid) return;
            const count = Math.floor(Number(entry.count) || 0);
            if (count <= 0) return;

            derived.push({
              id: `recv_${postSnap.id}_${senderUid}`,
              giftKey: `recv_${postSnap.id}_${senderUid}`,
              _source: "gift",
              type: "star_gift",
              giftDirection: "received",
              status: "approved",
              senderId: senderUid,
              senderName: entry.name || "Member",
              receiverId: user.uid,
              postId: postSnap.id,
              postTitle,
              stars: count,
              createdAt: entry.updatedAt || postData.createdAt || Date.now()
            });
          });
        }

        const mySentEntry = starUsers[user.uid];
        if (mySentEntry && authorId && authorId !== user.uid) {
          const sentCount = Math.floor(Number(mySentEntry.count) || 0);
          if (sentCount > 0) {
            derived.push({
              id: `sent_${postSnap.id}_${user.uid}`,
              giftKey: `sent_${postSnap.id}_${user.uid}`,
              _source: "gift",
              type: "star_gift",
              giftDirection: "sent",
              status: "approved",
              senderId: user.uid,
              senderName: mySentEntry.name || currentProfileLabel,
              receiverId: authorId,
              receiverName: authorName,
              postId: postSnap.id,
              postTitle,
              stars: sentCount,
              createdAt: mySentEntry.updatedAt || postData.createdAt || Date.now()
            });
          }
        }
      });

      promptGiftItems = derived;
      renderCombinedHistory();
    },
    (err) => {
      console.error("Prompts star gifts listener error:", err);
      renderCombinedHistory();
    }
  );

  const notifQuery = query(
    collection(db, "users", user.uid, "notifications"),
    where("type", "==", "star"),
    limit(50)
  );

  unsubStarNotifications = onSnapshot(
    notifQuery,
    (snap) => {
      notifGiftItems = snap.docs.map((d) => {
        const data = d.data() || {};
        const amount = Math.floor(Number(data.starAmount ?? data.stars ?? 0) || 0);
        return {
          id: `notif_${d.id}`,
          giftKey: data.postId && data.actorId ? `recv_${data.postId}_${data.actorId}` : `notif_${d.id}`,
          _source: "gift",
          type: "star_gift",
          giftDirection: "received",
          status: "approved",
          senderId: data.actorId || "",
          senderName: data.actorName || "Member",
          receiverId: user.uid,
          postId: data.postId || "",
          postTitle: data.postTitle || "Untitled Prompt",
          stars: amount,
          createdAt: data.createdAt || Date.now()
        };
      });
      renderCombinedHistory();
    },
    (err) => {
      console.error("Star notifications listener error:", err);
      renderCombinedHistory();
    }
  );
});

import "./notif-badge.js";
import "./notif-alert.js";
