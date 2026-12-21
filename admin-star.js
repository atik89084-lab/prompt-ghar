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
  runTransaction,
  serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;
const STAR_REQ_COLLECTION = "starPurchaseRequests";
const LEDGER_COLLECTION = "statsSummary";
const LEDGER_DOC_ID = "platformLedger";

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshStarBtn = document.getElementById("refreshStarBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");

const starTotalOrdersCount = document.getElementById("starTotalOrdersCount");
const starTotalSoldUsd = document.getElementById("starTotalSoldUsd");
const starTotalSoldBdt = document.getElementById("starTotalSoldBdt");
const starPendingOrdersCount = document.getElementById("starPendingOrdersCount");
const starApprovedOrdersCount = document.getElementById("starApprovedOrdersCount");
const starTotalStarsSold = document.getElementById("starTotalStarsSold");

const starRequestsList = document.getElementById("starRequestsList");
const starVisibleCountBadge = document.getElementById("starVisibleCountBadge");
const starStatusMsg = document.getElementById("starStatusMsg");

const rejectReasonModal = document.getElementById("rejectReasonModal");
const rejectModalSub = document.getElementById("rejectModalSub");
const rejectReasonInput = document.getElementById("rejectReasonInput");
const cancelRejectBtn = document.getElementById("cancelRejectBtn");
const confirmRejectBtn = document.getElementById("confirmRejectBtn");

let allStarOrders = [];
let ledgerData = {};
let userMap = new Map();
let busyOrderId = "";
let pendingRejectOrderId = "";

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStarStatus(msg = "", type = "") {
  if (!starStatusMsg) return;
  starStatusMsg.textContent = msg;
  starStatusMsg.className = "star-status-msg";
  if (type) starStatusMsg.classList.add(type);
}

function toNum(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "string") {
    const cleaned = val.replace(/[^0-9.-]+/g, "");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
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

function toMillis(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "string") {
    const t = Date.parse(val);
    return Number.isFinite(t) ? t : 0;
  }
  if (typeof val === "object") {
    if (typeof val.toMillis === "function") return val.toMillis();
    if (typeof val.seconds === "number") return val.seconds * 1000;
  }
  return 0;
}

function extractStarsToAdd(order = {}) {
  const rawStars = toNum(order.starsToAdd ?? order.stars ?? order.starCount ?? 0);
  if (rawStars > 0) return Math.floor(rawStars);
  const usd = extractOrderMoney(order).usd;
  return usd > 0 ? Math.round(usd / STAR_VALUE_USD) : 0;
}

function extractOrderMoney(order = {}) {
  const stars = toNum(order.starsToAdd ?? order.stars ?? order.starCount ?? 0);
  const rawUsd = toNum(order.usdAmount ?? order.amountUsd ?? order.usd ?? 0);
  const rawBdt = toNum(order.bdtAmount ?? order.amountBdt ?? order.amount ?? 0);

  if (rawUsd > 0) {
    const usd = Number(rawUsd.toFixed(2));
    const bdt = rawBdt > 0 ? Number(rawBdt.toFixed(2)) : Number((usd * USD_TO_BDT).toFixed(2));
    return { usd, bdt };
  }

  if (rawBdt > 0) {
    const bdt = Number(rawBdt.toFixed(2));
    const usd = Number((bdt / USD_TO_BDT).toFixed(2));
    return { usd, bdt };
  }

  if (stars > 0) {
    const usd = Number((stars * STAR_VALUE_USD).toFixed(2));
    const bdt = Number((usd * USD_TO_BDT).toFixed(2));
    return { usd, bdt };
  }

  return { usd: 0, bdt: 0 };
}

function resolveUserWalletBdt(userData = {}) {
  const explicitBdt = toNum(userData.walletBalanceBdt ?? userData.balanceBdt ?? 0);
  const explicitUsd = toNum(
    userData.walletBalance ?? userData.walletUsd ?? userData.balanceUsd ?? userData.balance ?? 0
  );
  const explicitCents = toNum(userData.walletBalanceCents ?? 0);

  if (explicitBdt > 0) {
    if (explicitUsd > 0 && Math.abs(explicitBdt - explicitUsd) < 0.0001 && explicitBdt < 100) {
      return Number((explicitUsd * USD_TO_BDT).toFixed(2));
    }
    return Number(explicitBdt.toFixed(2));
  }

  if (explicitUsd > 0) {
    return Number((explicitUsd * USD_TO_BDT).toFixed(2));
  }

  if (explicitCents > 0) {
    return Number(((explicitCents / 100) * USD_TO_BDT).toFixed(2));
  }

  return 0;
}

function resolveOrderUserInfo(order = {}) {
  const uid = String(order.uid || "").trim();
  const uDoc = uid ? userMap.get(uid) || {} : {};
  const name =
    order.userName ||
    uDoc.name ||
    uDoc.displayName ||
    order.userEmail ||
    uDoc.email ||
    uid ||
    "User";
  const photo =
    order.userPhoto ||
    order.userPhotoURL ||
    uDoc.photo ||
    uDoc.photoURL ||
    uDoc.avatar ||
    "";
  const initial = String(name || "U").trim().charAt(0).toUpperCase() || "U";
  return { uid, name, photo, initial };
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

async function safeGetLedger() {
  try {
    const snap = await getDoc(doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID));
    return snap.exists() ? snap.data() || {} : {};
  } catch (err) {
    console.warn("Failed reading ledger:", err);
    return {};
  }
}

async function loadHeaderAndUsers() {
  const [posts, users, walletReqs] = await Promise.all([
    safeGetDocs("prompts"),
    safeGetDocs("users"),
    safeGetDocs("walletRequests")
  ]);

  userMap = new Map(users.map((u) => [String(u.id), u]));

  const pendingWalletCount = walletReqs.filter(
    (r) => String(r.status || "pending").toLowerCase() === "pending"
  ).length;

  if (navPostsBadge) navPostsBadge.textContent = String(posts.length);
  if (navUsersBadge) navUsersBadge.textContent = String(users.length);
  if (navWalletBadge) navWalletBadge.textContent = String(pendingWalletCount);
}

function renderSummaryStats() {
  let docSoldUsd = 0;
  let docSoldBdt = 0;
  let docStarsSold = 0;
  let pendingCount = 0;
  let docApprovedCount = 0;

  allStarOrders.forEach((order) => {
    const status = String(order.status || "pending").toLowerCase();
    const { usd, bdt } = extractOrderMoney(order);
    const stars = extractStarsToAdd(order);

    if (status === "pending") {
      pendingCount += 1;
    } else if (status === "approved" || status === "completed" || status === "paid") {
      docApprovedCount += 1;
      docSoldUsd += usd;
      docSoldBdt += bdt;
      docStarsSold += stars;
    }
  });

  const ledgerSoldUsd = toNum(ledgerData.starPurchaseUsd ?? 0);
  const ledgerSoldBdt = toNum(ledgerData.starPurchaseBdt ?? 0);
  const ledgerStarsSold = Math.floor(toNum(ledgerData.starPurchaseStars ?? 0));
  const ledgerApprovedCount = Math.floor(toNum(ledgerData.starApprovedCount ?? 0));

  const finalSoldUsd = Math.max(ledgerSoldUsd, Number(docSoldUsd.toFixed(2)));
  const finalSoldBdt = Math.max(ledgerSoldBdt, Number(docSoldBdt.toFixed(2)));
  const finalStarsSold = Math.max(ledgerStarsSold, docStarsSold);
  const finalApprovedCount = Math.max(ledgerApprovedCount, docApprovedCount);
  const totalOrdersDisplay = pendingCount + finalApprovedCount;

  if (starTotalOrdersCount) starTotalOrdersCount.textContent = String(totalOrdersDisplay);
  if (starTotalSoldUsd) starTotalSoldUsd.textContent = formatUsd(finalSoldUsd);
  if (starTotalSoldBdt) starTotalSoldBdt.textContent = `${formatBdt(finalSoldBdt)} • $1 = ${USD_TO_BDT} BDT`;
  if (starPendingOrdersCount) starPendingOrdersCount.textContent = String(pendingCount);
  if (starApprovedOrdersCount) starApprovedOrdersCount.textContent = String(finalApprovedCount);
  if (starTotalStarsSold) {
    starTotalStarsSold.textContent = `${finalStarsSold.toLocaleString("en-US")} Stars delivered`;
  }
}

function renderPendingStarOrdersList() {
  if (!starRequestsList) return;

  const pendingOrders = allStarOrders.filter(
    (o) => String(o.status || "pending").toLowerCase() === "pending"
  );

  if (starVisibleCountBadge) starVisibleCountBadge.textContent = String(pendingOrders.length);

  if (!pendingOrders.length) {
    starRequestsList.innerHTML = `<div class="star-empty-box">No pending star purchase orders right now. Processed orders are in Admin Star History.</div>`;
    return;
  }

  starRequestsList.innerHTML = pendingOrders
    .map((order) => {
      const { uid, name, photo, initial } = resolveOrderUserInfo(order);
      const stars = extractStarsToAdd(order);
      const { usd, bdt } = extractOrderMoney(order);
      const methodText = order.method || order.paymentMethod || order.trxId || order.txHash || "";
      const isBusy = busyOrderId === order.id;

      const profileHref = uid ? `profile.html?uid=${encodeURIComponent(uid)}` : "profile.html";
      const avatarHtml = photo
        ? `<img src="${escapeHTML(photo)}" alt="${escapeHTML(name)}" onerror="this.remove();this.parentElement.textContent='${escapeHTML(initial)}';" />`
        : escapeHTML(initial);

      return `
        <div class="star-req-item" data-id="${escapeHTML(order.id)}">
          <div class="star-user-row">
            <div class="star-avatar-wrap">${avatarHtml}</div>
            <div>
              <a href="${escapeHTML(profileHref)}" class="star-user-link" title="View User Profile">
                <span>${escapeHTML(name)}</span>
                <i class="fa-solid fa-arrow-up-right-from-square" style="font-size:0.72rem;opacity:0.75;"></i>
              </a>
              <div class="star-req-meta">
                UID: ${escapeHTML(uid || "N/A")}${methodText ? ` • ${escapeHTML(methodText)}` : ""}
              </div>
              <div class="star-req-amount">
                +${stars.toLocaleString("en-US")} Stars • ${formatUsd(usd)} (${formatBdt(bdt)})
              </div>
            </div>
          </div>

          <div class="star-req-right">
            <span class="star-status-pill">pending</span>
            <button type="button" class="star-btn approve approve-star-btn" data-id="${escapeHTML(order.id)}" ${isBusy ? "disabled" : ""}>
              <i class="fa-solid fa-check"></i> Approve
            </button>
            <button type="button" class="star-btn reject reject-star-btn" data-id="${escapeHTML(order.id)}" ${isBusy ? "disabled" : ""}>
              <i class="fa-solid fa-xmark"></i> Reject
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

async function loadStarOrders() {
  const [docs, latestLedger] = await Promise.all([
    safeGetDocs(STAR_REQ_COLLECTION),
    safeGetLedger()
  ]);
  ledgerData = latestLedger;
  allStarOrders = docs.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  renderSummaryStats();
  renderPendingStarOrdersList();
}
async function handleApproveOrder(orderId) {
  if (!orderId || busyOrderId) return;
  busyOrderId = orderId;
  renderPendingStarOrdersList();
  setStarStatus("Approving order, settling held balance, adding purchased stars, and sending notification...");

  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, STAR_REQ_COLLECTION, orderId);
      const ledgerRef = doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID);

      const [reqSnap, ledgerSnap] = await Promise.all([
        tx.get(reqRef),
        tx.get(ledgerRef)
      ]);

      if (!reqSnap.exists()) {
        throw new Error("Star purchase order not found.");
      }

      const reqData = reqSnap.data() || {};
      const currentStatus = String(reqData.status || "pending").toLowerCase();
      if (currentStatus !== "pending") {
        throw new Error(`Order is already "${currentStatus}".`);
      }

      const uid = String(reqData.uid || "").trim();
      if (!uid) {
        throw new Error("Order is missing user UID.");
      }

      const starsToAdd = extractStarsToAdd(reqData);
      if (starsToAdd <= 0) {
        throw new Error("Invalid star quantity in order.");
      }

      const { usd: orderUsd, bdt: orderBdt } = extractOrderMoney(reqData);
      const requiredBdt = Number(orderBdt.toFixed(2));
      const requiredUsd = Number(orderUsd.toFixed(2));
      const heldUsdFromOrder = Math.max(0, toNum(reqData.heldUsd ?? 0));
      const heldBdtFromOrder = Math.max(0, toNum(reqData.heldBdt ?? 0));
      const alreadyDeductedOnSubmit = Boolean(
        reqData.walletDeductedOnSubmit === true ||
          reqData.held === true ||
          heldUsdFromOrder > 0 ||
          heldBdtFromOrder > 0
      );

      const userRef = doc(db, "users", uid);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error("Target user profile not found.");
      }

      const userData = userSnap.data() || {};
      const currentWalletBdt = resolveUserWalletBdt(userData);
      const settleUsd = heldUsdFromOrder > 0 ? heldUsdFromOrder : requiredUsd;
      const settleBdt =
        heldBdtFromOrder > 0
          ? heldBdtFromOrder
          : Number((settleUsd * USD_TO_BDT).toFixed(2));

      let nextWalletBdt = currentWalletBdt;
      if (!alreadyDeductedOnSubmit) {
        if (requiredBdt > 0 && currentWalletBdt < requiredBdt) {
          throw new Error(
            `Insufficient user wallet balance (${formatBdt(currentWalletBdt)} available, ${formatBdt(requiredBdt)} needed).`
          );
        }
        nextWalletBdt = Math.max(0, Number((currentWalletBdt - requiredBdt).toFixed(2)));
      }

      const nextWalletUsd = Number((nextWalletBdt / USD_TO_BDT).toFixed(2));
      const nextWalletCents = Math.round(nextWalletUsd * 100);

      const currentHeldUsd = Math.max(0, toNum(userData.starHeldUsd ?? 0));
      const currentHeldBdt = Math.max(0, toNum(userData.starHeldBdt ?? 0));
      const nextHeldUsd = Math.max(0, Number((currentHeldUsd - settleUsd).toFixed(2)));
      const nextHeldBdt = Math.max(0, Number((currentHeldBdt - settleBdt).toFixed(2)));
      const currentSpentUsd = Math.max(0, toNum(userData.starSpentUsd ?? 0));

      const prevPurchased = Math.max(0, Math.floor(toNum(userData.purchasedStars ?? 0)));
      const prevStarBalance = Math.max(0, Math.floor(toNum(userData.starBalance ?? 0)));
      const prevStars = Math.max(0, Math.floor(toNum(userData.stars ?? 0)));

      const nextPurchased = prevPurchased + starsToAdd;
      const nextStarBalance = Math.max(prevStarBalance + starsToAdd, nextPurchased);
      const nextStars = Math.max(prevStars + starsToAdd, nextPurchased);

      const userUpdatePayload = {
        purchasedStars: nextPurchased,
        starBalance: nextStarBalance,
        stars: nextStars,
        starHeldUsd: nextHeldUsd,
        starHeldBdt: nextHeldBdt,
        starSpentUsd: Number((currentSpentUsd + settleUsd).toFixed(2)),
        updatedAt: serverTimestamp()
      };

      if (!alreadyDeductedOnSubmit) {
        userUpdatePayload.walletBalance = nextWalletUsd;
        userUpdatePayload.walletBalanceBdt = nextWalletBdt;
        userUpdatePayload.walletBalanceCents = nextWalletCents;
        if (typeof userData.balance === "number") userUpdatePayload.balance = nextWalletUsd;
        if (typeof userData.usdBalance === "number") userUpdatePayload.usdBalance = nextWalletUsd;
        if (typeof userData.walletUsd === "number") userUpdatePayload.walletUsd = nextWalletUsd;
      }

      tx.set(userRef, userUpdatePayload, { merge: true });

      tx.set(
        reqRef,
        {
          status: "approved",
          starsToAdd,
          usdAmount: requiredUsd,
          bdtAmount: requiredBdt,
          deductedWalletBdt: requiredBdt,
          held: false,
          settled: true,
          refunded: false,
          rejectReason: "",
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      const existingLedger = ledgerSnap.exists() ? ledgerSnap.data() || {} : {};
      const baseLedgerUsd = toNum(existingLedger.starPurchaseUsd ?? 0);
      const baseLedgerBdt = toNum(existingLedger.starPurchaseBdt ?? 0);
      const baseLedgerStars = Math.floor(toNum(existingLedger.starPurchaseStars ?? 0));
      const baseLedgerCount = Math.floor(toNum(existingLedger.starApprovedCount ?? 0));

      const seedUsd = baseLedgerUsd === 0 && baseLedgerCount === 0 ? Math.max(0, allStarOrders.reduce((acc, item) => {
        if (item.id === orderId) return acc;
        const st = String(item.status || "").toLowerCase();
        if (st === "approved" || st === "completed" || st === "paid") {
          return acc + extractOrderMoney(item).usd;
        }
        return acc;
      }, 0)) : 0;

      const seedBdt = baseLedgerBdt === 0 && baseLedgerCount === 0 ? Math.max(0, allStarOrders.reduce((acc, item) => {
        if (item.id === orderId) return acc;
        const st = String(item.status || "").toLowerCase();
        if (st === "approved" || st === "completed" || st === "paid") {
          return acc + extractOrderMoney(item).bdt;
        }
        return acc;
      }, 0)) : 0;

      const seedStars = baseLedgerStars === 0 && baseLedgerCount === 0 ? Math.max(0, allStarOrders.reduce((acc, item) => {
        if (item.id === orderId) return acc;
        const st = String(item.status || "").toLowerCase();
        if (st === "approved" || st === "completed" || st === "paid") {
          return acc + extractStarsToAdd(item);
        }
        return acc;
      }, 0)) : 0;

      const seedCount = baseLedgerCount === 0 ? allStarOrders.filter((item) => {
        if (item.id === orderId) return false;
        const st = String(item.status || "").toLowerCase();
        return st === "approved" || st === "completed" || st === "paid";
      }).length : 0;

      tx.set(
        ledgerRef,
        {
          starPurchaseUsd: Number((baseLedgerUsd + seedUsd + requiredUsd).toFixed(2)),
          starPurchaseBdt: Number((baseLedgerBdt + seedBdt + requiredBdt).toFixed(2)),
          starPurchaseStars: baseLedgerStars + seedStars + starsToAdd,
          starApprovedCount: baseLedgerCount + seedCount + 1,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      const notifRef = doc(collection(db, "users", uid, "notifications"));
      tx.set(notifRef, {
        uid,
        type: "star_order_approved",
        title: "Star Order Approved",
        message: `+${starsToAdd.toLocaleString("en-US")} Stars added to your balance (${formatBdt(requiredBdt)} deducted/settled; no refund).`,
        starsAdded: starsToAdd,
        bdtDeducted: requiredBdt,
        usdAmount: requiredUsd,
        orderId,
        link: "star-history.html",
        read: false,
        createdAt: serverTimestamp()
      });
    });

    await Promise.all([loadHeaderAndUsers(), loadStarOrders()]);
    setStarStatus("Approved! Amount deducted/settled (no refund), stars added, notification sent, and order moved to History.", "success");
  } catch (err) {
    console.error("Approve star order error:", err);
    setStarStatus(err?.message || "Could not approve order.", "error");
  } finally {
    busyOrderId = "";
    renderPendingStarOrdersList();
  }
}

function openRejectModal(orderId) {
  const order = allStarOrders.find((o) => o.id === orderId);
  if (!order) return;
  pendingRejectOrderId = orderId;
  const { name } = resolveOrderUserInfo(order);
  if (rejectModalSub) {
    rejectModalSub.textContent = `Write the reason for rejecting ${name}'s star order:`;
  }
  if (rejectReasonInput) {
    rejectReasonInput.value = "";
  }
  rejectReasonModal?.classList.remove("hidden");
  rejectReasonInput?.focus();
}

function closeRejectModal() {
  pendingRejectOrderId = "";
  if (rejectReasonInput) rejectReasonInput.value = "";
  rejectReasonModal?.classList.add("hidden");
}

async function handleConfirmReject() {
  const orderId = pendingRejectOrderId;
  const reason = rejectReasonInput?.value?.trim() || "";

  if (!orderId || busyOrderId) return;
  if (!reason) {
    setStarStatus("Please write a rejection reason before confirming.", "error");
    rejectReasonInput?.focus();
    return;
  }

  closeRejectModal();
  busyOrderId = orderId;
  renderPendingStarOrdersList();
  setStarStatus("Rejecting star order, refunding held wallet balance, and sending notification...");

  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, STAR_REQ_COLLECTION, orderId);
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) {
        throw new Error("Star purchase order not found.");
      }

      const reqData = reqSnap.data() || {};
      const currentStatus = String(reqData.status || "pending").toLowerCase();
      if (currentStatus !== "pending") {
        throw new Error(`Order is already "${currentStatus}".`);
      }

      const uid = String(reqData.uid || "").trim();
      const stars = extractStarsToAdd(reqData);
      const { usd: orderUsd, bdt: orderBdt } = extractOrderMoney(reqData);
      const heldUsdFromOrder = Math.max(0, toNum(reqData.heldUsd ?? 0));
      const heldBdtFromOrder = Math.max(0, toNum(reqData.heldBdt ?? 0));
      const refundUsd = Number((heldUsdFromOrder > 0 ? heldUsdFromOrder : orderUsd).toFixed(2));
      const refundBdt = Number(
        (heldBdtFromOrder > 0 ? heldBdtFromOrder : orderBdt > 0 ? orderBdt : refundUsd * USD_TO_BDT).toFixed(2)
      );
      const shouldRefund =
        reqData.refunded !== true &&
        (refundUsd > 0 || refundBdt > 0) &&
        (reqData.walletDeductedOnSubmit === true ||
          reqData.held === true ||
          heldUsdFromOrder > 0 ||
          heldBdtFromOrder > 0);

      if (uid && shouldRefund) {
        const userRef = doc(db, "users", uid);
        const userSnap = await tx.get(userRef);
        if (userSnap.exists()) {
          const userData = userSnap.data() || {};
          const currentWalletBdt = resolveUserWalletBdt(userData);
          const nextWalletBdt = Number((currentWalletBdt + refundBdt).toFixed(2));
          const nextWalletUsd = Number((nextWalletBdt / USD_TO_BDT).toFixed(2));
          const nextWalletCents = Math.round(nextWalletUsd * 100);

          const currentHeldUsd = Math.max(0, toNum(userData.starHeldUsd ?? 0));
          const currentHeldBdt = Math.max(0, toNum(userData.starHeldBdt ?? 0));
          const nextHeldUsd = Math.max(0, Number((currentHeldUsd - refundUsd).toFixed(2)));
          const nextHeldBdt = Math.max(0, Number((currentHeldBdt - refundBdt).toFixed(2)));

          const refundPayload = {
            walletBalance: nextWalletUsd,
            walletBalanceBdt: nextWalletBdt,
            walletBalanceCents: nextWalletCents,
            starHeldUsd: nextHeldUsd,
            starHeldBdt: nextHeldBdt,
            updatedAt: serverTimestamp()
          };

          if (typeof userData.balance === "number") {
            refundPayload.balance = nextWalletUsd;
          }
          if (typeof userData.usdBalance === "number") {
            refundPayload.usdBalance = nextWalletUsd;
          }
          if (typeof userData.walletUsd === "number") {
            refundPayload.walletUsd = nextWalletUsd;
          }

          tx.set(userRef, refundPayload, { merge: true });
        }
      }

      tx.set(
        reqRef,
        {
          status: "rejected",
          held: false,
          settled: false,
          refunded: shouldRefund,
          refundedUsd: shouldRefund ? refundUsd : 0,
          refundedBdt: shouldRefund ? refundBdt : 0,
          rejectReason: reason,
          rejectedReason: reason,
          rejectedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      if (uid) {
        const refundText = shouldRefund
          ? ` ${formatBdt(refundBdt)} (${formatUsd(refundUsd)}) has been refunded to your Wallet.`
          : "";
        const notifRef = doc(collection(db, "users", uid, "notifications"));
        tx.set(notifRef, {
          uid,
          type: "star_order_rejected",
          title: "Star Order Rejected",
          message: `Your request for +${stars.toLocaleString("en-US")} Stars was rejected. Reason: ${reason}${refundText}`,
          rejectReason: reason,
          starsRequested: stars,
          refunded: shouldRefund,
          refundedUsd: shouldRefund ? refundUsd : 0,
          refundedBdt: shouldRefund ? refundBdt : 0,
          orderId,
          link: "star-history.html",
          read: false,
          createdAt: serverTimestamp()
        });
      }
    });

    await Promise.all([loadHeaderAndUsers(), loadStarOrders()]);
    setStarStatus("Rejected! Held balance refunded to wallet, notification sent with reason, and order moved to Admin Star History.", "success");
  } catch (err) {
    console.error("Reject star order error:", err);
    setStarStatus(err?.message || "Could not reject order.", "error");
  } finally {
    busyOrderId = "";
    renderPendingStarOrdersList();
  }
}

cancelRejectBtn?.addEventListener("click", closeRejectModal);
confirmRejectBtn?.addEventListener("click", handleConfirmReject);

rejectReasonModal?.addEventListener("click", (e) => {
  if (e.target === rejectReasonModal) {
    closeRejectModal();
  }
});

starRequestsList?.addEventListener("click", async (e) => {
  const approveBtn = e.target.closest(".approve-star-btn");
  if (approveBtn) {
    await handleApproveOrder(approveBtn.dataset.id || "");
    return;
  }

  const rejectBtn = e.target.closest(".reject-star-btn");
  if (rejectBtn) {
    openRejectModal(rejectBtn.dataset.id || "");
  }
});

refreshStarBtn?.addEventListener("click", async () => {
  await Promise.all([loadHeaderAndUsers(), loadStarOrders()]);
  setStarStatus("Refreshed star purchase orders.", "success");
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

    await Promise.all([loadHeaderAndUsers(), loadStarOrders()]);
  } catch (err) {
    console.error("Admin star auth error:", err);
    await kickOutUnauthorized(true);
  }
});
