import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01; // 1 Star = 1 cent ($0.01) => 100 Stars = $1.00
const MIN_WITHDRAW_USD = 1;
const MIN_WITHDRAW_STARS = Math.round(MIN_WITHDRAW_USD / STAR_VALUE_USD);
const PAYMENT_DOC_REF = doc(db, "settings", "paymentMethods");

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const withdrawWalletUsdDisplay = document.getElementById("withdrawWalletUsdDisplay");
const withdrawWalletBdtSub = document.getElementById("withdrawWalletBdtSub");
const withdrawStarCountDisplay = document.getElementById("withdrawStarCountDisplay");

const withdrawFormCard = document.getElementById("withdrawFormCard");
const withdrawMethodsStatusGrid = document.getElementById("withdrawMethodsStatusGrid");
const withdrawAvailabilityNotice = document.getElementById("withdrawAvailabilityNotice");

const withdrawQuickGrid = document.getElementById("withdrawQuickGrid");
const withdrawUsdInput = document.getElementById("withdrawUsdInput");
const withdrawMethodSelect = document.getElementById("withdrawMethodSelect");
const withdrawReceiverInput = document.getElementById("withdrawReceiverInput");

const withdrawQuoteUsd = document.getElementById("withdrawQuoteUsd");
const withdrawQuoteBdt = document.getElementById("withdrawQuoteBdt");

const withdrawProcessAnim = document.getElementById("withdrawProcessAnim");
const withdrawAnimSpinner = document.getElementById("withdrawAnimSpinner");
const withdrawAnimTitle = document.getElementById("withdrawAnimTitle");
const withdrawAnimSub = document.getElementById("withdrawAnimSub");

const submitWithdrawBtn = document.getElementById("submitWithdrawBtn");
const submitWithdrawBtnLabel = document.getElementById("submitWithdrawBtnLabel");
const withdrawStatusText = document.getElementById("withdrawStatusText");

let currentUser = null;
let currentUserDoc = null;
let unsubUserDoc = null;
let paymentChannels = [];
let selectedQuickUsd = MIN_WITHDRAW_USD;
let isSubmittingWithdraw = false;
let animResetTimer = null;

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setWithdrawStatus(msg = "", type = "") {
  if (!withdrawStatusText) return;
  withdrawStatusText.textContent = msg;
  withdrawStatusText.className = "status-text";
  if (type) withdrawStatusText.classList.add(type);
}

function setAvailabilityNotice(msg = "", type = "") {
  if (!withdrawAvailabilityNotice) return;
  withdrawAvailabilityNotice.textContent = msg;
  withdrawAvailabilityNotice.className = "status-text";
  withdrawAvailabilityNotice.style.marginTop = "6px";
  if (type) withdrawAvailabilityNotice.classList.add(type);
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

function resolvePurchasedStars(userData = {}) {
  const val = Number(userData.purchasedStars ?? 0);
  return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
}

function resolveEarnedStars(userData = {}) {
  if (typeof userData.earnedStars === "number" || typeof userData.earnedStars === "string") {
    const explicitEarned = Number(userData.earnedStars);
    return Number.isFinite(explicitEarned) && explicitEarned > 0 ? Math.floor(explicitEarned) : 0;
  }
  const totalStars = Number(userData.stars ?? userData.starBalance ?? userData.starCount ?? 0);
  const purchased = resolvePurchasedStars(userData);
  const fallbackEarned = totalStars - purchased;
  return Number.isFinite(fallbackEarned) && fallbackEarned > 0 ? Math.floor(fallbackEarned) : 0;
}

function resolveTotalStars(userData = {}) {
  const purchased = resolvePurchasedStars(userData);
  const earned = resolveEarnedStars(userData);
  const explicitTotal = Number(userData.stars ?? userData.starBalance ?? userData.starCount ?? 0);
  const computed = purchased + earned;
  return Math.max(computed, Number.isFinite(explicitTotal) && explicitTotal > 0 ? Math.floor(explicitTotal) : 0);
}

function starsToUsd(stars) {
  const count = Math.max(0, Math.floor(Number(stars) || 0));
  return Number((count * STAR_VALUE_USD).toFixed(2));
}

function usdToStarsRequired(usdAmount) {
  const num = Number(usdAmount) || 0;
  if (num <= 0) return 0;
  return Math.ceil(Number((num / STAR_VALUE_USD).toFixed(6)));
}

function renderBalanceAndStars(userData = null) {
  if (!currentUser) {
    if (withdrawWalletUsdDisplay) withdrawWalletUsdDisplay.textContent = "$0.00";
    if (withdrawWalletBdtSub) {
      withdrawWalletBdtSub.textContent = `Earned Stars Only • 0 BDT • 1 Star = $0.01 • Rate: $1 = ${USD_TO_BDT} BDT • Min: $1.00 (${MIN_WITHDRAW_STARS} Stars)`;
    }
    if (withdrawStarCountDisplay) withdrawStarCountDisplay.textContent = "0";
    return;
  }

  const earnedCount = resolveEarnedStars(userData || {});
  const purchasedCount = resolvePurchasedStars(userData || {});
  const withdrawableUsd = starsToUsd(earnedCount);
  const withdrawableBdt = Number((withdrawableUsd * USD_TO_BDT).toFixed(2));

  if (withdrawWalletUsdDisplay) withdrawWalletUsdDisplay.textContent = formatUsd(withdrawableUsd);
  if (withdrawWalletBdtSub) {
    withdrawWalletBdtSub.textContent = `Earned Stars Only • ${formatBdt(withdrawableBdt)} • Purchased: ${purchasedCount.toLocaleString("en-US")} (Locked) • Min $1.00 (${MIN_WITHDRAW_STARS} Earned Stars)`;
  }
  if (withdrawStarCountDisplay) {
    withdrawStarCountDisplay.textContent = `${earnedCount.toLocaleString("en-US")} Earned`;
  }
}

function getActiveUsdAmount() {
  const rawInput = withdrawUsdInput?.value?.trim() || "";
  if (rawInput !== "") {
    const num = Number(rawInput);
    return Number.isFinite(num) ? Number(num.toFixed(2)) : 0;
  }
  return Number(selectedQuickUsd) || 0;
}

function refreshQuoteDisplay() {
  const rawInput = withdrawUsdInput?.value?.trim() || "";
  const usdVal = getActiveUsdAmount();

  if (rawInput !== "" && (!Number.isFinite(usdVal) || usdVal < MIN_WITHDRAW_USD)) {
    if (withdrawQuoteUsd) {
      withdrawQuoteUsd.textContent = `Withdraw: ${formatUsd(Math.max(0, usdVal))} (Min required: ${formatUsd(MIN_WITHDRAW_USD)})`;
    }
    if (withdrawQuoteBdt) {
      withdrawQuoteBdt.textContent = `Minimum withdraw is ${formatUsd(MIN_WITHDRAW_USD)} (${MIN_WITHDRAW_STARS} Earned Stars)`;
    }
    return;
  }

  const safeUsd = usdVal >= MIN_WITHDRAW_USD ? usdVal : MIN_WITHDRAW_USD;
  const requiredStars = Math.max(MIN_WITHDRAW_STARS, usdToStarsRequired(safeUsd));
  const actualUsdFromStars = starsToUsd(requiredStars);
  const bdtVal = Number((actualUsdFromStars * USD_TO_BDT).toFixed(2));

  if (withdrawQuoteUsd) {
    withdrawQuoteUsd.textContent = `Withdraw: ${formatUsd(actualUsdFromStars)} (${requiredStars.toLocaleString("en-US")} Earned Stars • Min $1.00)`;
  }
  if (withdrawQuoteBdt) {
    withdrawQuoteBdt.textContent = `You Receive: ${formatBdt(bdtVal)}`;
  }
}

function isUnavailableText(val = "") {
  const clean = String(val || "").trim().toLowerCase().replace(/[_-]+/g, " ");
  return (
    !clean ||
    clean === "not available" ||
    clean === "unavailable" ||
    clean === "n/a" ||
    clean === "na" ||
    clean === "none" ||
    clean === "disabled" ||
    clean === "inactive" ||
    clean === "closed"
  );
}

function normalizeChannel(raw = {}, idx = 0) {
  const label = String(raw.name || raw.label || raw.provider || raw.method || `Method ${idx + 1}`).trim();
  const number = String(
    raw.number ?? raw.account ?? raw.wallet ?? raw.accountNumber ?? raw.phone ?? ""
  ).trim();
  const instruction = String(
    raw.instruction || raw.note || (label ? `Send Money to this number (${label})` : "Send Money to this number")
  ).trim();

  const unavailableByText = isUnavailableText(number);
  const available =
    raw.available === false || raw.active === false || raw.enabled === false
      ? false
      : !unavailableByText;

  return {
    id: `${label}__${idx}`,
    label,
    number,
    instruction,
    available,
    reason: available ? instruction : "Not Available"
  };
}

function renderPaymentChannelsUI() {
  if (withdrawMethodsStatusGrid) {
    if (!paymentChannels.length) {
      withdrawMethodsStatusGrid.innerHTML = `
        <div class="method-status-tile is-unavailable">
          <div class="method-tile-top">
            <span>No Methods</span>
            <span class="method-avail-badge not-available">Not Available</span>
          </div>
          <div class="method-tile-sub">Not Available — no withdrawal methods set in admin.</div>
        </div>
      `;
    } else {
      withdrawMethodsStatusGrid.innerHTML = paymentChannels
        .map((ch) => {
          const badgeCls = ch.available ? "available" : "not-available";
          const badgeText = ch.available ? "Available" : "Not Available";
          const detailText = ch.available
            ? `${ch.number} • ${ch.instruction}`
            : `Not Available (${ch.number || "Unavailable"})`;

          return `
            <div class="method-status-tile ${ch.available ? "" : "is-unavailable"}">
              <div class="method-tile-top">
                <span>${escapeHTML(ch.label)}</span>
                <span class="method-avail-badge ${badgeCls}">${badgeText}</span>
              </div>
              <div class="method-tile-sub">${escapeHTML(detailText)}</div>
            </div>
          `;
        })
        .join("");
    }
  }

  const anyAvailable = paymentChannels.some((ch) => ch.available);

  if (withdrawMethodSelect) {
    if (!paymentChannels.length) {
      withdrawMethodSelect.innerHTML = `<option value="">Not Available</option>`;
      withdrawMethodSelect.disabled = true;
    } else {
      const prevVal = withdrawMethodSelect.value;
      withdrawMethodSelect.disabled = false;
      withdrawMethodSelect.innerHTML = paymentChannels
        .map((ch) => {
          const suffix = ch.available ? "" : " — Not Available";
          return `<option value="${escapeHTML(ch.id)}" ${ch.available ? "" : "disabled"}>${escapeHTML(ch.label + suffix)}</option>`;
        })
        .join("");

      const validPrev = paymentChannels.find((ch) => ch.id === prevVal && ch.available);
      const firstAvail = paymentChannels.find((ch) => ch.available);
      if (validPrev) {
        withdrawMethodSelect.value = validPrev.id;
      } else if (firstAvail) {
        withdrawMethodSelect.value = firstAvail.id;
      } else {
        withdrawMethodSelect.value = "";
      }
    }
  }

  if (!anyAvailable) {
    setAvailabilityNotice("All payment channels are currently Not Available.", "error");
    if (submitWithdrawBtn) submitWithdrawBtn.disabled = true;
  } else {
    setAvailabilityNotice("", "");
    if (submitWithdrawBtn && !isSubmittingWithdraw) submitWithdrawBtn.disabled = false;
  }
}

function getSelectedChannel() {
  const chosenId = withdrawMethodSelect?.value || "";
  return paymentChannels.find((ch) => ch.id === chosenId) || null;
}

onSnapshot(
  PAYMENT_DOC_REF,
  (snap) => {
    if (snap.exists()) {
      const data = snap.data() || {};
      const list = Array.isArray(data.methods)
        ? data.methods
        : Array.isArray(data.paymentMethods)
        ? data.paymentMethods
        : Array.isArray(data.items)
        ? data.items
        : [];
      paymentChannels = list
        .filter((item) => item && typeof item === "object")
        .map((item, idx) => normalizeChannel(item, idx));
    } else {
      paymentChannels = [];
    }
    renderPaymentChannelsUI();
  },
  (err) => {
    console.error("Failed watching settings/paymentMethods:", err);
    paymentChannels = [];
    renderPaymentChannelsUI();
  }
);
function setWithdrawSubmittingState(active = false, mode = "loading") {
  isSubmittingWithdraw = active;
  if (animResetTimer) {
    clearTimeout(animResetTimer);
    animResetTimer = null;
  }

  if (submitWithdrawBtn) submitWithdrawBtn.disabled = active || !paymentChannels.some((c) => c.available);
  if (withdrawUsdInput) withdrawUsdInput.disabled = active;
  if (withdrawMethodSelect) withdrawMethodSelect.disabled = active || !paymentChannels.some((c) => c.available);
  if (withdrawReceiverInput) withdrawReceiverInput.disabled = active;
  withdrawQuickGrid?.querySelectorAll("button").forEach((b) => {
    b.disabled = active;
  });

  if (active) {
    withdrawFormCard?.classList.add("submitting-glow");
    if (submitWithdrawBtnLabel) submitWithdrawBtnLabel.textContent = "Submitting...";
    if (withdrawProcessAnim) {
      withdrawProcessAnim.classList.remove("hidden");
      withdrawProcessAnim.classList.remove("success-anim");
    }
    if (withdrawAnimSpinner) {
      withdrawAnimSpinner.className = "order-spinner-ring";
      withdrawAnimSpinner.innerHTML = "";
    }
    if (withdrawAnimTitle) withdrawAnimTitle.textContent = "Processing Withdraw Request...";
    if (withdrawAnimSub) {
      withdrawAnimSub.textContent = "Verifying your Earned Stars (1 Star = $0.01) and saving request.";
    }
    return;
  }

  withdrawFormCard?.classList.remove("submitting-glow");
  if (submitWithdrawBtnLabel) submitWithdrawBtnLabel.textContent = "Submit Withdraw Request";

  if (mode === "success") {
    if (withdrawProcessAnim) {
      withdrawProcessAnim.classList.remove("hidden");
      withdrawProcessAnim.classList.add("success-anim");
    }
    if (withdrawAnimSpinner) {
      withdrawAnimSpinner.className = "order-spinner-ring";
      withdrawAnimSpinner.innerHTML = `<i class="fa-solid fa-check"></i>`;
    }
    if (withdrawAnimTitle) withdrawAnimTitle.textContent = "Withdraw Request Submitted!";
    if (withdrawAnimSub) {
      withdrawAnimSub.textContent =
        "Your request is under review. Payout processing may take 1 to 2 days to reach your account.";
    }
    animResetTimer = setTimeout(() => {
      withdrawProcessAnim?.classList.add("hidden");
      withdrawProcessAnim?.classList.remove("success-anim");
    }, 3200);
  } else {
    withdrawProcessAnim?.classList.add("hidden");
    withdrawProcessAnim?.classList.remove("success-anim");
  }
}

async function handleSubmitWithdraw() {
  if (isSubmittingWithdraw) return;

  if (!currentUser) {
    setWithdrawStatus("Please log in first to submit a withdrawal request.", "error");
    return;
  }

  const channel = getSelectedChannel();
  if (!channel || !channel.available) {
    setWithdrawStatus("Selected payment method is Not Available.", "error");
    return;
  }

  const requestedUsd = getActiveUsdAmount();
  if (!Number.isFinite(requestedUsd) || requestedUsd < MIN_WITHDRAW_USD) {
    setWithdrawStatus(
      `Minimum withdrawal amount is $${MIN_WITHDRAW_USD.toFixed(2)} (${MIN_WITHDRAW_STARS} Earned Stars). Amounts below $1.00 cannot be withdrawn.`,
      "error"
    );
    return;
  }

  const receiverAccount = withdrawReceiverInput?.value?.trim() || "";
  if (receiverAccount.length < 4) {
    setWithdrawStatus("Please enter a valid receiving account or wallet number.", "error");
    return;
  }

  const starsToDeduct = usdToStarsRequired(requestedUsd);
  const usdAmount = starsToUsd(starsToDeduct);

  if (starsToDeduct < MIN_WITHDRAW_STARS || usdAmount < MIN_WITHDRAW_USD) {
    setWithdrawStatus(
      `Minimum withdrawal amount is $${MIN_WITHDRAW_USD.toFixed(2)} (${MIN_WITHDRAW_STARS} Earned Stars).`,
      "error"
    );
    return;
  }

  const bdtAmount = Number((usdAmount * USD_TO_BDT).toFixed(2));

  setWithdrawSubmittingState(true, "loading");
  setWithdrawStatus("");

  try {
    await runTransaction(db, async (tx) => {
      const userRef = doc(db, "users", currentUser.uid);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error("User profile not found.");
      }

      const userData = userSnap.data() || {};
      const currentEarnedStars = resolveEarnedStars(userData);
      const currentPurchasedStars = resolvePurchasedStars(userData);
      const currentTotalStars = resolveTotalStars(userData);

      if (currentEarnedStars < MIN_WITHDRAW_STARS || currentEarnedStars < starsToDeduct) {
        const availUsd = starsToUsd(currentEarnedStars);
        throw new Error(
          `Insufficient Earned Stars. Minimum is $${MIN_WITHDRAW_USD.toFixed(2)} (${MIN_WITHDRAW_STARS} Earned Stars), and you have ${currentEarnedStars.toLocaleString("en-US")} Earned Stars (${formatUsd(availUsd)}). Purchased stars & deposit balance cannot be withdrawn.`
        );
      }

      const nextEarnedStars = currentEarnedStars - starsToDeduct;
      const nextTotalStars = Math.max(
        currentPurchasedStars + nextEarnedStars,
        currentTotalStars - starsToDeduct
      );

      tx.set(
        userRef,
        {
          earnedStars: nextEarnedStars,
          purchasedStars: currentPurchasedStars,
          stars: nextTotalStars,
          starBalance: nextTotalStars,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      const reqRef = doc(collection(db, "walletRequests"));
      tx.set(reqRef, {
        uid: currentUser.uid,
        userName:
          currentUserDoc?.name ||
          currentUserDoc?.displayName ||
          currentUser.displayName ||
          currentUser.email ||
          "User",
        userEmail: currentUser.email || "",
        userPhoto:
          currentUserDoc?.photo ||
          currentUserDoc?.photoURL ||
          currentUser.photoURL ||
          "",
        type: "withdraw",
        source: "earnedStars",
        status: "pending",
        starsDeducted: starsToDeduct,
        starValueUsd: STAR_VALUE_USD,
        usdAmount,
        bdtAmount,
        rate: USD_TO_BDT,
        method: channel.label,
        methodLabel: channel.label,
        channelNumber: channel.number || "",
        receiverAccount,
        rejectReason: "",
        createdAt: serverTimestamp()
      });
    });

    if (withdrawReceiverInput) withdrawReceiverInput.value = "";
    if (withdrawUsdInput) withdrawUsdInput.value = "";
    selectedQuickUsd = MIN_WITHDRAW_USD;
    withdrawQuickGrid?.querySelectorAll(".withdraw-quick-btn").forEach((btn, idx) => {
      btn.classList.toggle("selected", idx === 0);
    });
    refreshQuoteDisplay();

    setWithdrawSubmittingState(false, "success");
    setWithdrawStatus(
      `Withdraw request for ${formatUsd(usdAmount)} (${formatBdt(bdtAmount)} • ${starsToDeduct.toLocaleString("en-US")} Earned Stars) submitted via ${channel.label}. Please allow 1 to 2 days for review and payout to your account.`,
      "success"
    );
  } catch (err) {
    console.error("Withdraw submit failed:", err);
    setWithdrawSubmittingState(false, "idle");
    setWithdrawStatus(err?.message || "Could not submit withdrawal request.", "error");
  }
}

function applyHeaderUserDisplay(user, docData) {
  const displayName =
    docData?.name ||
    docData?.displayName ||
    user?.displayName ||
    user?.email?.split("@")[0] ||
    "Member";
  const photo = docData?.photo || docData?.photoURL || user?.photoURL || "";

  if (headerUserName) headerUserName.textContent = displayName;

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
}

function updateAuthUI(user) {
  currentUser = user;

  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }

  if (user) {
    guestActions?.classList.add("hidden");
    userActions?.classList.remove("hidden");
    applyHeaderUserDisplay(user, null);

    unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
      currentUserDoc = snap.exists() ? snap.data() || {} : {};
      applyHeaderUserDisplay(user, currentUserDoc);
      renderBalanceAndStars(currentUserDoc);
    });
  } else {
    currentUserDoc = null;
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    if (headerAvatar) {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
    }
    headerProfileFallbackIcon?.classList.remove("hidden");
    renderBalanceAndStars(null);
  }
}

withdrawQuickGrid?.addEventListener("click", (e) => {
  const btn = e.target.closest(".withdraw-quick-btn");
  if (!btn) return;
  const parsed = Number(btn.dataset.usd);
  selectedQuickUsd = Number.isFinite(parsed) && parsed >= MIN_WITHDRAW_USD ? parsed : MIN_WITHDRAW_USD;
  if (withdrawUsdInput) withdrawUsdInput.value = "";
  setWithdrawStatus("", "");
  refreshQuoteDisplay();
});

withdrawUsdInput?.addEventListener("input", () => {
  const raw = withdrawUsdInput.value.trim();
  const num = Number(raw);
  if (raw !== "" && (!Number.isFinite(num) || num < MIN_WITHDRAW_USD)) {
    setWithdrawStatus(
      `Minimum withdrawal amount is $${MIN_WITHDRAW_USD.toFixed(2)} (${MIN_WITHDRAW_STARS} Earned Stars).`,
      "error"
    );
  } else {
    setWithdrawStatus("", "");
  }
  refreshQuoteDisplay();
});

withdrawMethodSelect?.addEventListener("change", () => {
  const ch = getSelectedChannel();
  if (ch && !ch.available) {
    setWithdrawStatus(`${ch.label} is currently Not Available.`, "error");
  } else {
    setWithdrawStatus("", "");
  }
});

submitWithdrawBtn?.addEventListener("click", handleSubmitWithdraw);

async function handleLogoutClick() {
  try {
    await logoutUser();
    window.location.href = "login.html";
  } catch (err) {
    console.error("Logout failed:", err);
  }
}

logoutBtn?.addEventListener("click", handleLogoutClick);
drawerLogoutBtn?.addEventListener("click", handleLogoutClick);

refreshQuoteDisplay();
watchAuth(updateAuthUI);
import "./notif-badge.js";
import "./notif-alert.js";
