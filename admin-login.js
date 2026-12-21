import { auth, db } from "./firebase-config.js";
import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc,
  getDoc
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const adminLoginForm = document.getElementById("adminLoginForm");
const adminEmailInput = document.getElementById("adminEmail");
const adminPasswordInput = document.getElementById("adminPassword");
const adminLoginBtn = document.getElementById("adminLoginBtn");
const adminAuthAlert = document.getElementById("adminAuthAlert");
const togglePassBtn = document.getElementById("togglePassBtn");

const MAX_FAILED_ATTEMPTS = 3;
const LOCK_STORAGE_KEY = "pg_admin_login_locked";
const FAIL_COUNT_KEY = "pg_admin_failed_attempts";

let isCheckingRole = false;

function getFailedAttempts() {
  return Number(sessionStorage.getItem(FAIL_COUNT_KEY) || "0");
}

function setFailedAttempts(count) {
  sessionStorage.setItem(FAIL_COUNT_KEY, String(count));
}

function isLockedOut() {
  return sessionStorage.getItem(LOCK_STORAGE_KEY) === "1";
}

function kickToIndex(message) {
  sessionStorage.setItem(LOCK_STORAGE_KEY, "1");
  alert(message);
  window.location.replace("index.html");
}

function showAlert(type, message, showPopup = false) {
  if (adminAuthAlert) {
    adminAuthAlert.className = `admin-alert ${type}`;
    adminAuthAlert.textContent = message;
    adminAuthAlert.style.display = "block";
  }
  if (showPopup) {
    alert(message);
  }
}

function clearAlert() {
  if (!adminAuthAlert) return;
  adminAuthAlert.className = "admin-alert";
  adminAuthAlert.textContent = "";
  adminAuthAlert.style.display = "none";
}

function setLoading(loading) {
  if (!adminLoginBtn) return;
  adminLoginBtn.disabled = loading;
  adminLoginBtn.innerHTML = loading
    ? `<i class="fa-solid fa-spinner fa-spin"></i> <span>Verifying...</span>`
    : `<i class="fa-solid fa-right-to-bracket"></i> <span>Sign In to Admin</span>`;
}

async function verifyAdminUser(user) {
  const userRef = doc(db, "users", user.uid);
  const snap = await getDoc(userRef);

  if (!snap.exists()) {
    return false;
  }

  const data = snap.data() || {};
  return data.role === "admin";
}

if (isLockedOut()) {
  kickToIndex("3 times wrong password! Redirecting to Feed.");
}

if (togglePassBtn && adminPasswordInput) {
  togglePassBtn.type = "button";
  togglePassBtn.style.pointerEvents = "auto";
  togglePassBtn.style.zIndex = "5";

  togglePassBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();

    const isPassword = adminPasswordInput.getAttribute("type") === "password";
    adminPasswordInput.setAttribute("type", isPassword ? "text" : "password");

    const icon = togglePassBtn.querySelector("i");
    if (icon) {
      icon.className = isPassword ? "fa-regular fa-eye-slash" : "fa-regular fa-eye";
    }
  });
}

if (adminLoginForm) {
  adminLoginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearAlert();

    if (isLockedOut()) {
      kickToIndex("3 times wrong password! Redirecting to Feed.");
      return;
    }

    const email = (adminEmailInput?.value || "").trim();
    const password = adminPasswordInput?.value || "";

    if (!email || !password) {
      showAlert("error", "Please enter both admin email and password.", true);
      return;
    }

    isCheckingRole = true;
    setLoading(true);

    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const isAdmin = await verifyAdminUser(cred.user);

      if (!isAdmin) {
        await signOut(auth);
        showAlert("error", "Access denied! Only accounts with role 'admin' can log in here.", true);
        isCheckingRole = false;
        setLoading(false);
        return;
      }

      sessionStorage.removeItem(FAIL_COUNT_KEY);
      sessionStorage.removeItem(LOCK_STORAGE_KEY);
      showAlert("info", "Admin verified. Redirecting to dashboard...");
      window.location.replace("admin.html");
    } catch (err) {
      const nextFails = getFailedAttempts() + 1;
      setFailedAttempts(nextFails);

      if (nextFails >= MAX_FAILED_ATTEMPTS) {
        try {
          await signOut(auth);
        } catch (_) {}
        kickToIndex("3 times wrong password! Kicked out to index page.");
        return;
      }

      const remaining = MAX_FAILED_ATTEMPTS - nextFails;
      let msg = `Incorrect email or password! (${remaining} attempt${remaining > 1 ? "s" : ""} left)`;
      if (err?.code === "auth/invalid-email") {
        msg = `Invalid email format! (${remaining} attempt${remaining > 1 ? "s" : ""} left)`;
      } else if (err?.code === "auth/too-many-requests") {
        msg = "Too many failed attempts. Try again later.";
      }

      showAlert("error", msg, false);
      isCheckingRole = false;
      setLoading(false);
    }
  });
}

onAuthStateChanged(auth, async (user) => {
  if (isLockedOut()) {
    if (user) {
      try {
        await signOut(auth);
      } catch (_) {}
    }
    kickToIndex("3 times wrong password! Kicked out to index page.");
    return;
  }

  if (!user || isCheckingRole) return;

  isCheckingRole = true;
  try {
    const isAdmin = await verifyAdminUser(user);
    if (isAdmin) {
      window.location.replace("admin.html");
    } else {
      await signOut(auth);
      showAlert("error", "Access denied! Only accounts with role 'admin' can log in here.", true);
    }
  } catch (err) {
    console.error("Admin session check failed:", err);
  } finally {
    isCheckingRole = false;
  }
});
