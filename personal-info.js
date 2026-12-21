import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import { uploadMediaToCloudinary } from "./cloudinary-upload.js";
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  getDocs,
  limit,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import "./notif-badge.js";
import "./notif-alert.js";

const USERNAME_COOLDOWN_MS = 90 * 24 * 60 * 60 * 1000; // ৩ মাস (৯০ দিন)
const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerUserName = document.getElementById("headerUserName");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const pinfoGuestBox = document.getElementById("pinfoGuestBox");
const profileEditForm =
  document.getElementById("personalInfoEditorForm") ||
  document.getElementById("profileEditForm");
const uploadPhotoBtn = document.getElementById("uploadProfilePhotoBtn");
const profilePhotoInput =
  document.getElementById("profilePhotoFileInput") ||
  document.getElementById("profilePhotoInput");
const editPhotoPreview =
  document.getElementById("pinfoAvatarPreview") ||
  document.getElementById("editPhotoPreview");

const editNameInput =
  document.getElementById("pinfoDisplayNameInput") ||
  document.getElementById("editNameInput");
const editUsernameInput =
  document.getElementById("pinfoUsernameInput") ||
  document.getElementById("editUsernameInput");
const usernameCooldownHint =
  document.getElementById("pinfoUsernameHint") ||
  document.getElementById("usernameCooldownHint");
const editBioInput =
  document.getElementById("pinfoBioInput") ||
  document.getElementById("editBioInput");
const editWebsiteInput =
  document.getElementById("pinfoWebsiteInput") ||
  document.getElementById("editWebsiteInput");
const editPhoneInput =
  document.getElementById("pinfoPhoneInput") ||
  document.getElementById("editPhoneInput");
const editCountryInput =
  document.getElementById("pinfoCountryInput") ||
  document.getElementById("editCountryInput");
const editGenderInput =
  document.getElementById("pinfoGenderSelect") ||
  document.getElementById("editGenderInput");

const saveProfileBtn =
  document.getElementById("pinfoSaveBtn") ||
  document.getElementById("saveProfileBtn");
const cancelEditProfileBtn =
  document.getElementById("pinfoCancelBtn") ||
  document.getElementById("cancelEditProfileBtn");
const profileStatusMsg =
  document.getElementById("pinfoStatusMsg") ||
  document.getElementById("profileStatusMsg");

let currentUser = null;
let currentUserDoc = null;
let selectedAvatarFile = null;
let selectedAvatarPreviewUrl = "";
let uploadedPhotoUrl = "";
let unsubUserDoc = null;

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatusMessage(text = "", type = "") {
  if (!profileStatusMsg) return;
  profileStatusMsg.textContent = text;
  profileStatusMsg.classList.remove("ok", "err");
  profileStatusMsg.style.color = "";
  if (type === "ok") {
    profileStatusMsg.classList.add("ok");
    profileStatusMsg.style.color = "#4ade80";
  } else if (type === "err") {
    profileStatusMsg.classList.add("err");
    profileStatusMsg.style.color = "#f87171";
  }
}

function parseTimestampMs(ts) {
  if (!ts) return 0;
  if (typeof ts === "number") return Number.isFinite(ts) ? ts : 0;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (typeof ts.toDate === "function") {
    const d = ts.toDate();
    return Number.isNaN(d.getTime()) ? 0 : d.getTime();
  }
  if (typeof ts.seconds === "number") return ts.seconds * 1000;
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function getUsernameCooldownInfo(userDoc) {
  const lastChangedMs = parseTimestampMs(userDoc?.usernameUpdatedAt);
  if (!lastChangedMs) {
    return { canChange: true, remainingMs: 0, nextAvailableDateText: "" };
  }
  const nextAllowedMs = lastChangedMs + USERNAME_COOLDOWN_MS;
  const remainingMs = nextAllowedMs - Date.now();
  if (remainingMs <= 0) {
    return { canChange: true, remainingMs: 0, nextAvailableDateText: "" };
  }
  const nextDateText = new Date(nextAllowedMs).toLocaleDateString([], {
    year: "numeric",
    month: "short",
    day: "numeric"
  });
  return { canChange: false, remainingMs, nextAvailableDateText: nextDateText };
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
function renderAvatarPreview(photoUrl = "", displayName = "Member") {
  const cleanName = String(displayName || "Member").trim() || "Member";
  const initial = cleanName.charAt(0).toUpperCase() || "M";

  if (editPhotoPreview) {
    if (editPhotoPreview.tagName === "IMG") {
      if (photoUrl) {
        editPhotoPreview.src = photoUrl;
        editPhotoPreview.alt = cleanName;
        editPhotoPreview.classList.remove("hidden");
      } else {
        editPhotoPreview.src = "";
        editPhotoPreview.classList.add("hidden");
      }
    } else {
      if (photoUrl) {
        editPhotoPreview.innerHTML = `<img src="${escapeHTML(photoUrl)}" alt="${escapeHTML(cleanName)}" style="width:100%;height:100%;object-fit:cover;display:block;" />`;
      } else {
        editPhotoPreview.textContent = initial;
      }
    }
  }

  if (headerAvatar) {
    if (photoUrl) {
      headerAvatar.src = photoUrl;
      headerAvatar.alt = `${cleanName} avatar`;
      headerAvatar.classList.remove("hidden");
      if (headerProfileFallbackIcon) headerProfileFallbackIcon.classList.add("hidden");
    } else {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
      if (headerProfileFallbackIcon) headerProfileFallbackIcon.classList.remove("hidden");
    }
  }

  if (headerUserName) {
    headerUserName.textContent = cleanName;
    headerUserName.classList.add("hidden");
  }
}

function clearAvatarSelection() {
  selectedAvatarFile = null;
  if (selectedAvatarPreviewUrl) {
    URL.revokeObjectURL(selectedAvatarPreviewUrl);
    selectedAvatarPreviewUrl = "";
  }
  if (profilePhotoInput) profilePhotoInput.value = "";
}

async function uploadProfilePhoto(file) {
  const result = await uploadMediaToCloudinary(file);
  if (typeof result === "string") return result;
  return result?.url || result?.secure_url || "";
}

function syncUsernameEditField() {
  if (!editUsernameInput) return;
  const currentUsername = String(currentUserDoc?.username || "").trim().toLowerCase();
  editUsernameInput.value = currentUsername;

  const cooldown = getUsernameCooldownInfo(currentUserDoc);
  editUsernameInput.disabled = !cooldown.canChange;

  if (usernameCooldownHint) {
    if (!cooldown.canChange) {
      const daysLeft = Math.ceil(cooldown.remainingMs / (24 * 60 * 60 * 1000));
      usernameCooldownHint.className = "pinfo-note username-cooldown-hint locked";
      usernameCooldownHint.textContent = `User ID locked for ${daysLeft} more day(s). Next change allowed on ${cooldown.nextAvailableDateText} (3-month rule).`;
    } else {
      usernameCooldownHint.className = "pinfo-note username-cooldown-hint";
      usernameCooldownHint.textContent =
        "3–24 chars (letters, numbers, underscore). Once updated, you can change it again after 3 months.";
    }
  }
}

function populateFormFields() {
  if (!currentUser) return;

  const displayName =
    currentUserDoc?.name ||
    currentUserDoc?.displayName ||
    currentUser.displayName ||
    currentUser.email?.split("@")[0] ||
    "";
  const bio = String(currentUserDoc?.bio || "");
  const website = String(currentUserDoc?.website || currentUserDoc?.websiteUrl || "");
  const phone = String(currentUserDoc?.phone || currentUserDoc?.phoneNumber || "");
  const country = String(currentUserDoc?.country || "");
  const gender = String(currentUserDoc?.gender || "");
  const savedPhoto =
    currentUserDoc?.photo || currentUserDoc?.photoURL || currentUser.photoURL || "";

  if (editNameInput) editNameInput.value = displayName;
  if (editBioInput) editBioInput.value = bio;
  if (editWebsiteInput) editWebsiteInput.value = website;
  if (editPhoneInput) editPhoneInput.value = phone;
  if (editCountryInput) editCountryInput.value = country;
  if (editGenderInput) editGenderInput.value = gender;

  syncUsernameEditField();

  const activePhoto = selectedAvatarPreviewUrl || uploadedPhotoUrl || savedPhoto;
  renderAvatarPreview(activePhoto, displayName || "Member");
}
uploadPhotoBtn?.addEventListener("click", () => {
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }
  profilePhotoInput?.click();
});

profilePhotoInput?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith("image/")) {
    setStatusMessage("Please select a valid image file.", "err");
    clearAvatarSelection();
    return;
  }

  clearAvatarSelection();
  uploadedPhotoUrl = "";
  selectedAvatarFile = file;
  selectedAvatarPreviewUrl = URL.createObjectURL(file);
  setStatusMessage("");
  renderAvatarPreview(selectedAvatarPreviewUrl, editNameInput?.value || "Member");
});

cancelEditProfileBtn?.addEventListener("click", () => {
  clearAvatarSelection();
  uploadedPhotoUrl = "";
  setStatusMessage("");
  populateFormFields();
});

profileEditForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatusMessage("");
  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  const nextName = editNameInput ? editNameInput.value.trim() : "";
  const nextBio = editBioInput ? editBioInput.value.trim() : "";
  const rawWebsite = editWebsiteInput ? editWebsiteInput.value.trim() : "";
  const safeWebsite = rawWebsite ? normalizeWebsiteUrl(rawWebsite) : "";
  const nextPhone = editPhoneInput ? editPhoneInput.value.trim() : "";
  const nextCountry = editCountryInput ? editCountryInput.value.trim() : "";
  const nextGender = editGenderInput ? editGenderInput.value.trim() : "";

  const currentUsername = String(currentUserDoc?.username || "").trim().toLowerCase();
  const rawUsername = editUsernameInput
    ? editUsernameInput.value.trim().toLowerCase()
    : currentUsername;

  if (!nextName) {
    setStatusMessage("Name cannot be empty.", "err");
    return;
  }

  if (rawWebsite && !safeWebsite) {
    setStatusMessage("Please enter a valid website URL.", "err");
    return;
  }

  let finalUsername = currentUsername;
  let shouldUpdateUsernameTimestamp = false;

  if (rawUsername !== currentUsername) {
    const cooldown = getUsernameCooldownInfo(currentUserDoc);
    if (!cooldown.canChange) {
      setStatusMessage(
        `You can change your User ID again after ${cooldown.nextAvailableDateText} (3-month limit).`,
        "err"
      );
      return;
    }

    if (!USERNAME_REGEX.test(rawUsername)) {
      setStatusMessage(
        "User ID must be 3–24 characters (letters, numbers, underscore only).",
        "err"
      );
      return;
    }

    const dupSnap = await getDocs(
      query(collection(db, "users"), where("username", "==", rawUsername), limit(1))
    );
    const takenByOther = dupSnap.docs.some((d) => d.id !== currentUser.uid);
    if (takenByOther) {
      setStatusMessage("This User ID is already taken by another account.", "err");
      return;
    }

    finalUsername = rawUsername;
    shouldUpdateUsernameTimestamp = true;
  }

  if (saveProfileBtn) saveProfileBtn.disabled = true;
  if (uploadPhotoBtn) uploadPhotoBtn.disabled = true;

  try {
    let nextPhoto =
      uploadedPhotoUrl ||
      currentUserDoc?.photo ||
      currentUserDoc?.photoURL ||
      currentUser.photoURL ||
      "";

    if (selectedAvatarFile) {
      setStatusMessage("Uploading profile photo...", "");
      nextPhoto = await uploadProfilePhoto(selectedAvatarFile);
      uploadedPhotoUrl = nextPhoto;
    }

    const payload = {
      name: nextName,
      displayName: nextName,
      bio: nextBio,
      website: safeWebsite,
      websiteUrl: safeWebsite,
      phone: nextPhone,
      phoneNumber: nextPhone,
      country: nextCountry,
      gender: nextGender,
      photo: nextPhoto,
      photoURL: nextPhoto,
      updatedAt: Date.now()
    };

    if (finalUsername) {
      payload.username = finalUsername;
    }
    if (shouldUpdateUsernameTimestamp) {
      payload.usernameUpdatedAt = serverTimestamp();
    }

    await setDoc(doc(db, "users", currentUser.uid), payload, { merge: true });

    clearAvatarSelection();
    renderAvatarPreview(nextPhoto, nextName);
    setStatusMessage("Personal information saved successfully!", "ok");
  } catch (err) {
    console.error("Personal info update failed:", err);
    setStatusMessage(err?.message || "Could not save profile changes.", "err");
  } finally {
    if (saveProfileBtn) saveProfileBtn.disabled = false;
    if (uploadPhotoBtn) uploadPhotoBtn.disabled = false;
  }
});

drawerLogoutBtn?.addEventListener("click", async () => {
  try {
    if (typeof unsubUserDoc === "function") {
      unsubUserDoc();
      unsubUserDoc = null;
    }
    await logoutUser();
  } catch (err) {
    console.error("Logout failed:", err);
  }
  window.location.href = "login.html";
});

watchAuth((user) => {
  currentUser = user;

  if (typeof unsubUserDoc === "function") {
    unsubUserDoc();
    unsubUserDoc = null;
  }

  if (user) {
    guestActions?.classList.add("hidden");
    userActions?.classList.remove("hidden");
    pinfoGuestBox?.classList.add("hidden");
    profileEditForm?.classList.remove("hidden");

    populateFormFields();

    unsubUserDoc = onSnapshot(doc(db, "users", user.uid), (snap) => {
      currentUserDoc = snap.exists() ? snap.data() || {} : {};
      populateFormFields();
    });
  } else {
    currentUserDoc = null;
    uploadedPhotoUrl = "";
    clearAvatarSelection();
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    pinfoGuestBox?.classList.remove("hidden");
    profileEditForm?.classList.add("hidden");
    renderAvatarPreview("", "Member");
  }
});
import "./notif-badge.js";
import "./notif-alert.js";
