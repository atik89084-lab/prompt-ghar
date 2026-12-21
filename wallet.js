import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  doc,
  onSnapshot,
  updateDoc,
  setDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;
const STAR_VALUE_BDT = STAR_VALUE_USD * USD_TO_BDT;

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const walletBalanceDisplay = document.getElementById("walletBalanceDisplay");
const walletBalanceBdtSub = document.getElementById("walletBalanceBdtSub");
const earningBalanceDisplay = document.getElementById("earningBalanceDisplay");
const earningBdtSub = document.getElementById("earningBdtSub");

const pmProviderSelect = document.getElementById("pmProviderSelect");
const pmAccountInput = document.getElementById("pmAccountInput");
const pmHolderInput = document.getElementById("pmHolderInput");
const savePaymentMethodBtn = document.getElementById("savePaymentMethodBtn");
const savedMethodsCount = document.getElementById("savedMethodsCount");
const paymentMethodsList = document.getElementById("paymentMethodsList");
const walletStatusText = document.getElementById("walletStatusText");

let currentUser = null;
let unsubUserDoc = null;
let currentUserDocData = {};
let savedPaymentMethods = [];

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

function syncWalletActionButtonsLayout() {
  if (!earningBalanceDisplay || !walletBalanceDisplay) return;

  const earningCard =
    earningBalanceDisplay.closest(
      ".earning-card, .earnings-card, .wallet-card, .summary-card, .card, section"
    ) || earningBalanceDisplay.parentElement?.parentElement;

  const walletCard =
    walletBalanceDisplay.closest(
      ".wallet-card, .balance-card, .summary-card, .card, section"
    ) || walletBalanceDisplay.parentElement?.parentElement;

  if (!earningCard || !walletCard) return;

  const allInteractives = Array.from(document.querySelectorAll("button, a"));

  const topUpBtn =
    document.getElementById("topUpBtn") ||
    document.querySelector('[data-action="topup"], [data-open="topup"]') ||
    allInteractives.find((el) => /top\s*up/i.test((el.textContent || "").trim()));

  const withdrawBtn =
    document.getElementById("withdrawBtn") ||
    document.querySelector('[data-action="withdraw"], [data-open="withdraw"]') ||
    allInteractives.find((el) => /withdraw/i.test((el.textContent || "").trim()));

  // Earning কার্ডে থাকা Buy Stars বাটন মুছে ফেলা
  Array.from(earningCard.querySelectorAll("button, a")).forEach((el) => {
    if (el === withdrawBtn) return;
    if (/buy\s*stars?|^(\★\s*)?star$/i.test((el.textContent || "").trim())) {
      el.remove();
    }
  });

  // Withdraw বাটনকে নিচের Earning কার্ডে বসানো
  if (withdrawBtn) {
    let earningFooter = earningCard.querySelector(".earning-withdraw-wrap");
    if (!earningFooter) {
      earningFooter = document.createElement("div");
      earningFooter.className = "earning-withdraw-wrap";
      earningFooter.style.cssText =
        "margin-top:12px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;";
      earningCard.appendChild(earningFooter);
    }
    withdrawBtn.style.margin = "0";
    withdrawBtn.style.width = "auto";
    withdrawBtn.style.display = "inline-flex";
    withdrawBtn.style.alignItems = "center";
    earningFooter.appendChild(withdrawBtn);
  }

  // Top Up বাটনের পাশে Buy Stars বাটন রাখা (অতিরিক্ত Star বাটন থাকলে সরানো)
  if (topUpBtn) {
    const starBtns = Array.from(walletCard.querySelectorAll("button, a")).filter(
      (el) =>
        el !== topUpBtn &&
        el !== withdrawBtn &&
        /^(\★\s*)?(buy\s*stars?|star)$/i.test((el.textContent || "").trim())
    );

    let buyStarsBtn =
      document.getElementById("buyStarsBtn") ||
      document.querySelector('a[href*="star.html"], [data-action="buy-stars"]') ||
      starBtns[0] ||
      null;

    starBtns.forEach((btn) => {
      if (btn !== buyStarsBtn) btn.remove();
    });

    if (!buyStarsBtn) {
      buyStarsBtn = document.createElement("a");
      buyStarsBtn.id = "buyStarsBtn";
      buyStarsBtn.href = "star.html";
      buyStarsBtn.className = topUpBtn.className || "btn";
      buyStarsBtn.innerHTML = `<i class="fa-solid fa-star"></i> <span>Buy Stars</span>`;
    } else {
      buyStarsBtn.innerHTML = `<i class="fa-solid fa-star"></i> <span>Buy Stars</span>`;
    }

    let row = walletCard.querySelector(".wallet-top-actions-row");
    if (!row) {
      row = document.createElement("div");
      row.className = "wallet-top-actions-row";
      topUpBtn.insertAdjacentElement("beforebegin", row);
    }

    row.style.cssText =
      "margin-top:12px;display:flex;flex-direction:row;align-items:center;gap:10px;flex-wrap:wrap;";

    topUpBtn.style.margin = "0";
    topUpBtn.style.width = "auto";
    topUpBtn.style.display = "inline-flex";
    topUpBtn.style.alignItems = "center";

    buyStarsBtn.style.margin = "0";
    buyStarsBtn.style.width = "auto";
    buyStarsBtn.style.display = "inline-flex";
    buyStarsBtn.style.alignItems = "center";
    buyStarsBtn.style.gap = "6px";
    buyStarsBtn.style.textDecoration = "none";

    row.appendChild(topUpBtn);
    row.appendChild(buyStarsBtn);
  }
}

function getWalletBdt(data = {}) {
  const walletBalanceBdt = toSafeNum(data.walletBalanceBdt ?? 0);
  if (walletBalanceBdt > 0) {
    return Math.max(0, Number(walletBalanceBdt.toFixed(2)));
  }

  const walletBalance = toSafeNum(data.walletBalance ?? 0);
  if (walletBalance > 0) {
    return Math.max(0, Number((walletBalance * USD_TO_BDT).toFixed(2)));
  }

  const walletBalanceCents = toSafeNum(data.walletBalanceCents ?? 0);
  if (walletBalanceCents > 0) {
    return Math.max(0, Number(((walletBalanceCents / 100) * USD_TO_BDT).toFixed(2)));
  }

  return 0;
}

function getStarsEarnedCount(data = {}) {
  const rawEarned =
    data.earnedStars ?? data.starsEarned ?? data.totalEarnedStars;
  if (typeof rawEarned === "number" || typeof rawEarned === "string") {
    const parsed = Math.floor(toSafeNum(rawEarned));
    return parsed > 0 ? parsed : 0;
  }

  const totalStars = Math.floor(
    toSafeNum(data.stars ?? data.starBalance ?? data.starCount ?? 0)
  );
  const purchased = Math.floor(toSafeNum(data.purchasedStars ?? 0));
  const fallback = totalStars - purchased;
  return fallback > 0 ? fallback : 0;
}

function getEarningBdt(data = {}) {
  const starsEarned = getStarsEarnedCount(data);
  if (starsEarned > 0) {
    return Math.max(0, Number((starsEarned * STAR_VALUE_BDT).toFixed(2)));
  }

  const hasExplicitEarnedField =
    typeof data.earnedStars === "number" ||
    typeof data.earnedStars === "string" ||
    typeof data.starsEarned === "number" ||
    typeof data.starsEarned === "string" ||
    typeof data.totalEarnedStars === "number" ||
    typeof data.totalEarnedStars === "string";

  if (hasExplicitEarnedField) {
    return 0;
  }

  const explicitBdt = toSafeNum(
    data.earningBalance ?? data.earningBalanceBdt ?? data.totalEarningsBdt ?? 0
  );
  if (explicitBdt > 0) {
    return Math.max(0, Number(explicitBdt.toFixed(2)));
  }

  const explicitCents = toSafeNum(data.earningBalanceCents ?? data.totalEarningsCents ?? 0);
  if (explicitCents > 0) {
    return Math.max(0, Number(((explicitCents / 100) * USD_TO_BDT).toFixed(2)));
  }

  return 0;
}

function formatUsdFromBdt(bdtAmount) {
  const usd = (Number(bdtAmount) || 0) / USD_TO_BDT;
  return `$${usd.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function formatBdt(bdtAmount) {
  const num = Number(bdtAmount) || 0;
  return `${num.toLocaleString("en-US", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  })} BDT`;
}

function setStatus(msg, type = "") {
  if (!walletStatusText) return;
  walletStatusText.textContent = msg;
  walletStatusText.className = "status-text";
  if (type) walletStatusText.classList.add(type);
}

async function deductVerificationFeeInTransaction(uid, feeUsd = 1) {
  const amountUsd = Math.max(0, Number(feeUsd) || 0);
  if (!uid || amountUsd <= 0) {
    throw new Error("INVALID_FEE_OR_USER");
  }
  const amountBdt = Number((amountUsd * USD_TO_BDT).toFixed(2));
  const amountCents = Math.round(amountUsd * 100);
  const userRef = doc(db, "users", uid);

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) {
      throw new Error("USER_DOC_MISSING");
    }
    const data = snap.data() || {};
    const currentBdt = getWalletBdt(data);
    const currentUsd = Number((currentBdt / USD_TO_BDT).toFixed(2));

    if (currentUsd < amountUsd) {
      throw new Error("INSUFFICIENT_WALLET_BALANCE");
    }

    const nextBdt = Math.max(0, Number((currentBdt - amountBdt).toFixed(2)));
    const nextUsd = Math.max(0, Number((nextBdt / USD_TO_BDT).toFixed(2)));
    const currentHeldUsd = Math.max(0, toSafeNum(data.verificationHeldUsd ?? data.heldUsd ?? 0));
    const nextHeldUsd = Number((currentHeldUsd + amountUsd).toFixed(2));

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
      payload.walletBalanceCents = Math.max(0, Math.round(data.walletBalanceCents) - amountCents);
    }

    tx.update(userRef, payload);
    return { deductedUsd: amountUsd, deductedBdt: amountBdt, nextUsd, nextBdt, nextHeldUsd };
  });
}

async function approveVerificationFeeInTransaction(uid, feeUsd = 1) {
  const amountUsd = Math.max(0, Number(feeUsd) || 0);
  if (!uid || amountUsd <= 0) return;
  const userRef = doc(db, "users", uid);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) return;
    const data = snap.data() || {};
    const currentHeldUsd = Math.max(0, toSafeNum(data.verificationHeldUsd ?? data.heldUsd ?? 0));
    const nextHeldUsd = Math.max(0, Number((currentHeldUsd - amountUsd).toFixed(2)));
    const currentSpentUsd = Math.max(0, toSafeNum(data.verificationSpentUsd ?? 0));

    tx.update(userRef, {
      verificationHeldUsd: nextHeldUsd,
      verificationSpentUsd: Number((currentSpentUsd + amountUsd).toFixed(2)),
      updatedAt: serverTimestamp()
    });
  });
}

async function refundVerificationFeeInTransaction(uid, feeUsd = 1) {
  const amountUsd = Math.max(0, Number(feeUsd) || 0);
  if (!uid || amountUsd <= 0) return;
  const amountBdt = Number((amountUsd * USD_TO_BDT).toFixed(2));
  const amountCents = Math.round(amountUsd * 100);
  const userRef = doc(db, "users", uid);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) return;
    const data = snap.data() || {};
    const currentBdt = getWalletBdt(data);
    const nextBdt = Number((currentBdt + amountBdt).toFixed(2));
    const nextUsd = Number((nextBdt / USD_TO_BDT).toFixed(2));
    const currentHeldUsd = Math.max(0, toSafeNum(data.verificationHeldUsd ?? data.heldUsd ?? 0));
    const nextHeldUsd = Math.max(0, Number((currentHeldUsd - amountUsd).toFixed(2)));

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
      payload.walletBalanceCents = Math.max(0, Math.round(data.walletBalanceCents) + amountCents);
    }

    tx.update(userRef, payload);
  });
}

window.__pgWalletVerificationFinance = {
  deductVerificationFeeInTransaction,
  approveVerificationFeeInTransaction,
  refundVerificationFeeInTransaction
};
async function deductStarFeeInTransaction(uid, feeUsd = 1) {
  const amountUsd = Math.max(0, Number(feeUsd) || 0);
  if (!uid || amountUsd <= 0) {
    throw new Error("INVALID_STAR_FEE_OR_USER");
  }
  const amountBdt = Number((amountUsd * USD_TO_BDT).toFixed(2));
  const amountCents = Math.round(amountUsd * 100);
  const userRef = doc(db, "users", uid);

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) {
      throw new Error("USER_DOC_MISSING");
    }
    const data = snap.data() || {};
    const currentBdt = getWalletBdt(data);
    const currentUsd = Number((currentBdt / USD_TO_BDT).toFixed(2));

    if (currentUsd < amountUsd) {
      throw new Error("INSUFFICIENT_WALLET_BALANCE");
    }

    const nextBdt = Math.max(0, Number((currentBdt - amountBdt).toFixed(2)));
    const nextUsd = Math.max(0, Number((nextBdt / USD_TO_BDT).toFixed(2)));
    const currentHeldUsd = Math.max(0, toSafeNum(data.starHeldUsd ?? 0));
    const nextHeldUsd = Number((currentHeldUsd + amountUsd).toFixed(2));
    const currentHeldBdt = Math.max(0, toSafeNum(data.starHeldBdt ?? 0));
    const nextHeldBdt = Number((currentHeldBdt + amountBdt).toFixed(2));

    const payload = {
      walletBalance: nextUsd,
      walletBalanceBdt: nextBdt,
      starHeldUsd: nextHeldUsd,
      starHeldBdt: nextHeldBdt,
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
      payload.walletBalanceCents = Math.max(0, Math.round(data.walletBalanceCents) - amountCents);
    }

    tx.update(userRef, payload);
    return {
      deductedUsd: amountUsd,
      deductedBdt: amountBdt,
      nextUsd,
      nextBdt,
      nextHeldUsd,
      nextHeldBdt
    };
  });
}

async function approveStarFeeInTransaction(uid, feeUsd = 1) {
  const amountUsd = Math.max(0, Number(feeUsd) || 0);
  if (!uid || amountUsd <= 0) return;
  const amountBdt = Number((amountUsd * USD_TO_BDT).toFixed(2));
  const userRef = doc(db, "users", uid);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) return;
    const data = snap.data() || {};
    const currentHeldUsd = Math.max(0, toSafeNum(data.starHeldUsd ?? 0));
    const nextHeldUsd = Math.max(0, Number((currentHeldUsd - amountUsd).toFixed(2)));
    const currentHeldBdt = Math.max(0, toSafeNum(data.starHeldBdt ?? 0));
    const nextHeldBdt = Math.max(0, Number((currentHeldBdt - amountBdt).toFixed(2)));
    const currentSpentUsd = Math.max(0, toSafeNum(data.starSpentUsd ?? 0));

    tx.update(userRef, {
      starHeldUsd: nextHeldUsd,
      starHeldBdt: nextHeldBdt,
      starSpentUsd: Number((currentSpentUsd + amountUsd).toFixed(2)),
      updatedAt: serverTimestamp()
    });
  });
}

async function refundStarFeeInTransaction(uid, feeUsd = 1) {
  const amountUsd = Math.max(0, Number(feeUsd) || 0);
  if (!uid || amountUsd <= 0) return;
  const amountBdt = Number((amountUsd * USD_TO_BDT).toFixed(2));
  const amountCents = Math.round(amountUsd * 100);
  const userRef = doc(db, "users", uid);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) return;
    const data = snap.data() || {};
    const currentBdt = getWalletBdt(data);
    const nextBdt = Number((currentBdt + amountBdt).toFixed(2));
    const nextUsd = Number((nextBdt / USD_TO_BDT).toFixed(2));
    const currentHeldUsd = Math.max(0, toSafeNum(data.starHeldUsd ?? 0));
    const nextHeldUsd = Math.max(0, Number((currentHeldUsd - amountUsd).toFixed(2)));
    const currentHeldBdt = Math.max(0, toSafeNum(data.starHeldBdt ?? 0));
    const nextHeldBdt = Math.max(0, Number((currentHeldBdt - amountBdt).toFixed(2)));

    const payload = {
      walletBalance: nextUsd,
      walletBalanceBdt: nextBdt,
      starHeldUsd: nextHeldUsd,
      starHeldBdt: nextHeldBdt,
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
      payload.walletBalanceCents = Math.max(0, Math.round(data.walletBalanceCents) + amountCents);
    }

    tx.update(userRef, payload);
  });
}

window.__pgWalletStarFinance = {
  deductStarFeeInTransaction,
  approveStarFeeInTransaction,
  refundStarFeeInTransaction
};

function renderWalletSummary(data = {}) {
  const walletBdt = getWalletBdt(data);
  const earningBdt = getEarningBdt(data);
  const starsEarned = getStarsEarnedCount(data);

  if (walletBalanceDisplay) {
    walletBalanceDisplay.textContent = formatUsdFromBdt(walletBdt);
  }
  if (walletBalanceBdtSub) {
    walletBalanceBdtSub.textContent = `${formatBdt(walletBdt)} • Top Up Balance`;
  }

  if (earningBalanceDisplay) {
    earningBalanceDisplay.textContent = formatUsdFromBdt(earningBdt);
  }
  if (earningBdtSub) {
    earningBdtSub.textContent = `${formatBdt(earningBdt)} • Stars Earned: ⭐ ${starsEarned.toLocaleString("en-US")}`;
  }

  syncWalletActionButtonsLayout();
}

function renderPaymentMethods(methods = []) {
  if (!paymentMethodsList) return;
  const list = Array.isArray(methods) ? methods : [];

  if (savedMethodsCount) {
    savedMethodsCount.textContent = `${list.length} saved`;
  }

  if (!list.length) {
    paymentMethodsList.innerHTML = `
      <div class="empty-box" style="padding:14px 10px;">
        <p>No payment methods saved yet.</p>
      </div>
    `;
    return;
  }

  paymentMethodsList.innerHTML = list
    .map((m, idx) => {
      const provider = escapeHTML(m.provider || m.name || "Method");
      const account = escapeHTML(m.account || m.number || "");
      const holder = escapeHTML(m.holder || m.holderName || "");
      return `
        <div class="payment-method-item">
          <div>
            <div class="pm-title">${provider} • ${account}</div>
            <div class="pm-sub">${holder ? `Holder: ${holder}` : "Saved payment account"}</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="pm-badge">Saved</span>
            <button type="button" class="btn-icon delete-pm-btn" data-pm-index="${idx}" title="Remove Method" aria-label="Remove Method">
              <i class="fa-regular fa-trash-can"></i>
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

async function savePaymentMethod() {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const provider = pmProviderSelect?.value?.trim() || "bKash";
  const account = pmAccountInput?.value?.trim() || "";
  const holder = pmHolderInput?.value?.trim() || "";

  if (!account) {
    setStatus("Please enter an account or wallet number.", "error");
    return;
  }
  if (!holder) {
    setStatus("Please enter the account holder name.", "error");
    return;
  }

  const nextMethods = [
    ...savedPaymentMethods,
    {
      provider,
      account,
      holder,
      addedAt: Date.now()
    }
  ];

  savePaymentMethodBtn.disabled = true;
  setStatus("Saving payment method...");

  try {
    await setDoc(
      doc(db, "users", currentUser.uid),
      {
        paymentMethods: nextMethods,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );

    if (pmAccountInput) pmAccountInput.value = "";
    if (pmHolderInput) pmHolderInput.value = "";
    setStatus("Payment method saved.", "success");
  } catch (err) {
    console.error("Failed saving payment method:", err);
    setStatus("Could not save payment method.", "error");
  } finally {
    savePaymentMethodBtn.disabled = false;
  }
}

paymentMethodsList?.addEventListener("click", async (e) => {
  const btn = e.target.closest(".delete-pm-btn");
  if (!btn || !currentUser) return;

  const idx = Number(btn.dataset.pmIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= savedPaymentMethods.length) return;

  const nextMethods = savedPaymentMethods.filter((_, i) => i !== idx);
  btn.disabled = true;
  setStatus("Removing payment method...");

  try {
    await updateDoc(doc(db, "users", currentUser.uid), {
      paymentMethods: nextMethods,
      updatedAt: serverTimestamp()
    });
    setStatus("Payment method removed.", "success");
  } catch (err) {
    console.error("Failed removing payment method:", err);
    setStatus("Could not remove payment method.", "error");
    btn.disabled = false;
  }
});

savePaymentMethodBtn?.addEventListener("click", savePaymentMethod);

function clearWalletListeners() {
  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }
}

async function handleWalletLogout() {
  try {
    clearWalletListeners();
    await logoutUser();
    window.location.href = "login.html";
  } catch (err) {
    console.error("Logout failed:", err);
  }
}

logoutBtn?.addEventListener("click", handleWalletLogout);
drawerLogoutBtn?.addEventListener("click", handleWalletLogout);

watchAuth((user) => {
  currentUser = user;
  currentUserDocData = {};
  savedPaymentMethods = [];
  clearWalletListeners();

  if (!user) {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    applyHeaderAvatar("", "Member");
    renderWalletSummary({});
    renderPaymentMethods([]);
    setStatus("Sign in to manage your wallet and payment methods.");
    return;
  }

  guestActions?.classList.add("hidden");
  userActions?.classList.remove("hidden");
  const fallbackName = user.displayName || user.email?.split("@")[0] || "Member";
  if (headerUserName) headerUserName.textContent = fallbackName;
  applyHeaderAvatar(resolveHeaderPhoto(user, {}), fallbackName);

  unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    currentUserDocData = data;

    const resolvedName = data.name?.trim() || data.displayName?.trim() || fallbackName;
    if (headerUserName) headerUserName.textContent = resolvedName;
    applyHeaderAvatar(resolveHeaderPhoto(user, data), resolvedName);

    renderWalletSummary(data);
    savedPaymentMethods = Array.isArray(data.paymentMethods) ? data.paymentMethods : [];
    renderPaymentMethods(savedPaymentMethods);
  });
});

syncWalletActionButtonsLayout();

import "./notif-badge.js";
import "./notif-alert.js";
