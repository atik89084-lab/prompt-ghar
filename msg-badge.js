import { watchAuth } from "./auth.js";
import { db } from "./firebase-config.js";
import {
  collection,
  onSnapshot,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

let unsubMsgChats = null;

function syncMsgHeaderBadge(senderCount) {
  const count = Math.max(0, Number(senderCount) || 0);
  const label = count > 99 ? "99+" : String(count);

  const msgBtn = document.getElementById("headerMsgBtn");
  if (!msgBtn) return;

  let badge = msgBtn.querySelector(".msg-nav-badge");
  if (!badge && count > 0) {
    badge = document.createElement("span");
    badge.className = "msg-nav-badge";
    msgBtn.appendChild(badge);
  }

  if (badge) {
    badge.textContent = label;
    badge.classList.toggle("hidden", count === 0);
  }
}

watchAuth((user) => {
  if (typeof unsubMsgChats === "function") {
    unsubMsgChats();
    unsubMsgChats = null;
  }

  if (!user) {
    syncMsgHeaderBadge(0);
    return;
  }

  const chatsQuery = query(
    collection(db, "chats"),
    where("participants", "array-contains", user.uid)
  );

  unsubMsgChats = onSnapshot(
    chatsQuery,
    (snap) => {
     
      let unreadSendersCount = 0;
      snap.forEach((d) => {
        const data = d.data() || {};
        const unreadForMe = Number(data?.unread?.[user.uid] || 0);
        if (unreadForMe > 0) {
          unreadSendersCount += 1;
        }
      });
      syncMsgHeaderBadge(unreadSendersCount);
    },
    (err) => {
      console.error("Message badge sync failed:", err);
      syncMsgHeaderBadge(0);
    }
  );
});
