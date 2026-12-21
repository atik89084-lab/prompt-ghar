import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  doc,
  onSnapshot,
  addDoc,
  collection,
  query,
  where,
  runTransaction,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const STARS_PER_USD = 100;
const MIN_USD = 1;
const MAX_USD = 100;
const STAR_PRICE_CENTS = 1;

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const starOrderCard = document.getElementById("starOrderCard");
const starBalanceDisplay = document.getElementById("starBalanceDisplay");
const starWalletBalanceSub = document.getElementById("starWalletBalanceSub");
const starAvailableWalletBdt = document.getElementById("starAvailableWalletBdt");
const starAvailableWalletUsd = document.getElementById("starAvailableWalletUsd");
const earnedStarsDisplay = document.getElementById("earnedStarsDisplay");
const earnedStarsValueSub = document.getElementById("earnedStarsValueSub");
const starStatusText = document.getElementById("starStatusText");

const starOrderAnim = document.getElementById("starOrderAnim");
const starAnimSpinner = document.getElementById("starAnimSpinner");
const starAnimTitle = document.getElementById("starAnimTitle");
const starAnimSub = document.getElementById("starAnimSub");

const packButtons = document.querySelectorAll(".star-pack-btn");
const customUsdInput = document.getElementById("customUsdInput");
const buyStarsBtn = document.getElementById("buyStarsBtn");

const walletAlertPopup = document.getElementById("walletAlertPopup");
const walletAlertTitle = document.getElementById("walletAlertTitle");
const walletAlertMessage = document.getElementById("walletAlertMessage");
const closeWalletAlertBtn = document.getElementById("closeWalletAlertBtn");

let currentUser = null;
let unsubUserDoc = null;
let unsubAuthorPrompts = null;
let currentUserDocData = {};
let earnedStarsFromPosts = 0;
let selectedUsd = 1;
let isBuying = false;
let animResetTimer = null;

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

function toNonNegativeInt(val) {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

function toNonNegativeNum(val) {
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function getWalletBdtBalance(data = {}) {
  const rawBdt = toNonNegativeNum(data.walletBalanceBdt);
  const rawUsd = toNonNegativeNum(data.walletBalance);
  const rawCents = toNonNegativeNum(data.walletBalanceCents);

  if (rawBdt > 0) {
    // যদি walletBalance (USD) থাকে এবং walletBalanceBdt ভুলে USD-এর সমান মান (যেমন: 5 ও 5) হয়ে থাকে
    if (rawUsd > 0 && Math.abs(rawBdt - rawUsd) < 0.0001 && rawBdt < 100) {
      return Math.max(0, Number((rawUsd * USD_TO_BDT).toFixed(2)));
    }
    return Math.max(0, Number(rawBdt.toFixed(2)));
  }

  if (rawUsd > 0) {
    return Math.max(0, Number((rawUsd * USD_TO_BDT).toFixed(2)));
  }

  if (rawCents > 0) {
    const usd = rawCents / 100;
    return Math.max(0, Number((usd * USD_TO_BDT).toFixed(2)));
  }

  return 0;
}

// পোস্টে অন্য ইউজার বা সিস্টেম থেকে গিফট/আর্ন হওয়া স্টার হিসাব (নিজের স্টার নিজের পোস্টে দিলে বাদ দিয়ে)
function getPostEarnedStarCount(postData = {}, authorUid = "") {
  if (postData.starUsers && typeof postData.starUsers === "object") {
    return Object.entries(postData.starUsers).reduce((sum, [senderUid, entry]) => {
      if (authorUid && senderUid === authorUid) return sum;
      const count = toNonNegativeInt(entry?.count);
      return sum + count;
    }, 0);
  }
  return toNonNegativeInt(postData.earnedStars ?? postData.stars ?? 0);
}

function getEarnedStars(data = {}) {
  const docEarned = toNonNegativeInt(data.earnedStars ?? data.starsEarned ?? 0);
  const postEarned = toNonNegativeInt(earnedStarsFromPosts);
  return Math.max(docEarned, postEarned);
}

function getDisplayStars(data = {}) {
  const explicitStars = toNonNegativeInt(data.stars ?? data.starBalance ?? 0);
  const purchased = toNonNegativeInt(data.purchasedStars ?? 0);
  const earned = getEarnedStars(data);
  return Math.max(explicitStars, purchased + earned);
}

function formatBdt(amount) {
  const num = Number(amount) || 0;
  return `${num.toLocaleString("en-US", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  })} BDT`;
}

function formatUsd(amount) {
  const num = Number(amount) || 0;
  return `$${num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function renderWalletAndStarUI(data = {}) {
  const stars = getDisplayStars(data);
  const earned = getEarnedStars(data);
  const walletBdt = getWalletBdtBalance(data);
  const walletUsd = Number((walletBdt / USD_TO_BDT).toFixed(2));

  if (starBalanceDisplay) {
    starBalanceDisplay.textContent = `⭐ ${stars.toLocaleString("en-US")}`;
  }
  if (starWalletBalanceSub) {
    starWalletBalanceSub.textContent = `Wallet Balance: ${formatBdt(walletBdt)} (${formatUsd(walletUsd)})`;
  }
  if (starAvailableWalletBdt) {
    starAvailableWalletBdt.textContent = formatBdt(walletBdt);
  }
  if (starAvailableWalletUsd) {
    starAvailableWalletUsd.textContent = formatUsd(walletUsd);
  }

  const earnedUsd = Number((earned / STARS_PER_USD).toFixed(2));
  const earnedBdt = Number((earnedUsd * USD_TO_BDT).toFixed(2));
  if (earnedStarsDisplay) {
    earnedStarsDisplay.textContent = `⭐ ${earned.toLocaleString("en-US")}`;
  }
  if (earnedStarsValueSub) {
    earnedStarsValueSub.textContent = `Estimated Value: ${formatUsd(earnedUsd)} • ${formatBdt(earnedBdt)} ($1 = ${USD_TO_BDT} BDT)`;
  }
}

// পোস্টে স্টার গিফট করলে পোস্টের মালিকের users ডকুমেন্টে earnedStars ও stars অ্যাড হবে
export async function giftStarToPostAuthor(postId, starCount) {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const amount = toNonNegativeInt(starCount);
  if (!postId || amount <= 0) return;

  const senderRef = doc(db, "users", currentUser.uid);
  const postRef = doc(db, "prompts", postId);
  const senderName =
    currentUserDocData.name?.trim() ||
    currentUserDocData.displayName?.trim() ||
    currentUser.displayName ||
    currentUser.email?.split("@")[0] ||
    "Member";
  const senderPhoto = resolveHeaderPhoto(currentUser, currentUserDocData);

  await runTransaction(db, async (tx) => {
    const postSnap = await tx.get(postRef);
    if (!postSnap.exists()) {
      throw new Error("POST_NOT_FOUND");
    }

    const postData = postSnap.data() || {};
    const receiverUid = String(
      postData.authorId || postData.uid || postData.userId || postData.createdBy || ""
    ).trim();
    if (!receiverUid) {
      throw new Error("POST_AUTHOR_MISSING");
    }

    const senderSnap = await tx.get(senderRef);
    const senderData = senderSnap.exists() ? senderSnap.data() || {} : {};
    const senderBal = toNonNegativeInt(senderData.stars ?? senderData.starBalance ?? 0);
    if (senderBal < amount) {
      throw new Error("INSUFFICIENT_STARS");
    }

    const receiverRef = doc(db, "users", receiverUid);
    const receiverSnap =
      receiverUid === currentUser.uid ? senderSnap : await tx.get(receiverRef);
    const receiverData = receiverSnap.exists() ? receiverSnap.data() || {} : {};

    const nextSenderStars = Math.max(0, senderBal - amount);
    const senderPayload = {
      stars: nextSenderStars
    };
    if (typeof senderData.starBalance === "number") {
      senderPayload.starBalance = nextSenderStars;
    }
    tx.set(senderRef, senderPayload, { merge: true });

    const baseReceiverStars =
      receiverUid === currentUser.uid
        ? nextSenderStars
        : toNonNegativeInt(receiverData.stars ?? receiverData.starBalance ?? 0);
    const currentEarned = toNonNegativeInt(
      receiverData.earnedStars ?? receiverData.starsEarned ?? 0
    );
    const currentWalletCents = toNonNegativeInt(receiverData.walletBalanceCents);

    const receiverPayload = {
      earnedStars: currentEarned + amount,
      starsEarned: currentEarned + amount,
      stars: baseReceiverStars + amount,
      walletBalanceCents: currentWalletCents + amount * STAR_PRICE_CENTS
    };
    if (typeof receiverData.starBalance === "number") {
      receiverPayload.starBalance = baseReceiverStars + amount;
    }
    tx.set(receiverRef, receiverPayload, { merge: true });

    const currentPostStars = toNonNegativeInt(postData.stars);
    const prevEntry =
      postData.starUsers && typeof postData.starUsers === "object"
        ? postData.starUsers[currentUser.uid]
        : null;
    const prevCount = toNonNegativeInt(prevEntry?.count);
    const nextCount = prevCount + amount;

    tx.update(postRef, {
      stars: currentPostStars + amount,
      [`starUsers.${currentUser.uid}`]: {
        uid: currentUser.uid,
        name: senderName,
        photo: senderPhoto,
        count: nextCount,
        centValue: nextCount * STAR_PRICE_CENTS,
        updatedAt: Date.now()
      }
    });
  });

  if (currentUser && currentUser.uid) {
    await addDoc(collection(db, "users", currentUser.uid, "starGiftLogs"), {
      senderUid: currentUser.uid,
      postId,
      starsGifted: amount,
      createdAt: serverTimestamp()
    }).catch(() => {});
  }
}
function getActiveUsdAmount() {
  const rawCustom = customUsdInput?.value.trim() || "";
  if (rawCustom !== "") {
    const parsed = Number(rawCustom);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return selectedUsd;
}

function validateUsd(usd) {
  return Number.isFinite(usd) && usd >= MIN_USD && usd <= MAX_USD;
}

function setMainStatus(msg, type = "") {
  if (!starStatusText) return;
  starStatusText.textContent = msg;
  starStatusText.className = "status-text";
  if (type) starStatusText.classList.add(type);
}

function showWalletPopup(title, message) {
  if (walletAlertTitle) walletAlertTitle.textContent = title;
  if (walletAlertMessage) walletAlertMessage.textContent = message;
  walletAlertPopup?.classList.remove("hidden");
}

function hideWalletPopup() {
  walletAlertPopup?.classList.add("hidden");
}

closeWalletAlertBtn?.addEventListener("click", hideWalletPopup);
walletAlertPopup?.addEventListener("click", (e) => {
  if (e.target === walletAlertPopup) hideWalletPopup();
});

function setOrderAnimState(state, title = "", sub = "") {
  if (animResetTimer) {
    clearTimeout(animResetTimer);
    animResetTimer = null;
  }

  if (state === "loading") {
    starOrderCard?.classList.add("submitting-glow");
    starOrderAnim?.classList.remove("hidden", "success-anim");
    if (starAnimSpinner) {
      starAnimSpinner.innerHTML = "";
    }
    if (starAnimTitle) {
      starAnimTitle.textContent = title || "Submitting Star Order...";
    }
    if (starAnimSub) {
      starAnimSub.textContent = sub || "Checking your Wallet balance and sending request to Admin.";
    }
  } else if (state === "success") {
    starOrderCard?.classList.remove("submitting-glow");
    starOrderAnim?.classList.remove("hidden");
    starOrderAnim?.classList.add("success-anim");
    if (starAnimSpinner) {
      starAnimSpinner.innerHTML = `<i class="fa-solid fa-check"></i>`;
    }
    if (starAnimTitle) {
      starAnimTitle.textContent = title || "Star Order Submitted!";
    }
    if (starAnimSub) {
      starAnimSub.textContent = sub || `${formatUsd(selectedUsd)} deducted and held until Admin review.`;
    }
    animResetTimer = setTimeout(() => {
      starOrderAnim?.classList.add("hidden");
      starOrderAnim?.classList.remove("success-anim");
    }, 3400);
  } else {
    starOrderCard?.classList.remove("submitting-glow");
    starOrderAnim?.classList.add("hidden");
    starOrderAnim?.classList.remove("success-anim");
  }
}

packButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedUsd = Number(btn.dataset.usd) || 1;
  });
});

buyStarsBtn?.addEventListener("click", async () => {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }
  if (isBuying) return;

  const usd = getActiveUsdAmount();
  if (!validateUsd(usd)) {
    setMainStatus(
      `Amount must be between $${MIN_USD} (133 BDT) and $${MAX_USD} (13,300 BDT).`,
      "error"
    );
    return;
  }

  const normalizedUsd = Number(usd.toFixed(2));
  const requiredBdt = Number((normalizedUsd * USD_TO_BDT).toFixed(2));
  const starsToAdd = Math.round(normalizedUsd * STARS_PER_USD);
  const availableBdt = getWalletBdtBalance(currentUserDocData);

  if (availableBdt <= 0) {
    showWalletPopup(
      "No Wallet Balance",
      `Your Wallet has 0 BDT. You need ${formatBdt(requiredBdt)} to buy ⭐ ${starsToAdd.toLocaleString()}.`
    );
    return;
  }

  if (availableBdt < requiredBdt) {
    showWalletPopup(
      "Insufficient Wallet Balance",
      `Required: ${formatBdt(requiredBdt)} (${formatUsd(normalizedUsd)}), but your Wallet only has ${formatBdt(availableBdt)}.`
    );
    return;
  }

  isBuying = true;
  if (buyStarsBtn) buyStarsBtn.disabled = true;
  setMainStatus("");
  setOrderAnimState(
    "loading",
    `Sending ⭐ ${starsToAdd.toLocaleString()} Order...`,
    `Deducting & holding ${formatBdt(requiredBdt)} (${formatUsd(normalizedUsd)}) and sending request to Admin.`
  );

  try {
    const userName =
      currentUserDocData.name?.trim() ||
      currentUserDocData.displayName?.trim() ||
      currentUser.displayName ||
      currentUser.email?.split("@")[0] ||
      "Member";

    const userPhoto = resolveHeaderPhoto(currentUser, currentUserDocData);
    const userRef = doc(db, "users", currentUser.uid);

    await runTransaction(db, async (tx) => {
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists()) {
        throw new Error("USER_DOC_MISSING");
      }

      const latestData = userSnap.data() || {};
      const latestBdt = getWalletBdtBalance(latestData);
      if (latestBdt < requiredBdt) {
        throw new Error("INSUFFICIENT_BALANCE");
      }

      const nextBdt = Math.max(0, Number((latestBdt - requiredBdt).toFixed(2)));
      const nextUsd = Math.max(0, Number((nextBdt / USD_TO_BDT).toFixed(2)));
      const currentHeldUsd = Number(latestData.starHeldUsd ?? 0) || 0;
      const nextHeldUsd = Number((currentHeldUsd + normalizedUsd).toFixed(2));
      const currentHeldBdt = Number(latestData.starHeldBdt ?? 0) || 0;
      const nextHeldBdt = Number((currentHeldBdt + requiredBdt).toFixed(2));

      const walletUpdate = {
        walletBalanceBdt: nextBdt,
        walletBalance: nextUsd,
        starHeldUsd: nextHeldUsd,
        starHeldBdt: nextHeldBdt
      };

      if (typeof latestData.balance === "number") {
        walletUpdate.balance = nextUsd;
      }
      if (typeof latestData.usdBalance === "number") {
        walletUpdate.usdBalance = nextUsd;
      }
      if (typeof latestData.walletUsd === "number") {
        walletUpdate.walletUsd = nextUsd;
      }
      if (typeof latestData.walletBalanceCents === "number") {
        walletUpdate.walletBalanceCents = Math.max(0, Math.round(nextUsd * 100));
      }

      tx.update(userRef, walletUpdate);
    });

    await addDoc(collection(db, "starPurchaseRequests"), {
      uid: currentUser.uid,
      userName,
      userEmail: currentUser.email || "",
      userPhoto,
      usdAmount: normalizedUsd,
      bdtAmount: requiredBdt,
      heldUsd: normalizedUsd,
      heldBdt: requiredBdt,
      rateBdtPerUsd: USD_TO_BDT,
      starsToAdd,
      creditField: "purchasedStars",
      deductWalletOnApprove: false,
      walletDeductedOnSubmit: true,
      held: true,
      refunded: false,
      settled: false,
      status: "pending",
      rejectReason: "",
      createdAt: serverTimestamp()
    });

    setOrderAnimState(
      "success",
      `Order Sent: ⭐ ${starsToAdd.toLocaleString()} Stars`,
      `${formatBdt(requiredBdt)} (${formatUsd(normalizedUsd)}) deducted and held. No refund on approve; refunded if rejected.`
    );
    setMainStatus(
      `Request sent for ⭐ ${starsToAdd.toLocaleString()}. ${formatBdt(requiredBdt)} held in escrow until Admin review.`,
      "success"
    );
  } catch (err) {
    console.error("Star purchase request failed:", err);
    setOrderAnimState("idle");
    if (err?.message === "INSUFFICIENT_BALANCE") {
      const latestBal = getWalletBdtBalance(currentUserDocData);
      showWalletPopup(
        "Insufficient Wallet Balance",
        `Required: ${formatBdt(requiredBdt)} (${formatUsd(normalizedUsd)}), but your Wallet only has ${formatBdt(latestBal)}.`
      );
      setMainStatus("Insufficient wallet balance to place star order.", "error");
    } else {
      setMainStatus("Could not send request. Please try again.", "error");
    }
  } finally {
    isBuying = false;
    if (buyStarsBtn) buyStarsBtn.disabled = false;
  }
});

async function handleStarLogout() {
  try {
    if (typeof unsubUserDoc === "function") {
      unsubUserDoc();
      unsubUserDoc = null;
    }
    if (typeof unsubAuthorPrompts === "function") {
      unsubAuthorPrompts();
      unsubAuthorPrompts = null;
    }
    await logoutUser();
    window.location.href = "login.html";
  } catch (err) {
    console.error("Logout failed:", err);
  }
}

logoutBtn?.addEventListener("click", handleStarLogout);
drawerLogoutBtn?.addEventListener("click", handleStarLogout);

watchAuth((user) => {
  currentUser = user;
  currentUserDocData = {};
  earnedStarsFromPosts = 0;

  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }
  if (typeof unsubAuthorPrompts === "function") {
    unsubAuthorPrompts();
    unsubAuthorPrompts = null;
  }

  if (!user) {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    applyHeaderAvatar("", "Member");
    renderWalletAndStarUI({});
    if (starWalletBalanceSub) {
      starWalletBalanceSub.textContent = "Sign in to check Wallet balance and buy stars.";
    }
    return;
  }

  guestActions?.classList.add("hidden");
  userActions?.classList.remove("hidden");
  const fallbackName = user.displayName || user.email?.split("@")[0] || "Member";
  if (headerUserName) {
    headerUserName.textContent = fallbackName;
  }
  applyHeaderAvatar(resolveHeaderPhoto(user, {}), fallbackName);
  renderWalletAndStarUI({});

  unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    currentUserDocData = data;

    const resolvedName =
      data.name?.trim() ||
      data.displayName?.trim() ||
      fallbackName;
    if (headerUserName) {
      headerUserName.textContent = resolvedName;
    }
    applyHeaderAvatar(resolveHeaderPhoto(user, data), resolvedName);
    renderWalletAndStarUI(data);
  });

  const authorPromptsQ = query(collection(db, "prompts"), where("authorId", "==", user.uid));
  unsubAuthorPrompts = onSnapshot(authorPromptsQ, (snap) => {
    earnedStarsFromPosts = snap.docs.reduce((sum, d) => {
      return sum + getPostEarnedStarCount(d.data() || {}, user.uid);
    }, 0);
    renderWalletAndStarUI(currentUserDocData);
  });
});

import "./notif-badge.js";
import "./notif-alert.js";
