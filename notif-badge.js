import { watchAuth } from "./auth.js";
import { db } from "./firebase-config.js";
import { collection, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let unsubBadge = null;

function isNotificationUnread(data = {}) {
  if (!data || typeof data !== "object") return false;
  if (data.read === true) return false;
  if (Number(data.seenAt) > 0 && data.read !== false) return false;
  return true;
}

function updateAllAlertsBadges(unreadCount) {
  const count = Math.max(0, Number(unreadCount) || 0);
  const label = count > 99 ? "99+" : String(count);

  const byId = document.getElementById("notifBadgeCount");
  if (byId) {
    byId.textContent = count > 0 ? label : "";
    byId.classList.toggle("hidden", count === 0);
  }

  document.querySelectorAll('[href="notifications.html"]').forEach((link) => {
    let badge = link.querySelector(".notif-nav-badge");
    if (!badge && count > 0) {
      badge = document.createElement("span");
      badge.className = "notif-nav-badge";
      link.appendChild(badge);
    }
    if (badge) {
      badge.textContent = count > 0 ? label : "";
      badge.classList.toggle("hidden", count === 0);
    }
  });
}

window.__pgSyncNotifBadge = (unreadCount) => {
  updateAllAlertsBadges(unreadCount);
};

watchAuth((user) => {
  if (typeof unsubBadge === "function") {
    unsubBadge();
    unsubBadge = null;
  }

  if (!user) {
    updateAllAlertsBadges(0);
    return;
  }

  const notifCol = collection(db, "users", user.uid, "notifications");
  unsubBadge = onSnapshot(
    notifCol,
    (snap) => {
      let unread = 0;
      snap.forEach((d) => {
        if (isNotificationUnread(d.data() || {})) unread += 1;
      });
      updateAllAlertsBadges(unread);
    },
    () => {
      updateAllAlertsBadges(0);
    }
  );
});
