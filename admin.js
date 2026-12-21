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
const STARS_PER_USD = 100;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const LEDGER_COLLECTION = "statsSummary";
const LEDGER_DOC_ID = "platformLedger";

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshAdminBtn = document.getElementById("refreshAdminBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");
const heroAdminName = document.getElementById("heroAdminName");

const totalUsersCount = document.getElementById("totalUsersCount");
const dailyActiveUsersCount = document.getElementById("dailyActiveUsersCount");
const totalPostsCount = document.getElementById("totalPostsCount");
const totalMediaPostsCount = document.getElementById("totalMediaPostsCount");

const totalOrdersCount = document.getElementById("totalOrdersCount");
const totalOrderAmountUsd = document.getElementById("totalOrderAmountUsd");
const totalOrderAmountBdt = document.getElementById("totalOrderAmountBdt");

const totalStarPurchasedUsd = document.getElementById("totalStarPurchasedUsd");
const totalStarPurchasedBdt = document.getElementById("totalStarPurchasedBdt");

const totalWithdrawUsd = document.getElementById("totalWithdrawUsd");
const totalWithdrawBdt = document.getElementById("totalWithdrawBdt");

const pendingOrdersCount = document.getElementById("pendingOrdersCount");

const navPostsBadge = document.getElementById("navPostsBadge");
const navReportsBadge = document.getElementById("navReportsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");
const navVerifyBadge = document.getElementById("navVerifyBadge");

const quickReportsBadge = document.getElementById("quickReportsBadge");
const quickStarBadge = document.getElementById("quickStarBadge");
const quickTopupBadge = document.getElementById("quickTopupBadge");
const quickWithdrawBadge = document.getElementById("quickWithdrawBadge");
const quickVerifyBadge = document.getElementById("quickVerifyBadge");

const lastSyncedText = document.getElementById("lastSyncedText");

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

function toSafeNum(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "string") {
    const cleaned = val.replace(/[^0-9.-]+/g, "");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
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

function isUserActiveToday(user = {}, nowMs = Date.now()) {
  const candidate =
    user.lastActive ||
    user.lastActiveAt ||
    user.lastSeen ||
    user.lastSeenAt ||
    user.updatedAt;
  const ms = toTimestampMs(candidate);
  if (!ms) return false;
  return nowMs - ms <= ONE_DAY_MS;
}

function extractOrderUsdAndBdt(item = {}) {
  const explicitUsd = Number(item.usdAmount ?? item.amountUsd ?? item.usd);
  const explicitBdt = Number(item.bdtAmount ?? item.amountBdt ?? item.amount);
  const stars = Number(item.starsToAdd ?? item.starsDeducted ?? item.stars ?? 0);

  if (Number.isFinite(explicitUsd) && explicitUsd > 0) {
    const usd = Number(explicitUsd.toFixed(2));
    const bdt =
      Number.isFinite(explicitBdt) && explicitBdt > 0
        ? Number(explicitBdt.toFixed(2))
        : Number((usd * USD_TO_BDT).toFixed(2));
    return { usd, bdt };
  }

  if (Number.isFinite(explicitBdt) && explicitBdt > 0) {
    const bdt = Number(explicitBdt.toFixed(2));
    const usd = Number((bdt / USD_TO_BDT).toFixed(2));
    return { usd, bdt };
  }

  if (Number.isFinite(stars) && stars > 0) {
    const usd = Number((stars / STARS_PER_USD).toFixed(2));
    const bdt = Number((usd * USD_TO_BDT).toFixed(2));
    return { usd, bdt };
  }

  return { usd: 0, bdt: 0 };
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

function isApprovedStatus(status) {
  const st = String(status || "").toLowerCase();
  return st === "approved" || st === "completed" || st === "paid";
}

async function safeGetDocs(colName) {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs.map((d) => d.data() || {});
  } catch (err) {
    console.warn(`Could not read ${colName}:`, err);
    return [];
  }
}

async function safeGetLedger() {
  try {
    const snap = await getDoc(doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID));
    return snap.exists() ? snap.data() || {} : {};
  } catch (err) {
    if (err?.code !== "permission-denied") {
      console.warn("Could not read platform ledger:", err);
    }
    return {};
  }
}

async function loadDashboardStats() {
  if (refreshAdminBtn) refreshAdminBtn.disabled = true;

  try {
    const [posts, users, walletReqs, starReqs, reports, verifyReqs, ledger] = await Promise.all([
      safeGetDocs("prompts"),
      safeGetDocs("users"),
      safeGetDocs("walletRequests"),
      safeGetDocs("starPurchaseRequests"),
      safeGetDocs("reports"),
      safeGetDocs("verificationRequests"),
      safeGetLedger()
    ]);

    const nowMs = Date.now();
    const activeTodayCount = users.filter((u) => isUserActiveToday(u, nowMs)).length;
    const mediaCount = posts.filter((p) => p.imageUrl || p.videoUrl || p.mediaUrl).length;
    const pendingReportsCount = reports.filter(
      (r) => String(r.status || "pending").toLowerCase() === "pending"
    ).length;
    const pendingVerifyCount = verifyReqs.filter(
      (v) => String(v.status || "pending").toLowerCase() === "pending"
    ).length;

    const topupOrders = walletReqs.filter((r) => (r.type || "topup") !== "withdraw");
    const withdrawOrders = walletReqs.filter((r) => String(r.type || "").toLowerCase() === "withdraw");

    // 1. Top-up Volume (ONLY approved/completed/paid + preserved in ledger)
    let docTopupUsd = 0;
    let docTopupBdt = 0;
    let docApprovedTopupCount = 0;
    let pendingTopupCount = 0;

    topupOrders.forEach((order) => {
      const st = String(order.status || "pending").toLowerCase();
      if (st === "pending") {
        pendingTopupCount += 1;
        return;
      }
      if (!isApprovedStatus(st)) return;

      const { usd, bdt } = extractOrderUsdAndBdt(order);
      docTopupUsd += usd;
      docTopupBdt += bdt;
      docApprovedTopupCount += 1;
    });

    const ledgerTopupUsd = toSafeNum(ledger.topupApprovedUsd ?? 0);
    const ledgerTopupBdt = toSafeNum(ledger.topupApprovedBdt ?? 0);
    const ledgerTopupCount = Math.floor(toSafeNum(ledger.topupApprovedCount ?? 0));

    const finalTopupUsd = Math.max(ledgerTopupUsd, Number(docTopupUsd.toFixed(2)));
    const finalTopupBdt = Math.max(ledgerTopupBdt, Number(docTopupBdt.toFixed(2)));
    const finalApprovedTopupCount = Math.max(ledgerTopupCount, docApprovedTopupCount);

    // 2. Star Purchased Volume (ONLY approved/completed/paid + preserved in ledger)
    let docStarUsd = 0;
    let docStarBdt = 0;
    let pendingStarCount = 0;

    starReqs.forEach((starOrder) => {
      const st = String(starOrder.status || "pending").toLowerCase();
      if (st === "pending") {
        pendingStarCount += 1;
        return;
      }
      if (!isApprovedStatus(st)) return;

      const { usd, bdt } = extractOrderUsdAndBdt(starOrder);
      docStarUsd += usd;
      docStarBdt += bdt;
    });

    const ledgerStarUsd = toSafeNum(ledger.starPurchaseUsd ?? 0);
    const ledgerStarBdt = toSafeNum(ledger.starPurchaseBdt ?? 0);

    const finalStarUsd = Math.max(ledgerStarUsd, Number(docStarUsd.toFixed(2)));
    const finalStarBdt = Math.max(ledgerStarBdt, Number(docStarBdt.toFixed(2)));

    // 3. Total Withdraw Volume (ONLY approved/completed/paid + preserved in ledger)
    let docWithdrawUsd = 0;
    let docWithdrawBdt = 0;
    let pendingWithdrawCount = 0;

    withdrawOrders.forEach((wOrder) => {
      const st = String(wOrder.status || "pending").toLowerCase();
      if (st === "pending") {
        pendingWithdrawCount += 1;
        return;
      }
      if (!isApprovedStatus(st)) return;

      const { usd, bdt } = extractOrderUsdAndBdt(wOrder);
      docWithdrawUsd += usd;
      docWithdrawBdt += bdt;
    });

    const ledgerWithdrawUsd = toSafeNum(ledger.withdrawApprovedUsd ?? 0);
    const ledgerWithdrawBdt = toSafeNum(ledger.withdrawApprovedBdt ?? 0);

    const finalWithdrawUsd = Math.max(ledgerWithdrawUsd, Number(docWithdrawUsd.toFixed(2)));
    const finalWithdrawBdt = Math.max(ledgerWithdrawBdt, Number(docWithdrawBdt.toFixed(2)));

    const totalPendingReview = pendingTopupCount + pendingStarCount + pendingWithdrawCount;

    if (totalUsersCount) totalUsersCount.textContent = String(users.length);
    if (dailyActiveUsersCount) dailyActiveUsersCount.textContent = String(activeTodayCount);
    if (totalPostsCount) totalPostsCount.textContent = String(posts.length);
    if (totalMediaPostsCount) totalMediaPostsCount.textContent = String(mediaCount);

    if (totalOrdersCount) totalOrdersCount.textContent = String(finalApprovedTopupCount);
    if (totalOrderAmountUsd) totalOrderAmountUsd.textContent = formatUsd(finalTopupUsd);
    if (totalOrderAmountBdt) {
      totalOrderAmountBdt.textContent = `${formatBdt(finalTopupBdt)} • $1 = 133 BDT`;
    }

    if (totalStarPurchasedUsd) totalStarPurchasedUsd.textContent = formatUsd(finalStarUsd);
    if (totalStarPurchasedBdt) {
      totalStarPurchasedBdt.textContent = `${formatBdt(finalStarBdt)} • $1 = 100 Stars`;
    }

    if (totalWithdrawUsd) totalWithdrawUsd.textContent = formatUsd(finalWithdrawUsd);
    if (totalWithdrawBdt) {
      totalWithdrawBdt.textContent = `${formatBdt(finalWithdrawBdt)} • Approved Payouts`;
    }

    if (pendingOrdersCount) pendingOrdersCount.textContent = String(totalPendingReview);

    if (navPostsBadge) navPostsBadge.textContent = String(posts.length);
    if (navReportsBadge) navReportsBadge.textContent = String(pendingReportsCount);
    if (navUsersBadge) navUsersBadge.textContent = String(users.length);
    if (navWalletBadge) navWalletBadge.textContent = String(pendingTopupCount + pendingWithdrawCount);
    if (navVerifyBadge) navVerifyBadge.textContent = String(pendingVerifyCount);

    if (quickReportsBadge) quickReportsBadge.textContent = String(pendingReportsCount);
    if (quickStarBadge) quickStarBadge.textContent = String(pendingStarCount);
    if (quickTopupBadge) quickTopupBadge.textContent = String(pendingTopupCount);
    if (quickWithdrawBadge) quickWithdrawBadge.textContent = String(pendingWithdrawCount);
    if (quickVerifyBadge) quickVerifyBadge.textContent = String(pendingVerifyCount);

    if (lastSyncedText) {
      const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      lastSyncedText.textContent = `Last synced at ${now}`;
    }
  } finally {
    if (refreshAdminBtn) refreshAdminBtn.disabled = false;
  }
}

refreshAdminBtn?.addEventListener("click", async () => {
  await loadDashboardStats();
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
    if (heroAdminName) heroAdminName.textContent = label;
    adminProfileChip?.classList.remove("hidden");

    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");
    await loadDashboardStats();
  } catch (err) {
    console.error("Admin check error:", err);
    await kickOutUnauthorized(true);
  }
});
