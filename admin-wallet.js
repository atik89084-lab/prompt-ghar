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

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshAdminWalletBtn = document.getElementById("refreshAdminWalletBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const pendingTopupCount = document.getElementById("pendingTopupCount");
const pendingWithdrawCount = document.getElementById("pendingWithdrawCount");
const approvedTopupUsd = document.getElementById("approvedTopupUsd");
const approvedTopupBdt = document.getElementById("approvedTopupBdt");
const approvedWithdrawUsd = document.getElementById("approvedWithdrawUsd");
const approvedWithdrawBdt = document.getElementById("approvedWithdrawBdt");

const activeMethodsBadge = document.getElementById("activeMethodsBadge");
const cardTopupBadge = document.getElementById("cardTopupBadge");
const cardWithdrawBadge = document.getElementById("cardWithdrawBadge");

const historyTopupCountBadge = document.getElementById("historyTopupCountBadge");
const historyWithdrawCountBadge = document.getElementById("historyWithdrawCountBadge");
const historyAllCountBadge = document.getElementById("historyAllCountBadge");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");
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

function extractAmountUsdAndBdt(item = {}) {
  const explicitUsd = Number(item.usdAmount ?? item.amountUsd ?? item.usd);
  const explicitBdt = Number(item.bdtAmount ?? item.amountBdt ?? item.amount);

  if (Number.isFinite(explicitUsd) && explicitUsd > 0) {
    const usd = explicitUsd;
    const bdt = Number.isFinite(explicitBdt) && explicitBdt > 0 ? explicitBdt : usd * USD_TO_BDT;
    return { usd, bdt };
  }

  if (Number.isFinite(explicitBdt) && explicitBdt > 0) {
    const bdt = explicitBdt;
    const usd = bdt / USD_TO_BDT;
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

async function safeGetCollectionDocs(colName) {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } catch (err) {
    console.warn(`Failed reading ${colName}:`, err);
    return [];
  }
}

async function safeGetPaymentMethodsCount() {
  try {
    const snap = await getDoc(doc(db, "settings", "paymentMethods"));
    if (!snap.exists()) return 0;
    const data = snap.data() || {};
    const list = data.methods || data.paymentMethods || data.items || [];
    if (!Array.isArray(list)) return 0;
    return list.filter((m) => m && (m.name || m.provider || m.method) && (m.number || m.account || m.wallet)).length;
  } catch (err) {
    console.warn("Failed reading settings/paymentMethods:", err);
    return 0;
  }
}

async function loadWalletDashboardStats() {
  const [walletReqs, posts, users, activeMethodsCount] = await Promise.all([
    safeGetCollectionDocs("walletRequests"),
    safeGetCollectionDocs("prompts"),
    safeGetCollectionDocs("users"),
    safeGetPaymentMethodsCount()
  ]);

  const topupItems = walletReqs.filter((r) => (r.type || "topup") !== "withdraw");
  const withdrawItems = walletReqs.filter((r) => r.type === "withdraw");

  const pendingTopups = topupItems.filter(
    (r) => String(r.status || "pending").toLowerCase() === "pending"
  );
  const pendingWithdraws = withdrawItems.filter(
    (r) => String(r.status || "pending").toLowerCase() === "pending"
  );

  let approvedTopupTotalUsd = 0;
  let approvedTopupTotalBdt = 0;
  topupItems.forEach((item) => {
    const st = String(item.status || "pending").toLowerCase();
    if (st === "approved" || st === "completed" || st === "paid") {
      const { usd, bdt } = extractAmountUsdAndBdt(item);
      approvedTopupTotalUsd += usd;
      approvedTopupTotalBdt += bdt;
    }
  });

  let approvedWithdrawTotalUsd = 0;
  let approvedWithdrawTotalBdt = 0;
  withdrawItems.forEach((item) => {
    const st = String(item.status || "pending").toLowerCase();
    if (st === "approved" || st === "completed" || st === "paid") {
      const { usd, bdt } = extractAmountUsdAndBdt(item);
      approvedWithdrawTotalUsd += usd;
      approvedWithdrawTotalBdt += bdt;
    }
  });

  if (pendingTopupCount) pendingTopupCount.textContent = String(pendingTopups.length);
  if (pendingWithdrawCount) pendingWithdrawCount.textContent = String(pendingWithdraws.length);

  if (approvedTopupUsd) approvedTopupUsd.textContent = formatUsd(approvedTopupTotalUsd);
  if (approvedTopupBdt) {
    approvedTopupBdt.textContent = `${formatBdt(approvedTopupTotalBdt)} • $1 = ${USD_TO_BDT} BDT`;
  }

  if (approvedWithdrawUsd) approvedWithdrawUsd.textContent = formatUsd(approvedWithdrawTotalUsd);
  if (approvedWithdrawBdt) {
    approvedWithdrawBdt.textContent = `${formatBdt(approvedWithdrawTotalBdt)} • Paid out`;
  }

  if (activeMethodsBadge) activeMethodsBadge.textContent = `${activeMethodsCount} active`;
  if (cardTopupBadge) cardTopupBadge.textContent = `${pendingTopups.length} pending`;
  if (cardWithdrawBadge) cardWithdrawBadge.textContent = `${pendingWithdraws.length} pending`;

  if (historyTopupCountBadge) historyTopupCountBadge.textContent = `${topupItems.length} logs`;
  if (historyWithdrawCountBadge) historyWithdrawCountBadge.textContent = `${withdrawItems.length} logs`;
  if (historyAllCountBadge) historyAllCountBadge.textContent = `${walletReqs.length} logs`;

  if (navPostsBadge) navPostsBadge.textContent = String(posts.length);
  if (navUsersBadge) navUsersBadge.textContent = String(users.length);
  if (navWalletBadge) navWalletBadge.textContent = String(pendingTopups.length + pendingWithdraws.length);

  if (lastSyncedText) {
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    lastSyncedText.textContent = `Last synced at ${now}`;
  }
}

refreshAdminWalletBtn?.addEventListener("click", async () => {
  await loadWalletDashboardStats();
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
    await loadWalletDashboardStats();
  } catch (err) {
    console.error("Admin wallet guard error:", err);
    await kickOutUnauthorized(true);
  }
});
