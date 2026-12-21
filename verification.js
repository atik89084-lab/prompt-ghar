window.__pgVerifyJsLoaded = true;

import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  doc,
  onSnapshot,
  collection,
  addDoc,
  query,
  where,
  getDocs,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const VERIFICATION_FEE_USD = 1;
const VERIFICATION_DURATION_DAYS = 30;
const VERIFICATION_DURATION_MS = VERIFICATION_DURATION_DAYS * 24 * 60 * 60 * 1000;
const USD_TO_BDT = 133;

const openDrawerBtn = document.getElementById("verifyMenuBtn");
const closeDrawerBtn = document.getElementById("closeVerifyDrawerBtn");
const sideDrawer = document.getElementById("verifySideDrawer");

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const verifyStatusBadge = document.getElementById("verifyStatusBadge");
const verifyPreviewAvatar = document.getElementById("verifyPreviewAvatar");
const verifyPreviewInitial = document.getElementById("verifyPreviewInitial");
const verifyPreviewName = document.getElementById("verifyPreviewName");
const verifyPreviewCategory = document.getElementById("verifyPreviewCategory");

const verifyFormCard = document.getElementById("verifyFormCard");
const verificationForm = document.getElementById("verificationForm");
const verifyFullName = document.getElementById("verifyFullName");
const verifyCategory = document.getElementById("verifyCategory");
const verifyProofLink = document.getElementById("verifyProofLink");
const verifyNote = document.getElementById("verifyNote");
const verifyProcessAnim = document.getElementById("verifyProcessAnim");
const verifyAnimSpinner = document.getElementById("verifyAnimSpinner");
const verifyAnimTitle = document.getElementById("verifyAnimTitle");
const verifyAnimSub = document.getElementById("verifyAnimSub");
const submitVerifyBtn = document.getElementById("submitVerifyBtn");
const submitVerifyBtnLabel = document.getElementById("submitVerifyBtnLabel");
const verifyStatusText = document.getElementById("verifyStatusText");
const myRequestsList = document.getElementById("myVerificationRequestsList");

let currentUser = null;
let currentUserDoc = null;
let unsubUserDoc = null;
let myRequests = [];
let hasSyncedNameInput = false;
let animResetTimer = null;

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getResolvedDisplayName(user, docData) {
  const fromDocDisplayName =
    typeof docData?.displayName === "string" ? docData.displayName.trim() : "";
  if (fromDocDisplayName) return fromDocDisplayName;

  const fromDocName = typeof docData?.name === "string" ? docData.name.trim() : "";
  if (fromDocName) return fromDocName;

  const fromAuth = typeof user?.displayName === "string" ? user.displayName.trim() : "";
  if (fromAuth) return fromAuth;

  const fromEmail = user?.email ? user.email.split("@")[0].trim() : "";
  return fromEmail || "Member";
}

function setStatusMessage(msg = "", isError = false) {
  if (!verifyStatusText) return;
  verifyStatusText.textContent = msg;
  verifyStatusText.style.color = isError ? "#f87171" : "var(--gold, #f5b041)";
}

function setSubmitAnimationState(state, title = "", sub = "") {
  if (animResetTimer) {
    clearTimeout(animResetTimer);
    animResetTimer = null;
  }

  if (!verifyProcessAnim) return;

  if (state === "idle") {
    verifyProcessAnim.classList.add("hidden");
    verifyProcessAnim.classList.remove("success-anim");
    verifyFormCard?.classList.remove("submitting-glow");
    if (verifyAnimSpinner) verifyAnimSpinner.innerHTML = "";
    return;
  }

  verifyProcessAnim.classList.remove("hidden");

  if (state === "submitting") {
    verifyProcessAnim.classList.remove("success-anim");
    verifyFormCard?.classList.add("submitting-glow");
    if (verifyAnimSpinner) verifyAnimSpinner.innerHTML = "";
    if (verifyAnimTitle) {
      verifyAnimTitle.textContent = title || "Submitting Verification Request...";
    }
    if (verifyAnimSub) {
      verifyAnimSub.textContent = sub || "Checking your $1 wallet balance and sending request.";
    }
    return;
  }

  if (state === "success") {
    verifyProcessAnim.classList.add("success-anim");
    verifyFormCard?.classList.remove("submitting-glow");
    if (verifyAnimSpinner) {
      verifyAnimSpinner.innerHTML = `<i class="fa-solid fa-check"></i>`;
    }
    if (verifyAnimTitle) {
      verifyAnimTitle.textContent = title || "Verification Request Submitted!";
    }
    if (verifyAnimSub) {
      verifyAnimSub.textContent = sub || "Your 1-month request is now under Prompt Ghor team review.";
    }
    animResetTimer = setTimeout(() => {
      setSubmitAnimationState("idle");
    }, 3200);
  }
}

function ensureThemeAlertStyles() {
  if (document.getElementById("pgVerifyAlertPopupStyles")) return;
  const style = document.createElement("style");
  style.id = "pgVerifyAlertPopupStyles";
  style.textContent = `
    .pg-verify-popup-backdrop {
      position: fixed;
      inset: 0;
      z-index: 220;
      background: rgba(5, 5, 10, 0.78);
      backdrop-filter: blur(5px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      animation: pgFadeIn 0.18s ease;
    }
    .pg-verify-popup-backdrop.hidden {
      display: none;
    }
    .pg-verify-popup-card {
      width: 100%;
      max-width: 400px;
      background: linear-gradient(155deg, rgba(30, 29, 44, 0.99), rgba(15, 15, 22, 0.99));
      border: 1px solid rgba(245, 176, 65, 0.45);
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.06);
      border-radius: 18px;
      padding: 20px 18px;
      text-align: center;
      display: flex;
      flex-direction: column;
      gap: 10px;
      animation: pgPopScale 0.2s ease;
    }
    .pg-verify-popup-icon {
      width: 48px;
      height: 48px;
      margin: 0 auto;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.25rem;
      background: rgba(248, 113, 113, 0.14);
      color: #f87171;
      border: 1px solid rgba(248, 113, 113, 0.35);
    }
    .pg-verify-popup-icon.gold {
      background: rgba(245, 176, 65, 0.16);
      color: var(--gold, #f5b041);
      border: 1px solid rgba(245, 176, 65, 0.42);
    }
    .pg-verify-popup-title {
      margin: 0;
      font-size: 1.05rem;
      font-weight: 800;
      color: var(--text-main, #f9fafb);
    }
    .pg-verify-popup-desc {
      margin: 0;
      font-size: 0.84rem;
      color: var(--text-muted, #9ca3af);
      line-height: 1.5;
    }
    .pg-verify-popup-actions {
      margin-top: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .pg-verify-popup-btn {
      padding: 9px 15px;
      border-radius: 10px;
      font-size: 0.83rem;
      font-weight: 800;
      cursor: pointer;
      text-decoration: none;
      border: none;
      font-family: inherit;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .pg-verify-popup-btn.primary {
      background: linear-gradient(135deg, #f5b041, #e09222);
      color: #121218;
    }
    .pg-verify-popup-btn.secondary {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: var(--text-main, #f9fafb);
    }
    @keyframes pgFadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    @keyframes pgPopScale {
      from { opacity: 0; transform: scale(0.94); }
      to { opacity: 1; transform: scale(1); }
    }
  `;
  document.head.appendChild(style);
}

function showThemeAlertPopup({
  title = "Alert",
  message = "",
  variant = "danger",
  showWalletBtn = false
}) {
  ensureThemeAlertStyles();
  document.getElementById("pgVerifyAlertPopup")?.remove();

  const backdrop = document.createElement("div");
  backdrop.id = "pgVerifyAlertPopup";
  backdrop.className = "pg-verify-popup-backdrop";
  backdrop.setAttribute("role", "alertdialog");
  backdrop.setAttribute("aria-modal", "true");

  const iconClass =
    variant === "gold" ? "fa-solid fa-wallet" : "fa-solid fa-triangle-exclamation";
  const iconVariantClass = variant === "gold" ? "gold" : "";

  backdrop.innerHTML = `
    <div class="pg-verify-popup-card">
      <div class="pg-verify-popup-icon ${iconVariantClass}">
        <i class="${iconClass}"></i>
      </div>
      <h3 class="pg-verify-popup-title">${escapeHtml(title)}</h3>
      <p class="pg-verify-popup-desc">${escapeHtml(message)}</p>
      <div class="pg-verify-popup-actions">
        ${
          showWalletBtn
            ? `<a href="topup.html" class="pg-verify-popup-btn primary"><i class="fa-solid fa-circle-plus"></i><span>Top Up Wallet</span></a>`
            : ""
        }
        <button type="button" id="pgVerifyPopupCloseBtn" class="pg-verify-popup-btn secondary">OK</button>
      </div>
    </div>
  `;

  function closePopup() {
    backdrop.remove();
  }

  backdrop.querySelector("#pgVerifyPopupCloseBtn")?.addEventListener("click", closePopup);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closePopup();
  });

  document.body.appendChild(backdrop);
}

function getWalletBalanceUsd(docData) {
  if (!docData) return 0;
  const raw =
    docData.walletBalance ??
    docData.balance ??
    docData.usdBalance ??
    docData.walletUsd ??
    0;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function toTimestampMs(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return Number.isFinite(ts) ? ts : 0;
  if (typeof ts?.toMillis === "function") return ts.toMillis();
  if (typeof ts?.seconds === "number") return ts.seconds * 1000;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDate(ts) {
  const ms = toTimestampMs(ts);
  if (!ms || ms <= 0) return "Just now";
  return new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatRemainingDaysHours(expiryMs) {
  const ms = Number(expiryMs) || 0;
  const diff = ms - Date.now();
  if (diff <= 0) return "0 days 0 hours left";
  const totalHours = Math.floor(diff / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const dayLabel = days === 1 ? "day" : "days";
  const hourLabel = hours === 1 ? "hour" : "hours";
  return `${days} ${dayLabel} ${hours} ${hourLabel} left`;
}

function getActiveVerificationExpiryMs(docData, requestsList = []) {
  const now = Date.now();
  let maxExpiry = 0;

  const docExpiry = toTimestampMs(
    docData?.verifiedUntil ?? docData?.verificationExpiresAt ?? docData?.badgeExpiresAt
  );
  if (docExpiry > now) {
    maxExpiry = Math.max(maxExpiry, docExpiry);
  }

  const docVerifiedAt = toTimestampMs(docData?.verifiedAt ?? docData?.approvedAt);
  if ((docData?.verified === true || docData?.isVerified === true) && docVerifiedAt > 0) {
    const derivedDocExp = docVerifiedAt + VERIFICATION_DURATION_MS;
    if (derivedDocExp > now) {
      maxExpiry = Math.max(maxExpiry, derivedDocExp);
    } else if (!docExpiry) {
      maxExpiry = Math.max(maxExpiry, derivedDocExp);
    }
  }

  (Array.isArray(requestsList) ? requestsList : []).forEach((req) => {
    if (String(req?.status || "").toLowerCase() !== "approved") return;
    const explicitExp = toTimestampMs(
      req?.expiresAt ?? req?.verifiedUntil ?? req?.validUntil
    );
    if (explicitExp > 0) {
      maxExpiry = Math.max(maxExpiry, explicitExp);
      return;
    }
    const baseMs = toTimestampMs(
      req?.approvedAt ?? req?.reviewedAt ?? req?.updatedAt ?? req?.createdAt
    );
    const durDays = Number(req?.durationDays) || VERIFICATION_DURATION_DAYS;
    if (baseMs > 0) {
      maxExpiry = Math.max(maxExpiry, baseMs + durDays * 24 * 60 * 60 * 1000);
    }
  });

  return maxExpiry;
}

function hasActiveOneMonthPeriod() {
  const expiryMs = getActiveVerificationExpiryMs(currentUserDoc, myRequests);
  return expiryMs > Date.now();
}

function updateLivePreview() {
  const resolvedName = getResolvedDisplayName(currentUser, currentUserDoc);
  const nameVal = (verifyFullName?.value || "").trim() || resolvedName || "Your Display Name";
  const catVal = (verifyCategory?.value || "Prompt Creator").trim();
  const photoUrl = currentUserDoc?.photo || currentUserDoc?.photoURL || currentUser?.photoURL || "";
  const feeBdt = (VERIFICATION_FEE_USD * USD_TO_BDT).toLocaleString("en-US");

  if (verifyPreviewName) verifyPreviewName.textContent = nameVal;
  if (verifyPreviewCategory) {
    verifyPreviewCategory.textContent = `${catVal} • $${VERIFICATION_FEE_USD.toFixed(2)} for 1 Month (${feeBdt} BDT)`;
  }

  if (verifyPreviewAvatar) {
    if (photoUrl) {
      verifyPreviewAvatar.innerHTML = `<img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(nameVal)}" />`;
    } else {
      const initial = nameVal.charAt(0).toUpperCase() || "A";
      verifyPreviewAvatar.innerHTML = `<span id="verifyPreviewInitial">${escapeHtml(initial)}</span>`;
      if (verifyPreviewInitial) verifyPreviewInitial.textContent = initial;
    }
  }
}

function isAccountVerified() {
  if (hasActiveOneMonthPeriod()) return true;
  const hasExplicitExpiry = Boolean(
    toTimestampMs(
      currentUserDoc?.verifiedUntil ??
        currentUserDoc?.verificationExpiresAt ??
        currentUserDoc?.badgeExpiresAt
    ) ||
      (Array.isArray(myRequests) &&
        myRequests.some(
          (r) =>
            String(r?.status || "").toLowerCase() === "approved" &&
            toTimestampMs(r?.expiresAt ?? r?.verifiedUntil ?? r?.validUntil) > 0
        ))
  );
  if (hasExplicitExpiry) return false;
  return Boolean(currentUserDoc?.verified === true || currentUserDoc?.isVerified === true);
}

function hasPendingRequest() {
  return myRequests.some((r) => String(r.status || "pending").toLowerCase() === "pending");
}

function syncVerificationStatusUI() {
  const activeOneMonth = hasActiveOneMonthPeriod();
  const verified = isAccountVerified();
  const pending = hasPendingRequest();
  const balanceUsd = getWalletBalanceUsd(currentUserDoc);
  const expiryMs = getActiveVerificationExpiryMs(currentUserDoc, myRequests);
  const remainingText = expiryMs > Date.now() ? formatRemainingDaysHours(expiryMs) : "";

  if (verifyStatusBadge) {
    verifyStatusBadge.className = "verify-status-chip";
    if (activeOneMonth || verified) {
      verifyStatusBadge.classList.add("verified");
      verifyStatusBadge.innerHTML = remainingText
        ? `<i class="fa-solid fa-circle-check"></i><span>Verified (${escapeHtml(remainingText)})</span>`
        : `<i class="fa-solid fa-circle-check"></i><span>Verified (1 Month)</span>`;
    } else if (pending) {
      verifyStatusBadge.classList.add("pending");
      verifyStatusBadge.innerHTML = `<i class="fa-solid fa-hourglass-half"></i><span>Pending Review</span>`;
    } else {
      verifyStatusBadge.classList.add("unverified");
      verifyStatusBadge.innerHTML = `<i class="fa-regular fa-circle"></i><span>Unverified</span>`;
    }
  }

  if (submitVerifyBtn) {
    if (!currentUser) {
      submitVerifyBtn.disabled = false;
      if (submitVerifyBtnLabel) submitVerifyBtnLabel.textContent = "Log In to Apply";
      return;
    }

    if (activeOneMonth || verified) {
      submitVerifyBtn.disabled = true;
      if (submitVerifyBtnLabel) {
        submitVerifyBtnLabel.textContent = remainingText
          ? `Verified (${remainingText})`
          : "Verified for 1 Month";
      }
      return;
    }

    if (pending) {
      submitVerifyBtn.disabled = true;
      if (submitVerifyBtnLabel) submitVerifyBtnLabel.textContent = "Request Under Review";
      return;
    }

    submitVerifyBtn.disabled = false;
    if (submitVerifyBtnLabel) {
      submitVerifyBtnLabel.textContent = `Submit Request ($${VERIFICATION_FEE_USD.toFixed(2)} / 1 Month)`;
    }
  }

  if (currentUser && !activeOneMonth && !verified && !pending && !verifyStatusText?.textContent) {
    setStatusMessage(
      `Wallet Balance: $${balanceUsd.toFixed(2)} • Plan: $${VERIFICATION_FEE_USD.toFixed(2)} for 1 Month`,
      false
    );
  } else if (currentUser && activeOneMonth && expiryMs > Date.now()) {
    setStatusMessage(
      `Verified • ${remainingText} (until ${formatDate(expiryMs)}). You can reapply after expiry.`,
      false
    );
  }
}
function renderMyRequests() {
  if (!myRequestsList) return;

  if (!currentUser) {
    myRequestsList.innerHTML = `<div class="verify-sub">Sign in to view your verification request history.</div>`;
    return;
  }

  if (!myRequests.length) {
    myRequestsList.innerHTML = `<div class="verify-sub">You haven't submitted any verification request yet.</div>`;
    return;
  }

  myRequestsList.innerHTML = myRequests
    .map((req) => {
      const st = String(req.status || "pending").toLowerCase();
      const badgeClass = st === "approved" ? "verified" : st === "rejected" ? "unverified" : "pending";
      const reqExpMs = toTimestampMs(req?.expiresAt ?? req?.verifiedUntil ?? req?.validUntil);
      const fallbackExpMs =
        reqExpMs > 0
          ? reqExpMs
          : toTimestampMs(req?.approvedAt ?? req?.reviewedAt ?? req?.updatedAt ?? req?.createdAt) +
            (Number(req?.durationDays) || VERIFICATION_DURATION_DAYS) * 24 * 60 * 60 * 1000;
      const remainingLabel =
        st === "approved" && fallbackExpMs > Date.now()
          ? `Approved (${formatRemainingDaysHours(fallbackExpMs)})`
          : st === "approved"
          ? "Approved (1 Month)"
          : st === "rejected"
          ? "Rejected"
          : "Pending";

      return `
        <div class="verify-history-item">
          <div>
            <strong>${escapeHtml(req.fullName || "Member")}</strong> • <span>${escapeHtml(req.category || "Creator")}</span>
            <div class="verify-sub" style="margin-top:4px;">${escapeHtml(req.note || "")}</div>
            ${req.rejectReason ? `<div style="color:#f87171; margin-top:4px;">Reason: ${escapeHtml(req.rejectReason)}</div>` : ""}
            <div class="verify-sub" style="margin-top:4px;">Submitted: ${escapeHtml(formatDate(req.createdAt))} • Plan: 1 Month ($1)${st === "approved" && fallbackExpMs > Date.now() ? ` • ${escapeHtml(formatRemainingDaysHours(fallbackExpMs))}` : ""}</div>
          </div>
          <span class="verify-status-chip ${badgeClass}">${escapeHtml(remainingLabel)}</span>
        </div>
      `;
    })
    .join("");
}

async function loadMyVerificationRequests(uid) {
  if (!uid) {
    myRequests = [];
    renderMyRequests();
    syncVerificationStatusUI();
    return;
  }

  try {
    const q = query(collection(db, "verificationRequests"), where("userId", "==", uid));
    const snap = await getDocs(q);
    myRequests = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
    myRequests.sort((a, b) => {
      const aMs = toTimestampMs(a.createdAt);
      const bMs = toTimestampMs(b.createdAt);
      return bMs - aMs;
    });
  } catch (err) {
    console.warn("Could not load verification requests:", err);
    myRequests = [];
  }

  renderMyRequests();
  syncVerificationStatusUI();
}

verificationForm?.addEventListener("submit", async (e) => {
  e.preventDefault();

  if (!currentUser) {
    showThemeAlertPopup({
      title: "Login Required",
      message: "Please log in to your account before applying for verification.",
      variant: "danger",
      showWalletBtn: false
    });
    setStatusMessage("Please log in first to submit a verification request.", true);
    return;
  }

  if (hasPendingRequest()) {
    showThemeAlertPopup({
      title: "Request Already Submitted",
      message: "You have already submitted a verification request and it is currently under review. You cannot submit another request right now.",
      variant: "gold",
      showWalletBtn: false
    });
    setStatusMessage("You already have a pending verification request.", true);
    return;
  }

  if (hasActiveOneMonthPeriod() || isAccountVerified()) {
    const expiryMs = getActiveVerificationExpiryMs(currentUserDoc, myRequests);
    const remStr = expiryMs > Date.now() ? formatRemainingDaysHours(expiryMs) : "";
    const expiryText = expiryMs > Date.now()
      ? `Your 1-month verification is active (${remStr}, until ${formatDate(expiryMs)}). You cannot apply again until the 1-month period ends.`
      : "Your 1-month verification period is currently active. You cannot apply again until the 1-month period ends.";

    showThemeAlertPopup({
      title: "1-Month Period Active",
      message: expiryText,
      variant: "gold",
      showWalletBtn: false
    });
    setStatusMessage(expiryText, true);
    return;
  }

  const currentBalance = getWalletBalanceUsd(currentUserDoc);
  if (currentBalance < VERIFICATION_FEE_USD) {
    showThemeAlertPopup({
      title: "Insufficient Wallet Balance",
      message: `Verification costs $${VERIFICATION_FEE_USD.toFixed(2)} for 1 month. Your current wallet balance is $${currentBalance.toFixed(2)}. Please top up your wallet first.`,
      variant: "danger",
      showWalletBtn: true
    });
    setStatusMessage(
      `Insufficient balance ($${currentBalance.toFixed(2)}). Need $${VERIFICATION_FEE_USD.toFixed(2)} for 1 month.`,
      true
    );
    return;
  }

  const fullName = (verifyFullName?.value || "").trim();
  const category = (verifyCategory?.value || "Prompt Creator").trim();
  const proofLink = (verifyProofLink?.value || "").trim();
  const note = (verifyNote?.value || "").trim();

  if (!fullName || !note) {
    showThemeAlertPopup({
      title: "Missing Information",
      message: "Please enter your display name and why your account should be verified.",
      variant: "danger",
      showWalletBtn: false
    });
    setStatusMessage("Please fill out all required fields.", true);
    return;
  }

  if (submitVerifyBtn) submitVerifyBtn.disabled = true;
  if (submitVerifyBtnLabel) submitVerifyBtnLabel.textContent = "Submitting...";
  setSubmitAnimationState(
    "submitting",
    "Submitting Verification Request...",
    `Deducting $${VERIFICATION_FEE_USD.toFixed(2)} (1-month plan) and sending request.`
  );
  setStatusMessage("Checking wallet balance and submitting 1-month request...", false);

  try {
    const userRef = doc(db, "users", currentUser.uid);

    await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error("USER_DOC_MISSING");
      }
      const latestData = userSnap.data() || {};
      const latestBalance = getWalletBalanceUsd(latestData);

      if (latestBalance < VERIFICATION_FEE_USD) {
        throw new Error("INSUFFICIENT_BALANCE");
      }

      const nextBalance = Number((latestBalance - VERIFICATION_FEE_USD).toFixed(2));
      const nextBalanceBdt = Number((nextBalance * USD_TO_BDT).toFixed(2));
      const currentHeld = Number(latestData.verificationHeldUsd ?? latestData.heldUsd ?? 0) || 0;
      const nextHeld = Number((currentHeld + VERIFICATION_FEE_USD).toFixed(2));

      const updatePayload = {
        walletBalance: nextBalance,
        walletBalanceBdt: nextBalanceBdt,
        verificationHeldUsd: nextHeld
      };
      if (typeof latestData.balance === "number") {
        updatePayload.balance = nextBalance;
      }
      if (typeof latestData.usdBalance === "number") {
        updatePayload.usdBalance = nextBalance;
      }
      if (typeof latestData.walletUsd === "number") {
        updatePayload.walletUsd = nextBalance;
      }
      if (typeof latestData.walletBalanceCents === "number") {
        updatePayload.walletBalanceCents = Math.max(0, Math.round(nextBalance * 100));
      }
      tx.update(userRef, updatePayload);
    });

    await addDoc(collection(db, "verificationRequests"), {
      userId: currentUser.uid,
      userEmail: currentUser.email || "",
      fullName,
      category,
      proofLink,
      note,
      feeUsd: VERIFICATION_FEE_USD,
      heldUsd: VERIFICATION_FEE_USD,
      durationDays: VERIFICATION_DURATION_DAYS,
      planLabel: "1 Month",
      status: "pending",
      refunded: false,
      settled: false,
      createdAt: serverTimestamp()
    });

    if (verifyNote) verifyNote.value = "";
    if (verifyProofLink) verifyProofLink.value = "";

    setSubmitAnimationState(
      "success",
      "Verification Request Submitted!",
      `$${VERIFICATION_FEE_USD.toFixed(2)} (1 month) deducted. Prompt Ghor team will review your request.`
    );
    setStatusMessage(
      `Request submitted! $${VERIFICATION_FEE_USD.toFixed(2)} (1-month plan) deducted from wallet.`,
      false
    );
    showThemeAlertPopup({
      title: "Request Submitted",
      message: "Your 1-month verification request ($1) has been submitted for Prompt Ghor team review.",
      variant: "gold",
      showWalletBtn: false
    });

    await loadMyVerificationRequests(currentUser.uid);
  } catch (err) {
    console.error("Verification submit error:", err);
    setSubmitAnimationState("idle");

    if (err?.message === "INSUFFICIENT_BALANCE") {
      const balNow = getWalletBalanceUsd(currentUserDoc);
      showThemeAlertPopup({
        title: "Insufficient Wallet Balance",
        message: `Your wallet balance ($${balNow.toFixed(2)}) is less than the required $${VERIFICATION_FEE_USD.toFixed(2)} for 1 month.`,
        variant: "danger",
        showWalletBtn: true
      });
      setStatusMessage("Insufficient wallet balance to submit request.", true);
    } else {
      showThemeAlertPopup({
        title: "Submission Failed",
        message: "Could not complete your verification request. Please check your connection or Firestore rules.",
        variant: "danger",
        showWalletBtn: false
      });
      setStatusMessage("Failed to submit verification request.", true);
    }
    syncVerificationStatusUI();
  }
});

verifyFullName?.addEventListener("input", updateLivePreview);
verifyCategory?.addEventListener("change", updateLivePreview);

function applyHeaderAndDrawerAuth(user, docData) {
  const displayName = getResolvedDisplayName(user, docData);
  const photo = docData?.photo || docData?.photoURL || user?.photoURL || "";

  if (user) {
    guestActions?.classList.add("hidden");
    userActions?.classList.remove("hidden");
    drawerLogoutBtn?.classList.remove("hidden");

    if (headerUserName) headerUserName.textContent = displayName;
    if (verifyFullName && (!hasSyncedNameInput || !verifyFullName.value.trim())) {
      verifyFullName.value = displayName;
      hasSyncedNameInput = true;
    }

    if (headerAvatar) {
      if (photo) {
        headerAvatar.src = photo;
        headerAvatar.classList.remove("hidden");
        headerProfileFallbackIcon?.classList.add("hidden");
      } else {
        headerAvatar.src = "";
        headerAvatar.classList.add("hidden");
        headerProfileFallbackIcon?.classList.remove("hidden");
      }
    }
  } else {
    hasSyncedNameInput = false;
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    drawerLogoutBtn?.classList.add("hidden");

    if (headerAvatar) {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
    }
    headerProfileFallbackIcon?.classList.remove("hidden");
  }

  updateLivePreview();
}

async function handleLogout() {
  try {
    await logoutUser();
    window.location.href = "login.html";
  } catch (err) {
    console.error("Logout failed:", err);
  }
}

logoutBtn?.addEventListener("click", handleLogout);
drawerLogoutBtn?.addEventListener("click", handleLogout);

openDrawerBtn?.addEventListener("click", () => {
  sideDrawer?.classList.remove("hidden");
});
closeDrawerBtn?.addEventListener("click", () => {
  sideDrawer?.classList.add("hidden");
});
sideDrawer?.addEventListener("click", (e) => {
  if (e.target === sideDrawer) sideDrawer.classList.add("hidden");
});

watchAuth(async (user) => {
  currentUser = user || null;
  currentUserDoc = null;

  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }

  if (user) {
    applyHeaderAndDrawerAuth(user, null);
    unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
      currentUserDoc = snap.exists() ? snap.data() || {} : {};
      applyHeaderAndDrawerAuth(user, currentUserDoc);
      syncVerificationStatusUI();
    });
    await loadMyVerificationRequests(user.uid);
  } else {
    applyHeaderAndDrawerAuth(null, null);
    await loadMyVerificationRequests(null);
  }
});

import "./notif-badge.js";
import "./notif-alert.js";
