import { auth, db } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  getDocs,
  query,
  where,
  doc,
  getDoc,
  updateDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ONLINE_WINDOW_MS = 2 * 60 * 1000; // গত ২ মিনিটের মধ্যে সক্রিয় থাকলে Online
const USD_TO_BDT = 133;
const STAR_VALUE_USD = 0.01;
const STAR_VALUE_BDT = STAR_VALUE_USD * USD_TO_BDT;

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshUsersBtn = document.getElementById("refreshUsersBtn");

const totalAccountsCount = document.getElementById("totalAccountsCount");
const onlineNowCount = document.getElementById("onlineNowCount");
const activeUsersCount = document.getElementById("activeUsersCount");
const suspendedUsersCount = document.getElementById("suspendedUsersCount");
const bannedUsersCount = document.getElementById("bannedUsersCount");

const userTotalBadge = document.getElementById("userTotalBadge");
const userRoleFilter = document.getElementById("userRoleFilter");
const userSearchInput = document.getElementById("userSearchInput");
const adminUsersContainer = document.getElementById("adminUsersContainer");

const userDetailModal = document.getElementById("userDetailModal");
const closeUserModalBtn = document.getElementById("closeUserModalBtn");
const modalAvatarWrap = document.getElementById("modalAvatarWrap");
const modalUserName = document.getElementById("modalUserName");
const modalUserEmail = document.getElementById("modalUserEmail");
const modalBadgesRow = document.getElementById("modalBadgesRow");
const modalInfoGrid = document.getElementById("modalInfoGrid");
const modalActionReasonBox = document.getElementById("modalActionReasonBox");
const modalActionsGrid = document.getElementById("modalActionsGrid");

let allUsers = [];
let allPromptsCache = [];
let currentAdminUid = null;
let selectedUserId = null;
const userActivityCache = new Map();

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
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

function parseDateValue(ts) {
  if (!ts) return null;
  try {
    if (typeof ts.toDate === "function") {
      const d = ts.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof ts.seconds === "number") {
      const d = new Date(ts.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch (_) {
    return null;
  }
}

function formatShortDate(ts) {
  const d = parseDateValue(ts);
  if (!d) return "Not recorded";
  return d.toLocaleDateString([], {
    year: "numeric",
    month: "short",
    day: "numeric"
  });
}

function formatFullDate(ts) {
  const d = parseDateValue(ts);
  if (!d) return "Not recorded";
  return d.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getCreatedAtValue(user) {
  return (
    user.createdAt ||
    user.accountCreatedAt ||
    user.joinedAt ||
    user.registeredAt ||
    user.created_at ||
    user.createdOn ||
    user.createdTime ||
    user.signupAt ||
    user.metadata?.creationTime ||
    null
  );
}

function getLastActiveValue(user) {
  return (
    user.lastActiveAt ||
    user.lastSeenAt ||
    user.lastActive ||
    user.lastSeen ||
    user.updatedAt ||
    null
  );
}

function isUserOnline(user) {
  if (user.isOnline === false) return false;
  const lastDate = parseDateValue(getLastActiveValue(user));
  if (!lastDate) return false;
  return Date.now() - lastDate.getTime() <= ONLINE_WINDOW_MS;
}

function getUserRole(user) {
  return user.role === "admin" || user.isAdmin === true ? "admin" : "user";
}

function getAccountStatus(user) {
  const status = String(user.accountStatus || user.status || "").toLowerCase();
  if (user.isBanned === true || status === "banned") return "banned";
  if (user.isSuspended === true || status === "suspended") return "suspended";
  return "active";
}

function isStarSenderUser(user, uid = "", posts = allPromptsCache) {
  const d = user && typeof user === "object" ? user : {};
  const targetId = String(uid || d.id || d.uid || "").trim();

  if (
    d.hasStarSenderBadge === true ||
    d.starSenderBadge === true ||
    d.isStarSender === true ||
    d.starPurchased === true ||
    d.starsPurchased === true
  ) {
    return true;
  }

  const purchaseOrSendFields = [
    d.purchasedStars,
    d.totalStarsBought,
    d.boughtStars,
    d.starsSent,
    d.sentStars,
    d.totalStarsSent
  ];

  const hasPurchasedOrSent = purchaseOrSendFields.some((val) => {
    const num = toSafeNum(val);
    return Number.isFinite(num) && num > 0;
  });

  if (hasPurchasedOrSent) return true;

  if (targetId && Array.isArray(posts) && posts.length) {
    return posts.some((p) => {
      const sUsers = p?.starUsers && typeof p.starUsers === "object" ? p.starUsers : null;
      const entry = sUsers ? sUsers[targetId] : null;
      return Boolean(entry && (toSafeNum(entry.count) > 0 || entry.uid === targetId));
    });
  }

  return false;
}

function renderStarSenderBadge(user, uid = "", posts = allPromptsCache) {
  if (!isStarSenderUser(user, uid, posts)) return "";
  return `<span class="status-pill pill-star-sender" title="Star Sender"><i class="fa-solid fa-star"></i> Star Sender</span>`;
}

function getUserName(user) {
  return user.name || user.displayName || user.username || "Unnamed User";
}

function getUserAvatar(user) {
  return user.photoURL || user.avatar || user.photo || "";
}

function getProfileUrl(uid) {
  return `profile.html?uid=${encodeURIComponent(uid)}`;
}

function getWalletBdt(data = {}) {
  const walletBalanceBdt = toSafeNum(data.walletBalanceBdt ?? 0);
  if (walletBalanceBdt > 0) return Math.max(0, Number(walletBalanceBdt.toFixed(2)));

  const walletBalance = toSafeNum(data.walletBalance ?? 0);
  if (walletBalance > 0) return Math.max(0, Number((walletBalance * USD_TO_BDT).toFixed(2)));

  const walletBalanceCents = toSafeNum(data.walletBalanceCents ?? 0);
  if (walletBalanceCents > 0) {
    return Math.max(0, Number(((walletBalanceCents / 100) * USD_TO_BDT).toFixed(2)));
  }
  return 0;
}

function getStarsEarnedCount(data = {}) {
  const rawEarned = data.earnedStars ?? data.starsEarned ?? data.totalEarnedStars;
  if (typeof rawEarned === "number" || typeof rawEarned === "string") {
    const parsed = Math.floor(toSafeNum(rawEarned));
    return parsed > 0 ? parsed : 0;
  }

  const totalStars = Math.floor(toSafeNum(data.stars ?? data.starBalance ?? data.starCount ?? 0));
  const purchased = Math.floor(toSafeNum(data.purchasedStars ?? 0));
  const fallback = totalStars - purchased;
  return fallback > 0 ? fallback : 0;
}

function getEarningBdt(data = {}) {
  const starsEarned = getStarsEarnedCount(data);
  if (starsEarned > 0) return Math.max(0, Number((starsEarned * STAR_VALUE_BDT).toFixed(2)));

  const explicitBdt = toSafeNum(
    data.earningBalance ?? data.earningBalanceBdt ?? data.totalEarningsBdt ?? 0
  );
  if (explicitBdt > 0) return Math.max(0, Number(explicitBdt.toFixed(2)));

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

function formatExtraFieldValue(val) {
  if (val === null || val === undefined || val === "") return "Not set";
  const parsedDate = parseDateValue(val);
  if (
    parsedDate &&
    (typeof val === "object" || (typeof val === "string" && /^\d{4}-\d{2}-\d{2}/.test(val)))
  ) {
    return formatFullDate(val);
  }
  if (typeof val === "boolean") return val ? "Yes (true)" : "No (false)";
  if (typeof val === "object") {
    try {
      return JSON.stringify(val);
    } catch (_) {
      return String(val);
    }
  }
  return String(val);
}

async function copyTextValue(text, buttonEl = null) {
  const clean = String(text ?? "").trim();
  if (!clean) return;

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(clean);
    } else {
      const ta = document.createElement("textarea");
      ta.value = clean;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }

    if (buttonEl) {
      const prevHtml = buttonEl.innerHTML;
      buttonEl.innerHTML = `<i class="fa-solid fa-check"></i> Copied`;
      setTimeout(() => {
        if (buttonEl.isConnected) buttonEl.innerHTML = prevHtml;
      }, 1300);
    }
  } catch (err) {
    console.error("Copy failed:", err);
  }
}

async function fetchUserActivitySummary(uid) {
  if (!uid) {
    return {
      postsCount: 0,
      savedCount: 0,
      followersCount: 0,
      followingCount: 0,
      recentPosts: []
    };
  }

  const cached = userActivityCache.get(uid);
  if (cached && Date.now() - cached.fetchedAt < 30000) {
    return cached.data;
  }

  const [authoredSnap, savedSnap, followersSnap, followingSnap] = await Promise.all([
    getDocs(query(collection(db, "prompts"), where("authorId", "==", uid))).catch(() => null),
    getDocs(query(collection(db, "prompts"), where("savedBy", "array-contains", uid))).catch(() => null),
    getDocs(collection(db, "users", uid, "followers")).catch(() => null),
    getDocs(collection(db, "users", uid, "following")).catch(() => null)
  ]);

  const authoredDocs = authoredSnap
    ? authoredSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))
    : [];

  authoredDocs.sort((a, b) => {
    const ta = parseDateValue(a.createdAt)?.getTime() || 0;
    const tb = parseDateValue(b.createdAt)?.getTime() || 0;
    return tb - ta;
  });

  const data = {
    postsCount: authoredDocs.length,
    savedCount: savedSnap ? savedSnap.size : 0,
    followersCount: followersSnap ? followersSnap.size : 0,
    followingCount: followingSnap ? followingSnap.size : 0,
    recentPosts: authoredDocs.slice(0, 5).map((p) => ({
      id: p.id,
      title: p.title || "Untitled Prompt",
      stars: toSafeNum(p.stars ?? 0),
      createdAt: p.createdAt || null
    }))
  };

  userActivityCache.set(uid, { fetchedAt: Date.now(), data });
  return data;
}

async function kickOutUnauthorized(hasSession = false) {
  if (hasSession) {
    try {
      await signOut(auth);
    } catch (_) {}
  }
  window.location.replace("admin-login.html");
}

async function isAuthorizedAdmin(user) {
  if (!user) return false;
  const snap = await getDoc(doc(db, "users", user.uid));
  if (!snap.exists()) return false;
  const data = snap.data() || {};
  return data.role === "admin" || data.isAdmin === true;
}
function updateUserSummaryCounts() {
  let online = 0;
  let active = 0;
  let suspended = 0;
  let banned = 0;

  for (const u of allUsers) {
    if (isUserOnline(u)) online += 1;
    const status = getAccountStatus(u);
    if (status === "banned") banned += 1;
    else if (status === "suspended") suspended += 1;
    else active += 1;
  }

  if (totalAccountsCount) totalAccountsCount.textContent = String(allUsers.length);
  if (onlineNowCount) onlineNowCount.textContent = String(online);
  if (activeUsersCount) activeUsersCount.textContent = String(active);
  if (suspendedUsersCount) suspendedUsersCount.textContent = String(suspended);
  if (bannedUsersCount) bannedUsersCount.textContent = String(banned);
  if (userTotalBadge) userTotalBadge.textContent = String(allUsers.length);
}

function renderAvatarHtml(user, sizeClass = "post-author-avatar", fallbackClass = "post-author-fallback") {
  const name = getUserName(user);
  const avatarUrl = escapeHtml(getUserAvatar(user));
  const initial = escapeHtml(name.trim().charAt(0).toUpperCase() || "U");

  if (avatarUrl) {
    return `<img src="${avatarUrl}" alt="${escapeHtml(name)}" class="${sizeClass}" onerror="this.style.display='none'; this.nextElementSibling.style.display='grid';" /><span class="${fallbackClass}" style="display:none;">${initial}</span>`;
  }
  return `<span class="${fallbackClass}">${initial}</span>`;
}

function renderUsers() {
  if (!adminUsersContainer) return;

  updateUserSummaryCounts();

  const q = (userSearchInput?.value || "").trim().toLowerCase();
  const filterVal = (userRoleFilter?.value || "all").toLowerCase();

  const filtered = allUsers.filter((u) => {
    const online = isUserOnline(u);
    const role = getUserRole(u);
    const status = getAccountStatus(u);

    if (filterVal === "online" && !online) return false;
    if (filterVal === "active" && status !== "active") return false;
    if (filterVal === "admin" && role !== "admin") return false;
    if (filterVal === "user" && role !== "user") return false;
    if (filterVal === "suspended" && status !== "suspended") return false;
    if (filterVal === "banned" && status !== "banned") return false;

    const uid = String(u.id || "").toLowerCase();
    const name = getUserName(u).toLowerCase();
    const email = String(u.email || "").toLowerCase();
    const username = String(u.username || "").toLowerCase();
    const phone = String(u.phone || u.phoneNumber || "").toLowerCase();
    const country = String(u.country || "").toLowerCase();

    return (
      !q ||
      uid.includes(q) ||
      name.includes(q) ||
      email.includes(q) ||
      username.includes(q) ||
      phone.includes(q) ||
      country.includes(q)
    );
  });

  if (!filtered.length) {
    adminUsersContainer.innerHTML = `<p class="panel-empty">No matching users found.</p>`;
    return;
  }

  adminUsersContainer.innerHTML = filtered
    .map((u) => {
      const uid = escapeHtml(u.id);
      const name = escapeHtml(getUserName(u));
      const email = escapeHtml(u.email || "No email");
      const joinedText = escapeHtml(formatShortDate(getCreatedAtValue(u)));
      const online = isUserOnline(u);
      const role = getUserRole(u);
      const status = getAccountStatus(u);
      const isSelf = u.id === currentAdminUid;

      const onlineBadge = online
        ? `<span class="status-pill pill-online"><i class="fa-solid fa-circle"></i> ONLINE</span>`
        : "";

      const starSenderBadge = renderStarSenderBadge(u, u.id, allPromptsCache);

      const roleBadge =
        role === "admin"
          ? `<span class="status-pill pill-admin"><i class="fa-solid fa-crown"></i> ADMIN</span>`
          : `<span class="status-pill pill-user">USER</span>`;

      const statusBadge =
        status === "banned"
          ? `<span class="status-pill pill-banned">BANNED</span>`
          : status === "suspended"
          ? `<span class="status-pill pill-suspended">SUSPENDED</span>`
          : `<span class="status-pill pill-active">ACTIVE</span>`;

      const selfTag = isSelf ? `<span class="status-pill pill-self">YOU</span>` : "";

      return `
        <div class="admin-row-item">
          <div class="admin-row-meta">
            <div class="post-author-row">
              ${renderAvatarHtml(u)}
              <button type="button" class="user-name-link-btn" data-open-user="${uid}">
                ${name}
              </button>
              ${onlineBadge}
              ${starSenderBadge}
              ${roleBadge}
              ${statusBadge}
              ${selfTag}
            </div>
            <div class="admin-row-sub">${email} • Created: ${joinedText} • UID: ${uid}</div>
          </div>

          <div class="admin-row-actions">
            <button type="button" class="btn-open-post" data-open-user="${uid}">
              <i class="fa-solid fa-id-card"></i> Details
            </button>
            ${
              isSelf
                ? `<button type="button" class="btn-role" disabled title="You cannot change your own admin role">Protected</button>`
                : `<button type="button" class="btn-role" data-toggle-role="${uid}">
                    ${role === "admin" ? "Make User" : "Make Admin"}
                  </button>`
            }
          </div>
        </div>
      `;
    })
    .join("");
}
function buildModalInfoHtml(user, activity = null) {
  const phone = user.phone || user.phoneNumber || "Not set";
  const country = user.country || "Not set";
  const gender = user.gender || "Not set";
  const website = user.website || user.websiteUrl || "Not set";

  const walletBdt = getWalletBdt(user);
  const earningBdt = getEarningBdt(user);
  const starsEarned = getStarsEarnedCount(user);
  const starBalance = Math.max(0, Math.floor(toSafeNum(user.starBalance ?? user.stars ?? 0)));
  const paymentMethods = Array.isArray(user.paymentMethods) ? user.paymentMethods : [];
  const paymentMethodsText = paymentMethods.length
    ? paymentMethods
        .map((m) => `${m.provider || "Method"}: ${m.account || m.number || ""} (${m.holder || m.holderName || ""})`)
        .join(" | ")
    : "No payment methods saved";

  const activityText = activity
    ? `Posts: ${activity.postsCount} • Saved: ${activity.savedCount} • Followers: ${activity.followersCount} • Following: ${activity.followingCount}`
    : "Loading activity...";

  const recentPostsText = activity
    ? activity.recentPosts.length
      ? activity.recentPosts
          .map((p) => `${p.title} (⭐ ${p.stars})`)
          .join(" • ")
      : "No recent posts"
    : "Loading recent posts...";

  const shownKeys = new Set([
    "id",
    "name",
    "displayName",
    "username",
    "email",
    "phone",
    "phoneNumber",
    "country",
    "gender",
    "website",
    "websiteUrl",
    "bio",
    "role",
    "isAdmin",
    "accountStatus",
    "status",
    "isSuspended",
    "isBanned",
    "isOnline",
    "moderationReason",
    "banReason",
    "suspendReason",
    "createdAt",
    "accountCreatedAt",
    "joinedAt",
    "registeredAt",
    "created_at",
    "createdOn",
    "createdTime",
    "signupAt",
    "lastActiveAt",
    "lastSeenAt",
    "lastActive",
    "lastSeen",
    "updatedAt",
    "photo",
    "photoURL",
    "avatar",
    "avatarUrl",
    "profilePic",
    "walletBalance",
    "walletBalanceBdt",
    "walletBalanceCents",
    "earningBalance",
    "earningBalanceBdt",
    "earningBalanceCents",
    "totalEarningsBdt",
    "totalEarningsCents",
    "stars",
    "starBalance",
    "starCount",
    "earnedStars",
    "starsEarned",
    "totalEarnedStars",
    "purchasedStars",
    "paymentMethods"
  ]);

  const extraEntries = Object.entries(user).filter(([key]) => !shownKeys.has(key));
  const extraFieldsHtml = extraEntries.length
    ? extraEntries
        .map(
          ([key, val]) => `
          <div class="modal-info-item">
            <span>${escapeHtml(key)}</span>
            <strong>${escapeHtml(formatExtraFieldValue(val))}</strong>
          </div>
        `
        )
        .join("")
    : "";

  return `
    <div class="modal-info-item">
      <span>User ID (UID)</span>
      <strong>${escapeHtml(user.id)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Username</span>
      <strong>${escapeHtml(user.username || "Not set")}</strong>
    </div>
    <div class="modal-info-item">
      <span>Email</span>
      <strong>${escapeHtml(user.email || "Not set")}</strong>
    </div>
    <div class="modal-info-item">
      <span>Phone Number</span>
      <strong>${escapeHtml(phone)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Country</span>
      <strong>${escapeHtml(country)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Gender</span>
      <strong>${escapeHtml(gender)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Website</span>
      <strong>${escapeHtml(website)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Wallet Balance</span>
      <strong>${escapeHtml(`${formatUsdFromBdt(walletBdt)} (${formatBdt(walletBdt)})`)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Star Balance</span>
      <strong>${escapeHtml(`⭐ ${starBalance.toLocaleString("en-US")}`)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Earning Balance</span>
      <strong>${escapeHtml(`${formatUsdFromBdt(earningBdt)} (${formatBdt(earningBdt)})`)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Earned Stars</span>
      <strong>${escapeHtml(`⭐ ${starsEarned.toLocaleString("en-US")}`)}</strong>
    </div>
    <div class="modal-info-item">
      <span>Account Created</span>
      <strong>${escapeHtml(formatFullDate(getCreatedAtValue(user)))}</strong>
    </div>
    <div class="modal-info-item">
      <span>Last Active / Scroll</span>
      <strong>${escapeHtml(formatFullDate(getLastActiveValue(user)))}</strong>
    </div>
    <div class="modal-info-item full-span">
      <span>Activity Summary</span>
      <strong>${escapeHtml(activityText)}</strong>
    </div>
    <div class="modal-info-item full-span">
      <span>Recent Posts</span>
      <strong>${escapeHtml(recentPostsText)}</strong>
    </div>
    <div class="modal-info-item full-span">
      <span>Payment Methods</span>
      <strong>${escapeHtml(paymentMethodsText)}</strong>
    </div>
    <div class="modal-info-item full-span">
      <span>Bio</span>
      <strong>${escapeHtml(user.bio || "No bio added")}</strong>
    </div>
    ${extraFieldsHtml}
  `;
}

function openUserModal(uid) {
  const user = allUsers.find((u) => u.id === uid);
  if (!user || !userDetailModal) return;

  selectedUserId = uid;
  const isSelf = uid === currentAdminUid;
  const name = getUserName(user);
  const online = isUserOnline(user);
  const role = getUserRole(user);
  const status = getAccountStatus(user);
  const starSenderBadge = renderStarSenderBadge(user, uid, allPromptsCache);

  if (modalAvatarWrap) {
    modalAvatarWrap.innerHTML = renderAvatarHtml(user, "modal-user-avatar", "modal-user-fallback");
  }
  if (modalUserName) modalUserName.textContent = name;
  if (modalUserEmail) modalUserEmail.textContent = user.email || "No email provided";

  if (modalBadgesRow) {
    modalBadgesRow.innerHTML = `
      ${online ? `<span class="status-pill pill-online"><i class="fa-solid fa-circle"></i> ONLINE NOW</span>` : ""}
      ${starSenderBadge}
      <span class="status-pill ${role === "admin" ? "pill-admin" : "pill-user"}">
        ${role === "admin" ? '<i class="fa-solid fa-crown"></i> ADMIN' : "USER"}
      </span>
      <span class="status-pill ${
        status === "banned"
          ? "pill-banned"
          : status === "suspended"
          ? "pill-suspended"
          : "pill-active"
      }">
        ${status.toUpperCase()}
      </span>
      ${isSelf ? `<span class="status-pill pill-self">YOUR ACCOUNT</span>` : ""}
    `;
  }

  const cachedActivity = userActivityCache.get(uid)?.data || null;
  if (modalInfoGrid) {
    modalInfoGrid.innerHTML = buildModalInfoHtml(user, cachedActivity);
  }

  const reason = user.moderationReason || user.banReason || user.suspendReason || "";
  if (modalActionReasonBox) {
    if ((status === "banned" || status === "suspended") && reason) {
      modalActionReasonBox.classList.remove("hidden");
      modalActionReasonBox.innerHTML = `<strong>Moderation Note (${status.toUpperCase()}):</strong> ${escapeHtml(reason)}`;
    } else {
      modalActionReasonBox.classList.add("hidden");
      modalActionReasonBox.innerHTML = "";
    }
  }

  if (modalActionsGrid) {
    const profileLink = escapeHtml(getProfileUrl(uid));
    const copyButtonsHtml = `
      <button type="button" class="btn-role" data-copy-text="${escapeHtml(uid)}">
        <i class="fa-regular fa-copy"></i> Copy UID
      </button>
      ${
        user.email
          ? `<button type="button" class="btn-role" data-copy-text="${escapeHtml(user.email)}">
              <i class="fa-regular fa-envelope"></i> Copy Email
            </button>`
          : ""
      }
    `;

    if (isSelf) {
      modalActionsGrid.innerHTML = `
        <a href="${profileLink}" class="btn-open-post">
          <i class="fa-solid fa-user"></i> View My Profile
        </a>
        ${copyButtonsHtml}
        <span class="modal-self-note">Self-protection active: You cannot suspend, ban, or demote yourself.</span>
      `;
    } else {
      modalActionsGrid.innerHTML = `
        <a href="${profileLink}" class="btn-open-post">
          <i class="fa-solid fa-user"></i> View Profile
        </a>
        ${copyButtonsHtml}
        <button type="button" class="btn-role" data-modal-role="${escapeHtml(uid)}">
          <i class="fa-solid fa-user-shield"></i> ${role === "admin" ? "Remove Admin" : "Make Admin"}
        </button>
        <button type="button" class="btn-suspend" data-modal-suspend="${escapeHtml(uid)}">
          <i class="fa-solid fa-clock"></i> ${status === "suspended" ? "Unsuspend Account" : "Suspend Account"}
        </button>
        <button type="button" class="btn-delete" data-modal-ban="${escapeHtml(uid)}">
          <i class="fa-solid fa-ban"></i> ${status === "banned" ? "Unban Account" : "Ban Account"}
        </button>
      `;
    }
  }

  userDetailModal.classList.remove("hidden");

  fetchUserActivitySummary(uid).then((activity) => {
    if (selectedUserId === uid && modalInfoGrid) {
      const latestUser = allUsers.find((u) => u.id === uid) || user;
      const oldestPostDate =
        !getCreatedAtValue(latestUser) && activity.recentPosts?.length
          ? activity.recentPosts[activity.recentPosts.length - 1]?.createdAt || null
          : null;
      const hydratedUser = oldestPostDate
        ? { ...latestUser, createdAt: oldestPostDate }
        : latestUser;

      modalInfoGrid.innerHTML = buildModalInfoHtml(hydratedUser, activity);
    }
  });
}
function closeUserModal() {
  selectedUserId = null;
  userDetailModal?.classList.add("hidden");
}

async function toggleUserRole(uid) {
  if (!uid || uid === currentAdminUid) return;
  const user = allUsers.find((u) => u.id === uid);
  if (!user) return;

  const currentRole = getUserRole(user);
  const nextRole = currentRole === "admin" ? "user" : "admin";
  if (!confirm(`Change ${getUserName(user)}'s role to "${nextRole}"?`)) return;

  await updateDoc(doc(db, "users", uid), {
    role: nextRole,
    isAdmin: nextRole === "admin",
    updatedAt: serverTimestamp()
  });

  user.role = nextRole;
  user.isAdmin = nextRole === "admin";
  renderUsers();
  if (selectedUserId === uid) openUserModal(uid);
}

async function toggleSuspendUser(uid) {
  if (!uid || uid === currentAdminUid) return;
  const user = allUsers.find((u) => u.id === uid);
  if (!user) return;

  const status = getAccountStatus(user);
  const willSuspend = status !== "suspended";

  let reason = "";
  if (willSuspend) {
    const input = prompt(`Enter reason to suspend ${getUserName(user)}:`, "Temporary policy violation");
    if (input === null) return;
    reason = input.trim() || "Suspended by administrator";
  } else {
    if (!confirm(`Unsuspend ${getUserName(user)}'s account?`)) return;
  }

  const updates = willSuspend
    ? {
        accountStatus: "suspended",
        isSuspended: true,
        isBanned: false,
        moderationReason: reason,
        updatedAt: serverTimestamp()
      }
    : {
        accountStatus: "active",
        isSuspended: false,
        moderationReason: "",
        updatedAt: serverTimestamp()
      };

  await updateDoc(doc(db, "users", uid), updates);
  Object.assign(user, updates);
  renderUsers();
  if (selectedUserId === uid) openUserModal(uid);
}

async function toggleBanUser(uid) {
  if (!uid || uid === currentAdminUid) return;
  const user = allUsers.find((u) => u.id === uid);
  if (!user) return;

  const status = getAccountStatus(user);
  const willBan = status !== "banned";

  let reason = "";
  if (willBan) {
    const input = prompt(`Enter reason to permanently BAN ${getUserName(user)}:`, "Severe rule violation");
    if (input === null) return;
    reason = input.trim() || "Banned by administrator";
  } else {
    if (!confirm(`Remove ban from ${getUserName(user)}'s account?`)) return;
  }

  const updates = willBan
    ? {
        accountStatus: "banned",
        isBanned: true,
        isSuspended: false,
        moderationReason: reason,
        updatedAt: serverTimestamp()
      }
    : {
        accountStatus: "active",
        isBanned: false,
        moderationReason: "",
        updatedAt: serverTimestamp()
      };

  await updateDoc(doc(db, "users", uid), updates);
  Object.assign(user, updates);
  renderUsers();
  if (selectedUserId === uid) openUserModal(uid);
}

async function loadUsers() {
  userActivityCache.clear();
  const [usersSnap, promptsSnap] = await Promise.all([
    getDocs(collection(db, "users")),
    getDocs(collection(db, "prompts")).catch(() => null)
  ]);

  allUsers = usersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  allPromptsCache = promptsSnap
    ? promptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))
    : [];

  renderUsers();
}

userSearchInput?.addEventListener("input", renderUsers);
userRoleFilter?.addEventListener("change", renderUsers);

refreshUsersBtn?.addEventListener("click", async () => {
  await loadUsers();
});

adminLogoutBtn?.addEventListener("click", async () => {
  await kickOutUnauthorized(true);
});

closeUserModalBtn?.addEventListener("click", closeUserModal);
userDetailModal?.addEventListener("click", (e) => {
  if (e.target === userDetailModal) closeUserModal();
});

adminUsersContainer?.addEventListener("click", async (e) => {
  const openBtn = e.target.closest("[data-open-user]");
  if (openBtn) {
    const uid = openBtn.getAttribute("data-open-user");
    if (uid) openUserModal(uid);
    return;
  }

  const roleBtn = e.target.closest("[data-toggle-role]");
  if (roleBtn) {
    const uid = roleBtn.getAttribute("data-toggle-role");
    if (!uid) return;
    roleBtn.disabled = true;
    try {
      await toggleUserRole(uid);
    } catch (err) {
      console.error("Role update error:", err);
      alert("Could not update user role. Check Firestore permissions.");
    } finally {
      roleBtn.disabled = false;
    }
  }
});

modalActionsGrid?.addEventListener("click", async (e) => {
  const copyBtn = e.target.closest("[data-copy-text]");
  if (copyBtn) {
    const textToCopy = copyBtn.getAttribute("data-copy-text");
    await copyTextValue(textToCopy, copyBtn);
    return;
  }

  const roleBtn = e.target.closest("[data-modal-role]");
  if (roleBtn) {
    const uid = roleBtn.getAttribute("data-modal-role");
    roleBtn.disabled = true;
    try {
      await toggleUserRole(uid);
    } catch (err) {
      console.error("Modal role update error:", err);
      alert("Could not update role.");
    } finally {
      roleBtn.disabled = false;
    }
    return;
  }

  const suspendBtn = e.target.closest("[data-modal-suspend]");
  if (suspendBtn) {
    const uid = suspendBtn.getAttribute("data-modal-suspend");
    suspendBtn.disabled = true;
    try {
      await toggleSuspendUser(uid);
    } catch (err) {
      console.error("Suspend update error:", err);
      alert("Could not update suspend status.");
    } finally {
      suspendBtn.disabled = false;
    }
    return;
  }

  const banBtn = e.target.closest("[data-modal-ban]");
  if (banBtn) {
    const uid = banBtn.getAttribute("data-modal-ban");
    banBtn.disabled = true;
    try {
      await toggleBanUser(uid);
    } catch (err) {
      console.error("Ban update error:", err);
      alert("Could not update ban status.");
    } finally {
      banBtn.disabled = false;
    }
  }
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    await kickOutUnauthorized(false);
    return;
  }

  try {
    const allowed = await isAuthorizedAdmin(user);
    if (!allowed) {
      await kickOutUnauthorized(true);
      return;
    }

    currentAdminUid = user.uid;
    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");
    await loadUsers();
  } catch (err) {
    console.error("User manage auth error:", err);
    await kickOutUnauthorized(true);
  }
});
