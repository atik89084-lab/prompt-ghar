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
  updateDoc,
  deleteDoc,
  addDoc,
  runTransaction,
  serverTimestamp,
  Timestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const DURATION_DAYS = 30;
const THIRTY_DAYS_MS = DURATION_DAYS * 24 * 60 * 60 * 1000;

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshVerifyBtn = document.getElementById("refreshVerifyBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navVerifyBadge = document.getElementById("navVerifyBadge");
const verifyPendingCount = document.getElementById("verifyPendingCount");
const verifyApprovedCount = document.getElementById("verifyApprovedCount");
const verifyRejectedCount = document.getElementById("verifyRejectedCount");
const verifyRevenueUsd = document.getElementById("verifyRevenueUsd");
const verifyRevenueBdt = document.getElementById("verifyRevenueBdt");

const filterButtons = Array.from(document.querySelectorAll(".verify-filter-btn"));
const verifySearchInput = document.getElementById("verifySearchInput");
const verifyRequestsList = document.getElementById("verifyRequestsList");

let currentAdminUser = null;
let allRequests = [];
let allHistory = [];
let userProfilesMap = new Map();
let activeFilter = "all";
let searchQuery = "";

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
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
    const p = Date.parse(ts);
    return Number.isFinite(p) ? p : 0;
  }
  if (typeof ts?.toMillis === "function") return ts.toMillis();
  if (typeof ts?.seconds === "number") return ts.seconds * 1000;
  return 0;
}

function formatTime(ts) {
  const ms = toMs(ts);
  if (!ms) return "Just now";
  return new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getApplicantInfo(req) {
  const uid = req.userId || "";
  const uDoc = userProfilesMap.get(uid) || {};
  const name =
    req.fullName ||
    uDoc.displayName ||
    uDoc.name ||
    (req.userEmail ? req.userEmail.split("@")[0] : "") ||
    "Member";
  const photo =
    uDoc.photo ||
    uDoc.photoURL ||
    req.userPhoto ||
    req.photoURL ||
    "";
  const initial = String(name).trim().charAt(0).toUpperCase() || "M";
  const profileUrl = uid ? `profile.html?uid=${encodeURIComponent(uid)}` : "profile.html";
  return { uid, name, photo, initial, profileUrl };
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

function updateStats(reqList, histList) {
  const pending = reqList.filter((r) => String(r.status || "pending").toLowerCase() === "pending");

  const approvedHist = histList.filter((h) => String(h.decision || "").toLowerCase() === "approved");
  const rejectedHist = histList.filter((h) => String(h.decision || "").toLowerCase() === "rejected");

  const approvedReqFallback = reqList.filter((r) => String(r.status || "").toLowerCase() === "approved");
  const rejectedReqFallback = reqList.filter((r) => String(r.status || "").toLowerCase() === "rejected");

  const approvedCount = Math.max(approvedHist.length, approvedReqFallback.length);
  const rejectedCount = Math.max(rejectedHist.length, rejectedReqFallback.length);

  const histRevenueUsd = approvedHist.reduce((sum, h) => {
    const fee = Number(h.feeUsd ?? 1);
    return sum + (Number.isFinite(fee) && fee > 0 ? fee : 1);
  }, 0);

  const reqRevenueUsd = approvedReqFallback.reduce((sum, r) => {
    const fee = Number(r.feeUsd ?? 1);
    return sum + (Number.isFinite(fee) && fee > 0 ? fee : 1);
  }, 0);

  const revenueUsd = Math.max(histRevenueUsd, reqRevenueUsd);
  const revenueBdt = Number((revenueUsd * USD_TO_BDT).toFixed(2));

  if (navVerifyBadge) navVerifyBadge.textContent = String(pending.length);
  if (verifyPendingCount) verifyPendingCount.textContent = String(pending.length);
  if (verifyApprovedCount) verifyApprovedCount.textContent = String(approvedCount);
  if (verifyRejectedCount) verifyRejectedCount.textContent = String(rejectedCount);

  if (verifyRevenueUsd) {
    verifyRevenueUsd.textContent = `$${revenueUsd.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }
  if (verifyRevenueBdt) {
    verifyRevenueBdt.textContent = `${revenueBdt.toLocaleString("en-US")} BDT • $1 / 1 Month`;
  }
}

function renderRequests() {
  if (!verifyRequestsList) return;

  const q = searchQuery.trim().toLowerCase();
  const filtered = allRequests.filter((r) => {
    const st = String(r.status || "pending").toLowerCase();
    if (activeFilter !== "all" && st !== activeFilter) return false;

    if (!q) return true;
    const app = getApplicantInfo(r);
    const hay = [
      app.name,
      r.fullName,
      r.userEmail,
      r.category,
      r.note,
      r.userId
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    verifyRequestsList.innerHTML = `<div class="verify-empty-box">No verification requests found for this filter.</div>`;
    return;
  }

  verifyRequestsList.innerHTML = filtered
    .map((req) => {
      const st = String(req.status || "pending").toLowerCase();
      const app = getApplicantInfo(req);
      const safeProof =
        req.proofLink && /^https?:\/\//i.test(req.proofLink.trim()) ? req.proofLink.trim() : "";

      const avatarHtml = app.photo
        ? `<img src="${escapeHtml(app.photo)}" alt="${escapeHtml(app.name)}" />`
        : `<span>${escapeHtml(app.initial)}</span>`;

      return `
        <article class="verify-req-card" data-id="${escapeHtml(req.id)}">
          <div class="verify-req-top">
            <div class="verify-applicant-row">
              <a href="${escapeHtml(app.profileUrl)}" class="verify-user-avatar" title="View ${escapeHtml(app.name)}'s Profile">
                ${avatarHtml}
              </a>
              <div>
                <div class="verify-user-name">
                  <a href="${escapeHtml(app.profileUrl)}" class="verify-profile-link" title="Open Profile">
                    ${escapeHtml(app.name)}
                  </a>
                  <span class="verify-cat-pill">${escapeHtml(req.category || "Prompt Creator")}</span>
                </div>
                <div class="verify-meta-line">
                  <span><i class="fa-regular fa-envelope"></i> ${escapeHtml(req.userEmail || "No email")}</span>
                  <span><i class="fa-regular fa-clock"></i> ${escapeHtml(formatTime(req.createdAt))}</span>
                  <span><i class="fa-solid fa-tag"></i> $${Number(req.feeUsd ?? 1).toFixed(2)} • ${escapeHtml(req.planLabel || "1 Month")}</span>
                </div>
              </div>
            </div>
            <span class="verify-status-pill ${escapeHtml(st)}">${escapeHtml(st)}</span>
          </div>

          <div class="verify-note-box">${escapeHtml(req.note || "")}</div>

          ${
            safeProof
              ? `<a href="${escapeHtml(safeProof)}" target="_blank" rel="noopener noreferrer" class="verify-proof-link">
                   <i class="fa-solid fa-arrow-up-right-from-square"></i>
                   <span>${escapeHtml(safeProof)}</span>
                 </a>`
              : ""
          }

          ${
            req.rejectReason
              ? `<div style="font-size:0.8rem;color:#fca5a5;"><strong>Reject Reason:</strong> ${escapeHtml(req.rejectReason)}</div>`
              : ""
          }

          ${
            st === "pending"
              ? `
                <div class="verify-actions-row">
                  <input
                    type="text"
                    class="verify-reject-input"
                    id="rejectReason_${escapeHtml(req.id)}"
                    placeholder="Optional reject reason (shown to user if rejected)..."
                  />
                  <div class="verify-action-btns">
                    <button type="button" class="btn-approve-verify" data-action="approve" data-id="${escapeHtml(req.id)}" data-uid="${escapeHtml(req.userId || "")}">
                      <i class="fa-solid fa-check"></i>
                      <span>Approve (1 Month)</span>
                    </button>
                    <button type="button" class="btn-reject-verify" data-action="reject" data-id="${escapeHtml(req.id)}" data-uid="${escapeHtml(req.userId || "")}">
                      <i class="fa-solid fa-xmark"></i>
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              `
              : ""
          }
        </article>
      `;
    })
    .join("");
}
async function loadVerificationRequests() {
  if (refreshVerifyBtn) refreshVerifyBtn.disabled = true;
  try {
    const [reqSnap, histSnap, usersSnap] = await Promise.all([
      getDocs(collection(db, "verificationRequests")),
      getDocs(collection(db, "verificationHistory")),
      getDocs(collection(db, "users"))
    ]);

    userProfilesMap = new Map();
    usersSnap.docs.forEach((d) => {
      userProfilesMap.set(d.id, d.data() || {});
    });

    allRequests = reqSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    allRequests.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

    allHistory = histSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));

    updateStats(allRequests, allHistory);
    renderRequests();
  } catch (err) {
    console.error("Failed to load verification requests:", err);
    if (verifyRequestsList) {
      verifyRequestsList.innerHTML = `<div class="verify-empty-box">Could not load verification requests. Check Firestore rules.</div>`;
    }
  } finally {
    if (refreshVerifyBtn) refreshVerifyBtn.disabled = false;
  }
}

async function sendUserNotification(uid, payload) {
  if (!uid) return;
  const notifDocPayload = {
    userId: uid,
    recipientId: uid,
    actorId: currentAdminUser?.uid || "admin",
    actorName: adminDisplayName?.textContent || "Prompt Ghor Team",
    actorPhoto: "",
    read: false,
    createdAt: serverTimestamp(),
    ...payload
  };

  try {
    await addDoc(collection(db, "notifications"), notifDocPayload);
  } catch (err) {
    console.warn("Could not write top-level notification:", err);
  }

  try {
    await addDoc(collection(db, "users", uid, "notifications"), notifDocPayload);
  } catch (err) {
    console.warn("Could not write user subcollection notification:", err);
  }
}

async function settleApprovedUserVerification(uid, feeUsd, expiresTs) {
  if (!uid) return;
  const fee = Math.max(0, Number(feeUsd) || 1);
  const userRef = doc(db, "users", uid);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) return;
    const data = snap.data() || {};
    const currentHeldUsd = Math.max(0, toSafeNum(data.verificationHeldUsd ?? data.heldUsd ?? 0));
    const nextHeldUsd = Math.max(0, Number((currentHeldUsd - fee).toFixed(2)));
    const currentSpentUsd = Math.max(0, toSafeNum(data.verificationSpentUsd ?? 0));

    tx.update(userRef, {
      verified: true,
      isVerified: true,
      verifiedAt: serverTimestamp(),
      verifiedUntil: expiresTs,
      verificationPlan: "1 Month",
      verificationHeldUsd: nextHeldUsd,
      verificationSpentUsd: Number((currentSpentUsd + fee).toFixed(2))
    });
  });
}

async function refundRejectedUserVerification(uid, feeUsd) {
  if (!uid) return;
  const refundUsd = Math.max(0, Number(feeUsd) || 1);
  const refundBdt = Number((refundUsd * USD_TO_BDT).toFixed(2));
  const refundCents = Math.round(refundUsd * 100);
  const userRef = doc(db, "users", uid);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) return;
    const data = snap.data() || {};

    const currentBdt =
      toSafeNum(data.walletBalanceBdt) > 0
        ? toSafeNum(data.walletBalanceBdt)
        : toSafeNum(data.walletBalance) > 0
        ? toSafeNum(data.walletBalance) * USD_TO_BDT
        : toSafeNum(data.walletBalanceCents) > 0
        ? (toSafeNum(data.walletBalanceCents) / 100) * USD_TO_BDT
        : 0;

    const nextBdt = Number((currentBdt + refundBdt).toFixed(2));
    const nextUsd = Number((nextBdt / USD_TO_BDT).toFixed(2));

    const currentHeldUsd = Math.max(0, toSafeNum(data.verificationHeldUsd ?? data.heldUsd ?? 0));
    const nextHeldUsd = Math.max(0, Number((currentHeldUsd - refundUsd).toFixed(2)));

    const payload = {
      walletBalance: nextUsd,
      walletBalanceBdt: nextBdt,
      verificationHeldUsd: nextHeldUsd,
      updatedAt: serverTimestamp()
    };

    if (typeof data.balance === "number") {
      payload.balance = nextUsd;
    }
    if (typeof data.usdBalance === "number") {
      payload.usdBalance = nextUsd;
    }
    if (typeof data.walletUsd === "number") {
      payload.walletUsd = nextUsd;
    }
    if (typeof data.walletBalanceCents === "number") {
      payload.walletBalanceCents = Math.max(0, Math.round(data.walletBalanceCents) + refundCents);
    }

    tx.update(userRef, payload);
  });
}

async function handleDecision(action, reqId, uid) {
  if (!reqId) return;
  const card = verifyRequestsList?.querySelector(`.verify-req-card[data-id="${CSS.escape(reqId)}"]`);
  const buttons = card ? Array.from(card.querySelectorAll("button")) : [];
  buttons.forEach((b) => (b.disabled = true));

  const targetReq = allRequests.find((r) => r.id === reqId) || {};
  const app = getApplicantInfo(targetReq);
  const resolvedUid = uid || targetReq.userId || "";
  const feeUsd = Number(targetReq.feeUsd ?? 1);
  const validFeeUsd = Number.isFinite(feeUsd) && feeUsd > 0 ? feeUsd : 1;

  try {
    const reqRef = doc(db, "verificationRequests", reqId);

    if (action === "approve") {
      const expiresAtMs = Date.now() + THIRTY_DAYS_MS;
      const expiresTs = Timestamp.fromMillis(expiresAtMs);

      await updateDoc(reqRef, {
        status: "approved",
        approvedAt: serverTimestamp(),
        approvedBy: currentAdminUser?.uid || "",
        expiresAt: expiresTs,
        settled: true,
        refunded: false,
        rejectReason: ""
      });

      if (resolvedUid) {
        await settleApprovedUserVerification(resolvedUid, validFeeUsd, expiresTs);
      }

      await addDoc(collection(db, "verificationHistory"), {
        requestId: reqId,
        userId: resolvedUid,
        userEmail: targetReq.userEmail || "",
        fullName: app.name,
        userPhoto: app.photo || "",
        category: targetReq.category || "Prompt Creator",
        note: targetReq.note || "",
        proofLink: targetReq.proofLink || "",
        feeUsd: validFeeUsd,
        planLabel: targetReq.planLabel || "1 Month",
        decision: "approved",
        settled: true,
        refunded: false,
        rejectReason: "",
        actionBy: currentAdminUser?.uid || "",
        actionByName: adminDisplayName?.textContent || "Prompt Ghor Team",
        expiresAt: expiresTs,
        createdAt: serverTimestamp()
      });

      await sendUserNotification(resolvedUid, {
        type: "verification_approved",
        title: "Verification Badge Approved!",
        message: "Congratulations! Your Prompt Ghor verified badge is now active for 1 month (30 days).",
        link: "verification.html"
      });

      await deleteDoc(reqRef);
    } else if (action === "reject") {
      const reasonInput = document.getElementById(`rejectReason_${reqId}`);
      const reason = (reasonInput?.value || "").trim() || "Did not meet verification guidelines.";
      const shouldRefund = targetReq.refunded !== true && targetReq.settled !== true;

      if (resolvedUid && shouldRefund) {
        await refundRejectedUserVerification(resolvedUid, validFeeUsd);
      }

      await updateDoc(reqRef, {
        status: "rejected",
        rejectedAt: serverTimestamp(),
        rejectedBy: currentAdminUser?.uid || "",
        settled: false,
        refunded: shouldRefund ? true : Boolean(targetReq.refunded),
        refundedUsd: shouldRefund ? validFeeUsd : Number(targetReq.refundedUsd || 0),
        rejectReason: reason
      });

      await addDoc(collection(db, "verificationHistory"), {
        requestId: reqId,
        userId: resolvedUid,
        userEmail: targetReq.userEmail || "",
        fullName: app.name,
        userPhoto: app.photo || "",
        category: targetReq.category || "Prompt Creator",
        note: targetReq.note || "",
        proofLink: targetReq.proofLink || "",
        feeUsd: validFeeUsd,
        refundedUsd: shouldRefund ? validFeeUsd : 0,
        planLabel: targetReq.planLabel || "1 Month",
        decision: "rejected",
        settled: false,
        refunded: shouldRefund,
        rejectReason: reason,
        actionBy: currentAdminUser?.uid || "",
        actionByName: adminDisplayName?.textContent || "Prompt Ghor Team",
        createdAt: serverTimestamp()
      });

      await sendUserNotification(resolvedUid, {
        type: "verification_rejected",
        title: "Verification Request Rejected & Refunded",
        message: shouldRefund
          ? `Your verification request was rejected and $${validFeeUsd.toFixed(2)} has been refunded to your wallet. Reason: ${reason}`
          : `Your verification request was rejected. Reason: ${reason}`,
        link: "verification.html"
      });

      await deleteDoc(reqRef);
    }

    await loadVerificationRequests();
  } catch (err) {
    console.error("Error updating verification status:", err);
    alert("Action failed. Check console or Firestore permissions.");
    buttons.forEach((b) => (b.disabled = false));
  }
}

verifyRequestsList?.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const action = btn.getAttribute("data-action");
  const reqId = btn.getAttribute("data-id");
  const uid = btn.getAttribute("data-uid");
  await handleDecision(action, reqId, uid);
});

filterButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    filterButtons.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeFilter = btn.getAttribute("data-filter") || "all";
    renderRequests();
  });
});

verifySearchInput?.addEventListener("input", (e) => {
  searchQuery = e.target.value || "";
  renderRequests();
});

refreshVerifyBtn?.addEventListener("click", async () => {
  await loadVerificationRequests();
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

    currentAdminUser = user;
    const label = adminData.name || adminData.displayName || user.email || "Admin";
    if (adminDisplayName) adminDisplayName.textContent = label;
    adminProfileChip?.classList.remove("hidden");

    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");
    await loadVerificationRequests();
  } catch (err) {
    console.error("Admin guard error:", err);
    await kickOutUnauthorized(true);
  }
});
