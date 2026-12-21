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
  addDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;
const LEDGER_COLLECTION = "statsSummary";
const LEDGER_DOC_ID = "platformLedger";

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshWithdrawRequestsBtn = document.getElementById("refreshWithdrawRequestsBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");

const wrTotalAmountUsd = document.getElementById("wrTotalAmountUsd");
const wrTotalAmountBdt = document.getElementById("wrTotalAmountBdt");
const wrPendingCount = document.getElementById("wrPendingCount");
const wrApprovedUsd = document.getElementById("wrApprovedUsd");
const wrApprovedBdt = document.getElementById("wrApprovedBdt");
const wrHistoryCount = document.getElementById("wrHistoryCount");

const wrSearchInput = document.getElementById("wrSearchInput");
const wrStatusMsg = document.getElementById("wrStatusMsg");
const withdrawRequestsList = document.getElementById("withdrawRequestsList");

let currentAdminUid = "";
let currentAdminName = "Admin";
let allWalletRequests = [];
let pendingWithdrawRequests = [];
let ledgerData = {};
let usersMap = new Map();
let searchQuery = "";
let processingId = "";

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatus(msg, type = "") {
  if (!wrStatusMsg) return;
  wrStatusMsg.textContent = msg;
  wrStatusMsg.className = "wr-status-msg";
  if (type) wrStatusMsg.classList.add(type);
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
  const explicitUsd = toSafeNum(
    item.usdAmount ?? item.amountUsd ?? item.usd ?? item.withdrawUsd ?? item.requestedUsd
  );
  const explicitBdt = toSafeNum(
    item.bdtAmount ?? item.amountBdt ?? item.amount ?? item.payoutBdt ?? item.receiveBdt
  );

  if (explicitUsd > 0) {
    const usd = Number(explicitUsd.toFixed(2));
    const bdt = explicitBdt > 0 ? Number(explicitBdt.toFixed(2)) : Number((usd * USD_TO_BDT).toFixed(2));
    return { usd, bdt };
  }

  if (explicitBdt > 0) {
    const bdt = Number(explicitBdt.toFixed(2));
    const usd = Number((bdt / USD_TO_BDT).toFixed(2));
    return { usd, bdt };
  }

  return { usd: 0, bdt: 0 };
}

function extractRefundStars(reqData = {}, usdAmount = 0) {
  const explicitStars = Math.floor(
    toSafeNum(reqData.starsDeducted ?? reqData.earnedStars ?? reqData.starsUsed ?? reqData.stars ?? 0)
  );
  if (explicitStars > 0) return explicitStars;

  if (usdAmount > 0) {
    return Math.max(0, Math.round(Number((usdAmount / STAR_VALUE_USD).toFixed(6))));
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

function toCreatedAtMs(val) {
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

function formatDateTime(val) {
  const ms = toCreatedAtMs(val);
  if (!ms) return "Just now";
  return new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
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
    console.warn("Failed reading platform ledger:", err);
    return {};
  }
}

async function pushWithdrawNotification(targetUid, payload = {}) {
  if (!targetUid) return;
  try {
    await addDoc(collection(db, "users", targetUid, "notifications"), {
      actorId: currentAdminUid || "admin",
      actorName: currentAdminName || "Admin",
      read: false,
      targetUrl: "withdraw-history.html",
      createdAt: serverTimestamp(),
      ...payload
    });
  } catch (err) {
    console.warn("Failed pushing withdraw notification:", err);
  }
}

function updateSummaryAndBadges(postsCount, usersCount) {
  const allWithdraws = allWalletRequests.filter((r) => r.type === "withdraw");
  const historyWithdraws = allWithdraws.filter(
    (r) => String(r.status || "pending").toLowerCase() !== "pending"
  );

  let pendingReqUsd = 0;
  let pendingReqBdt = 0;
  pendingWithdrawRequests.forEach((item) => {
    const { usd, bdt } = extractAmounts(item);
    pendingReqUsd += usd;
    pendingReqBdt += bdt;
  });

  let docApprovedUsd = 0;
  let docApprovedBdt = 0;
  let docApprovedCount = 0;
  historyWithdraws.forEach((item) => {
    const st = String(item.status || "").toLowerCase();
    if (st === "approved" || st === "completed" || st === "paid") {
      const { usd, bdt } = extractAmounts(item);
      docApprovedUsd += usd;
      docApprovedBdt += bdt;
      docApprovedCount += 1;
    }
  });

  const ledgerUsd = toSafeNum(ledgerData.withdrawApprovedUsd ?? 0);
  const ledgerBdt = toSafeNum(ledgerData.withdrawApprovedBdt ?? 0);
  const ledgerCount = Math.floor(toSafeNum(ledgerData.withdrawApprovedCount ?? 0));

  const finalApprovedUsd = Math.max(ledgerUsd, Number(docApprovedUsd.toFixed(2)));
  const finalApprovedBdt = Math.max(ledgerBdt, Number(docApprovedBdt.toFixed(2)));
  const finalApprovedCount = Math.max(ledgerCount, docApprovedCount);

  const pendingTopups = allWalletRequests.filter(
    (r) => (r.type || "topup") !== "withdraw" && String(r.status || "pending").toLowerCase() === "pending"
  ).length;

  if (wrTotalAmountUsd) wrTotalAmountUsd.textContent = formatUsd(pendingReqUsd);
  if (wrTotalAmountBdt) {
    wrTotalAmountBdt.textContent = `${formatBdt(pendingReqBdt)} • $1 = ${USD_TO_BDT} BDT`;
  }

  if (wrPendingCount) wrPendingCount.textContent = String(pendingWithdrawRequests.length);
  if (wrApprovedUsd) wrApprovedUsd.textContent = formatUsd(finalApprovedUsd);
  if (wrApprovedBdt) {
    wrApprovedBdt.textContent = `${formatBdt(finalApprovedBdt)} • Lifetime approved`;
  }
  if (wrHistoryCount) {
    wrHistoryCount.textContent = String(Math.max(historyWithdraws.length, finalApprovedCount));
  }

  if (navPostsBadge) navPostsBadge.textContent = String(postsCount);
  if (navUsersBadge) navUsersBadge.textContent = String(usersCount);
  if (navWalletBadge) {
    navWalletBadge.textContent = String(pendingTopups + pendingWithdrawRequests.length);
  }
}

function getFilteredRequests() {
  const q = searchQuery.trim().toLowerCase();

  return pendingWithdrawRequests.filter((req) => {
    if (!q) return true;

    const uData = usersMap.get(req.uid) || {};
    const displayName = resolveUserName(uData, req);
    const receiverAccount =
      req.receiverAccount || req.accountNumber || req.walletNumber || req.phone || "";

    const haystack = [
      displayName,
      req.userName,
      req.userEmail,
      req.uid,
      req.method,
      req.methodLabel,
      receiverAccount,
      req.id
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(q);
  });
}

function renderWithdrawRequests() {
  if (!withdrawRequestsList) return;

  const list = getFilteredRequests();
  if (!list.length) {
    withdrawRequestsList.innerHTML = `<div class="wr-empty-box">No pending withdraw requests right now.</div>`;
    return;
  }

  withdrawRequestsList.innerHTML = list
    .map((req) => {
      const { usd, bdt } = extractAmounts(req);
      const uData = usersMap.get(req.uid) || {};
      const userLabel = resolveUserName(uData, req);
      const userPhoto = resolveUserPhoto(uData, req);
      const profileHref = req.uid
        ? `profile.html?uid=${encodeURIComponent(req.uid)}`
        : "profile.html";

      const methodLabel = req.methodLabel || req.method || "Nagat";
      const receiverLabel =
        req.receiverAccount || req.accountNumber || req.walletNumber || req.phone || "—";
      const starsUsed = extractRefundStars(req, usd);
      const timeLabel = formatDateTime(req.createdAt);
      const isBusy = processingId === req.id;

      const avatarContent = userPhoto
        ? `<img src="${escapeHTML(userPhoto)}" alt="${escapeHTML(userLabel)}" class="wr-avatar-img" />`
        : `<i class="fa-regular fa-user"></i>`;

      return `
        <article class="wr-item-card" data-id="${escapeHTML(req.id)}">
          <div class="wr-item-top">
            <div class="wr-user-box">
              <a href="${escapeHTML(profileHref)}" class="wr-avatar-link" title="View ${escapeHTML(userLabel)}'s Profile">
                ${avatarContent}
              </a>
              <div>
                <a href="${escapeHTML(profileHref)}" class="wr-user-name-link" title="Open User Profile">
                  ${escapeHTML(userLabel)}
                </a>
                <div class="wr-user-sub">${escapeHTML(req.userEmail || req.uid || "")} • ${escapeHTML(timeLabel)}</div>
              </div>
            </div>
            <span class="wr-status-pill">pending</span>
          </div>

          <div class="wr-meta-grid">
            <div>
              <span class="wr-meta-label">Withdraw Amount</span>
              <span class="wr-meta-val gold">${escapeHTML(formatUsd(usd))} (${escapeHTML(formatBdt(bdt))})</span>
            </div>
            <div>
              <span class="wr-meta-label">Method &amp; Account</span>
              <span class="wr-meta-val">${escapeHTML(methodLabel)} • ${escapeHTML(receiverLabel)}</span>
            </div>
            <div>
              <span class="wr-meta-label">Earned Stars Used</span>
              <span class="wr-meta-val">${escapeHTML(starsUsed > 0 ? `${starsUsed} Stars` : "Standard Balance")}</span>
            </div>
          </div>

          <div class="wr-actions-row">
            <button
              type="button"
              class="tr-approve-btn approve-wr-btn"
              data-id="${escapeHTML(req.id)}"
              ${isBusy ? "disabled" : ""}
            >
              <i class="fa-solid fa-check"></i>
              <span>${isBusy ? "Processing..." : "Approve"}</span>
            </button>
            <button
              type="button"
              class="tr-reject-btn reject-wr-btn"
              data-id="${escapeHTML(req.id)}"
              ${isBusy ? "disabled" : ""}
            >
              <i class="fa-solid fa-xmark"></i>
              <span>Reject</span>
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}
async function approveWithdrawRequest(reqId) {
  const reqRef = doc(db, "walletRequests", reqId);
  const ledgerRef = doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID);
  let approvedMeta = null;

  await runTransaction(db, async (tx) => {
    const [reqSnap, ledgerSnap] = await Promise.all([
      tx.get(reqRef),
      tx.get(ledgerRef)
    ]);

    if (!reqSnap.exists()) {
      throw new Error("Withdraw request not found.");
    }

    const reqData = reqSnap.data() || {};
    const currentStatus = String(reqData.status || "pending").toLowerCase();
    if (currentStatus !== "pending") {
      throw new Error(`Request is already ${currentStatus}.`);
    }

    const targetUid = String(reqData.uid || "").trim();
    if (!targetUid) {
      throw new Error("Request is missing user UID.");
    }

    const { usd, bdt } = extractAmounts(reqData);
    const payoutUsd = Number(usd) > 0 ? Number(usd) : 0;
    const payoutBdt = Number(bdt) > 0 ? Number(bdt) : Number((payoutUsd * USD_TO_BDT).toFixed(2));

    tx.update(reqRef, {
      status: "approved",
      usdAmount: payoutUsd,
      bdtAmount: payoutBdt,
      payoutUsd,
      payoutBdt,
      rejectReason: "",
      adminNote: "",
      reviewedBy: currentAdminUid,
      reviewedAt: serverTimestamp()
    });

    const existingLedger = ledgerSnap.exists() ? ledgerSnap.data() || {} : {};
    const baseLedgerUsd = toSafeNum(existingLedger.withdrawApprovedUsd ?? 0);
    const baseLedgerBdt = toSafeNum(existingLedger.withdrawApprovedBdt ?? 0);
    const baseLedgerCount = Math.floor(toSafeNum(existingLedger.withdrawApprovedCount ?? 0));

    const priorDocApproved = allWalletRequests.filter((r) => {
      if (r.id === reqId || r.type !== "withdraw") return false;
      const st = String(r.status || "").toLowerCase();
      return st === "approved" || st === "completed" || st === "paid";
    });

    const seedUsd =
      baseLedgerUsd === 0 && baseLedgerCount === 0
        ? priorDocApproved.reduce((sum, item) => sum + extractAmounts(item).usd, 0)
        : 0;
    const seedBdt =
      baseLedgerBdt === 0 && baseLedgerCount === 0
        ? priorDocApproved.reduce((sum, item) => sum + extractAmounts(item).bdt, 0)
        : 0;
    const seedCount = baseLedgerCount === 0 ? priorDocApproved.length : 0;

    tx.set(
      ledgerRef,
      {
        withdrawApprovedUsd: Number((baseLedgerUsd + seedUsd + payoutUsd).toFixed(2)),
        withdrawApprovedBdt: Number((baseLedgerBdt + seedBdt + payoutBdt).toFixed(2)),
        withdrawApprovedCount: baseLedgerCount + seedCount + 1,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );

    approvedMeta = {
      targetUid,
      usd: payoutUsd,
      bdt: payoutBdt,
      requestId: reqId
    };
  });

  if (approvedMeta) {
    await pushWithdrawNotification(approvedMeta.targetUid, {
      type: "withdraw_approved",
      requestId: approvedMeta.requestId,
      usdAmount: approvedMeta.usd,
      bdtAmount: approvedMeta.bdt,
      message: `approved your withdraw request ($${approvedMeta.usd.toFixed(2)} / ${formatBdt(approvedMeta.bdt)}).`
    });
  }
}

async function rejectWithdrawRequest(reqId, rejectReason = "") {
  const reqRef = doc(db, "walletRequests", reqId);
  const cleanReason =
    String(rejectReason || "").trim() ||
    "Invalid receiving account details or verification failed.";
  let rejectedMeta = null;

  await runTransaction(db, async (tx) => {
    const reqSnap = await tx.get(reqRef);
    if (!reqSnap.exists()) {
      throw new Error("Withdraw request not found.");
    }

    const reqData = reqSnap.data() || {};
    const currentStatus = String(reqData.status || "pending").toLowerCase();
    if (currentStatus !== "pending") {
      throw new Error(`Request is already ${currentStatus}.`);
    }

    const targetUid = String(reqData.uid || "").trim();
    const { usd, bdt } = extractAmounts(reqData);
    const refundStars = extractRefundStars(reqData, usd);

    if (targetUid && refundStars > 0) {
      const userRef = doc(db, "users", targetUid);
      const userSnap = await tx.get(userRef);
      if (userSnap.exists()) {
        const userData = userSnap.data() || {};
        const currentEarned = Math.max(0, Math.floor(toSafeNum(userData.earnedStars ?? 0)));
        const currentStars = Math.max(0, Math.floor(toSafeNum(userData.stars ?? userData.starBalance ?? 0)));
        const nextEarned = currentEarned + refundStars;
        const nextStars = currentStars + refundStars;

        tx.set(
          userRef,
          {
            earnedStars: nextEarned,
            stars: nextStars,
            starBalance: nextStars,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      }
    }

    tx.update(reqRef, {
      status: "rejected",
      refundedStars: refundStars,
      rejectReason: cleanReason,
      adminNote: cleanReason,
      reviewedBy: currentAdminUid,
      reviewedAt: serverTimestamp()
    });

    rejectedMeta = {
      targetUid,
      usd,
      bdt,
      refundStars,
      reason: cleanReason,
      requestId: reqId
    };
  });

  if (rejectedMeta?.targetUid) {
    const refundNote =
      rejectedMeta.refundStars > 0
        ? ` ${rejectedMeta.refundStars} Earned Stars refunded.`
        : "";
    await pushWithdrawNotification(rejectedMeta.targetUid, {
      type: "withdraw_rejected",
      requestId: rejectedMeta.requestId,
      usdAmount: rejectedMeta.usd,
      bdtAmount: rejectedMeta.bdt,
      refundedStars: rejectedMeta.refundStars,
      rejectReason: rejectedMeta.reason,
      message: `rejected your withdraw request ($${rejectedMeta.usd.toFixed(2)}). Reason: ${rejectedMeta.reason}${refundNote}`
    });
  }
}

async function loadWithdrawRequestsData() {
  const [walletReqs, posts, users, latestLedger] = await Promise.all([
    safeGetCollectionDocs("walletRequests"),
    safeGetCollectionDocs("prompts"),
    safeGetCollectionDocs("users"),
    safeGetLedgerDoc()
  ]);

  usersMap = new Map(users.map((u) => [u.id, u]));
  allWalletRequests = walletReqs;
  ledgerData = latestLedger;

  pendingWithdrawRequests = walletReqs
    .filter(
      (r) =>
        r.type === "withdraw" &&
        String(r.status || "pending").toLowerCase() === "pending"
    )
    .sort((a, b) => toCreatedAtMs(b.createdAt) - toCreatedAtMs(a.createdAt));

  updateSummaryAndBadges(posts.length, users.length);
  renderWithdrawRequests();
}

wrSearchInput?.addEventListener("input", () => {
  searchQuery = wrSearchInput.value || "";
  renderWithdrawRequests();
});

withdrawRequestsList?.addEventListener("click", async (e) => {
  const approveBtn = e.target.closest(".approve-wr-btn");
  const rejectBtn = e.target.closest(".reject-wr-btn");
  const targetBtn = approveBtn || rejectBtn;
  if (!targetBtn) return;

  const reqId = targetBtn.dataset.id || "";
  if (!reqId || processingId) return;

  const isApprove = Boolean(approveBtn);
  let reasonInput = "";

  if (!isApprove) {
    const promptVal = await window.prompt(
      "Enter reject reason for this withdraw request (e.g., Invalid account number, Policy issue, Verification failed):",
      "Invalid receiving account details or verification failed."
    );
    if (promptVal === null) {
      return;
    }
    reasonInput = promptVal.trim() || "Invalid receiving account details or verification failed.";
  }

  processingId = reqId;
  renderWithdrawRequests();
  setStatus(
    isApprove
      ? "Approving withdraw and moving to Withdraw History..."
      : "Rejecting withdraw, refunding stars & moving to Withdraw History..."
  );

  try {
    if (isApprove) {
      await approveWithdrawRequest(reqId);
      await loadWithdrawRequestsData();
      setStatus("Approved! Moved to Withdraw History.", "success");
    } else {
      await rejectWithdrawRequest(reqId, reasonInput);
      await loadWithdrawRequestsData();
      setStatus("Rejected & stars refunded! Moved to Withdraw History.", "success");
    }
  } catch (err) {
    console.error("Withdraw review failed:", err);
    processingId = "";
    renderWithdrawRequests();
    setStatus(err?.message || "Could not process withdraw request.", "error");
    return;
  }

  processingId = "";
});

refreshWithdrawRequestsBtn?.addEventListener("click", async () => {
  await loadWithdrawRequestsData();
  setStatus("Refreshed pending withdraw requests.", "success");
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

    currentAdminUid = user.uid;
    const label = adminData.name || adminData.displayName || user.email || "Admin";
    currentAdminName = label;
    if (adminDisplayName) adminDisplayName.textContent = label;
    adminProfileChip?.classList.remove("hidden");

    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");

    await loadWithdrawRequestsData();
  } catch (err) {
    console.error("Admin withdraw guard error:", err);
    await kickOutUnauthorized(true);
  }
});
