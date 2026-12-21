import { loginWithGoogle, loginWithEmail } from "./auth.js";

const authCard = document.querySelector(".auth-card");
const googleLoginBtn = document.getElementById("googleLoginBtn");
const loginForm = document.getElementById("loginForm");
const emailLoginBtn = document.getElementById("emailLoginBtn");
const loginIdentifier =
  document.getElementById("loginIdentifier") || document.getElementById("loginEmail");
const loginPassword = document.getElementById("loginPassword");
const statusMsg = document.getElementById("statusMsg");

let isRedirecting = false;

const successOverlay = document.createElement("div");
successOverlay.className = "success-overlay";
successOverlay.innerHTML = `
  <div class="success-badge">
    <i class="fa-solid fa-check"></i>
  </div>
  <h3 id="welcomeTitle">Welcome Back!</h3>
  <p>Signed in successfully. Taking you to the feed...</p>
`;
if (authCard) {
  authCard.appendChild(successOverlay);
}

function triggerErrorShake() {
  if (!authCard) return;
  authCard.classList.remove("shake-error");
  void authCard.offsetWidth;
  authCard.classList.add("shake-error");
}

function setStatus(message, type = "") {
  if (!statusMsg) return;
  statusMsg.textContent = message;
  statusMsg.className = "status-msg";
  if (type) {
    statusMsg.classList.add(type);
  }
  if (type === "error") {
    triggerErrorShake();
  }
}

function setButtonLoading(button, loading, defaultHTML, loadingText = "Signing in...") {
  if (googleLoginBtn) googleLoginBtn.disabled = loading;
  if (emailLoginBtn) emailLoginBtn.disabled = loading;
  if (!button) return;

  if (loading) {
    button.innerHTML = `<span class="btn-spinner"></span><span>${loadingText}</span>`;
  } else {
    button.innerHTML = defaultHTML;
  }
}

function getAuthErrorMessage(error) {
  if (error?.message === "No account found with this User ID.") {
    return "No account found with this User ID. Please check your User ID or email.";
  }
  if (error?.message === "This User ID does not have a linked email address.") {
    return error.message;
  }

  switch (error?.code) {
    case "auth/invalid-email":
      return "Please enter a valid email address or User ID.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Invalid email/User ID or password.";
    case "auth/too-many-requests":
      return "Too many failed attempts. Please try again later.";
    case "auth/popup-closed-by-user":
      return "Google sign-in popup was closed before completion.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    default:
      return error?.message || "Authentication failed. Please try again.";
  }
}

function playSuccessAndRedirect(displayName = "") {
  if (isRedirecting) return;
  isRedirecting = true;

  const welcomeTitle = document.getElementById("welcomeTitle");
  if (welcomeTitle && displayName) {
    welcomeTitle.textContent = `Welcome Back, ${displayName}!`;
  }

  if (successOverlay) {
    successOverlay.classList.add("active");
  }

  setTimeout(() => {
    window.location.href = "index.html";
  }, 1500);
}

document.querySelectorAll(".toggle-pass").forEach((btn) => {
  btn.addEventListener("click", () => {
    const targetId = btn.dataset.target;
    const input = document.getElementById(targetId);
    if (!input) return;

    const isHidden = input.type === "password";
    input.type = isHidden ? "text" : "password";

    const icon = btn.querySelector("i");
    if (icon) {
      icon.className = isHidden ? "fa-regular fa-eye-slash" : "fa-regular fa-eye";
    }
  });
});

const googleDefaultHTML = googleLoginBtn?.innerHTML || "";
googleLoginBtn?.addEventListener("click", async () => {
  setStatus("");
  setButtonLoading(googleLoginBtn, true, googleDefaultHTML, "Connecting Google...");

  try {
    const user = await loginWithGoogle();
    playSuccessAndRedirect(user?.displayName || "");
  } catch (error) {
    setStatus(getAuthErrorMessage(error), "error");
    setButtonLoading(googleLoginBtn, false, googleDefaultHTML);
  }
});

const emailDefaultHTML = emailLoginBtn?.innerHTML || "";
loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatus("");

  const identifier = (loginIdentifier?.value || "").trim();
  const password = loginPassword?.value || "";

  if (!identifier) {
    setStatus("Email address or User ID is required.", "error");
    loginIdentifier?.focus();
    return;
  }

  if (!password) {
    setStatus("Password is required.", "error");
    loginPassword?.focus();
    return;
  }

  setButtonLoading(emailLoginBtn, true, emailDefaultHTML, "Logging In...");

  try {
    const user = await loginWithEmail(identifier, password);
    playSuccessAndRedirect(user?.displayName || identifier);
  } catch (error) {
    setStatus(getAuthErrorMessage(error), "error");
    setButtonLoading(emailLoginBtn, false, emailDefaultHTML);
  }
});
