import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  doc,
  onSnapshot,
  addDoc,
  collection,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const MIN_USD = 1;
const MAX_USD = 500;

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const topupWalletUsdDisplay = document.getElementById("topupWalletUsdDisplay");
const topupWalletBdtSub = document.getElementById("topupWalletBdtSub");

const topupFormCard = document.getElementById("topupFormCard");
const sendMoneyMethodTitle = document.getElementById("sendMoneyMethodTitle");
const sendMoneyNumberDisplay = document.getElementById("sendMoneyNumberDisplay");

const quickBtns = document.querySelectorAll(".topup-quick-btn");
const topupUsdInput = document.getElementById("topupUsdInput");
const topupMethodSelect = document.getElementById("topupMethodSelect");
const topupSenderInput = document.getElementById("topupSenderInput");
const topupTrxInput = document.getElementById("topupTrxInput");

const orderProcessAnim = document.getElementById("orderProcessAnim");
const orderAnimSpinner = document.getElementById("orderAnimSpinner");
const orderAnimTitle = document.getElementById("orderAnimTitle");
const orderAnimSub = document.getElementById("orderAnimSub");

const submitTopupBtn = document.getElementById("submitTopupBtn");
const submitTopupBtnLabel = document.getElementById("submitTopupBtnLabel");
const topupStatusText = document.getElementById("topupStatusText");

const FALLBACK_METHODS = [
  { name: "bKash", number: "01700000000", instruction: "Send Money to this number (bKash)" },
  { name: "Nagad", number: "01800000000", instruction: "Send Money to this number (Nagad)" },
  { name: "Rocket", number: "01900000000", instruction: "Send Money to this number (Rocket)" },
  { name: "Bank Account", number: "1234567890123", instruction: "Transfer to this account (Bank)" },
  { name: "Binance", number: "123456789", instruction: "Send to this Pay ID / Wallet (Binance)" }
];

let currentUser = null;
let unsubUserDoc = null;
let unsubPaymentSettings = null;
let currentUserDocData = {};
let userSavedMethods = [];
let adminPaymentMethods = [...FALLBACK_METHODS];
let dropdownEntries = [];
let selectedUsd = 1;
let isSubmitting = false;

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function getWalletBdt(data = {}) {
  if (typeof data.walletBalance === "number") return Math.max(0, data.walletBalance);
  if (typeof data.walletBalanceBdt === "number") return Math.max(0, data.walletBalanceBdt);
  if (typeof data.walletBalanceCents === "number") {
    return Math.max(0, Number(((data.walletBalanceCents / 100) * USD_TO_BDT).toFixed(2)));
  }
  return 0;
}

function formatUsd(bdtAmount) {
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

function setTopupStatus(msg, type = "") {
  if (!topupStatusText) return;
  topupStatusText.textContent = msg;
  topupStatusText.className = "status-text";
  if (type) topupStatusText.classList.add(type);
}

function showOrderProcessingAnim() {
  topupFormCard?.classList.add("submitting-glow");
  orderProcessAnim?.classList.remove("hidden", "success-anim");
  if (orderAnimSpinner) {
    orderAnimSpinner.innerHTML = "";
  }
  if (orderAnimTitle) {
    orderAnimTitle.textContent = "Processing Top Up Order...";
  }
  if (orderAnimSub) {
    orderAnimSub.textContent = "Submitting your payment details for admin approval.";
  }
  if (submitTopupBtnLabel) {
    submitTopupBtnLabel.textContent = "Submitting...";
  }
}

function showOrderSuccessAnim(usdAmount, bdtAmount) {
  topupFormCard?.classList.remove("submitting-glow");
  orderProcessAnim?.classList.remove("hidden");
  orderProcessAnim?.classList.add("success-anim");
  if (orderAnimSpinner) {
    orderAnimSpinner.innerHTML = `<i class="fa-solid fa-check"></i>`;
  }
  if (orderAnimTitle) {
    orderAnimTitle.textContent = "Top Up Order Submitted!";
  }
  if (orderAnimSub) {
    orderAnimSub.textContent = `Request for $${usdAmount.toFixed(2)} (${formatBdt(bdtAmount)}) is pending admin approval. It may take 24 to 48 hours to complete the order.`;
  }
  if (submitTopupBtnLabel) {
    submitTopupBtnLabel.textContent = "Submit Top Up Order";
  }
}

function hideOrderAnim() {
  topupFormCard?.classList.remove("submitting-glow");
  orderProcessAnim?.classList.add("hidden");
  orderProcessAnim?.classList.remove("success-anim");
  if (orderAnimSpinner) {
    orderAnimSpinner.innerHTML = "";
  }
  if (submitTopupBtnLabel) {
    submitTopupBtnLabel.textContent = "Submit Top Up Order";
  }
}

function normalizeAdminMethods(rawMethods) {
  if (!Array.isArray(rawMethods) || rawMethods.length === 0) {
    return [...FALLBACK_METHODS];
  }
  const cleaned = rawMethods
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const name = String(item.name || item.provider || item.method || "").trim();
      const number = String(item.number || item.account || item.wallet || "").trim();
      const instruction = String(
        item.instruction || item.note || (name ? `Send Money to this number (${name})` : "Send Money to this number")
      ).trim();
      if (!name || !number) return null;
      return { name, number, instruction };
    })
    .filter(Boolean);

  return cleaned.length > 0 ? cleaned : [...FALLBACK_METHODS];
}

function canonicalProviderKey(str = "") {
  const cleaned = String(str).toLowerCase().replace(/[^a-z0-9]/g, "");
  if (cleaned.startsWith("nagad") || cleaned.startsWith("nagat")) return "nagad";
  if (cleaned.startsWith("bkash") || cleaned.startsWith("bikash")) return "bkash";
  if (cleaned.startsWith("rocket")) return "rocket";
  if (cleaned.includes("bank")) return "bank";
  if (cleaned.includes("binance")) return "binance";
  return cleaned;
}

function findAdminMethodForProvider(providerName = "") {
  const targetKey = canonicalProviderKey(providerName);
  const lower = String(providerName || "").toLowerCase().trim();

  const exactOrKeyMatch = adminPaymentMethods.find((m) => {
    const mLower = m.name.toLowerCase().trim();
    const mKey = canonicalProviderKey(m.name);
    if (mLower === lower) return true;
    if (targetKey && mKey && targetKey === mKey) return true;
    return false;
  });

  if (exactOrKeyMatch) return exactOrKeyMatch;

  const partialMatch = adminPaymentMethods.find((m) => {
    const mLower = m.name.toLowerCase().trim();
    if (!mLower || !lower) return false;
    return lower.includes(mLower) || mLower.includes(lower);
  });

  if (partialMatch) return partialMatch;

  return adminPaymentMethods[0] || FALLBACK_METHODS[0];
}

function rebuildDropdownAndSync(autofillSender = false) {
  if (!topupMethodSelect) return;
  const previousValue = topupMethodSelect.value;
  const entries = [];

  if (Array.isArray(userSavedMethods)) {
    userSavedMethods.forEach((m, idx) => {
      if (!m || typeof m !== "object") return;
      const provider = String(m.provider || m.name || m.method || "Method").trim();
      const account = String(m.account || m.number || "").trim();
      if (!account) return;
      const valueKey = `saved::${idx}`;
      const label = `Saved: ${provider} (${account})`;
      entries.push({
        value: valueKey,
        label,
        provider,
        senderAccount: account,
        isSaved: true
      });
    });
  }

  adminPaymentMethods.forEach((adm) => {
    entries.push({
      value: `admin::${adm.name}`,
      label: adm.name,
      provider: adm.name,
      senderAccount: "",
      isSaved: false
    });
  });

  dropdownEntries = entries;

  topupMethodSelect.innerHTML = entries
    .map((item) => `<option value="${escapeHTML(item.value)}">${escapeHTML(item.label)}</option>`)
    .join("");

  if (previousValue && entries.some((e) => e.value === previousValue)) {
    topupMethodSelect.value = previousValue;
  } else if (entries[0]) {
    topupMethodSelect.value = entries[0].value;
  }

  applySelectedMethodUI(autofillSender);
}

function applySelectedMethodUI(autofillSender = false) {
  const currentVal = topupMethodSelect?.value || "";
  const activeEntry = dropdownEntries.find((e) => e.value === currentVal) || dropdownEntries[0];
  const providerName = activeEntry?.provider || adminPaymentMethods[0]?.name || "bKash";
  const adminInfo = findAdminMethodForProvider(providerName);

  const displayTitle =
    adminInfo?.instruction || `Send Money to this number (${adminInfo?.name || providerName})`;
  const displayNumber =
    adminInfo?.number && adminInfo.number.trim()
      ? adminInfo.number.trim()
      : FALLBACK_METHODS[0].number;

  if (sendMoneyMethodTitle) {
    sendMoneyMethodTitle.textContent = displayTitle;
  }
  if (sendMoneyNumberDisplay) {
    sendMoneyNumberDisplay.textContent = displayNumber;
  }

  if (autofillSender && activeEntry?.isSaved && activeEntry.senderAccount && topupSenderInput) {
    topupSenderInput.value = activeEntry.senderAccount;
  }
}

function startPaymentMethodsListener() {
  if (typeof unsubPaymentSettings === "function") {
    unsubPaymentSettings();
    unsubPaymentSettings = null;
  }

  rebuildDropdownAndSync(false);

  unsubPaymentSettings = onSnapshot(
    doc(db, "settings", "paymentMethods"),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        adminPaymentMethods = normalizeAdminMethods(data.methods || data.paymentMethods || data.items);
      } else {
        adminPaymentMethods = [...FALLBACK_METHODS];
      }
      rebuildDropdownAndSync(false);
    },
    (err) => {
      console.error("Admin payment methods listener error:", err);
      adminPaymentMethods = [...FALLBACK_METHODS];
      rebuildDropdownAndSync(false);
    }
  );
}

topupMethodSelect?.addEventListener("change", () => {
  applySelectedMethodUI(true);
});

function getActiveTopupUsd() {
  const rawCustom = topupUsdInput?.value.trim() || "";
  if (rawCustom !== "") {
    const parsed = Number(rawCustom);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return selectedUsd;
}

quickBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedUsd = Number(btn.dataset.usd) || 1;
  });
});

submitTopupBtn?.addEventListener("click", async () => {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }
  if (isSubmitting) return;

  const usdAmount = getActiveTopupUsd();
  if (!Number.isFinite(usdAmount) || usdAmount < MIN_USD || usdAmount > MAX_USD) {
    setTopupStatus(`Please enter a valid USD amount between $${MIN_USD} and $${MAX_USD}.`, "error");
    return;
  }

  const currentVal = topupMethodSelect?.value || "";
  const activeEntry = dropdownEntries.find((e) => e.value === currentVal) || dropdownEntries[0];
  const method = activeEntry?.provider || adminPaymentMethods[0]?.name || "bKash";
  const matchedAdmin = findAdminMethodForProvider(method);
  const receiverAccount = matchedAdmin?.number || "";
  const senderAccount = topupSenderInput?.value?.trim() || "";
  const trxId = topupTrxInput?.value?.trim() || "";

  if (!senderAccount) {
    setTopupStatus("Please enter your sender account or number.", "error");
    return;
  }
  if (!trxId) {
    setTopupStatus("Please enter your payment Transaction ID (TrxID).", "error");
    return;
  }

  const bdtAmount = Number((usdAmount * USD_TO_BDT).toFixed(2));
  const userName =
    currentUserDocData.name?.trim() ||
    currentUserDocData.displayName?.trim() ||
    currentUser.displayName ||
    currentUser.email?.split("@")[0] ||
    "Member";

  isSubmitting = true;
  submitTopupBtn.disabled = true;
  setTopupStatus("");
  showOrderProcessingAnim();

  try {
    await new Promise((resolve) => setTimeout(resolve, 450));

    await addDoc(collection(db, "walletRequests"), {
      uid: currentUser.uid,
      userName,
      userEmail: currentUser.email || "",
      type: "topup",
      usdAmount: Number(usdAmount.toFixed(2)),
      bdtAmount,
      amount: bdtAmount,
      rateBdtPerUsd: USD_TO_BDT,
      method,
      methodLabel: method,
      receiverAccount,
      senderAccount,
      trxId,
      status: "pending",
      createdAt: serverTimestamp()
    });

    if (topupSenderInput) topupSenderInput.value = "";
    if (topupTrxInput) topupTrxInput.value = "";
    if (topupUsdInput) topupUsdInput.value = "";

    showOrderSuccessAnim(usdAmount, bdtAmount);
  } catch (err) {
    console.error("Top-up request failed:", err);
    hideOrderAnim();
    setTopupStatus("Could not submit top-up order. Please try again.", "error");
  } finally {
    isSubmitting = false;
    submitTopupBtn.disabled = false;
  }
});

async function handleTopupLogout() {
  try {
    if (typeof unsubUserDoc === "function") {
      unsubUserDoc();
      unsubUserDoc = null;
    }
    if (typeof unsubPaymentSettings === "function") {
      unsubPaymentSettings();
      unsubPaymentSettings = null;
    }
    await logoutUser();
    window.location.href = "login.html";
  } catch (err) {
    console.error("Logout failed:", err);
  }
}

logoutBtn?.addEventListener("click", handleTopupLogout);
drawerLogoutBtn?.addEventListener("click", handleTopupLogout);

startPaymentMethodsListener();

watchAuth((user) => {
  currentUser = user;
  currentUserDocData = {};
  userSavedMethods = [];

  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }

  if (!user) {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    applyHeaderAvatar("", "Member");
    if (topupWalletUsdDisplay) topupWalletUsdDisplay.textContent = "$0.00";
    if (topupWalletBdtSub) topupWalletBdtSub.textContent = "0 BDT • Rate: $1 = 133 BDT";
    rebuildDropdownAndSync(false);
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

    const walletBdt = getWalletBdt(data);
    if (topupWalletUsdDisplay) topupWalletUsdDisplay.textContent = formatUsd(walletBdt);
    if (topupWalletBdtSub) {
      topupWalletBdtSub.textContent = `${formatBdt(walletBdt)} • Rate: $1 = 133 BDT`;
    }

    userSavedMethods = Array.isArray(data.paymentMethods) ? data.paymentMethods : [];
    const shouldAutofillInitially = !topupSenderInput?.value?.trim();
    rebuildDropdownAndSync(shouldAutofillInitially);
  });
});

import "./notif-badge.js";
import "./notif-alert.js";
