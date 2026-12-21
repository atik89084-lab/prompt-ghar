import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import { uploadMediaToCloudinary } from "./cloudinary-upload.js";
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  deleteDoc,
  setDoc,
  updateDoc,
  runTransaction,
  arrayUnion,
  arrayRemove,
  addDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import "./notif-badge.js";
import "./notif-alert.js";

const STAR_PRICE_CENTS = 1; // ১ স্টার = ১ সেন্ট
const STAR_PACK_OPTIONS = [1, 5, 10, 50, 100, 200];

const params = new URLSearchParams(window.location.search);
const requestedUid = params.get("uid") || "";

const topProfileTab = document.getElementById("topProfileTab");
const bottomProfileTab = document.getElementById("bottomProfileTab");

const profileBannerImg = document.getElementById("profileBannerImg");
const profileBannerPlaceholder = document.getElementById("profileBannerPlaceholder");
const profileBannerInput = document.getElementById("profileBannerInput");
const bannerCameraBtn = document.getElementById("bannerCameraBtn");

const profileBigAvatar = document.getElementById("profileBigAvatar");
const profilePhotoInput = document.getElementById("profilePhotoInput");
const avatarCameraBtn = document.getElementById("avatarCameraBtn");
const profileDisplayName = document.getElementById("profileDisplayName");
const profileVerifiedBadge = document.getElementById("profileVerifiedBadge");
const profileRoleBadge = document.getElementById("profileRoleBadge");
const profileHandleText = document.getElementById("profileHandleText");
const profileBioText = document.getElementById("profileBioText");
const profileWebsiteLink = document.getElementById("profileWebsiteLink");
const profileWebsiteLabel = document.getElementById("profileWebsiteLabel");
const profileActionRow = document.getElementById("profileActionRow");
const profileStatusMsg = document.getElementById("profileStatusMsg");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const statPostsCount = document.getElementById("statPostsCount");
const statFollowersCount = document.getElementById("statFollowersCount");
const statFollowingCount = document.getElementById("statFollowingCount");

const profileTabsBar = document.getElementById("profileTabsBar");
const savedTabBtn = document.getElementById("savedTabBtn");
const profileContentArea = document.getElementById("profileContentArea");

const profileLightbox = document.getElementById("profileImageLightbox");
const profileLightboxFullImg = document.getElementById("profileLightboxFullImg");
const closeProfileLightboxBtn = document.getElementById("closeProfileLightboxBtn");

const REACTIONS = [
  { key: "like", emoji: "👍", label: "Like" },
  { key: "love", emoji: "❤️", label: "Love" },
  { key: "fire", emoji: "🔥", label: "Fire" },
  { key: "wow", emoji: "🤯", label: "Wow" },
  { key: "haha", emoji: "😂", label: "Haha" }
];
let currentUser = null;
let currentUserStarBalance = 0;
let targetUid = "";
let targetUserDoc = null;
let fallbackProfileMeta = { name: "", photo: "", banner: "" };
let userPosts = [];
let savedPosts = [];
let followersList = [];
let followingList = [];
let isFollowedByMe = false;
let activeTab = "posts";

let openPickerPostId = null;
let openPostMenuId = null;
let isProfileMenuOpen = false;
let reactionModalState = null;
let starPopupState = null; // { postId, mode: "picker" | "no-stars" | "own-post", sending }
let longPressTimer = null;
let longPressTriggeredPostId = null;
let audioCtx = null;

let followUserProfilesMap = new Map();
const followProfileUnsubs = new Map();

let unsubTargetUser = null;
let unsubCurrentUserDoc = null;
let unsubUserPosts = null;
let unsubFollowers = null;
let unsubFollowing = null;
let unsubFollowCheck = null;
let unsubSavedPosts = null;
let unsubFallbackFollowMeta = null;
function isAccountVerified(userDoc) {
  const d = userDoc && typeof userDoc === "object" ? userDoc : {};
  const verifStatus = String(d.verificationStatus || d.verifiedStatus || "").toLowerCase();
  const badgeColor = String(
    d.badgeColor || d.verificationBadgeColor || d.verifiedBadgeColor || d.tickColor || ""
  ).toLowerCase();
  const hasGoldFlag =
    d.goldVerified === true ||
    d.isGoldVerified === true ||
    d.hasGoldBadge === true ||
    d.goldBadge === true ||
    d.isGold === true ||
    verifStatus === "gold" ||
    verifStatus === "golden" ||
    badgeColor.includes("gold") ||
    badgeColor.includes("ffc300") ||
    badgeColor.includes("ffd700") ||
    badgeColor.includes("ffb703");

  return (
    hasGoldFlag ||
    d.verified === true ||
    d.isVerified === true ||
    d.badgeVerified === true ||
    d.hasVerifiedBadge === true ||
    d.verifiedBadge === true ||
    verifStatus === "approved" ||
    verifStatus === "verified" ||
    verifStatus === "active"
  );
}

function getGoldenTickHTML(className = "profile-verified-badge golden-tick", title = "Verified Account") {
  return `<span class="${className}" title="${escapeHTML(title)}" aria-label="${escapeHTML(title)}" style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:linear-gradient(135deg,#ffd700,#ffc300);color:#111;font-size:0.7rem;font-weight:800;box-shadow:0 0 8px rgba(255,195,0,0.45);flex-shrink:0;"><i class="fa-solid fa-check"></i></span>`;
}

function setProfileNotice(msg = "", isSuccess = false) {
  if (!profileStatusMsg) return;
  profileStatusMsg.style.color = isSuccess ? "var(--gold)" : "var(--danger)";
  profileStatusMsg.textContent = msg;
}
function hasStarSenderBadge(userDoc, uid = "", posts = []) {
  const d = userDoc && typeof userDoc === "object" ? userDoc : {};

  const explicitFlag =
    d.hasStarSenderBadge === true ||
    d.starSenderBadge === true ||
    d.isStarSender === true ||
    d.starPurchased === true ||
    d.starsPurchased === true ||
    d.hasBoughtStars === true ||
    d.purchasedStars === true;

  if (explicitFlag) return true;

  const numericIndicators = [
    d.totalStarsBought,
    d.boughtStars,
    d.purchasedStarsCount,
    d.starsPurchasedCount,
    d.starsSent,
    d.sentStars,
    d.totalStarsSent,
    d.starBalance,
    d.stars
  ];

  const hasPositiveAmount = numericIndicators.some((val) => {
    const num = Number(val);
    return Number.isFinite(num) && num > 0;
  });

  if (hasPositiveAmount) return true;

  if (uid && Array.isArray(posts)) {
    const sentOnAnyPost = posts.some((p) => {
      const sUsers = p?.starUsers && typeof p.starUsers === "object" ? p.starUsers : null;
      const entry = sUsers ? sUsers[uid] : null;
      return Boolean(entry && (Number(entry.count) > 0 || entry.uid === uid));
    });
    if (sentOnAnyPost) return true;
  }

  return false;
}
function getCurrentActorInfo() {
  if (!currentUser) return { name: "Member", photo: "" };
  const isViewingSelf = Boolean(targetUid && currentUser.uid === targetUid && targetUserDoc);
  const name =
    (isViewingSelf ? targetUserDoc?.name || targetUserDoc?.displayName : "") ||
    currentUser.displayName ||
    currentUser.email?.split("@")[0] ||
    "Member";
  const photo =
    (isViewingSelf ? targetUserDoc?.photo || targetUserDoc?.photoURL : "") ||
    currentUser.photoURL ||
    "";
  return { name, photo };
}

async function sendProfileNotification(recipientUid, payload = {}) {
  if (!currentUser || !recipientUid || currentUser.uid === recipientUid) return;
  const actor = getCurrentActorInfo();

  await addDoc(collection(db, "users", recipientUid, "notifications"), {
    actorId: currentUser.uid,
    actorName: actor.name,
    actorPhoto: actor.photo,
    read: false,
    createdAt: serverTimestamp(),
    ...payload
  }).catch((err) => {
    console.error("Failed to send notification:", err);
  });
}

function playLikeSound(isRemoving = false) {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioCtx) audioCtx = new AudioContextClass();
    if (audioCtx.state === "suspended") audioCtx.resume();
        const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";

    if (isRemoving) {
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.09);
    } else {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.11);
    }

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  } catch (_) {}
}

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function openPhotoLightbox(url) {
  if (!url || !profileLightbox || !profileLightboxFullImg) return;
  profileLightboxFullImg.src = url;
  profileLightbox.classList.remove("hidden");
}

function closePhotoLightbox() {
  if (!profileLightbox || !profileLightboxFullImg) return;
  profileLightbox.classList.add("hidden");
  profileLightboxFullImg.src = "";
}
closeProfileLightboxBtn?.addEventListener("click", closePhotoLightbox);
profileLightbox?.addEventListener("click", (e) => {
  if (e.target === profileLightbox || !e.target.closest(".img-lightbox-box img")) {
    closePhotoLightbox();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (!profileLightbox?.classList.contains("hidden")) {
      closePhotoLightbox();
    } else if (starPopupState && !starPopupState.sending) {
      starPopupState = null;
      renderStarPopupModal();
    } else if (reactionModalState) {
      reactionModalState = null;
      renderReactionModal();
    } else if (openPostMenuId) {
      openPostMenuId = null;
      renderActiveTab();
    } else if (isProfileMenuOpen) {
      isProfileMenuOpen = false;
      renderProfileHeader();
    }
  }
});

drawerLogoutBtn?.addEventListener("click", async () => {
  try {
    await logoutUser();
  } catch (err) {
    console.error("Logout failed:", err);
  }
  window.location.href = "login.html";
});

async function shareCurrentProfile(displayName) {
  const shareUrl = window.location.href;
  const shareTitle = `${displayName || "Profile"} — Prompt Ghor`;
  try {
    if (navigator.share) {
      await navigator.share({ title: shareTitle, url: shareUrl });
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(shareUrl);
      setProfileNotice("Profile link copied!", true);
      setTimeout(() => {
        if (profileStatusMsg?.textContent === "Profile link copied!") {
          setProfileNotice("");
        }
      }, 1800);
    }
  } catch (_) {}
}
function syncProfileNavActiveState() {
  const isViewingOtherUser = Boolean(
    requestedUid && (!currentUser || requestedUid !== currentUser.uid)
  );
  const isOwnProfile = Boolean(
    currentUser && targetUid && currentUser.uid === targetUid && !isViewingOtherUser
  );

  topProfileTab?.classList.toggle("active", isOwnProfile);
  bottomProfileTab?.classList.toggle("active", isOwnProfile);
}

function normalizeWebsiteUrl(rawUrl = "") {
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return "";
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return "";
  } catch (_) {
    return "";
  }
}

async function handleDirectMediaUpdate(file, kind) {
  if (!file) return;
  if (!currentUser || currentUser.uid !== targetUid) {
    window.location.href = "login.html";
    return;
  }

  const label = kind === "banner" ? "banner" : "profile photo";
  setProfileNotice(`Uploading ${label}...`, true);

  try {
    const uploaded = await uploadMediaToCloudinary(file);
    const uploadedUrl = typeof uploaded === "string" ? uploaded : uploaded?.url || "";
    if (!uploadedUrl) throw new Error("Empty URL");

    const payload =
      kind === "banner"
        ? {
            bannerURL: uploadedUrl,
            banner: uploadedUrl,
            updatedAt: Date.now()
          }
        : {
            photo: uploadedUrl,
            photoURL: uploadedUrl,
            updatedAt: Date.now()
          };

    await setDoc(doc(db, "users", currentUser.uid), payload, { merge: true });
    targetUserDoc = { ...(targetUserDoc || {}), ...payload };
    renderProfileHeader();
    setProfileNotice(`Profile ${label} updated!`, true);
    setTimeout(() => {
      if (profileStatusMsg?.textContent === `Profile ${label} updated!`) {
        setProfileNotice("");
      }
    }, 2000);
  } catch (err) {
    console.error(`Failed to update ${label}:`, err);
    setProfileNotice(err?.message || `Could not upload ${label}. Please try again.`, false);
  } finally {
    if (kind === "banner" && profileBannerInput) profileBannerInput.value = "";
    if (kind === "avatar" && profilePhotoInput) profilePhotoInput.value = "";
  }
}
bannerCameraBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  if (!currentUser || currentUser.uid !== targetUid) return;
  profileBannerInput?.click();
});

avatarCameraBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  if (!currentUser || currentUser.uid !== targetUid) return;
  profilePhotoInput?.click();
});

profileBannerInput?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (file) await handleDirectMediaUpdate(file, "banner");
});

profilePhotoInput?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (file) await handleDirectMediaUpdate(file, "avatar");
});

function getCreatedMs(post) {
  if (!post?.createdAt) return 0;
  const d =
    typeof post.createdAt.toDate === "function"
      ? post.createdAt.toDate()
      : new Date(post.createdAt);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function formatDateLabel(ts) {
  if (!ts) return "Just now";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "Just now";
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getPostReactionsMap(post) {
  const raw = post?.reactions && typeof post.reactions === "object" ? post.reactions : {};
  const likes = Array.isArray(post?.likes) ? post.likes : [];
  const normalized = {};

  REACTIONS.forEach((r) => {
    normalized[r.key] = Array.isArray(raw[r.key]) ? [...raw[r.key]] : [];
  });

  likes.forEach((uid) => {
    const exists = Object.values(normalized).some((arr) => arr.includes(uid));
    if (!exists) normalized.like.push(uid);
  });

  return normalized;
}

function getUserReactionKey(reactionsMap, uid) {
  if (!uid) return null;
  for (const r of REACTIONS) {
    if ((reactionsMap[r.key] || []).includes(uid)) return r.key;
  }
  return null;
}

function findPostById(postId) {
  return userPosts.find((p) => p.id === postId) || savedPosts.find((p) => p.id === postId) || null;
}
function cleanupFollowProfileListeners() {
  for (const unsub of followProfileUnsubs.values()) {
    if (typeof unsub === "function") unsub();
  }
  followProfileUnsubs.clear();
  followUserProfilesMap.clear();
}

function syncFollowUserProfiles(list) {
  const activeUids = new Set((list || []).map((u) => u.uid).filter(Boolean));
  for (const [uid, unsub] of followProfileUnsubs.entries()) {
    if (!activeUids.has(uid)) {
      if (typeof unsub === "function") unsub();
      followProfileUnsubs.delete(uid);
      followUserProfilesMap.delete(uid);
    }
  }
  activeUids.forEach((uid) => {
    if (followProfileUnsubs.has(uid)) return;
    const unsub = onSnapshot(doc(db, "users", uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        followUserProfilesMap.set(uid, { ...data, name: data.name || data.displayName || "", photo: data.photo || data.photoURL || "" });
      } else followUserProfilesMap.delete(uid);
      if (activeTab === "followers" || activeTab === "following") renderActiveTab();
    });
    followProfileUnsubs.set(uid, unsub);
  });
}

function cleanupTargetListeners() {
  [unsubTargetUser, unsubUserPosts, unsubFollowers, unsubFollowing, unsubFollowCheck, unsubFallbackFollowMeta].forEach((fn) => { if (typeof fn === "function") fn(); });
  unsubTargetUser = null; unsubUserPosts = null; unsubFollowers = null; unsubFollowing = null; unsubFollowCheck = null; unsubFallbackFollowMeta = null;
  cleanupFollowProfileListeners();
}
function cleanupSavedListener() { if (typeof unsubSavedPosts === "function") { unsubSavedPosts(); unsubSavedPosts = null; } }
function cleanupCurrentUserDocListener() { if (typeof unsubCurrentUserDoc === "function") { unsubCurrentUserDoc(); unsubCurrentUserDoc = null; } }
function resolveFallbackMetaFromCurrentUserFollowing(uid) {
  if (typeof unsubFallbackFollowMeta === "function") { unsubFallbackFollowMeta(); unsubFallbackFollowMeta = null; }
  if (!currentUser || !uid) return;
  unsubFallbackFollowMeta = onSnapshot(doc(db, "users", currentUser.uid, "following", uid), (snap) => {
    if (snap.exists()) { const data = snap.data(); if (data?.name && !fallbackProfileMeta.name) { fallbackProfileMeta = { ...fallbackProfileMeta, name: data.name }; renderProfileHeader(); } }
  });
}

function renderProfileHeader() {
  syncProfileNavActiveState();
  const isOwnProfile = Boolean(currentUser && targetUid && currentUser.uid === targetUid);
  const fallbackName = isOwnProfile ? currentUser.displayName || currentUser.email?.split("@")[0] || "Member" : fallbackProfileMeta.name || "Member";
  const displayName = targetUserDoc?.name || targetUserDoc?.displayName || fallbackName;
  const username = String(targetUserDoc?.username || "").trim().toLowerCase();
  const isVerified = isAccountVerified(targetUserDoc);
  const isAdmin = targetUserDoc?.role === "admin" || targetUserDoc?.isAdmin === true;
  const showStarSender = hasStarSenderBadge(targetUserDoc, targetUid, userPosts);
  const bannerUrl = targetUserDoc?.bannerURL || targetUserDoc?.banner || targetUserDoc?.coverURL || targetUserDoc?.coverPhoto || fallbackProfileMeta.banner || "";
  const photo = targetUserDoc?.photo || targetUserDoc?.photoURL || fallbackProfileMeta.photo || (isOwnProfile ? currentUser.photoURL : "") || "";
  const bio = targetUserDoc?.bio || (isOwnProfile ? "Share your best AI prompts with Prompt Ghor." : "Prompt Ghor creator");
  const safeWebsite = normalizeWebsiteUrl(targetUserDoc?.website || "");
  const initial = displayName.trim().charAt(0).toUpperCase() || "M";
  bannerCameraBtn?.classList.toggle("hidden", !isOwnProfile);
  avatarCameraBtn?.classList.toggle("hidden", !isOwnProfile);

  if (profileBannerImg && profileBannerPlaceholder) {
    if (bannerUrl) { profileBannerImg.src = bannerUrl; profileBannerImg.classList.remove("hidden"); profileBannerPlaceholder.classList.add("hidden"); profileBannerImg.onclick = () => openPhotoLightbox(bannerUrl); }
    else { profileBannerImg.src = ""; profileBannerImg.classList.add("hidden"); profileBannerPlaceholder.classList.remove("hidden"); profileBannerImg.onclick = null; }
  }
  if (profileDisplayName) profileDisplayName.textContent = displayName;
  if (profileVerifiedBadge) {
    profileVerifiedBadge.classList.toggle("hidden", !isVerified);
    if (isVerified) {
      profileVerifiedBadge.className = "profile-verified-badge golden-tick";
      profileVerifiedBadge.innerHTML = `<i class="fa-solid fa-check"></i>`;
      profileVerifiedBadge.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:linear-gradient(135deg,#ffd700,#ffc300);color:#111;font-size:0.7rem;font-weight:800;box-shadow:0 0 8px rgba(255,195,0,0.45);flex-shrink:0;";
    } else profileVerifiedBadge.innerHTML = "";
  }
  if (profileBioText) profileBioText.textContent = bio;
  if (profileHandleText) profileHandleText.textContent = username ? `@${username}` : "";
  const starSenderBadgeHTML = showStarSender ? `<span class="creator-role-badge star-sender-badge" title="Star Sender"><i class="fa-solid fa-star"></i><span>Star Sender</span></span>` : "";
  if (profileRoleBadge) {
    const roleInner = isAdmin ? `<i class="fa-solid fa-crown"></i><span>Admin</span>` : `<i class="fa-solid fa-feather-pointed"></i><span>Creator</span>`;
    profileRoleBadge.className = isAdmin ? "creator-role-badge admin-badge" : "creator-role-badge";
    profileRoleBadge.innerHTML = `${roleInner}${starSenderBadgeHTML}`;
    profileRoleBadge.classList.remove("hidden");
  }
  if (profileWebsiteLink && profileWebsiteLabel) {
    if (safeWebsite) { profileWebsiteLink.href = safeWebsite; profileWebsiteLabel.textContent = safeWebsite.replace(/^https?:\/\//i, "").replace(/\/$/, ""); profileWebsiteLink.classList.remove("hidden"); }
    else { profileWebsiteLink.href = "#"; profileWebsiteLabel.textContent = ""; profileWebsiteLink.classList.add("hidden"); }
  }
  if (profileBigAvatar) {
    profileBigAvatar.innerHTML = photo ? `<img src="${escapeHTML(photo)}" alt="${escapeHTML(displayName)}" class="zoomable-post-img" style="width:100%;height:100%;object-fit:cover;cursor:zoom-in;" />` : escapeHTML(initial);
    profileBigAvatar.onclick = photo ? () => openPhotoLightbox(photo) : null;
    profileBigAvatar.style.cursor = photo ? "zoom-in" : "default";
  }
  if (statPostsCount) statPostsCount.textContent = String(userPosts.length);
  if (statFollowersCount) statFollowersCount.textContent = String(followersList.length);
  if (statFollowingCount) statFollowingCount.textContent = String(followingList.length);
  const shareProfileBtnHTML = `<button type="button" id="profileShareBtn" class="btn-outline" title="Share Profile"><i class="fa-solid fa-share-nodes"></i><span>Share</span></button>`;
  const threeDotMenuHTML = `<div class="profile-more-wrap" data-profile-more-wrap><button type="button" id="profileMoreBtn" class="btn-icon" title="More Options" aria-label="More Options"><i class="fa-solid fa-ellipsis-vertical"></i></button><div id="profileMoreDropdown" class="profile-more-menu ${isProfileMenuOpen ? "" : "hidden"}" role="menu"><a href="wallet.html" class="more-menu-item" role="menuitem"><i class="fa-solid fa-wallet"></i><span>Wallet</span></a><a href="verification.html" class="more-menu-item" role="menuitem"><i class="fa-solid fa-certificate"></i><span>Verified Badge</span></a><a href="settings.html" class="more-menu-item" role="menuitem"><i class="fa-solid fa-gear"></i><span>Settings</span></a></div></div>`;
  if (!profileActionRow) return;
  if (isOwnProfile) {
    savedTabBtn?.classList.remove("hidden");
    profileActionRow.innerHTML = `<a href="personal-info.html" id="editProfileLinkBtn" class="btn-outline" style="text-decoration:none;"><i class="fa-regular fa-pen-to-square"></i><span>Edit Profile</span></a>${shareProfileBtnHTML}${threeDotMenuHTML}`;
    document.getElementById("profileShareBtn")?.addEventListener("click", () => shareCurrentProfile(displayName));
  } else {
    savedTabBtn?.classList.add("hidden");
    if (activeTab === "saved") activeTab = "posts";
    if (!targetUid) {
      profileActionRow.innerHTML = `${shareProfileBtnHTML}${threeDotMenuHTML}<a href="login.html" class="btn-gold">Sign In</a>`;
      document.getElementById("profileShareBtn")?.addEventListener("click", () => shareCurrentProfile(displayName));
    } else {
      profileActionRow.innerHTML = `<button type="button" id="profileFollowBtn" class="follow-btn ${isFollowedByMe ? "following" : ""}">${isFollowedByMe ? "Following" : "Follow"}</button>${shareProfileBtnHTML}<a href="messages.html?uid=${encodeURIComponent(targetUid)}" id="profileMsgBtn" class="btn-outline" title="Message ${escapeHTML(displayName)}"><i class="fa-regular fa-comment-dots"></i><span>Message</span></a>${threeDotMenuHTML}`;
      document.getElementById("profileShareBtn")?.addEventListener("click", () => shareCurrentProfile(displayName));
      document.getElementById("profileFollowBtn")?.addEventListener("click", async () => {
        setProfileNotice("");
        if (!currentUser) { window.location.href = "login.html"; return; }
        if (currentUser.uid === targetUid) return;
        const myFollowingRef = doc(db, "users", currentUser.uid, "following", targetUid);
        const theirFollowerRef = doc(db, "users", targetUid, "followers", currentUser.uid);
        const actor = getCurrentActorInfo();
        try {
          if (isFollowedByMe) await Promise.allSettled([deleteDoc(myFollowingRef), deleteDoc(theirFollowerRef)]);
          else await Promise.allSettled([setDoc(myFollowingRef, { uid: targetUid, name: displayName, followedAt: Date.now() }), setDoc(theirFollowerRef, { uid: currentUser.uid, name: actor.name, followedAt: Date.now() }), sendProfileNotification(targetUid, { type: "follow" })]);
        } catch (err) { console.error("Follow toggle failed:", err); setProfileNotice("Could not update follow status.", false); }
      });
    }
  }
  document.getElementById("profileMoreBtn")?.addEventListener("click", (e) => { e.stopPropagation(); openPostMenuId = null; isProfileMenuOpen = !isProfileMenuOpen; renderProfileHeader(); });
}
function renderReactionModal() {
  const existing = document.getElementById("profileReactionModal");
  if (existing) existing.remove();
  if (!reactionModalState) return;
  const post = findPostById(reactionModalState.postId);
  if (!post) { reactionModalState = null; return; }
  const reactionsMap = getPostReactionsMap(post);
  const reactionUsers = post.reactionUsers && typeof post.reactionUsers === "object" ? post.reactionUsers : {};
  const starUsers = post.starUsers && typeof post.starUsers === "object" ? post.starUsers : {};
  const totalStars = typeof post.stars === "number" ? post.stars : 0;
  const starEntries = Object.entries(starUsers).map(([uid, entry]) => {
    const info = entry && typeof entry === "object" ? entry : {};
    const count = Number(info.count) || 0;
    return { uid, emoji: "⭐", count, name: info.name || (uid === currentUser?.uid ? currentUser.displayName || "Member" : "Member"), photo: info.photo || "" };
  }).filter((item) => item.count > 0);
  const activeTabKey = reactionModalState.tab || "all";
  const entries = [];
  if (activeTabKey !== "star") {
    REACTIONS.forEach((r) => {
      (reactionsMap[r.key] || []).forEach((uid) => {
        if (activeTabKey !== "all" && activeTabKey !== r.key) return;
        const info = reactionUsers[uid] || {};
        entries.push({ uid, emoji: r.emoji, count: 0, name: info.name || (uid === currentUser?.uid ? currentUser.displayName || "Member" : "Member"), photo: info.photo || "" });
      });
    });
  }
  if (activeTabKey === "all" || activeTabKey === "star") starEntries.forEach((st) => entries.push(st));
  const tabsHTML = [`<button type="button" class="rm-tab ${activeTabKey === "all" ? "active" : ""}" data-rm-tab="all">All</button>`, ...REACTIONS.map((r) => { const count = (reactionsMap[r.key] || []).length; return count === 0 ? "" : `<button type="button" class="rm-tab ${activeTabKey === r.key ? "active" : ""}" data-rm-tab="${r.key}"><span>${r.emoji}</span><span>${count}</span></button>`; }), totalStars > 0 || starEntries.length > 0 ? `<button type="button" class="rm-tab ${activeTabKey === "star" ? "active" : ""}" data-rm-tab="star"><span>⭐</span><span>${totalStars || starEntries.reduce((s, x) => s + x.count, 0)}</span></button>` : ""].join("");
  const rowsHTML = entries.length === 0 ? `<div class="empty-box" style="padding:20px;"><p>No reactions or stars in this tab yet.</p></div>` : entries.map((item) => {
    const initial = item.name.trim().charAt(0).toUpperCase() || "M";
    const avatarHTML = item.photo ? `<img src="${escapeHTML(item.photo)}" alt="${escapeHTML(item.name)}" />` : escapeHTML(initial);
    const badgeText = item.count > 0 ? `${item.emoji} ${item.count}` : item.emoji;
    return `<a href="profile.html?uid=${encodeURIComponent(item.uid)}" class="rm-user-row"><div class="rm-user-left"><div class="post-avatar">${avatarHTML}</div><span class="rm-user-name">${escapeHTML(item.name)}</span></div><span class="rm-emoji-badge">${badgeText}</span></a>`;
  }).join("");
  const modalEl = document.createElement("div");
  modalEl.id = "profileReactionModal";
  modalEl.className = "reaction-modal-backdrop";
  modalEl.innerHTML = `<div class="reaction-modal-card" role="dialog" aria-label="Post Reactions"><div class="reaction-modal-head"><div class="reaction-modal-tabs">${tabsHTML}</div><button type="button" id="closeProfileReactionModalBtn" class="btn-icon" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div><div class="reaction-modal-list">${rowsHTML}</div></div>`;
  modalEl.addEventListener("click", (e) => {
    if (e.target === modalEl || e.target.closest("#closeProfileReactionModalBtn")) { reactionModalState = null; renderReactionModal(); return; }
    const tabBtn = e.target.closest("[data-rm-tab]");
    if (tabBtn) { reactionModalState.tab = tabBtn.dataset.rmTab; renderReactionModal(); }
  });
  document.body.appendChild(modalEl);
}

function renderStarPopupModal() {
  const existing = document.getElementById("profileStarPopupModal");
  if (existing) existing.remove();
  if (!starPopupState) return;
  const post = findPostById(starPopupState.postId);
  if (!post && starPopupState.mode !== "no-stars") { starPopupState = null; return; }
  const postOwnerId = String(post?.authorId || "").trim();
  const isOwnPost = starPopupState.mode === "own-post" || Boolean(currentUser && postOwnerId && postOwnerId === currentUser.uid);
  const modalEl = document.createElement("div");
  modalEl.id = "profileStarPopupModal";
  modalEl.className = "reaction-modal-backdrop";
  modalEl.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:16px;z-index:9999;";
  if (isOwnPost) {
    modalEl.innerHTML = `<div class="reaction-modal-card" role="dialog" aria-modal="true" aria-label="Cannot Send Star to Own Post" style="max-width:360px;width:100%;background:#1e2029;border:1px solid rgba(255,195,0,0.22);border-radius:18px;padding:24px 20px;color:#fff;text-align:center;"><div style="font-size:2.3rem;margin-bottom:10px;color:#ffc300;">⭐</div><h3 style="margin:0 0 8px;font-size:1.15rem;font-weight:700;">Not Allowed!</h3><p style="margin:0 0 20px;font-size:0.9rem;color:#cbd5e1;line-height:1.5;">You cannot send stars to your own post.</p><div style="display:flex;justify-content:center;"><button type="button" id="closeProfileOwnStarAlertBtn" style="padding:10px 22px;border-radius:10px;background:#ffc300;color:#111;font-weight:700;border:none;cursor:pointer;">Okay</button></div></div>`;
    modalEl.addEventListener("click", (e) => { if (e.target === modalEl || e.target.closest("#closeProfileOwnStarAlertBtn")) { starPopupState = null; renderStarPopupModal(); } });
    document.body.appendChild(modalEl); return;
  }
  const isNoStars = starPopupState.mode === "no-stars" || currentUserStarBalance <= 0;
  const isSending = Boolean(starPopupState.sending);
  if (isNoStars) {
    modalEl.innerHTML = `<div class="reaction-modal-card" role="dialog" aria-modal="true" aria-label="No Star Balance" style="max-width:360px;width:100%;background:#1e2029;border:1px solid rgba(255,255,255,0.12);border-radius:18px;padding:24px 20px;color:#fff;text-align:center;"><div style="font-size:2.3rem;margin-bottom:10px;color:#ffc300;">⭐</div><h3 style="margin:0 0 8px;font-size:1.15rem;font-weight:700;">No Star Balance!</h3><p style="margin:0 0 20px;font-size:0.9rem;color:#cbd5e1;line-height:1.5;">You don't have any stars to send.</p><div style="display:flex;gap:12px;justify-content:center;"><button type="button" id="cancelStarAlertBtn" style="padding:10px 18px;border-radius:10px;background:#2a2d3a;color:#e2e8f0;border:none;font-weight:600;cursor:pointer;">Cancel</button><button type="button" id="goToStarShopBtn" style="padding:10px 20px;border-radius:10px;background:#ffc300;color:#111;font-weight:700;border:none;cursor:pointer;">Buy Stars</button></div></div>`;
    modalEl.addEventListener("click", (e) => { if (e.target === modalEl || e.target.closest("#cancelStarAlertBtn")) { starPopupState = null; renderStarPopupModal(); return; } if (e.target.closest("#goToStarShopBtn")) window.location.href = "star.html"; });
    document.body.appendChild(modalEl); return;
  }
  const packButtonsHTML = STAR_PACK_OPTIONS.map((amount) => {
    const disabledAttr = isSending || currentUserStarBalance < amount ? "disabled" : "";
    const lowStyle = currentUserStarBalance < amount ? "opacity:0.4;cursor:not-allowed;" : "cursor:pointer;";
    return `<button type="button" data-star-amount="${amount}" ${disabledAttr} style="padding:14px 8px;border-radius:12px;border:1px solid rgba(255,195,0,0.35);background:rgba(255,195,0,0.08);color:#ffc300;font-weight:700;font-size:1.05rem;${lowStyle}">⭐ ${amount}</button>`;
  }).join("");
  modalEl.innerHTML = `<div class="reaction-modal-card" role="dialog" aria-modal="true" aria-label="Send Stars" style="max-width:380px;width:100%;background:#1e2029;border:1px solid rgba(255,195,0,0.22);border-radius:18px;padding:20px;color:#fff;"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;"><h3 style="margin:0;font-size:1.1rem;font-weight:700;">Send Star</h3><button type="button" id="closeStarPopupBtn" aria-label="Close" style="background:transparent;border:none;color:#cbd5e1;font-size:1.15rem;cursor:pointer;"><i class="fa-solid fa-xmark"></i></button></div><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">${packButtonsHTML}</div></div>`;
  modalEl.addEventListener("click", async (e) => {
    if (e.target === modalEl || e.target.closest("#closeStarPopupBtn")) { if (starPopupState?.sending) return; starPopupState = null; renderStarPopupModal(); return; }
    const packBtn = e.target.closest("[data-star-amount]");
    if (!packBtn || !post || starPopupState?.sending) return;
    const starCount = Number(packBtn.dataset.starAmount) || 0;
    if (!STAR_PACK_OPTIONS.includes(starCount)) return;
    await executeSendStars(post, starCount);
  });
  document.body.appendChild(modalEl);
}

async function applyReaction(post, reactionKey) {
  if (!currentUser) { window.location.href = "login.html"; return; }
  const reactionsMap = getPostReactionsMap(post);
  const prevReactionKey = getUserReactionKey(reactionsMap, currentUser.uid);
  const isSameReaction = prevReactionKey === reactionKey;
  playLikeSound(isSameReaction);
  const nextReactions = {};
  REACTIONS.forEach((r) => { nextReactions[r.key] = (reactionsMap[r.key] || []).filter((id) => id !== currentUser.uid); });
  const existingUsers = post.reactionUsers && typeof post.reactionUsers === "object" ? { ...post.reactionUsers } : {};
  const actor = getCurrentActorInfo();
  if (isSameReaction) delete existingUsers[currentUser.uid];
  else { nextReactions[reactionKey].push(currentUser.uid); existingUsers[currentUser.uid] = { name: actor.name, photo: actor.photo }; }
  const nextLikes = Array.from(new Set(Object.values(nextReactions).flat()));
  openPickerPostId = null;
  await updateDoc(doc(db, "prompts", post.id), { reactions: nextReactions, reactionUsers: existingUsers, likes: nextLikes });
  if (!isSameReaction && post.authorId && post.authorId !== currentUser.uid) {
    const chosenReaction = REACTIONS.find((r) => r.key === reactionKey) || REACTIONS[0];
    await sendProfileNotification(post.authorId, { type: "reaction", emoji: chosenReaction.emoji, postId: post.id, postTitle: post.title || "Untitled Prompt" });
  }
}
function openStarSendFlow(post) {
  if (!currentUser) { window.location.href = "login.html"; return; }
  const postOwnerId = String(post?.authorId || "").trim();
  if (postOwnerId && postOwnerId === currentUser.uid) { starPopupState = { postId: post.id, mode: "own-post", sending: false }; renderStarPopupModal(); return; }
  if (currentUserStarBalance <= 0) { starPopupState = { postId: post.id, mode: "no-stars", sending: false }; renderStarPopupModal(); return; }
  starPopupState = { postId: post.id, mode: "picker", sending: false }; renderStarPopupModal();
}

async function executeSendStars(post, starCount) {
  if (!currentUser || !post?.id) { window.location.href = "login.html"; return; }
  const postOwnerId = String(post?.authorId || "").trim();
  if (postOwnerId && postOwnerId === currentUser.uid) { starPopupState = { postId: post.id, mode: "own-post", sending: false }; renderStarPopupModal(); return; }
  const amount = Math.floor(Number(starCount) || 0);
  if (amount <= 0) return;
  const senderRef = doc(db, "users", currentUser.uid);
  const postRef = doc(db, "prompts", post.id);
  const actor = getCurrentActorInfo();
  starPopupState = { postId: post.id, mode: "picker", sending: true };
  renderStarPopupModal();
  let receiverId = "";
  try {
    await runTransaction(db, async (tx) => {
      const senderSnap = await tx.get(senderRef); const postSnap = await tx.get(postRef);
      if (!postSnap.exists()) throw new Error("POST_NOT_FOUND");
      const postData = postSnap.data() || {};
      receiverId = String(postData.authorId || postData.uid || postData.userId || postData.createdBy || post.authorId || "").trim();
      if (!receiverId || receiverId === currentUser.uid) throw new Error("SELF_STAR_NOT_ALLOWED");
      const receiverRef = doc(db, "users", receiverId); const receiverSnap = await tx.get(receiverRef);
      const senderData = senderSnap.exists() ? senderSnap.data() || {} : {};
      const currentBalance = Math.max(0, Math.floor(Number(senderData.starBalance ?? senderData.stars ?? 0) || 0));
      if (currentBalance < amount) throw new Error("INSUFFICIENT_STARS");
      const currentStars = Math.max(0, Math.floor(Number(postData.stars) || 0));
      const prevStarEntry = postData.starUsers && typeof postData.starUsers === "object" ? postData.starUsers[currentUser.uid] : null;
      const prevCount = Math.max(0, Math.floor(Number(prevStarEntry?.count) || 0));
      const nextCount = prevCount + amount; const totalCentsAdded = amount * STAR_PRICE_CENTS;
      const nextSenderStarBal = Math.max(0, currentBalance - amount);
      const currentSenderSent = Math.max(0, Math.floor(Number(senderData.starsSent ?? senderData.sentStars ?? senderData.totalStarsSent ?? 0) || 0));
      const nextSenderSent = currentSenderSent + amount;
      const senderUpdatePayload = { starBalance: nextSenderStarBal, starsSent: nextSenderSent, sentStars: nextSenderSent, totalStarsSent: nextSenderSent };
      if (typeof senderData.stars === "number") senderUpdatePayload.stars = Math.max(0, Math.floor(Number(senderData.stars)) - amount);
      tx.set(senderRef, senderUpdatePayload, { merge: true });
      const receiverData = receiverSnap?.exists() ? receiverSnap.data() || {} : {};
      const currentWalletCents = Math.max(0, Math.floor(Number(receiverData.walletBalanceCents) || 0));
      const currentEarnedStars = Math.max(0, Math.floor(Number(receiverData.earnedStars ?? receiverData.starsEarned ?? 0) || 0));
      const currentReceiverStars = Math.max(0, Math.floor(Number(receiverData.stars ?? receiverData.starBalance ?? 0) || 0));
      const nextEarned = currentEarnedStars + amount; const nextReceiverStars = currentReceiverStars + amount;
      const receiverUpdatePayload = { walletBalanceCents: currentWalletCents + totalCentsAdded, earnedStars: nextEarned, starsEarned: nextEarned, stars: nextReceiverStars };
      if (typeof receiverData.starBalance === "number") receiverUpdatePayload.starBalance = nextReceiverStars;
      tx.set(receiverRef, receiverUpdatePayload, { merge: true });
      tx.update(postRef, { stars: currentStars + amount, [`starUsers.${currentUser.uid}`]: { uid: currentUser.uid, name: actor.name, photo: actor.photo, count: nextCount, centValue: nextCount * STAR_PRICE_CENTS, updatedAt: Date.now() } });
    });
    playLikeSound(false); starPopupState = null; renderStarPopupModal();
    if (receiverId && receiverId !== currentUser.uid) await sendProfileNotification(receiverId, { type: "star", emoji: "⭐", starAmount: amount, centValue: amount * STAR_PRICE_CENTS, postId: post.id, postTitle: post.title || "Untitled Prompt" });
  } catch (err) {
    console.error("Failed to send stars:", err);
    if (err?.message === "SELF_STAR_NOT_ALLOWED") starPopupState = { postId: post.id, mode: "own-post", sending: false };
    else if (currentUserStarBalance <= 0) starPopupState = { postId: post.id, mode: "no-stars", sending: false };
    else starPopupState = { postId: post.id, mode: "picker", sending: false };
    renderStarPopupModal();
  }
}

function getPostAuthorDisplay(post) {
  const authorUid = String(post?.authorId || "").trim();
  const isTargetAuthor = Boolean(authorUid && targetUid && authorUid === targetUid);
  const liveFollowMeta = authorUid ? followUserProfilesMap.get(authorUid) : null;
  const headerName = isTargetAuthor ? targetUserDoc?.name || targetUserDoc?.displayName || fallbackProfileMeta.name || "" : "";
  const name = post?.authorName?.trim() || headerName.trim() || liveFollowMeta?.name?.trim() || (isTargetAuthor && currentUser?.uid === authorUid ? currentUser?.displayName || currentUser?.email?.split("@")[0] || "Member" : "Member");
  const photo = post?.authorPhoto?.trim() || (isTargetAuthor ? targetUserDoc?.photo || targetUserDoc?.photoURL || fallbackProfileMeta.photo || (currentUser?.uid === authorUid ? currentUser?.photoURL || "" : "") : "") || liveFollowMeta?.photo?.trim() || "";
  const initial = name.trim().charAt(0).toUpperCase() || "M";
  return { authorUid, name, photo, initial };
}

function renderPromptCards(list, emptyText, allowDeleteOwn = false) {
  if (!Array.isArray(list) || list.length === 0) return `<div class="empty-box"><i class="fa-regular fa-folder-open"></i><h3>Nothing here yet</h3><p>${escapeHTML(emptyText)}</p></div>`;
  return list.map((post) => {
    const isOwner = Boolean(currentUser && post.authorId && post.authorId === currentUser.uid);
    const canModifyOwn = allowDeleteOwn && isOwner;
    const author = getPostAuthorDisplay(post);
    const shortAuthorName = author.name.trim().length > 10 ? `${author.name.trim().slice(0, 10)}...` : author.name.trim();
    const isPostAuthorVerified = Boolean((author.authorUid && targetUid && author.authorUid === targetUid && isAccountVerified(targetUserDoc)) || isAccountVerified(post));
    const postVerifiedBadgeHTML = isPostAuthorVerified ? getGoldenTickHTML("profile-post-verified-badge golden-tick", "Verified Account") : "";
    const viewsCount = typeof post.views === "number" ? post.views : 0;
    const reactionsMap = getPostReactionsMap(post);
    const totalReactions = REACTIONS.reduce((sum, r) => sum + (reactionsMap[r.key]?.length || 0), 0);
    const userReactionKey = getUserReactionKey(reactionsMap, currentUser?.uid);
    const activeReactionObj = REACTIONS.find((r) => r.key === userReactionKey) || REACTIONS[0];
    const isPickerOpen = openPickerPostId === post.id;
    const isPostMenuOpen = openPostMenuId === post.id;
    const totalStars = typeof post.stars === "number" ? post.stars : 0;
    const hasSentStar = Boolean(currentUser && post.starUsers && typeof post.starUsers === "object" && post.starUsers[currentUser.uid]);
    const savedBy = Array.isArray(post.savedBy) ? post.savedBy : [];
    const isSaved = currentUser ? savedBy.includes(currentUser.uid) : false;
    const authorAvatarInner = author.photo ? `<img src="${escapeHTML(author.photo)}" alt="${escapeHTML(author.name)}" style="width:100%;height:100%;object-fit:cover;" />` : escapeHTML(author.initial);
    const metaSubLineHTML = `<span style="display:flex;align-items:center;gap:6px;font-size:0.75rem;color:var(--text-muted);line-height:1.25;margin-top:2px;"><span>${escapeHTML(formatDateLabel(post.createdAt))}</span><span>·</span><span style="display:inline-flex;align-items:center;gap:3px;"><i class="fa-regular fa-eye"></i><span>${viewsCount}</span></span></span>`;
    const authorBlockHTML = author.authorUid
      ? `<a href="profile.html?uid=${encodeURIComponent(author.authorUid)}" style="display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--text-main);min-width:0;flex:1;overflow:hidden;"><span class="post-avatar" style="width:40px;height:40px;font-size:0.95rem;flex-shrink:0;border-radius:50%;overflow:hidden;">${authorAvatarInner}</span><span style="display:flex;flex-direction:column;min-width:0;flex:1;"><span style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;overflow:visible;"><span style="font-weight:700;font-size:0.94rem;color:var(--text-main);line-height:1.25;white-space:nowrap;">${escapeHTML(shortAuthorName)}</span>${postVerifiedBadgeHTML}</span>${metaSubLineHTML}</span></a>`
      : `<div style="display:flex;align-items:center;gap:10px;color:var(--text-main);min-width:0;flex:1;overflow:hidden;"><span class="post-avatar" style="width:40px;height:40px;font-size:0.95rem;flex-shrink:0;border-radius:50%;overflow:hidden;">${authorAvatarInner}</span><span style="display:flex;flex-direction:column;min-width:0;flex:1;"><span style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;overflow:visible;"><span style="font-weight:700;font-size:0.94rem;color:var(--text-main);line-height:1.25;white-space:nowrap;">${escapeHTML(shortAuthorName)}</span>${postVerifiedBadgeHTML}</span>${metaSubLineHTML}</span></div>`;
    const mediaHTML = post.videoUrl ? `<video src="${escapeHTML(post.videoUrl)}" controls playsinline preload="metadata" class="post-video"></video>` : post.imageUrl ? `<img src="${escapeHTML(post.imageUrl)}" alt="${escapeHTML(post.title || "")}" class="post-image zoomable-post-img" data-zoom-src="${escapeHTML(post.imageUrl)}" />` : "";
    const reactionPillsHTML = REACTIONS.filter((r) => (reactionsMap[r.key]?.length || 0) > 0).map((r) => `<span class="reaction-pill"><span>${r.emoji}</span><span>${reactionsMap[r.key].length}</span></span>`).join("");
    const starPillHTML = totalStars > 0 ? `<span class="reaction-pill"><span>⭐</span><span>${totalStars}</span></span>` : "";
    const reactionsSummaryHTML = totalReactions > 0 || totalStars > 0 ? `<div class="reactions-summary" data-action="view-reactions" data-id="${escapeHTML(post.id)}" title="See who reacted"><div class="reactions-pills">${reactionPillsHTML}${starPillHTML}</div><span>${totalReactions} ${totalReactions === 1 ? "reaction" : "reactions"}${totalStars > 0 ? ` · ⭐ ${totalStars}` : ""}</span></div>` : "";
    const profilePickerOptionsHTML = REACTIONS.map((r) => `<button type="button" class="reaction-option ${userReactionKey === r.key ? "picked" : ""}" data-action="react" data-id="${escapeHTML(post.id)}" data-reaction="${escapeHTML(r.key)}" title="${escapeHTML(r.label)}" aria-label="${escapeHTML(r.label)}">${r.emoji}</button>`).join("");
    const likeButtonInnerHTML = userReactionKey ? `<span style="font-size:1rem;line-height:1;">${activeReactionObj.emoji}</span><span>${totalReactions > 0 ? totalReactions : activeReactionObj.label}</span>` : `<i class="fa-regular fa-thumbs-up"></i><span>${totalReactions > 0 ? totalReactions : "Like"}</span>`;
    const postMenuItemsHTML = `${canModifyOwn ? `<button type="button" class="more-menu-item" data-post-menu-action="edit" data-id="${escapeHTML(post.id)}"><i class="fa-regular fa-pen-to-square"></i><span>Edit Post</span></button><button type="button" class="more-menu-item danger" data-post-menu-action="delete" data-id="${escapeHTML(post.id)}"><i class="fa-regular fa-trash-can"></i><span>Delete Post</span></button>` : ""}<button type="button" class="more-menu-item danger" data-post-menu-action="report" data-id="${escapeHTML(post.id)}"><i class="fa-solid fa-flag"></i><span>Report Post</span></button><button type="button" class="more-menu-item" data-post-menu-action="copy-link" data-id="${escapeHTML(post.id)}"><i class="fa-regular fa-copy"></i><span>Copy Link</span></button><button type="button" class="more-menu-item" data-post-menu-action="share-to" data-id="${escapeHTML(post.id)}"><i class="fa-solid fa-share-nodes"></i><span>Share to...</span></button>`;
    return `<article class="post-card" data-post-id="${escapeHTML(post.id)}"><div class="post-top" style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;">${authorBlockHTML}<div class="post-top-right" style="display:flex;align-items:center;gap:6px;flex-shrink:0;"><div class="post-badges">${post.model ? `<span class="badge-muted">${escapeHTML(post.model)}</span>` : ""}</div><div class="post-menu-wrap" data-post-menu-wrap="${escapeHTML(post.id)}"><button type="button" class="post-three-dot-btn" data-toggle-post-menu="${escapeHTML(post.id)}" title="Post Options" aria-label="Post Options"><i class="fa-solid fa-ellipsis-vertical"></i></button><div class="post-three-dot-menu ${isPostMenuOpen ? "" : "hidden"}" role="menu">${postMenuItemsHTML}</div></div></div></div><h3 class="post-title">${escapeHTML(post.title || "Untitled Prompt")}</h3>${mediaHTML}<pre class="prompt-code">${escapeHTML(post.prompt || "")}</pre>${post.notes ? `<p class="post-note">${escapeHTML(post.notes)}</p>` : ""}${reactionsSummaryHTML}<div class="post-bar"><div class="reaction-wrap" data-reaction-wrap="${escapeHTML(post.id)}"><div class="reaction-picker ${isPickerOpen ? "" : "hidden"}" role="group" aria-label="Choose a reaction">${profilePickerOptionsHTML}</div><button type="button" class="act-btn ${userReactionKey ? "active" : ""}" data-action="like-trigger" data-id="${escapeHTML(post.id)}">${likeButtonInnerHTML}</button></div><button type="button" class="act-btn ${hasSentStar ? "active" : ""}" data-action="send-star" data-id="${escapeHTML(post.id)}" title="Send Star"><i class="${hasSentStar ? "fa-solid" : "fa-regular"} fa-star" style="color:var(--gold);"></i><span>Send Star</span></button><a href="comment.html?id=${encodeURIComponent(post.id)}" class="act-btn" title="Open comments"><i class="fa-regular fa-comment"></i><span>${Array.isArray(post.comments) && post.comments.length > 0 ? post.comments.length : "Comment"}</span></a><button type="button" class="act-btn" data-action="copy" data-id="${escapeHTML(post.id)}"><i class="fa-regular fa-copy"></i><span>Copy</span></button><button type="button" class="act-btn ${isSaved ? "active" : ""}" data-action="save" data-id="${escapeHTML(post.id)}"><i class="${isSaved ? "fa-solid" : "fa-regular"} fa-bookmark"></i><span>${isSaved ? "Saved" : "Save"}</span></button><button type="button" class="act-btn" data-action="share" data-id="${escapeHTML(post.id)}"><i class="fa-solid fa-share-nodes"></i><span>Share</span></button></div></article>`;
  }).join("");
}
function renderFollowUsers(list, emptyText) {
  if (!Array.isArray(list) || list.length === 0) return `<div class="follow-list-card"><div class="empty-box"><p>${escapeHTML(emptyText)}</p></div></div>`;
  return `<div class="follow-list-card">${list.map((u) => {
    const liveProfile = followUserProfilesMap.get(u.uid) || {};
    const uName = liveProfile.name || u.name || "Member";
    const uPhoto = liveProfile.photo || u.photo || u.photoURL || "";
    const initial = uName.trim().charAt(0).toUpperCase() || "M";
    const avatarHTML = uPhoto ? `<img src="${escapeHTML(uPhoto)}" alt="${escapeHTML(uName)}" />` : escapeHTML(initial);
    const userVerifiedBadgeHTML = isAccountVerified(liveProfile) || isAccountVerified(u) ? getGoldenTickHTML("follow-verified-badge golden-tick", "Verified Account") : "";
    return `<a href="profile.html?uid=${encodeURIComponent(u.uid)}" class="follow-user-item"><div class="rm-user-left"><div class="post-avatar">${avatarHTML}</div><span class="rm-user-name" style="display:inline-flex;align-items:center;gap:6px;"><span>${escapeHTML(uName)}</span>${userVerifiedBadgeHTML}</span></div><i class="fa-solid fa-chevron-right" style="color:var(--text-muted);font-size:0.8rem;"></i></a>`;
  }).join("")}</div>`;
}

function renderActiveTab() {
  if (!profileContentArea) return;
  document.querySelectorAll("[data-ptab]").forEach((btn) => btn.classList.toggle("active", btn.dataset.ptab === activeTab));
  if (!targetUid) { profileContentArea.innerHTML = `<div class="empty-box"><h3>Sign in to view your profile</h3><p>Or open any member profile using a profile link.</p></div>`; return; }
  if (activeTab === "posts") profileContentArea.innerHTML = renderPromptCards(userPosts, "This member hasn't published any prompts yet.", true);
  else if (activeTab === "saved") profileContentArea.innerHTML = renderPromptCards(savedPosts, "You haven't saved any prompts yet.", false);
  else if (activeTab === "followers") profileContentArea.innerHTML = renderFollowUsers(followersList, "No followers yet.");
  else if (activeTab === "following") profileContentArea.innerHTML = renderFollowUsers(followingList, "Not following anyone yet.");
}

function bindFollowCheckListener() {
  if (typeof unsubFollowCheck === "function") { unsubFollowCheck(); unsubFollowCheck = null; }
  if (currentUser && targetUid && currentUser.uid !== targetUid) unsubFollowCheck = onSnapshot(doc(db, "users", currentUser.uid, "following", targetUid), (snap) => { isFollowedByMe = snap.exists(); renderProfileHeader(); });
  else isFollowedByMe = false;
}

function bindTargetProfile(uid) {
  cleanupTargetListeners();
  targetUid = uid; targetUserDoc = null; fallbackProfileMeta = { name: "", photo: "", banner: "" }; userPosts = []; followersList = []; followingList = []; isFollowedByMe = false; openPostMenuId = null; isProfileMenuOpen = false;
  if (!uid) { renderProfileHeader(); renderActiveTab(); return; }
  unsubTargetUser = onSnapshot(doc(db, "users", uid), (snap) => { targetUserDoc = snap.exists() ? snap.data() : null; renderProfileHeader(); if (activeTab === "posts" || activeTab === "saved") renderActiveTab(); });
  const postsQ = query(collection(db, "prompts"), where("authorId", "==", uid));
  unsubUserPosts = onSnapshot(postsQ, (snap) => {
    userPosts = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => getCreatedMs(b) - getCreatedMs(a));
    if (userPosts.length > 0) { const firstPost = userPosts[0]; fallbackProfileMeta = { name: firstPost.authorName || fallbackProfileMeta.name || "", photo: firstPost.authorPhoto || fallbackProfileMeta.photo || "", banner: fallbackProfileMeta.banner || "" }; }
    renderProfileHeader(); if (activeTab === "posts") renderActiveTab(); if (reactionModalState) renderReactionModal(); if (starPopupState) renderStarPopupModal();
  });
  unsubFollowers = onSnapshot(collection(db, "users", uid, "followers"), (snap) => { followersList = snap.docs.map((d) => ({ uid: d.id, ...d.data() })); syncFollowUserProfiles([...followersList, ...followingList]); renderProfileHeader(); if (activeTab === "followers") renderActiveTab(); });
  unsubFollowing = onSnapshot(collection(db, "users", uid, "following"), (snap) => { followingList = snap.docs.map((d) => ({ uid: d.id, ...d.data() })); syncFollowUserProfiles([...followersList, ...followingList]); renderProfileHeader(); if (activeTab === "following") renderActiveTab(); });
  resolveFallbackMetaFromCurrentUserFollowing(uid);
  bindFollowCheckListener();
  renderProfileHeader();
  renderActiveTab();
}

function bindSavedForCurrentUser(uid) {
  cleanupSavedListener(); savedPosts = []; if (!uid) return;
  const savedQ = query(collection(db, "prompts"), where("savedBy", "array-contains", uid));
  unsubSavedPosts = onSnapshot(savedQ, (snap) => { savedPosts = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => getCreatedMs(b) - getCreatedMs(a)); if (activeTab === "saved") renderActiveTab(); if (reactionModalState) renderReactionModal(); if (starPopupState) renderStarPopupModal(); });
}

function bindCurrentUserBalance(uid) {
  cleanupCurrentUserDocListener(); currentUserStarBalance = 0; if (!uid) return;
  unsubCurrentUserDoc = onSnapshot(doc(db, "users", uid), (snap) => {
    const data = snap.exists() ? snap.data() || {} : null;
    const rawStarBal = data ? Number(data.starBalance ?? data.stars ?? 0) : 0;
    currentUserStarBalance = Number.isFinite(rawStarBal) && rawStarBal > 0 ? Math.floor(rawStarBal) : 0;
    if (starPopupState && !starPopupState.sending) {
      const post = starPopupState.postId ? findPostById(starPopupState.postId) : null;
      const postOwnerId = String(post?.authorId || "").trim();
      if (postOwnerId && postOwnerId === uid) starPopupState = { postId: starPopupState.postId, mode: "own-post", sending: false };
      else if (currentUserStarBalance <= 0) starPopupState = { ...starPopupState, mode: "no-stars" };
      renderStarPopupModal();
    }
  });
}

profileTabsBar?.addEventListener("click", (e) => { const btn = e.target.closest("[data-ptab]"); if (!btn) return; activeTab = btn.dataset.ptab || "posts"; openPostMenuId = null; renderActiveTab(); });
document.querySelectorAll("[data-jump-tab]").forEach((box) => { box.addEventListener("click", () => { activeTab = box.dataset.jumpTab || "posts"; openPostMenuId = null; renderActiveTab(); }); });
profileContentArea?.addEventListener("pointerdown", (e) => { const trigger = e.target.closest('[data-action="like-trigger"]'); if (!trigger) return; const postId = trigger.dataset.id; longPressTriggeredPostId = null; clearTimeout(longPressTimer); longPressTimer = setTimeout(() => { longPressTriggeredPostId = postId; openPickerPostId = postId; renderActiveTab(); }, 420); });
profileContentArea?.addEventListener("pointerup", () => clearTimeout(longPressTimer));
profileContentArea?.addEventListener("pointercancel", () => clearTimeout(longPressTimer));

document.addEventListener("click", (e) => {
  let needsRender = false;
  if (openPickerPostId && !e.target.closest("[data-reaction-wrap]")) { openPickerPostId = null; needsRender = true; }
  if (openPostMenuId && !e.target.closest("[data-post-menu-wrap]")) { openPostMenuId = null; needsRender = true; }
  if (isProfileMenuOpen && !e.target.closest("[data-profile-more-wrap]")) { isProfileMenuOpen = false; renderProfileHeader(); return; }
  if (needsRender) renderActiveTab();
});

async function handlePostMenuAction(menuAction, postId) {
  const targetPost = findPostById(postId); openPostMenuId = null; renderActiveTab(); if (!postId) return;
  const baseDir = window.location.origin + window.location.pathname.replace(/[^/]*$/, "");
  const postUrl = `${baseDir}comment.html?id=${encodeURIComponent(postId)}`;
  if (menuAction === "edit" && targetPost) { if (!currentUser || targetPost.authorId !== currentUser.uid) return; window.location.href = `${baseDir}create.html?edit=${encodeURIComponent(postId)}`; return; }
  if (menuAction === "delete" && targetPost) {
    if (!currentUser || targetPost.authorId !== currentUser.uid) return;
    const runDelete = async () => { try { await deleteDoc(doc(db, "prompts", postId)); } catch (err) { console.error("Delete post failed:", err); setProfileNotice("Could not delete post.", false); } };
    if (typeof window.__openProfileDeleteModal === "function") window.__openProfileDeleteModal(targetPost.title || "", runDelete);
    else if (confirm("Delete this post permanently?")) await runDelete();
    return;
  }
  if (menuAction === "copy-link") { try { await navigator.clipboard.writeText(postUrl); setProfileNotice("Post link copied!", true); setTimeout(() => { if (profileStatusMsg?.textContent === "Post link copied!") setProfileNotice(""); }, 1600); } catch (_) {} return; }
  if (menuAction === "share-to") { const shareTitle = targetPost?.title || "Prompt Ghor Post"; try { if (navigator.share) await navigator.share({ title: shareTitle, text: targetPost?.prompt || shareTitle, url: postUrl }); else if (navigator.clipboard) { await navigator.clipboard.writeText(postUrl); setProfileNotice("Post link copied!", true); setTimeout(() => { if (profileStatusMsg?.textContent === "Post link copied!") setProfileNotice(""); }, 1600); } } catch (_) {} return; }
  if (menuAction === "report") { const reportQuery = new URLSearchParams({ postId, title: targetPost?.title || "" }); window.location.href = `${baseDir}report.html?${reportQuery.toString()}`; }
}

profileContentArea?.addEventListener("click", async (e) => {
  const toggleMenuBtn = e.target.closest("[data-toggle-post-menu]");
  if (toggleMenuBtn) { e.stopPropagation(); const pid = toggleMenuBtn.dataset.togglePostMenu; isProfileMenuOpen = false; openPostMenuId = openPostMenuId === pid ? null : pid; renderActiveTab(); return; }
  const postMenuBtn = e.target.closest("[data-post-menu-action]");
  if (postMenuBtn) { e.stopPropagation(); await handlePostMenuAction(postMenuBtn.dataset.postMenuAction, postMenuBtn.dataset.id); return; }
  const zoomImg = e.target.closest("[data-zoom-src]");
  if (zoomImg) { openPhotoLightbox(zoomImg.dataset.zoomSrc); return; }
  const actionBtn = e.target.closest("[data-action]");
  if (!actionBtn) return;
  const action = actionBtn.dataset.action; const postId = actionBtn.dataset.id; const targetPost = findPostById(postId);
  if (action === "view-reactions" && targetPost) { reactionModalState = { postId, tab: "all" }; renderReactionModal(); return; }
  if (action === "send-star" && targetPost) { openStarSendFlow(targetPost); return; }
  if (action === "like-trigger" && targetPost) {
    if (longPressTriggeredPostId === postId) { longPressTriggeredPostId = null; return; }
    if (openPickerPostId === postId) { openPickerPostId = null; renderActiveTab(); return; }
    const reactionsMap = getPostReactionsMap(targetPost); const prevKey = getUserReactionKey(reactionsMap, currentUser?.uid);
    await applyReaction(targetPost, prevKey || "like"); return;
  }
  if (action === "react" && targetPost) { await applyReaction(targetPost, actionBtn.dataset.reaction || "like"); return; }
  if (action === "copy" && targetPost) { try { await navigator.clipboard.writeText(targetPost.prompt || ""); const span = actionBtn.querySelector("span"); if (span) { const prev = span.textContent; span.textContent = "Copied"; setTimeout(() => { span.textContent = prev; }, 1200); } } catch (_) {} return; }
  if (action === "share" && targetPost) {
    const shareUrl = `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, "")}comment.html?id=${encodeURIComponent(postId)}`;
    const shareTitle = targetPost.title || "Prompt Ghor";
    try { if (navigator.share) await navigator.share({ title: shareTitle, text: targetPost.prompt || shareTitle, url: shareUrl }); else if (navigator.clipboard) { await navigator.clipboard.writeText(shareUrl); const span = actionBtn.querySelector("span"); if (span) { const prev = span.textContent; span.textContent = "Link Copied"; setTimeout(() => { span.textContent = prev; }, 1400); } } } catch (_) {}
    return;
  }
  if (!currentUser) { window.location.href = "login.html"; return; }
  if (action === "save" && targetPost) { const savedBy = Array.isArray(targetPost.savedBy) ? targetPost.savedBy : []; const alreadySaved = savedBy.includes(currentUser.uid); await updateDoc(doc(db, "prompts", postId), { savedBy: alreadySaved ? arrayRemove(currentUser.uid) : arrayUnion(currentUser.uid) }); }
});

watchAuth((user) => {
  currentUser = user; bindSavedForCurrentUser(user?.uid || null); bindCurrentUserBalance(user?.uid || null);
  const effectiveUid = requestedUid || user?.uid || "";
  if (effectiveUid !== targetUid) bindTargetProfile(effectiveUid);
  else { resolveFallbackMetaFromCurrentUserFollowing(effectiveUid); bindFollowCheckListener(); renderProfileHeader(); renderActiveTab(); }
});

import "./notif-badge.js";
import "./notif-alert.js";