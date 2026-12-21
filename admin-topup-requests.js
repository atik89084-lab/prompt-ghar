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
const LEDGER_COLLECTION = "statsSummary";
const LEDGER_DOC_ID = "platformLedger";

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshTopupRequestsBtn = document.getElementById("refreshTopupRequestsBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");

const trTotalAmountUsd = document.getElementById("trTotalAmountUsd");
const trTotalAmountBdt = document.getElementById("trTotalAmountBdt");
const trPendingCount = document.getElementById("trPendingCount");
const trApprovedUsd = document.getElementById("trApprovedUsd");
const trApprovedBdt = document.getElementById("trApprovedBdt");
const trHistoryCount = document.getElementById("trHistoryCount");

const trSearchInput = document.getElementById("trSearchInput");
const trStatusMsg = document.getElementById("trStatusMsg");
const topupRequestsList = document.getElementById("topupRequestsList");

let currentAdminUid = "";
let currentAdminName = "Admin";
let allWalletRequests = [];
let pendingTopupRequests = [];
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
  if (!trStatusMsg) return;
  trStatusMsg.textContent = msg;
  trStatusMsg.className = "tr-status-msg";
  if (type) trStatusMsg.classList.add(type);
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
  const explicitUsd = toSafeNum(item.usdAmount ?? item.amountUsd ?? item.usd);
  const explicitBdt = toSafeNum(item.bdtAmount ?? item.amountBdt ?? item.amount ?? item.creditedBdt);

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

function resolveExistingWalletBdt(userData = {}) {
  const bdt = toSafeNum(userData.walletBalanceBdt ?? userData.walletBalance ?? 0);
  if (bdt > 0) return Number(bdt.toFixed(2));

  const cents = toSafeNum(userData.walletBalanceCents ?? 0);
  if (cents > 0) {
    const usd = cents / 100;
    return Number((usd * USD_TO_BDT).toFixed(2));
  }

  return 0;
}

function buildUpdatedWalletFields(userData = {}, nextBdt = 0) {
  const safeBdt = Math.max(0, Number(nextBdt.toFixed(2)));
  const safeUsd = Number((safeBdt / USD_TO_BDT).toFixed(2));
  const safeCents = Math.round(safeUsd * 100);

  const fields = {
    walletBalance: safeBdt,
    walletBalanceBdt: safeBdt,
    walletBalanceCents: safeCents,
    updatedAt: serverTimestamp()
  };

  if (userData.walletUsd !== undefined) {
    fields.walletUsd = typeof userData.walletUsd === "string" ? safeUsd.toFixed(2) : safeUsd;
  }
  if (userData.walletBalanceUsd !== undefined) {
    fields.walletBalanceUsd =
      typeof userData.walletBalanceUsd === "string" ? safeUsd.toFixed(2) : safeUsd;
  }
  if (userData.balanceUsd !== undefined) {
    fields.balanceUsd = typeof userData.balanceUsd === "string" ? safeUsd.toFixed(2) : safeUsd;
  }

  return fields;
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

async function pushTopupNotification(targetUid, payload = {}) {
  if (!targetUid) return;
  try {
    await addDoc(collection(db, "users", targetUid, "notifications"), {
      actorId: currentAdminUid || "admin",
      actorName: currentAdminName || "Admin",
      read: false,
      targetUrl: "topup-history.html",
      createdAt: serverTimestamp(),
      ...payload
    });
  } catch (err) {
    console.warn("Failed pushing top-up notification:", err);
  }
}

function updateSummaryAndBadges(postsCount, usersCount) {
  const allTopups = allWalletRequests.filter((r) => (r.type || "topup") !== "withdraw");
  const historyTopups = allTopups.filter(
    (r) => String(r.status || "pending").toLowerCase() !== "pending"
  );

  let pendingReqUsd = 0;
  let pendingReqBdt = 0;
  pendingTopupRequests.forEach((item) => {
    const { usd, bdt } = extractAmounts(item);
    pendingReqUsd += usd;
    pendingReqBdt += bdt;
  });

  let docApprovedUsd = 0;
  let docApprovedBdt = 0;
  let docApprovedCount = 0;
  historyTopups.forEach((item) => {
    const st = String(item.status || "").toLowerCase();
    if (st === "approved" || st === "completed" || st === "paid") {
      const { usd, bdt } = extractAmounts(item);
      docApprovedUsd += usd;
      docApprovedBdt += bdt;
      docApprovedCount += 1;
    }
  });

  const ledgerUsd = toSafeNum(ledgerData.topupApprovedUsd ?? 0);
  const ledgerBdt = toSafeNum(ledgerData.topupApprovedBdt ?? 0);
  const ledgerCount = Math.floor(toSafeNum(ledgerData.topupApprovedCount ?? 0));

  const finalApprovedUsd = Math.max(ledgerUsd, Number(docApprovedUsd.toFixed(2)));
  const finalApprovedBdt = Math.max(ledgerBdt, Number(docApprovedBdt.toFixed(2)));
  const finalApprovedCount = Math.max(ledgerCount, docApprovedCount);

  const pendingWithdraws = allWalletRequests.filter(
    (r) => r.type === "withdraw" && String(r.status || "pending").toLowerCase() === "pending"
  ).length;

  if (trTotalAmountUsd) trTotalAmountUsd.textContent = formatUsd(pendingReqUsd);
  if (trTotalAmountBdt) {
    trTotalAmountBdt.textContent = `${formatBdt(pendingReqBdt)} • $1 = ${USD_TO_BDT} BDT`;
  }

  if (trPendingCount) trPendingCount.textContent = String(pendingTopupRequests.length);
  if (trApprovedUsd) trApprovedUsd.textContent = formatUsd(finalApprovedUsd);
  if (trApprovedBdt) {
    trApprovedBdt.textContent = `${formatBdt(finalApprovedBdt)} • Lifetime approved`;
  }
  if (trHistoryCount) {
    trHistoryCount.textContent = String(Math.max(historyTopups.length, finalApprovedCount));
  }

  if (navPostsBadge) navPostsBadge.textContent = String(postsCount);
  if (navUsersBadge) navUsersBadge.textContent = String(usersCount);
  if (navWalletBadge) {
    navWalletBadge.textContent = String(pendingTopupRequests.length + pendingWithdraws);
  }
}

function getFilteredRequests() {
  const q = searchQuery.trim().toLowerCase();

  return pendingTopupRequests.filter((req) => {
    if (!q) return true;

    const uData = usersMap.get(req.uid) || {};
    const displayName = resolveUserName(uData, req);

    const haystack = [
      displayName,
      req.userName,
      req.userEmail,
      req.uid,
      req.method,
      req.methodLabel,
      req.senderAccount,
      req.receiverAccount,
      req.trxId,
      req.id
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(q);
  });
}

function renderTopupRequests() {
  if (!topupRequestsList) return;

  const list = getFilteredRequests();
  if (!list.length) {
    topupRequestsList.innerHTML = `<div class="tr-empty-box">No pending top-up requests right now.</div>`;
    return;
  }

  topupRequestsList.innerHTML = list
    .map((req) => {
      const { usd, bdt } = extractAmounts(req);
      const uData = usersMap.get(req.uid) || {};
      const userLabel = resolveUserName(uData, req);
      const userPhoto = resolveUserPhoto(uData, req);
      const profileHref = req.uid
        ? `profile.html?uid=${encodeURIComponent(req.uid)}`
        : "profile.html";

      const methodLabel = req.methodLabel || req.method || "bKash";
      const senderLabel = req.senderAccount || "—";
      const receiverLabel = req.receiverAccount || "—";
      const trxLabel = req.trxId || "—";
      const timeLabel = formatDateTime(req.createdAt);
      const isBusy = processingId === req.id;

      const avatarContent = userPhoto
        ? `<img src="${escapeHTML(userPhoto)}" alt="${escapeHTML(userLabel)}" class="tr-avatar-img" />`
        : `<i class="fa-regular fa-user"></i>`;

      return `
        <article class="tr-item-card" data-id="${escapeHTML(req.id)}">
          <div class="tr-item-top">
            <div class="tr-user-box">
              <a href="${escapeHTML(profileHref)}" class="tr-avatar-link" title="View ${escapeHTML(userLabel)}'s Profile">
                ${avatarContent}
              </a>
              <div>
                <a href="${escapeHTML(profileHref)}" class="tr-user-name-link" title="Open User Profile">
                  ${escapeHTML(userLabel)}
                </a>
                <div class="tr-user-sub">${escapeHTML(req.userEmail || req.uid || "")} • ${escapeHTML(timeLabel)}</div>
              </div>
            </div>
            <span class="tr-status-pill">pending</span>
          </div>

          <div class="tr-meta-grid">
            <div>
              <span class="tr-meta-label">Amount</span>
              <span class="tr-meta-val gold">${escapeHTML(formatUsd(usd))} (${escapeHTML(formatBdt(bdt))})</span>
            </div>
            <div>
              <span class="tr-meta-label">Method &amp; To</span>
              <span class="tr-meta-val">${escapeHTML(methodLabel)} • ${escapeHTML(receiverLabel)}</span>
            </div>
            <div>
              <span class="tr-meta-label">Sender &amp; TrxID</span>
              <span class="tr-meta-val">${escapeHTML(senderLabel)} • ${escapeHTML(trxLabel)}</span>
            </div>
          </div>

          <div class="tr-actions-row">
            <button
              type="button"
              class="tr-approve-btn approve-tr-btn"
              data-id="${escapeHTML(req.id)}"
              ${isBusy ? "disabled" : ""}
            >
              <i class="fa-solid fa-check"></i>
              <span>${isBusy ? "Processing..." : "Approve"}</span>
            </button>
            <button
              type="button"
              class="tr-reject-btn reject-tr-btn"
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
async function approveTopupRequest(reqId) {
  const reqRef = doc(db, "walletRequests", reqId);
  const ledgerRef = doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID);
  let approvedMeta = null;

  await runTransaction(db, async (tx) => {
    const [reqSnap, ledgerSnap] = await Promise.all([
      tx.get(reqRef),
      tx.get(ledgerRef)
    ]);

    if (!reqSnap.exists()) {
      throw new Error("Top-up request not found.");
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
    const creditBdt = Number(bdt) > 0 ? Number(bdt) : 0;
    const creditUsd = Number(usd) > 0 ? Number(usd) : Number((creditBdt / USD_TO_BDT).toFixed(2));
    const creditCents = Math.round(creditUsd * 100);

    const userRef = doc(db, "users", targetUid);
    const userSnap = await tx.get(userRef);
    const userData = userSnap.exists() ? userSnap.data() || {} : {};
    const existingBdt = resolveExistingWalletBdt(userData);
    const nextBdt = Number((existingBdt + creditBdt).toFixed(2));

    tx.set(
      userRef,
      buildUpdatedWalletFields(userData, nextBdt),
      { merge: true }
    );

    tx.update(reqRef, {
      status: "approved",
      usdAmount: creditUsd,
      bdtAmount: creditBdt,
      creditedBdt: creditBdt,
      creditedUsd: creditUsd,
      creditedCents: creditCents,
      rejectReason: "",
      adminNote: "",
      reviewedBy: currentAdminUid,
      reviewedAt: serverTimestamp()
    });

    const existingLedger = ledgerSnap.exists() ? ledgerSnap.data() || {} : {};
    const baseLedgerUsd = toSafeNum(existingLedger.topupApprovedUsd ?? 0);
    const baseLedgerBdt = toSafeNum(existingLedger.topupApprovedBdt ?? 0);
    const baseLedgerCount = Math.floor(toSafeNum(existingLedger.topupApprovedCount ?? 0));

    const priorDocApproved = allWalletRequests.filter((r) => {
      if (r.id === reqId || (r.type || "topup") === "withdraw") return false;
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
        topupApprovedUsd: Number((baseLedgerUsd + seedUsd + creditUsd).toFixed(2)),
        topupApprovedBdt: Number((baseLedgerBdt + seedBdt + creditBdt).toFixed(2)),
        topupApprovedCount: baseLedgerCount + seedCount + 1,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );

    approvedMeta = {
      targetUid,
      usd: creditUsd,
      bdt: creditBdt,
      cents: creditCents,
      requestId: reqId
    };
  });

  if (approvedMeta) {
    await pushTopupNotification(approvedMeta.targetUid, {
      type: "topup_approved",
      requestId: approvedMeta.requestId,
      usdAmount: approvedMeta.usd,
      bdtAmount: approvedMeta.bdt,
      centsAmount: approvedMeta.cents,
      message: `approved your top-up request ($${approvedMeta.usd.toFixed(2)} / ${formatBdt(approvedMeta.bdt)}).`
    });
  }
}

async function rejectTopupRequest(reqId, rejectReason = "") {
  const reqRef = doc(db, "walletRequests", reqId);
  const cleanReason =
    String(rejectReason || "").trim() ||
    "Invalid TrxID or payment verification failed.";
  let rejectedMeta = null;

  await runTransaction(db, async (tx) => {
    const reqSnap = await tx.get(reqRef);
    if (!reqSnap.exists()) {
      throw new Error("Top-up request not found.");
    }

    const reqData = reqSnap.data() || {};
    const currentStatus = String(reqData.status || "pending").toLowerCase();
    if (currentStatus !== "pending") {
      throw new Error(`Request is already ${currentStatus}.`);
    }

    const targetUid = String(reqData.uid || "").trim();
    const { usd, bdt } = extractAmounts(reqData);

    tx.update(reqRef, {
      status: "rejected",
      rejectReason: cleanReason,
      adminNote: cleanReason,
      reviewedBy: currentAdminUid,
      reviewedAt: serverTimestamp()
    });

    rejectedMeta = {
      targetUid,
      usd,
      bdt,
      reason: cleanReason,
      requestId: reqId
    };
  });

  if (rejectedMeta?.targetUid) {
    await pushTopupNotification(rejectedMeta.targetUid, {
      type: "topup_rejected",
      requestId: rejectedMeta.requestId,
      usdAmount: rejectedMeta.usd,
      bdtAmount: rejectedMeta.bdt,
      rejectReason: rejectedMeta.reason,
      message: `rejected your top-up request ($${rejectedMeta.usd.toFixed(2)}). Reason: ${rejectedMeta.reason}`
    });
  }
}

async function loadTopupRequestsData() {
  const [walletReqs, posts, users, latestLedger] = await Promise.all([
    safeGetCollectionDocs("walletRequests"),
    safeGetCollectionDocs("prompts"),
    safeGetCollectionDocs("users"),
    safeGetLedgerDoc()
  ]);

  usersMap = new Map(users.map((u) => [u.id, u]));
  allWalletRequests = walletReqs;
  ledgerData = latestLedger;

  pendingTopupRequests = walletReqs
    .filter(
      (r) =>
        (r.type || "topup") !== "withdraw" &&
        String(r.status || "pending").toLowerCase() === "pending"
    )
    .sort((a, b) => toCreatedAtMs(b.createdAt) - toCreatedAtMs(a.createdAt));

  updateSummaryAndBadges(posts.length, users.length);
  renderTopupRequests();
}

trSearchInput?.addEventListener("input", () => {
  searchQuery = trSearchInput.value || "";
  renderTopupRequests();
});

topupRequestsList?.addEventListener("click", async (e) => {
  const approveBtn = e.target.closest(".approve-tr-btn");
  const rejectBtn = e.target.closest(".reject-tr-btn");
  const targetBtn = approveBtn || rejectBtn;
  if (!targetBtn) return;

  const reqId = targetBtn.dataset.id || "";
  if (!reqId || processingId) return;

  const isApprove = Boolean(approveBtn);
  let reasonInput = "";

  if (!isApprove) {
    const promptVal = window.prompt(
      "Enter reject reason for this top-up request (e.g., Invalid TrxID, Amount mismatch, Payment not received):",
      "Invalid TrxID or payment verification failed."
    );
    if (promptVal === null) {
      return;
    }
    reasonInput = promptVal.trim() || "Invalid TrxID or payment verification failed.";
  }

  processingId = reqId;
  renderTopupRequests();
  setStatus(
    isApprove
      ? "Approving top-up and moving to Topup History..."
      : "Rejecting top-up with reason and moving to Topup History..."
  );

  try {
    if (isApprove) {
      await approveTopupRequest(reqId);
      await loadTopupRequestsData();
      setStatus("Approved! Moved to Topup History and updated user wallet.", "success");
    } else {
      await rejectTopupRequest(reqId, reasonInput);
      await loadTopupRequestsData();
      setStatus("Rejected with reason! Moved to Topup History.", "success");
    }
  } catch (err) {
    console.error("Top-up review failed:", err);
    processingId = "";
    renderTopupRequests();
    setStatus(err?.message || "Could not process top-up request.", "error");
    return;
  }

  processingId = "";
});

refreshTopupRequestsBtn?.addEventListener("click", async () => {
  await loadTopupRequestsData();
  setStatus("Refreshed pending top-up requests.", "success");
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

    await loadTopupRequestsData();
  } catch (err) {
    console.error("Admin top-up guard error:", err);
    await kickOutUnauthorized(true);
  }
});
