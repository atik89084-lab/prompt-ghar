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
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const PAYMENT_DOC_REF = doc(db, "settings", "paymentMethods");

const adminGuardBox = document.getElementById("adminGuardBox");
const adminContent = document.getElementById("adminContent");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const refreshPaymentNumbersBtn = document.getElementById("refreshPaymentNumbersBtn");

const adminProfileChip = document.getElementById("adminProfileChip");
const adminDisplayName = document.getElementById("adminDisplayName");

const navPostsBadge = document.getElementById("navPostsBadge");
const navUsersBadge = document.getElementById("navUsersBadge");
const navWalletBadge = document.getElementById("navWalletBadge");

const pnFormHeading = document.getElementById("pnFormHeading");
const pnEditModeBadge = document.getElementById("pnEditModeBadge");
const paymentNumberForm = document.getElementById("paymentNumberForm");
const pnMethodName = document.getElementById("pnMethodName");
const pnAccountNumber = document.getElementById("pnAccountNumber");
const pnInstruction = document.getElementById("pnInstruction");
const pnSaveBtn = document.getElementById("pnSaveBtn");
const pnSaveBtnLabel = document.getElementById("pnSaveBtnLabel");
const pnCancelEditBtn = document.getElementById("pnCancelEditBtn");
const pnStatusMsg = document.getElementById("pnStatusMsg");

const pnTotalCountBadge = document.getElementById("pnTotalCountBadge");
const paymentNumbersList = document.getElementById("paymentNumbersList");

let paymentMethods = [];
let editingIndex = -1;
let isSaving = false;

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatus(msg, type = "") {
  if (!pnStatusMsg) return;
  pnStatusMsg.textContent = msg;
  pnStatusMsg.className = "pn-status-msg";
  if (type) pnStatusMsg.classList.add(type);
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

function normalizeMethodList(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const name = String(item.name || item.provider || item.method || "").trim();
      const number = String(item.number || item.account || item.wallet || "").trim();
      const instruction = String(
        item.instruction || item.note || (name ? `Send Money to this number (${name})` : "Send Money to this number")
      ).trim();
      if (!name || !number) return null;
      const available =
        item.available === false
          ? false
          : !isUnavailableText(number) && !isUnavailableText(instruction);
      return { name, number, instruction, available };
    })
    .filter(Boolean);
}

async function safeGetDocs(colName) {
  try {
    const snap = await getDocs(collection(db, colName));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  } catch (err) {
    console.warn(`Failed reading ${colName}:`, err);
    return [];
  }
}

async function loadHeaderBadges() {
  const [posts, users, walletReqs] = await Promise.all([
    safeGetDocs("prompts"),
    safeGetDocs("users"),
    safeGetDocs("walletRequests")
  ]);

  const pendingWalletCount = walletReqs.filter(
    (r) => String(r.status || "pending").toLowerCase() === "pending"
  ).length;

  if (navPostsBadge) navPostsBadge.textContent = String(posts.length);
  if (navUsersBadge) navUsersBadge.textContent = String(users.length);
  if (navWalletBadge) navWalletBadge.textContent = String(pendingWalletCount);
}

function resetFormState() {
  editingIndex = -1;
  paymentNumberForm?.reset();
  if (pnFormHeading) {
    pnFormHeading.innerHTML = `<i class="fa-solid fa-plus-circle"></i><span>Add Payment Number</span>`;
  }
  pnEditModeBadge?.classList.add("hidden");
  pnCancelEditBtn?.classList.add("hidden");
  if (pnSaveBtnLabel) pnSaveBtnLabel.textContent = "Save Payment Number";
}

function startEditMethod(index) {
  const item = paymentMethods[index];
  if (!item) return;

  editingIndex = index;
  if (pnMethodName) pnMethodName.value = item.name;
  if (pnAccountNumber) pnAccountNumber.value = item.number;
  if (pnInstruction) pnInstruction.value = item.instruction;

  if (pnFormHeading) {
    pnFormHeading.innerHTML = `<i class="fa-solid fa-pen-to-square"></i><span>Edit Payment Number</span>`;
  }
  pnEditModeBadge?.classList.remove("hidden");
  pnCancelEditBtn?.classList.remove("hidden");
  if (pnSaveBtnLabel) pnSaveBtnLabel.textContent = "Update Payment Number";
  setStatus(`Editing "${item.name}".`);
  pnMethodName?.focus();
}

function renderPaymentNumbers() {
  if (pnTotalCountBadge) {
    pnTotalCountBadge.textContent = `${paymentMethods.length} ${paymentMethods.length === 1 ? "method" : "methods"}`;
  }

  if (!paymentNumbersList) return;

  if (!paymentMethods.length) {
    paymentNumbersList.innerHTML = `<div class="pn-empty-box">No payment numbers saved yet. Add a method above.</div>`;
    return;
  }

  paymentNumbersList.innerHTML = paymentMethods
    .map(
      (item, idx) => `
      <div class="pn-item-card" data-index="${idx}">
        <div>
          <div class="pn-item-method">${escapeHTML(item.name)}</div>
          <div class="pn-item-number">${escapeHTML(item.number)}</div>
          <div class="pn-item-instruction">${escapeHTML(item.instruction)}</div>
        </div>
        <div class="pn-item-actions">
          <button type="button" class="pn-mini-btn copy-pn-btn" data-number="${escapeHTML(item.number)}" title="Copy Number">
            <i class="fa-regular fa-copy"></i>
            <span>Copy</span>
          </button>
          <button type="button" class="pn-mini-btn edit-pn-btn" data-index="${idx}" title="Edit Method">
            <i class="fa-solid fa-pen"></i>
            <span>Edit</span>
          </button>
          <button type="button" class="pn-mini-btn danger delete-pn-btn" data-index="${idx}" title="Delete Method">
            <i class="fa-solid fa-trash"></i>
            <span>Delete</span>
          </button>
        </div>
      </div>
    `
    )
    .join("");
}

async function persistPaymentMethods(nextList, successMessage) {
  await setDoc(
    PAYMENT_DOC_REF,
    {
      methods: nextList,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
  paymentMethods = nextList;
  renderPaymentNumbers();
  setStatus(successMessage, "success");
}

async function loadPaymentNumbers() {
  try {
    const snap = await getDoc(PAYMENT_DOC_REF);
    if (snap.exists()) {
      const data = snap.data() || {};
      paymentMethods = normalizeMethodList(data.methods || data.paymentMethods || data.items || []);
    } else {
      paymentMethods = [];
    }
    renderPaymentNumbers();
  } catch (err) {
    console.error("Failed loading payment numbers:", err);
    if (paymentNumbersList) {
      paymentNumbersList.innerHTML = `<div class="pn-empty-box">Could not load payment numbers.</div>`;
    }
    setStatus("Failed to load payment numbers from Firestore.", "error");
  }
}

paymentNumberForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (isSaving) return;

  const name = pnMethodName?.value.trim() || "";
  const number = pnAccountNumber?.value.trim() || "";
  const instruction =
    pnInstruction?.value.trim() || (name ? `Send Money to this number (${name})` : "Send Money to this number");

  if (!name) {
    setStatus("Please enter a payment method name.", "error");
    return;
  }
  if (!number) {
    setStatus("Please enter a receiving number or account ID.", "error");
    return;
  }

  const available = !isUnavailableText(number);
  const entry = { name, number, instruction, available };
  const nextList = [...paymentMethods];
  const wasEditing = editingIndex >= 0 && editingIndex < nextList.length;

  if (wasEditing) {
    nextList[editingIndex] = entry;
  } else {
    nextList.push(entry);
  }

  isSaving = true;
  if (pnSaveBtn) pnSaveBtn.disabled = true;
  setStatus(wasEditing ? "Updating payment number..." : "Saving payment number...");

  try {
    await persistPaymentMethods(
      nextList,
      wasEditing ? `Updated "${name}" payment number.` : `Saved "${name}" payment number.`
    );
    resetFormState();
  } catch (err) {
    console.error("Failed saving payment number:", err);
    setStatus("Failed to save payment number. Check admin permissions.", "error");
  } finally {
    isSaving = false;
    if (pnSaveBtn) pnSaveBtn.disabled = false;
  }
});

pnCancelEditBtn?.addEventListener("click", () => {
  resetFormState();
  setStatus("Edit cancelled.");
});

paymentNumbersList?.addEventListener("click", async (e) => {
  const copyBtn = e.target.closest(".copy-pn-btn");
  if (copyBtn) {
    const num = copyBtn.dataset.number || "";
    if (!num) return;
    try {
      await navigator.clipboard.writeText(num);
      const labelEl = copyBtn.querySelector("span");
      const prevText = labelEl?.textContent || "Copy";
      if (labelEl) labelEl.textContent = "Copied";
      setTimeout(() => {
        if (labelEl) labelEl.textContent = prevText;
      }, 1300);
    } catch (_) {}
    return;
  }

  const editBtn = e.target.closest(".edit-pn-btn");
  if (editBtn) {
    const idx = Number(editBtn.dataset.index);
    if (Number.isInteger(idx) && idx >= 0) {
      startEditMethod(idx);
    }
    return;
  }

  const deleteBtn = e.target.closest(".delete-pn-btn");
  if (deleteBtn) {
    const idx = Number(deleteBtn.dataset.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= paymentMethods.length) return;
    if (isSaving) return;

    const target = paymentMethods[idx];
    const nextList = paymentMethods.filter((_, i) => i !== idx);

    isSaving = true;
    deleteBtn.disabled = true;
    setStatus(`Deleting "${target.name}"...`);

    try {
      await persistPaymentMethods(nextList, `Deleted "${target.name}" payment number.`);
      if (editingIndex === idx) {
        resetFormState();
      }
    } catch (err) {
      console.error("Failed deleting payment number:", err);
      setStatus("Failed to delete payment number.", "error");
    } finally {
      isSaving = false;
      deleteBtn.disabled = false;
    }
  }
});

refreshPaymentNumbersBtn?.addEventListener("click", async () => {
  await Promise.all([loadPaymentNumbers(), loadHeaderBadges()]);
  setStatus("Refreshed payment numbers.", "success");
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

    await Promise.all([loadPaymentNumbers(), loadHeaderBadges()]);
  } catch (err) {
    console.error("Admin payment numbers guard error:", err);
    await kickOutUnauthorized(true);
  }
});
