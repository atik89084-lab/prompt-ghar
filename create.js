import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import { uploadMediaToCloudinary } from "./cloudinary-upload.js";
import {
  collection,
  addDoc,
  updateDoc,
  serverTimestamp,
  doc,
  getDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const editParams = new URLSearchParams(window.location.search);
const editingPostId = (editParams.get("edit") || "").trim();
const isEditMode = Boolean(editingPostId);

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const studioCard = document.getElementById("studioCard");
const studioAvatar = document.getElementById("studioAvatar");
const studioAuthorName = document.getElementById("studioAuthorName");

const form = document.getElementById("createPromptForm");
const titleInput = document.getElementById("createTitle");
const modelInput = document.getElementById("createModel");
const bodyInput = document.getElementById("createBody");
const notesInput = document.getElementById("createNotes");
const imageInput = document.getElementById("createImageInput");
const videoInput = document.getElementById("createVideoInput");
const previewWrap = document.getElementById("createPreviewWrap");
const imagePreview = document.getElementById("createImagePreview");
const videoPreview = document.getElementById("createVideoPreview");
const removeMediaBtn = document.getElementById("createRemoveMediaBtn");
const statusIcon = document.getElementById("createStatusIcon");
const statusText = document.getElementById("createStatus");
const publishBtn = document.getElementById("createPublishBtn");
const publishIcon = document.getElementById("createPublishIcon");
const publishLabel = document.getElementById("createPublishLabel");

let currentUser = null;
let profileData = null;
let selectedFile = null;
let previewObjectUrl = "";
let existingPostData = null;
let existingMediaCleared = false;
let editPostLoaded = false;

function escapeAttr(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getResolvedUserInfo(user, docData) {
  const name =
    docData?.displayName?.trim() ||
    docData?.name?.trim() ||
    docData?.fullName?.trim() ||
    user?.displayName?.trim() ||
    user?.email?.split("@")[0] ||
    "User";

  const photo =
    docData?.photoURL?.trim() ||
    docData?.avatarUrl?.trim() ||
    docData?.photo?.trim() ||
    docData?.profilePic?.trim() ||
    user?.photoURL?.trim() ||
    "";

  return { name, photo };
}

function renderAuthorIdentity(name, photo) {
  if (headerUserName) headerUserName.textContent = name;
  if (studioAuthorName) studioAuthorName.textContent = name;

  if (headerAvatar) {
    if (photo) {
      headerAvatar.src = photo;
      headerAvatar.alt = name;
      headerAvatar.classList.remove("hidden");
      headerProfileFallbackIcon?.classList.add("hidden");
    } else {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
      headerProfileFallbackIcon?.classList.remove("hidden");
    }
  }

  if (studioAvatar) {
    if (photo) {
      studioAvatar.innerHTML = `<img src="${escapeAttr(photo)}" alt="${escapeAttr(name)}" />`;
    } else {
      studioAvatar.textContent = name.trim().charAt(0).toUpperCase() || "U";
    }
  }
}

async function loadUserProfileDoc(user) {
  if (!user?.uid) return null;
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    return snap.exists() ? snap.data() : null;
  } catch (_) {
    return null;
  }
}

function setStatus(msg, type = "") {
  if (!statusText) return;
  statusText.textContent = msg;
  statusText.className = "status-text";
  if (type) statusText.classList.add(type);

  if (!statusIcon) return;
  if (!msg) {
    statusIcon.className = "fa-solid fa-circle-notch fa-spin status-pulse-icon hidden";
    return;
  }

  if (type === "success") {
    statusIcon.className = "fa-solid fa-circle-check status-pulse-icon success";
  } else if (type === "error") {
    statusIcon.className = "fa-solid fa-circle-exclamation status-pulse-icon error";
  } else {
    statusIcon.className = "fa-solid fa-circle-notch fa-spin status-pulse-icon";
  }
}

function setPublishingState(isPublishing) {
  studioCard?.classList.toggle("publishing", isPublishing);
  if (publishBtn) publishBtn.disabled = isPublishing;
  if (publishIcon) {
    publishIcon.className = isPublishing
      ? "fa-solid fa-circle-notch fa-spin"
      : isEditMode
      ? "fa-solid fa-floppy-disk"
      : "fa-solid fa-paper-plane";
  }
  if (publishLabel) {
    if (isEditMode) {
      publishLabel.textContent = isPublishing ? "Updating..." : "Update Post";
    } else {
      publishLabel.textContent = isPublishing ? "Publishing..." : "Publish Post";
    }
  }
}

function clearMedia(markExistingCleared = true) {
  selectedFile = null;
  if (markExistingCleared) {
    existingMediaCleared = true;
  }
  if (previewObjectUrl) {
    URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = "";
  }
  if (imageInput) imageInput.value = "";
  if (videoInput) videoInput.value = "";
  if (imagePreview) {
    imagePreview.src = "";
    imagePreview.classList.add("hidden");
  }
  if (videoPreview) {
    videoPreview.pause();
    videoPreview.removeAttribute("src");
    videoPreview.load();
    videoPreview.classList.add("hidden");
  }
  previewWrap?.classList.add("hidden");
}

function showExistingMediaPreview(postData) {
  if (!postData) return;
  if (postData.videoUrl && videoPreview) {
    videoPreview.src = postData.videoUrl;
    videoPreview.classList.remove("hidden");
    previewWrap?.classList.remove("hidden");
  } else if (postData.imageUrl && imagePreview) {
    imagePreview.src = postData.imageUrl;
    imagePreview.classList.remove("hidden");
    previewWrap?.classList.remove("hidden");
  }
}

async function loadPostForEdit(user) {
  if (!isEditMode || !user?.uid || editPostLoaded) return;

  setStatus("Loading post for editing...");
  setPublishingState(false);

  try {
    const snap = await getDoc(doc(db, "prompts", editingPostId));
    if (!snap.exists()) {
      setStatus("Post not found.", "error");
      return;
    }

    const data = snap.data() || {};
    if (data.authorId && data.authorId !== user.uid) {
      setStatus("You can only edit your own post.", "error");
      if (publishBtn) publishBtn.disabled = true;
      return;
    }

    existingPostData = data;
    existingMediaCleared = false;
    editPostLoaded = true;

    if (titleInput) titleInput.value = data.title || "";
    if (modelInput) modelInput.value = data.model || "";
    if (bodyInput) bodyInput.value = data.prompt || "";
    if (notesInput) notesInput.value = data.notes || "";

    showExistingMediaPreview(data);
    setStatus("");
    setPublishingState(false);
  } catch (err) {
    console.error("Failed to load post for edit:", err);
    setStatus(err?.message || "Failed to load post.", "error");
  }
}

function handleFileSelect(file, expectedKind) {
  if (!file) return;

  const isImage = file.type.startsWith("image/");
  const isVideo = file.type.startsWith("video/");

  if ((expectedKind === "image" && !isImage) || (expectedKind === "video" && !isVideo)) {
    setStatus(
      expectedKind === "video" ? "Please select a valid video file." : "Please select a valid image file.",
      "error"
    );
    return;
  }

  const maxBytes = isVideo ? 50 * 1024 * 1024 : 8 * 1024 * 1024;
  if (file.size > maxBytes) {
    setStatus(isVideo ? "Video must be 50 MB or smaller." : "Image must be 8 MB or smaller.", "error");
    return;
  }

  clearMedia(false);
  selectedFile = file;
  existingMediaCleared = false;
  previewObjectUrl = URL.createObjectURL(file);

  if (isVideo && videoPreview) {
    videoPreview.src = previewObjectUrl;
    videoPreview.classList.remove("hidden");
  } else if (isImage && imagePreview) {
    imagePreview.src = previewObjectUrl;
    imagePreview.classList.remove("hidden");
  }

  previewWrap?.classList.remove("hidden");
  setStatus("");
}

imageInput?.addEventListener("change", (e) => {
  handleFileSelect(e.target.files?.[0], "image");
});

videoInput?.addEventListener("change", (e) => {
  handleFileSelect(e.target.files?.[0], "video");
});

removeMediaBtn?.addEventListener("click", () => {
  clearMedia(true);
});

form?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatus("");
  studioCard?.classList.remove("published");

  if (!currentUser) {
    window.location.href = "login.html";
    return;
  }

  if (isEditMode && existingPostData?.authorId && existingPostData.authorId !== currentUser.uid) {
    setStatus("You can only edit your own post.", "error");
    return;
  }

  const title = titleInput?.value.trim() || "";
  const model = modelInput?.value.trim() || "";
  const prompt = bodyInput?.value.trim() || "";
  const notes = notesInput?.value.trim() || "";

  if (!title) {
    setStatus("Please enter a headline for your post.", "error");
    titleInput?.focus();
    return;
  }

  if (!prompt) {
    setStatus("Please write your prompt text.", "error");
    bodyInput?.focus();
    return;
  }

  setPublishingState(true);

  try {
    let imageUrl = isEditMode && !existingMediaCleared ? existingPostData?.imageUrl || "" : "";
    let videoUrl = isEditMode && !existingMediaCleared ? existingPostData?.videoUrl || "" : "";
    let mediaType = isEditMode && !existingMediaCleared ? existingPostData?.mediaType || "" : "";

    if (selectedFile) {
      setStatus("Uploading media...");
      const uploaded = await uploadMediaToCloudinary(selectedFile);
      mediaType = uploaded.mediaType;
      if (uploaded.mediaType === "video") {
        videoUrl = uploaded.url;
        imageUrl = "";
      } else {
        imageUrl = uploaded.url;
        videoUrl = "";
      }
    }

    if (isEditMode) {
      setStatus("Updating post...");
      await updateDoc(doc(db, "prompts", editingPostId), {
        title,
        model,
        prompt,
        notes,
        imageUrl,
        videoUrl,
        mediaType,
        updatedAt: serverTimestamp()
      });

      studioCard?.classList.remove("publishing");
      studioCard?.classList.add("published");
      setStatus("Post updated!", "success");
      clearMedia(false);

      setTimeout(() => {
        window.location.href = `profile.html?uid=${encodeURIComponent(currentUser.uid)}`;
      }, 520);
      return;
    }

    const resolved = getResolvedUserInfo(currentUser, profileData);

    setStatus("Publishing post...");
    await addDoc(collection(db, "prompts"), {
      title,
      model,
      prompt,
      notes,
      imageUrl,
      videoUrl,
      mediaType,
      authorId: currentUser.uid,
      authorName: resolved.name,
      authorPhoto: resolved.photo,
      likes: [],
      savedBy: [],
      comments: [],
      createdAt: serverTimestamp()
    });

    studioCard?.classList.remove("publishing");
    studioCard?.classList.add("published");
    setStatus("Post published!", "success");
    clearMedia(false);

    setTimeout(() => {
      window.location.href = "index.html";
    }, 520);
  } catch (error) {
    setPublishingState(false);
    setStatus(error?.message || (isEditMode ? "Failed to update post." : "Failed to publish post."), "error");
  }
});

async function handleCreateLogout() {
  try {
    await logoutUser();
    window.location.href = "login.html";
  } catch (error) {
    console.error("Logout failed:", error);
  }
}

logoutBtn?.addEventListener("click", handleCreateLogout);
drawerLogoutBtn?.addEventListener("click", handleCreateLogout);

watchAuth(async (user) => {
  currentUser = user;
  profileData = null;

  if (!user) {
    headerProfileFallbackIcon?.classList.remove("hidden");
    window.location.href = "login.html";
    return;
  }

  guestActions?.classList.add("hidden");
  userActions?.classList.remove("hidden");

  const initialInfo = getResolvedUserInfo(user, null);
  renderAuthorIdentity(initialInfo.name, initialInfo.photo);

  if (isEditMode) {
    setPublishingState(false);
    await loadPostForEdit(user);
  }

  const docData = await loadUserProfileDoc(user);
  if (currentUser?.uid === user.uid && docData) {
    profileData = docData;
    const updatedInfo = getResolvedUserInfo(user, docData);
    renderAuthorIdentity(updatedInfo.name, updatedInfo.photo);
  }
});

import "./notif-badge.js";
import "./notif-alert.js";
