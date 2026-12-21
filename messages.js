import { watchAuth, logoutUser } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const CLOUD_NAME = "dwxhgon31";
const UPLOAD_PRESET = "prompt";

const params = new URLSearchParams(window.location.search);
const initialTargetUid = params.get("uid") || "";

const guestActions = document.getElementById("guestActions");
const userActions = document.getElementById("userActions");
const headerAvatar = document.getElementById("headerAvatar");
const headerProfileFallbackIcon = document.getElementById("headerProfileFallbackIcon");
const headerUserName = document.getElementById("headerUserName");
const logoutBtn = document.getElementById("logoutBtn");
const drawerLogoutBtn = document.getElementById("drawerLogoutBtn");

const msgGrid = document.getElementById("msgGrid");
const totalUnreadLabel = document.getElementById("totalUnreadLabel");
const userSearchInput = document.getElementById("userSearchInput");
const userSearchDropdown = document.getElementById("userSearchDropdown");
const chatListBox = document.getElementById("chatListBox");

const threadEmptyState = document.getElementById("threadEmptyState");
const threadActiveBox = document.getElementById("threadActiveBox");
const backToInboxBtn = document.getElementById("backToInboxBtn");
const threadPeerLink = document.getElementById("threadPeerLink");
const threadPeerAvatar = document.getElementById("threadPeerAvatar");
const threadPeerName = document.getElementById("threadPeerName");
const threadPeerSub = document.getElementById("threadPeerSub");

const messagesScrollBox = document.getElementById("messagesScrollBox");
const messageForm = document.getElementById("messageForm");
const messageInput = document.getElementById("messageInput");
const sendMsgBtn = document.getElementById("sendMsgBtn");
const msgPhotoInput = document.getElementById("msgPhotoInput");
const msgPhotoPreviewBox = document.getElementById("msgPhotoPreviewBox");
const msgPhotoPreview = document.getElementById("msgPhotoPreview");
const removeMsgPhotoBtn = document.getElementById("removeMsgPhotoBtn");

const chatPhotoLightbox = document.getElementById("chatPhotoLightbox");
const chatPhotoLightboxImg = document.getElementById("chatPhotoLightboxImg");
const closeChatPhotoLightboxBtn = document.getElementById("closeChatPhotoLightboxBtn");

let currentUser = null;
let currentUserProfile = null;
let unsubCurrentUserDoc = null;
let unsubChatsList = null;
let unsubActiveMessages = null;
let presenceInterval = null;
let typingStopTimer = null;
let isCurrentlyTyping = false;
let hasInitializedMessages = false;
let knownMessageIds = new Set();
let soundCtx = null;

let userChats = [];
let activeChatId = "";
let activePeerUid = "";
let activeMessages = [];
let selectedPhotoFile = null;
let selectedPhotoPreviewUrl = "";
let cachedDirectoryUsers = null;

const peerProfilesMap = new Map();
const peerProfileUnsubs = new Map();
function buildChatId(uidA, uidB) {
  return [String(uidA).trim(), String(uidB).trim()].sort().join("_");
}

function escapeHTML(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function playMessageSound(kind = "send") {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!soundCtx) soundCtx = new AudioCtx();
    if (soundCtx.state === "suspended") {
      soundCtx.resume().catch(() => {});
    }

    const now = soundCtx.currentTime;
    const osc = soundCtx.createOscillator();
    const gain = soundCtx.createGain();

    if (kind === "receive") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(783.99, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.22);
      osc.connect(gain);
      gain.connect(soundCtx.destination);
      osc.start(now);
      osc.stop(now + 0.23);
    } else {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.09, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.11);
      osc.connect(gain);
      gain.connect(soundCtx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    }
  } catch (_) {}
}

function getTimeMs(val) {
  if (!val) return 0;
  if (typeof val?.toDate === "function") return val.toDate().getTime() || 0;
  const parsed = new Date(val).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatShortTime(val) {
  const ms = getTimeMs(val);
  if (!ms) return "";
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatMessageDateTime(val) {
  const ms = getTimeMs(val);
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  const timePart = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return timePart;

  const datePart = d.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${datePart}, ${timePart}`;
}

function getPresenceStatus(data = {}) {
  const lastSeenMs = Math.max(
    getTimeMs(data?.lastSeen),
    getTimeMs(data?.updatedAt)
  );
  const diffMs = Date.now() - lastSeenMs;
  const isOnline = Boolean(data?.isOnline) && lastSeenMs > 0 && diffMs < 90000;

  if (isOnline) {
    return {
      isOnline: true,
      label: "Active now",
      shortLabel: "Active now"
    };
  }

  if (!lastSeenMs) {
    return {
      isOnline: false,
      label: "Offline",
      shortLabel: "Offline"
    };
  }

  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) {
    return {
      isOnline: false,
      label: "Active just now",
      shortLabel: "Just now"
    };
  }
  if (mins < 60) {
    return {
      isOnline: false,
      label: `Active ${mins}m ago`,
      shortLabel: `${mins}m ago`
    };
  }

  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return {
      isOnline: false,
      label: `Active ${hours}h ago`,
      shortLabel: `${hours}h ago`
    };
  }

  const timeStr = new Date(lastSeenMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });
  return {
    isOnline: false,
    label: `Last seen ${timeStr}`,
    shortLabel: timeStr
  };
}

function isPeerTypingInChat(chat, peerUid) {
  if (!chat || !peerUid) return false;
  const typingFlag = Boolean(chat?.typing?.[peerUid]);
  if (!typingFlag) return false;
  const typingAtMs = getTimeMs(chat?.typingAt?.[peerUid]);
  if (!typingAtMs) return true;
  return Date.now() - typingAtMs < 6000;
}

async function setMyTypingState(typing) {
  if (!currentUser || !activeChatId) return;
  if (isCurrentlyTyping === typing && !typing) return;
  isCurrentlyTyping = typing;

  await setDoc(
    doc(db, "chats", activeChatId),
    {
      participants: activePeerUid ? [currentUser.uid, activePeerUid].sort() : [currentUser.uid],
      typing: { [currentUser.uid]: Boolean(typing) },
      typingAt: { [currentUser.uid]: serverTimestamp() }
    },
    { merge: true }
  ).catch(() => {});
}

async function pingUserPresence(uid, isOnline = true) {
  if (!uid) return;
  await setDoc(
    doc(db, "users", uid),
    {
      isOnline,
      lastSeen: serverTimestamp()
    },
    { merge: true }
  ).catch(() => {});
}

function startPresenceHeartbeat(uid) {
  stopPresenceHeartbeat();
  if (!uid) return;

  pingUserPresence(uid, true);
  presenceInterval = setInterval(() => {
    if (document.visibilityState === "visible") {
      pingUserPresence(uid, true);
    }
  }, 45000);
}

function stopPresenceHeartbeat() {
  if (presenceInterval) {
    clearInterval(presenceInterval);
    presenceInterval = null;
  }
}

document.addEventListener("visibilitychange", () => {
  if (!currentUser) return;
  if (document.visibilityState === "visible") {
    pingUserPresence(currentUser.uid, true);
  } else {
    setMyTypingState(false);
    pingUserPresence(currentUser.uid, false);
  }
});

window.addEventListener("beforeunload", () => {
  if (currentUser) {
    setMyTypingState(false);
    pingUserPresence(currentUser.uid, false);
  }
});

function syncPeerProfiles(uids) {
  const needed = new Set((uids || []).filter((u) => typeof u === "string" && u.trim()));

  for (const [uid, unsub] of peerProfileUnsubs.entries()) {
    if (!needed.has(uid)) {
      if (typeof unsub === "function") unsub();
      peerProfileUnsubs.delete(uid);
      peerProfilesMap.delete(uid);
    }
  }

  needed.forEach((uid) => {
    if (peerProfileUnsubs.has(uid)) return;
    const unsub = onSnapshot(
      doc(db, "users", uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() || {};
          const presence = getPresenceStatus(data);
          peerProfilesMap.set(uid, {
            name: data.name || data.displayName || "Member",
            photo: data.photo || data.photoURL || "",
            isOnline: presence.isOnline,
            presenceLabel: presence.label,
            presenceShort: presence.shortLabel
          });
        }
        renderChatsList();
        if (activePeerUid === uid) {
          updateActiveThreadHeader();
        }
      },
      (err) => {
        console.error("Peer profile listener error:", err);
      }
    );
    peerProfileUnsubs.set(uid, unsub);
  });
}

function getPeerInfo(uid, fallbackMeta = {}) {
  const live = uid ? peerProfilesMap.get(uid) : null;
  return {
    name: live?.name || fallbackMeta?.name || "Member",
    photo: live?.photo || fallbackMeta?.photo || "",
    isOnline: Boolean(live?.isOnline),
    presenceLabel: live?.presenceLabel || "Offline",
    presenceShort: live?.presenceShort || "Offline"
  };
}
function applyHeaderUser(user, data) {
  const name =
    data?.name ||
    data?.displayName ||
    user?.displayName ||
    user?.email?.split("@")[0] ||
    "Member";
  const photo = data?.photo || data?.photoURL || user?.photoURL || "";

  if (headerUserName) headerUserName.textContent = name;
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

function renderChatsList() {
  if (!chatListBox) return;

  if (!currentUser) {
    chatListBox.innerHTML = `
      <div class="empty-box" style="padding:24px 12px;">
        <p>Log in to view your messages.</p>
      </div>
    `;
    return;
  }

  const totalUnread = userChats.reduce((sum, c) => {
    const count = Number(c?.unread?.[currentUser.uid] || 0);
    return sum + (count > 0 ? count : 0);
  }, 0);

  if (totalUnreadLabel) {
    totalUnreadLabel.textContent = totalUnread > 0 ? `${totalUnread} new` : "";
  }

  if (userChats.length === 0) {
    chatListBox.innerHTML = `
      <div class="empty-box" style="padding:24px 12px;">
        <p>No conversations yet. Search a creator above to say hi.</p>
      </div>
    `;
    return;
  }

  chatListBox.innerHTML = userChats
    .map((chat) => {
      const peerUid = (chat.participants || []).find((p) => p !== currentUser.uid) || "";
      const storedMeta = chat.participantMeta?.[peerUid] || {};
      const peer = getPeerInfo(peerUid, storedMeta);
      const initial = peer.name.trim().charAt(0).toUpperCase() || "M";
      const avatarHTML = peer.photo
        ? `<img src="${escapeHTML(peer.photo)}" alt="${escapeHTML(peer.name)}" />`
        : escapeHTML(initial);

      const unreadCount = Number(chat?.unread?.[currentUser.uid] || 0);
      const isSelected = chat.id === activeChatId;
      const peerTyping = isPeerTypingInChat(chat, peerUid);
      const statusSuffix = peer.isOnline ? " • Active now" : ` • ${peer.presenceShort}`;
      const previewText = peerTyping
        ? "Typing..."
        : `${chat.lastMessage || "Start chatting..."}${statusSuffix}`;

      return `
        <button
          type="button"
          class="chat-row ${isSelected ? "active" : ""} ${unreadCount > 0 ? "unread" : ""}"
          data-open-chat="${escapeHTML(chat.id)}"
          data-peer-uid="${escapeHTML(peerUid)}"
        >
          <div class="chat-row-left">
            <div class="post-avatar avatar-presence-wrap">
              ${avatarHTML}
              <span class="presence-dot ${peer.isOnline ? "online" : "offline"}"></span>
            </div>
            <div class="chat-row-meta">
              <div class="chat-row-top">
                <span class="chat-row-name">${escapeHTML(peer.name)}</span>
                <span class="chat-row-time">${escapeHTML(formatShortTime(chat.lastMessageAt))}</span>
              </div>
              <div class="chat-row-preview ${peerTyping ? "typing-active" : ""}">${escapeHTML(previewText)}</div>
            </div>
          </div>
          ${unreadCount > 0 ? `<span class="chat-unread-pill">${unreadCount}</span>` : ""}
        </button>
      `;
    })
    .join("");
}

function updateActiveThreadHeader() {
  if (!activePeerUid) return;
  const chatObj = userChats.find((c) => c.id === activeChatId);
  const storedMeta = chatObj?.participantMeta?.[activePeerUid] || {};
  const peer = getPeerInfo(activePeerUid, storedMeta);
  const peerTyping = isPeerTypingInChat(chatObj, activePeerUid);

  if (threadPeerLink) {
    threadPeerLink.href = `profile.html?uid=${encodeURIComponent(activePeerUid)}`;
  }
  if (threadPeerName) {
    threadPeerName.textContent = peer.name;
  }
  if (threadPeerSub) {
    const subText = peerTyping ? "Typing..." : peer.presenceLabel;
    threadPeerSub.innerHTML = `
      <span class="thread-status-row ${peer.isOnline || peerTyping ? "online" : ""}">
        <span class="status-mini-dot ${peer.isOnline || peerTyping ? "online" : ""}"></span>
        <span>${escapeHTML(subText)}</span>
      </span>
    `;
  }
  if (threadPeerAvatar) {
    const initial = peer.name.trim().charAt(0).toUpperCase() || "M";
    threadPeerAvatar.innerHTML = `
      <span class="avatar-presence-wrap" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;">
        ${peer.photo ? `<img src="${escapeHTML(peer.photo)}" alt="${escapeHTML(peer.name)}" />` : escapeHTML(initial)}
        <span class="presence-dot ${peer.isOnline ? "online" : "offline"}"></span>
      </span>
    `;
  }
}

function renderActiveMessages() {
  if (!messagesScrollBox || !currentUser) return;

  const chatObj = userChats.find((c) => c.id === activeChatId);
  const storedMeta = chatObj?.participantMeta?.[activePeerUid] || {};
  const peer = getPeerInfo(activePeerUid, storedMeta);
  const peerTyping = isPeerTypingInChat(chatObj, activePeerUid);

  const typingBadgeHTML = peerTyping
    ? `
      <div class="typing-indicator-row">
        <span class="typing-dots"><span></span><span></span><span></span></span>
        <span>${escapeHTML(peer.name)} is typing...</span>
      </div>
    `
    : "";

  if (activeMessages.length === 0) {
    messagesScrollBox.innerHTML = `
      <div class="empty-box" style="margin:auto;padding:24px 12px;">
        <p>No messages yet. Send the first message below!</p>
      </div>
      ${typingBadgeHTML}
    `;
    messagesScrollBox.scrollTop = messagesScrollBox.scrollHeight;
    return;
  }

  const msgsHTML = activeMessages
    .map((m) => {
      const isMine = m.senderId === currentUser.uid;
      const imgHTML = m.imageUrl
        ? `<img src="${escapeHTML(m.imageUrl)}" alt="Attachment" class="msg-bubble-img" />`
        : "";
      const textHTML = m.text ? `<div class="msg-bubble-text">${escapeHTML(m.text)}</div>` : "";
      const delBtnHTML = isMine
        ? `<button type="button" class="msg-del-btn" data-del-msg="${escapeHTML(m.id)}" title="Delete"><i class="fa-regular fa-trash-can"></i></button>`
        : "";
      const timeLabel = formatMessageDateTime(m.createdAt) || "Sending...";

      return `
        <div class="bubble-row ${isMine ? "mine" : "theirs"}">
          <div class="msg-bubble">
            ${imgHTML}
            ${textHTML}
          </div>
          <div class="msg-time-meta">
            <span class="msg-time-text">${escapeHTML(timeLabel)}</span>
            ${delBtnHTML}
          </div>
        </div>
      `;
    })
    .join("");

  messagesScrollBox.innerHTML = `${msgsHTML}${typingBadgeHTML}`;
  messagesScrollBox.scrollTop = messagesScrollBox.scrollHeight;
}
async function openConversationWithPeer(peerUid) {
  if (!currentUser || !peerUid || peerUid === currentUser.uid) return;

  if (activeChatId && activeChatId !== buildChatId(currentUser.uid, peerUid)) {
    setMyTypingState(false);
  }

  const chatId = buildChatId(currentUser.uid, peerUid);
  activeChatId = chatId;
  activePeerUid = peerUid;
  hasInitializedMessages = false;
  knownMessageIds = new Set();

  syncPeerProfiles([...peerProfilesMap.keys(), peerUid]);
  msgGrid?.classList.add("thread-open");
  threadEmptyState?.classList.add("hidden");
  threadActiveBox?.classList.remove("hidden");
  updateActiveThreadHeader();
  renderChatsList();

  if (typeof unsubActiveMessages === "function") {
    unsubActiveMessages();
    unsubActiveMessages = null;
  }

  const chatRef = doc(db, "chats", chatId);
  await setDoc(
    chatRef,
    {
      participants: [currentUser.uid, peerUid].sort(),
      unread: { [currentUser.uid]: 0 }
    },
    { merge: true }
  ).catch((err) => {
    console.error("Ensure chat doc failed:", err);
  });

  const msgsQuery = query(
    collection(db, "chats", chatId, "messages"),
    orderBy("createdAt", "asc"),
    limit(150)
  );

  unsubActiveMessages = onSnapshot(
    msgsQuery,
    (snap) => {
      const nextList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

      if (!hasInitializedMessages) {
        hasInitializedMessages = true;
        knownMessageIds = new Set(nextList.map((m) => m.id));
      } else {
        let hasIncomingFromPeer = false;
        nextList.forEach((m) => {
          if (!knownMessageIds.has(m.id)) {
            knownMessageIds.add(m.id);
            if (m.senderId && m.senderId !== currentUser.uid) {
              hasIncomingFromPeer = true;
            }
          }
        });
        if (hasIncomingFromPeer) {
          playMessageSound("receive");
        }
      }

      activeMessages = nextList;
      renderActiveMessages();
      setDoc(chatRef, { unread: { [currentUser.uid]: 0 } }, { merge: true }).catch(() => {});
    },
    (err) => {
      console.error("Messages listener error:", err);
    }
  );
}

function clearMsgPhoto() {
  selectedPhotoFile = null;
  if (selectedPhotoPreviewUrl) {
    URL.revokeObjectURL(selectedPhotoPreviewUrl);
    selectedPhotoPreviewUrl = "";
  }
  if (msgPhotoInput) msgPhotoInput.value = "";
  if (msgPhotoPreview) msgPhotoPreview.src = "";
  msgPhotoPreviewBox?.classList.add("hidden");
}

async function uploadChatPhoto(file) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("upload_preset", UPLOAD_PRESET);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`, {
    method: "POST",
    body: formData
  });
  if (!res.ok) throw new Error("Image upload failed");
  const data = await res.json();
  return data.secure_url || "";
}

msgPhotoInput?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file || !file.type.startsWith("image/")) return;
  clearMsgPhoto();
  selectedPhotoFile = file;
  selectedPhotoPreviewUrl = URL.createObjectURL(file);
  if (msgPhotoPreview) msgPhotoPreview.src = selectedPhotoPreviewUrl;
  msgPhotoPreviewBox?.classList.remove("hidden");
});

removeMsgPhotoBtn?.addEventListener("click", clearMsgPhoto);

messageInput?.addEventListener("input", () => {
  if (!currentUser || !activeChatId) return;
  const hasText = Boolean(messageInput.value.trim());

  if (!hasText) {
    clearTimeout(typingStopTimer);
    setMyTypingState(false);
    return;
  }

  setMyTypingState(true);
  clearTimeout(typingStopTimer);
  typingStopTimer = setTimeout(() => {
    setMyTypingState(false);
  }, 2200);
});

messageInput?.addEventListener("blur", () => {
  clearTimeout(typingStopTimer);
  setMyTypingState(false);
});

messageForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser || !activeChatId || !activePeerUid) return;

  const text = messageInput?.value.trim() || "";
  if (!text && !selectedPhotoFile) return;

  clearTimeout(typingStopTimer);
  if (sendMsgBtn) sendMsgBtn.disabled = true;

  try {
    let imageUrl = "";
    if (selectedPhotoFile) {
      imageUrl = await uploadChatPhoto(selectedPhotoFile);
    }

    const meName =
      currentUserProfile?.name ||
      currentUser.displayName ||
      currentUser.email?.split("@")[0] ||
      "Member";
    const mePhoto = currentUserProfile?.photo || currentUser.photoURL || "";
    const peerInfo = getPeerInfo(activePeerUid);

    const chatRef = doc(db, "chats", activeChatId);
    const previewLabel = text || "Sent a photo";

    await setDoc(
      chatRef,
      {
        participants: [currentUser.uid, activePeerUid].sort(),
        participantMeta: {
          [currentUser.uid]: { name: meName, photo: mePhoto },
          [activePeerUid]: { name: peerInfo.name, photo: peerInfo.photo }
        },
        lastMessage: previewLabel,
        lastMessageAt: serverTimestamp(),
        typing: { [currentUser.uid]: false },
        unread: {
          [currentUser.uid]: 0,
          [activePeerUid]: increment(1)
        }
      },
      { merge: true }
    );

    isCurrentlyTyping = false;

    const addedDoc = await addDoc(collection(db, "chats", activeChatId, "messages"), {
      senderId: currentUser.uid,
      text,
      imageUrl,
      createdAt: serverTimestamp()
    });

    if (addedDoc?.id) {
      knownMessageIds.add(addedDoc.id);
    }

    playMessageSound("send");
    pingUserPresence(currentUser.uid, true);

    if (messageInput) messageInput.value = "";
    clearMsgPhoto();
  } catch (err) {
    console.error("Failed to send message:", err);
  } finally {
    if (sendMsgBtn) sendMsgBtn.disabled = false;
  }
});

messagesScrollBox?.addEventListener("click", async (e) => {
  const chatImg = e.target.closest(".msg-bubble-img");
  if (chatImg && chatImg.src && chatPhotoLightbox && chatPhotoLightboxImg) {
    chatPhotoLightboxImg.src = chatImg.src;
    chatPhotoLightbox.classList.remove("hidden");
    return;
  }

  const delBtn = e.target.closest("[data-del-msg]");
  if (!delBtn || !currentUser || !activeChatId) return;
  const msgId = delBtn.dataset.delMsg;
  if (!msgId) return;
  await deleteDoc(doc(db, "chats", activeChatId, "messages", msgId)).catch(() => {});
});

closeChatPhotoLightboxBtn?.addEventListener("click", () => {
  chatPhotoLightbox?.classList.add("hidden");
  if (chatPhotoLightboxImg) chatPhotoLightboxImg.src = "";
});

chatPhotoLightbox?.addEventListener("click", (e) => {
  if (e.target === chatPhotoLightbox) {
    chatPhotoLightbox.classList.add("hidden");
    if (chatPhotoLightboxImg) chatPhotoLightboxImg.src = "";
  }
});

chatListBox?.addEventListener("click", (e) => {
  const row = e.target.closest("[data-peer-uid]");
  if (!row) return;
  openConversationWithPeer(row.dataset.peerUid);
});

backToInboxBtn?.addEventListener("click", () => {
  setMyTypingState(false);
  msgGrid?.classList.remove("thread-open");
});

userSearchInput?.addEventListener("input", async (e) => {
  const q = e.target.value.trim().toLowerCase();
  if (!q || !currentUser) {
    userSearchDropdown?.classList.add("hidden");
    return;
  }

  if (!cachedDirectoryUsers) {
    const snap = await getDocs(query(collection(db, "users"), limit(100))).catch(() => null);
    cachedDirectoryUsers = snap
      ? snap.docs.map((d) => ({ uid: d.id, ...(d.data() || {}) }))
      : [];
  }

  const matches = cachedDirectoryUsers
    .filter((u) => u.uid !== currentUser.uid)
    .filter((u) => (u.name || u.displayName || "").toLowerCase().includes(q))
    .slice(0, 8);

  if (matches.length === 0) {
    userSearchDropdown.innerHTML = `<div style="padding:12px;color:#8e8e98;font-size:0.85rem;">No creators found</div>`;
  } else {
    userSearchDropdown.innerHTML = matches
      .map((u) => {
        const name = u.name || u.displayName || "Member";
        const photo = u.photo || u.photoURL || "";
        const initial = name.trim().charAt(0).toUpperCase() || "M";
        const avatarHTML = photo
          ? `<img src="${escapeHTML(photo)}" alt="${escapeHTML(name)}" />`
          : escapeHTML(initial);
        const presence = getPresenceStatus(u);
        return `
          <button type="button" class="chat-row" data-pick-user="${escapeHTML(u.uid)}">
            <div class="chat-row-left">
              <div class="post-avatar avatar-presence-wrap">
                ${avatarHTML}
                <span class="presence-dot ${presence.isOnline ? "online" : "offline"}"></span>
              </div>
              <div class="chat-row-meta">
                <span class="chat-row-name">${escapeHTML(name)}</span>
                <span class="chat-row-preview">${escapeHTML(presence.label)}</span>
              </div>
            </div>
          </button>
        `;
      })
      .join("");
  }
  userSearchDropdown?.classList.remove("hidden");
});

userSearchDropdown?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-pick-user]");
  if (!btn) return;
  const uid = btn.dataset.pickUser;
  userSearchDropdown?.classList.add("hidden");
  if (userSearchInput) userSearchInput.value = "";
  openConversationWithPeer(uid);
});

async function handleMessagesLogout() {
  if (currentUser) {
    await setMyTypingState(false);
    await pingUserPresence(currentUser.uid, false);
  }
  stopPresenceHeartbeat();
  await logoutUser();
  window.location.href = "login.html";
}

logoutBtn?.addEventListener("click", handleMessagesLogout);
drawerLogoutBtn?.addEventListener("click", handleMessagesLogout);

function bindUserChats(uid) {
  if (typeof unsubChatsList === "function") {
    unsubChatsList();
    unsubChatsList = null;
  }
  userChats = [];

  if (!uid) {
    renderChatsList();
    return;
  }

  const chatsQ = query(
    collection(db, "chats"),
    where("participants", "array-contains", uid)
  );

  unsubChatsList = onSnapshot(
    chatsQ,
    (snap) => {
      userChats = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => getTimeMs(b.lastMessageAt) - getTimeMs(a.lastMessageAt));

      const peerUids = userChats
        .map((c) => (c.participants || []).find((p) => p !== uid))
        .filter(Boolean);
      syncPeerProfiles(peerUids);
      renderChatsList();
      if (activePeerUid) {
        updateActiveThreadHeader();
        renderActiveMessages();
      }
    },
    (err) => {
      console.error("User chats listener error:", err);
    }
  );
}

watchAuth((user) => {
  currentUser = user;
  currentUserProfile = null;
  stopPresenceHeartbeat();

  if (typeof unsubCurrentUserDoc === "function") {
    unsubCurrentUserDoc();
    unsubCurrentUserDoc = null;
  }

  if (user) {
    guestActions?.classList.add("hidden");
    userActions?.classList.remove("hidden");
    applyHeaderUser(user, null);
    startPresenceHeartbeat(user.uid);

    unsubCurrentUserDoc = onSnapshot(
      doc(db, "users", user.uid),
      (snap) => {
        const data = snap.exists() ? snap.data() || {} : null;
        currentUserProfile = data
          ? {
              name: data.name || data.displayName || "",
              photo: data.photo || data.photoURL || ""
            }
          : null;
        applyHeaderUser(user, data);
      },
      (err) => {
        console.error("Current user doc listener error:", err);
      }
    );

    bindUserChats(user.uid);
    if (initialTargetUid && initialTargetUid !== user.uid) {
      openConversationWithPeer(initialTargetUid);
    }
  } else {
    guestActions?.classList.remove("hidden");
    userActions?.classList.add("hidden");
    if (headerAvatar) {
      headerAvatar.src = "";
      headerAvatar.classList.add("hidden");
    }
    headerProfileFallbackIcon?.classList.remove("hidden");
    bindUserChats(null);
  }
});

import "./notif-badge.js";
import "./notif-alert.js";
