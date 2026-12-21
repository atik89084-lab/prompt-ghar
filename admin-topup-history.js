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
  setDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const USD_TO_BDT = 133;
const LEDGER_COLLECTION = "statsSummary";
const LEDGER_DOC_ID = "platformLedger";
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshTopupHistoryBtn = document.getElementById("refreshTopupHistoryBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");

const thApprovedUsd = document.getElementById("thApprovedUsd");
const thApprovedBdt = document.getElementById("thApprovedBdt");
const thApprovedCount = document.getElementById("thApprovedCount");
const thExpiredCount = document.getElementById("thExpiredCount");
const thTotalCount = document.getElementById("thTotalCount");

const thFilterGroup = document.getElementById("thFilterGroup");
const thSearchInput = document.getElementById("thSearchInput");
const thFromDate = document.getElementById("thFromDate");
const thToDate = document.getElementById("thToDate");
const thClearDatesBtn = document.getElementById("thClearDatesBtn");
const thDeleteOver90Btn = document.getElementById("thDeleteOver90Btn");
const thDeleteOver90Label = document.getElementById("thDeleteOver90Label");
const thStatusMsg = document.getElementById("thStatusMsg");
const topupHistoryList = document.getElementById("topupHistoryList");

let historyTopups = [];
let usersMap = new Map();
let activeFilter = "all";
let searchQuery = "";
let fromDateKey = "";
let toDateKey = "";
let busyId = "";
let isBulkDeleting = false;

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatusMsg(msg = "", type = "") {
  if (!thStatusMsg) return;
  thStatusMsg.textContent = msg;
  thStatusMsg.className = "th-status-msg";
  if (type) thStatusMsg.classList.add(type);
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
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof ts === "object") {
    if (typeof ts.toMillis === "function") return ts.toMillis();
    if (typeof ts.toDate === "function") return ts.toDate().getTime();
    if (typeof ts.seconds === "number") return ts.seconds * 1000;
  }
  return 0;
}

function getRecordMs(item = {}) {
  return toMs(item.reviewedAt ?? item.approvedAt ?? item.rejectedAt ?? item.createdAt);
}

function isOver90Days(item = {}) {
  const ms = getRecordMs(item);
  if (!ms) return false;
  return Date.now() - ms >= NINETY_DAYS_MS;
}

function formatDateTime(ts) {
  const ms = toMs(ts);
  if (!ms) return "Just now";
  return new Date(ms).toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function formatLocalDateKey(ts) {
  const ms = toMs(ts);
  if (!ms) return "";
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isWithinDateRange(ts, fromKey = "", toKey = "") {
  if (!fromKey && !toKey) return true;
  const key = formatLocalDateKey(ts);
  if (!key) return false;

  if (fromKey && toKey && fromKey > toKey) {
    return key >= toKey && key <= fromKey;
  }
  if (fromKey && key < fromKey) return false;
  if (toKey && key > toKey) return false;
  return true;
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

function normalizeStatus(raw = "") {
  const s = String(raw || "").toLowerCase().trim();
  if (s === "approved" || s === "completed" || s === "paid") return "approved";
  if (s === "rejected" || s === "failed" || s === "declined") return "rejected";
  if (s === "pending") return "pending";
  return s;
}

function extractTopupDetails(item = {}) {
  const explicitUsd = toSafeNum(item.usdAmount ?? item.amountUsd ?? item.usd ?? 0);
  const explicitBdt = toSafeNum(
    item.bdtAmount ?? item.creditedBdt ?? item.amountBdt ?? item.amount ?? 0
  );

  let usd = 0;
  let bdt = 0;

  if (explicitUsd > 0) {
    usd = Number(explicitUsd.toFixed(2));
    bdt = explicitBdt > 0 ? Number(explicitBdt.toFixed(2)) : Number((usd * USD_TO_BDT).toFixed(2));
  } else if (explicitBdt > 0) {
    bdt = Number(explicitBdt.toFixed(2));
    usd = Number((bdt / USD_TO_BDT).toFixed(2));
  }

  const methodLabel = item.methodLabel || item.method || "bKash";
  const senderLabel = item.senderAccount || "—";
  const receiverLabel = item.receiverAccount || "—";
  const trxLabel = item.trxId || "—";
  const rejectReason = String(
    item.rejectReason ?? item.rejectedReason ?? item.adminNote ?? item.reason ?? ""
  ).trim();

  return { usd, bdt, methodLabel, senderLabel, receiverLabel, trxLabel, rejectReason };
}

function resolveUserInfo(item = {}) {
  const uid = String(item.uid || "").trim();
  const uDoc = uid ? usersMap.get(uid) || {} : {};
  const name =
    item.userName ||
    uDoc.name ||
    uDoc.displayName ||
    item.userEmail ||
    uDoc.email ||
    uid ||
    "User";
  const email = item.userEmail || uDoc.email || "";
  const photo =
    item.userPhoto ||
    item.userPhotoURL ||
    uDoc.photo ||
    uDoc.photoURL ||
    uDoc.avatarUrl ||
    uDoc.avatar ||
    "";
  const initial = String(name || "U").trim().charAt(0).toUpperCase() || "U";
  return { uid, name, email, photo, initial };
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

async function safeGetCollectionDocs(colName) {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } catch (err) {
    console.warn(`Failed reading ${colName}:`, err);
    return [];
  }
}

async function preserveApprovedTopupsInLedger(recordsToDelete = []) {
  const approvedTargets = recordsToDelete.filter(
    (item) => normalizeStatus(item.status) === "approved"
  );
  if (!approvedTargets.length) return;

  try {
    const ledgerRef = doc(db, LEDGER_COLLECTION, LEDGER_DOC_ID);
    const ledgerSnap = await getDoc(ledgerRef);
    const existing = ledgerSnap.exists() ? ledgerSnap.data() || {} : {};

    let addUsd = 0;
    let addBdt = 0;
    approvedTargets.forEach((item) => {
      const { usd, bdt } = extractTopupDetails(item);
      addUsd += usd;
      addBdt += bdt;
    });

    const currentLedgerUsd = toSafeNum(existing.topupApprovedUsd ?? 0);
    const currentLedgerBdt = toSafeNum(existing.topupApprovedBdt ?? 0);
    const currentLedgerCount = Math.floor(toSafeNum(existing.topupApprovedCount ?? 0));

    const allCurrentApproved = historyTopups.filter(
      (item) => normalizeStatus(item.status) === "approved"
    );
    let visibleUsd = 0;
    let visibleBdt = 0;
    allCurrentApproved.forEach((item) => {
      const { usd, bdt } = extractTopupDetails(item);
      visibleUsd += usd;
      visibleBdt += bdt;
    });

    const nextUsd = Math.max(
      currentLedgerUsd,
      Number(visibleUsd.toFixed(2)),
      Number(addUsd.toFixed(2))
    );
    const nextBdt = Math.max(
      currentLedgerBdt,
      Number(visibleBdt.toFixed(2)),
      Number(addBdt.toFixed(2))
    );
    const nextCount = Math.max(
      currentLedgerCount,
      allCurrentApproved.length,
      approvedTargets.length
    );

    await setDoc(
      ledgerRef,
      {
        topupApprovedUsd: nextUsd,
        topupApprovedBdt: nextBdt,
        topupApprovedCount: nextCount,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Could not preserve approved top-ups in ledger:", err);
  }
}

function getFilteredHistory() {
  const q = searchQuery.trim().toLowerCase();

  return historyTopups.filter((item) => {
    const status = normalizeStatus(item.status);
    const expired = isOver90Days(item);
    const tsMs = getRecordMs(item);

    if (activeFilter === "approved" && status !== "approved") return false;
    if (activeFilter === "rejected" && status !== "rejected") return false;
    if (activeFilter === "over90" && !expired) return false;

    if (!isWithinDateRange(tsMs, fromDateKey, toDateKey)) return false;

    if (q) {
      const { uid, name, email } = resolveUserInfo(item);
      const { methodLabel, senderLabel, receiverLabel, trxLabel, rejectReason } =
        extractTopupDetails(item);
      const haystack = [
        name,
        email,
        uid,
        item.id,
        methodLabel,
        senderLabel,
        receiverLabel,
        trxLabel,
        rejectReason
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

function updateSummaryStats(filteredItems = []) {
  let approvedUsd = 0;
  let approvedBdt = 0;
  let approvedCount = 0;

  filteredItems.forEach((item) => {
    const st = normalizeStatus(item.status);
    if (st === "approved") {
      const { usd, bdt } = extractTopupDetails(item);
      approvedCount += 1;
      approvedUsd += usd;
      approvedBdt += bdt;
    }
  });

  const expiredItems = historyTopups.filter((item) => isOver90Days(item));
  const expiredCount = expiredItems.length;

  if (thApprovedUsd) thApprovedUsd.textContent = formatUsd(approvedUsd);
  if (thApprovedBdt) {
    thApprovedBdt.textContent = `${formatBdt(approvedBdt)} • $1 = ${USD_TO_BDT} BDT`;
  }
  if (thApprovedCount) thApprovedCount.textContent = String(approvedCount);
  if (thExpiredCount) thExpiredCount.textContent = String(expiredCount);
  if (thTotalCount) thTotalCount.textContent = String(filteredItems.length);

  if (thDeleteOver90Label) {
    thDeleteOver90Label.textContent = `Delete 90+ Days Old (${expiredCount})`;
  }
  if (thDeleteOver90Btn) {
    thDeleteOver90Btn.disabled = expiredCount === 0 || isBulkDeleting;
  }
}

function renderHistoryList() {
  if (!topupHistoryList) return;

  const list = getFilteredHistory();
  updateSummaryStats(list);

  if (!list.length) {
    topupHistoryList.innerHTML = `<div class="th-empty-box">No top-up history records match your current filter.</div>`;
    return;
  }

  topupHistoryList.innerHTML = list
    .map((item) => {
      const status = normalizeStatus(item.status);
      const expired = isOver90Days(item);
      const { uid, name, email, photo, initial } = resolveUserInfo(item);
      const { usd, bdt, methodLabel, senderLabel, receiverLabel, trxLabel, rejectReason } =
        extractTopupDetails(item);
      const timeLabel = formatDateTime(getRecordMs(item));
      const profileHref = uid
        ? `profile.html?uid=${encodeURIComponent(uid)}`
        : "profile.html";
      const isRowBusy = busyId === item.id || isBulkDeleting;

      const avatarHtml = photo
        ? `<img src="${escapeHTML(photo)}" alt="${escapeHTML(name)}" class="th-avatar-img" onerror="this.remove();this.parentElement.textContent='${escapeHTML(initial)}';" />`
        : escapeHTML(initial);

      const expiredBadgeHtml = expired
        ? `<span class="th-expired-tag"><i class="fa-solid fa-clock"></i> 90+ Days Old</span>`
        : "";

      const reasonHtml =
        status === "rejected" && rejectReason
          ? `<div class="th-user-sub" style="color:#f87171;"><strong>Reason:</strong> ${escapeHTML(rejectReason)}</div>`
          : "";

      return `
        <article class="th-item-card" data-id="${escapeHTML(item.id)}">
          <div class="th-item-top">
            <div class="th-user-box">
              <a href="${escapeHTML(profileHref)}" class="th-avatar-link" title="View ${escapeHTML(name)}'s Profile">
                ${avatarHtml}
              </a>
              <div>
                <a href="${escapeHTML(profileHref)}" class="th-user-name-link">${escapeHTML(name)}</a>
                <div class="th-user-sub">${escapeHTML(email || uid || "N/A")} • ${escapeHTML(timeLabel)}</div>
                ${reasonHtml}
              </div>
            </div>

            <div class="th-badges-wrap">
              ${expiredBadgeHtml}
              <span class="th-status-pill ${escapeHTML(status)}">${escapeHTML(status)}</span>
            </div>
          </div>

          <div class="th-meta-grid">
            <div>
              <span class="th-meta-label">Amount</span>
              <span class="th-meta-val gold">${escapeHTML(formatUsd(usd))} (${escapeHTML(formatBdt(bdt))})</span>
            </div>
            <div>
              <span class="th-meta-label">Method &amp; To</span>
              <span class="th-meta-val">${escapeHTML(methodLabel)} • ${escapeHTML(receiverLabel)}</span>
            </div>
            <div>
              <span class="th-meta-label">Sender &amp; TrxID</span>
              <span class="th-meta-val">${escapeHTML(senderLabel)} • ${escapeHTML(trxLabel)}</span>
            </div>
          </div>

          <div class="th-card-footer">
            <button
              type="button"
              class="th-delete-btn delete-single-btn"
              data-id="${escapeHTML(item.id)}"
              ${isRowBusy ? "disabled" : ""}
            >
              <i class="fa-regular fa-trash-can"></i>
              <span>${isRowBusy ? "Deleting..." : "Delete Record"}</span>
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}
async function loadTopupHistoryData() {
  const [walletReqs, posts, users] = await Promise.all([
    safeGetCollectionDocs("walletRequests"),
    safeGetCollectionDocs("prompts"),
    safeGetCollectionDocs("users")
  ]);

  usersMap = new Map(users.map((u) => [String(u.id), u]));

  const pendingWalletCount = walletReqs.filter(
    (r) => String(r.status || "pending").toLowerCase() === "pending"
  ).length;

  if (navPostsBadge) navPostsBadge.textContent = String(posts.length);
  if (navUsersBadge) navUsersBadge.textContent = String(users.length);
  if (navWalletBadge) navWalletBadge.textContent = String(pendingWalletCount);

  historyTopups = walletReqs
    .filter(
      (r) =>
        (r.type || "topup") !== "withdraw" &&
        normalizeStatus(r.status) !== "pending"
    )
    .sort((a, b) => getRecordMs(b) - getRecordMs(a));

  renderHistoryList();
}

async function handleDeleteSingleRecord(docId) {
  if (!docId || busyId || isBulkDeleting) return;
  const confirmed = window.confirm(
    "Delete this top-up history record permanently from Firestore?"
  );
  if (!confirmed) return;

  const targetItem = historyTopups.find((item) => item.id === docId);

  busyId = docId;
  renderHistoryList();
  setStatusMsg("Deleting record from Firestore...");

  try {
    if (targetItem) {
      await preserveApprovedTopupsInLedger([targetItem]);
    }
    await deleteDoc(doc(db, "walletRequests", docId));
    historyTopups = historyTopups.filter((item) => item.id !== docId);
    renderHistoryList();
    setStatusMsg("Deleted record permanently.", "success");
  } catch (err) {
    console.error("Delete top-up record failed:", err);
    setStatusMsg(err?.message || "Failed to delete record.", "error");
  } finally {
    busyId = "";
    renderHistoryList();
  }
}

async function handleDeleteAllOver90Days() {
  if (isBulkDeleting || busyId) return;
  const targets = historyTopups.filter((item) => isOver90Days(item));
  if (!targets.length) return;

  const confirmed = window.confirm(
    `Are you sure you want to permanently delete all ${targets.length} record(s) older than 90 days?`
  );
  if (!confirmed) return;

  isBulkDeleting = true;
  renderHistoryList();
  setStatusMsg(`Deleting ${targets.length} record(s) older than 90 days...`);

  try {
    await preserveApprovedTopupsInLedger(targets);

    const chunkSize = 400;
    for (let i = 0; i < targets.length; i += chunkSize) {
      const chunk = targets.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      chunk.forEach((item) => {
        batch.delete(doc(db, "walletRequests", item.id));
      });
      await batch.commit();
    }

    const deletedIds = new Set(targets.map((t) => t.id));
    historyTopups = historyTopups.filter((item) => !deletedIds.has(item.id));
    renderHistoryList();
    setStatusMsg(`Deleted ${targets.length} expired (90+ days) record(s).`, "success");
  } catch (err) {
    console.error("Bulk delete 90+ days top-up failed:", err);
    setStatusMsg(err?.message || "Failed deleting 90+ days records.", "error");
  } finally {
    isBulkDeleting = false;
    renderHistoryList();
  }
}

thFilterGroup?.addEventListener("click", (e) => {
  const btn = e.target.closest(".th-filter-btn");
  if (!btn) return;
  activeFilter = btn.dataset.filter || "all";
  thFilterGroup.querySelectorAll(".th-filter-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
  renderHistoryList();
});

thSearchInput?.addEventListener("input", () => {
  searchQuery = thSearchInput.value || "";
  renderHistoryList();
});

thFromDate?.addEventListener("change", () => {
  fromDateKey = thFromDate.value || "";
  renderHistoryList();
});

thToDate?.addEventListener("change", () => {
  toDateKey = thToDate.value || "";
  renderHistoryList();
});

thClearDatesBtn?.addEventListener("click", () => {
  if (thFromDate) thFromDate.value = "";
  if (thToDate) thToDate.value = "";
  fromDateKey = "";
  toDateKey = "";
  renderHistoryList();
});

thDeleteOver90Btn?.addEventListener("click", handleDeleteAllOver90Days);

topupHistoryList?.addEventListener("click", async (e) => {
  const delBtn = e.target.closest(".delete-single-btn");
  if (!delBtn) return;
  const id = delBtn.dataset.id || "";
  await handleDeleteSingleRecord(id);
});

refreshTopupHistoryBtn?.addEventListener("click", async () => {
  await loadTopupHistoryData();
  setStatusMsg("Refreshed top-up history.", "success");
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

    const label = adminData.name || adminData.displayName || user.email || "Admin";
    if (adminDisplayName) adminDisplayName.textContent = label;
    adminProfileChip?.classList.remove("hidden");

    adminGuardBox?.classList.add("hidden");
    adminContent?.classList.remove("hidden");

    await loadTopupHistoryData();
  } catch (err) {
    console.error("Admin top-up history guard error:", err);
    await kickOutUnauthorized(true);
  }
});
