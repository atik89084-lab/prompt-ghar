import { loginWithGoogle, signupWithEmail } from "./auth.js";

const authCard = document.querySelector(".auth-card");
const googleSignupBtn = document.getElementById("googleSignupBtn");
const signupForm = document.getElementById("signupForm");
const emailSignupBtn = document.getElementById("emailSignupBtn");
const signupName = document.getElementById("signupName");
const signupUsername = document.getElementById("signupUsername");
const signupEmail = document.getElementById("signupEmail");
const signupPassword = document.getElementById("signupPassword");
const confirmPassword = document.getElementById("confirmPassword");
const statusMsg = document.getElementById("statusMsg");

let isRedirecting = false;

// Create animated success overlay inside auth-card
const successOverlay = document.createElement("div");
successOverlay.className = "success-overlay";
successOverlay.innerHTML = `
  <div class="success-badge">
    <i class="fa-solid fa-check"></i>
  </div>
  <h3 id="welcomeTitle">Welcome to Prompt Ghor!</h3>
  <p>Your creator account is ready. Taking you to the feed...</p>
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
  statusMsg.textContent = message;
  statusMsg.className = "status-msg";
  if (type) {
    statusMsg.classList.add(type);
  }
  if (type === "error") {
    triggerErrorShake();
  }
}

function setButtonLoading(button, loading, defaultHTML, loadingText = "Creating account...") {
  googleSignupBtn.disabled = loading;
  emailSignupBtn.disabled = loading;
  if (!button) return;

  if (loading) {
    button.innerHTML = `<span class="btn-spinner"></span><span>${loadingText}</span>`;
  } else {
    button.innerHTML = defaultHTML;
  }
}

function getAuthErrorMessage(error) {
  switch (error?.code) {
    case "auth/email-already-in-use":
      return "An account with this email already exists. Please log in instead.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/weak-password":
      return "Password should be at least 6 characters long.";
    case "auth/popup-closed-by-user":
      return "Google sign-up popup was closed before completion.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    default:
      return error?.message || "Could not create account. Please try again.";
  }
}

function playSuccessAndRedirect(displayName = "") {
  if (isRedirecting) return;
  isRedirecting = true;

  const welcomeTitle = document.getElementById("welcomeTitle");
  if (welcomeTitle && displayName) {
    welcomeTitle.textContent = `Welcome, ${displayName}!`;
  }

  successOverlay.classList.add("active");

  setTimeout(() => {
    window.location.href = "index.html";
  }, 1500);
}

// Password show/hide toggle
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

// Google Sign-Up
const googleDefaultHTML = googleSignupBtn.innerHTML;
googleSignupBtn.addEventListener("click", async () => {
  setStatus("");
  setButtonLoading(googleSignupBtn, true, googleDefaultHTML, "Connecting Google...");

  try {
    const user = await loginWithGoogle();
    playSuccessAndRedirect(user?.displayName || "");
  } catch (error) {
    setStatus(getAuthErrorMessage(error), "error");
    setButtonLoading(googleSignupBtn, false, googleDefaultHTML);
  }
});

// Email / Password Sign-Up
const emailDefaultHTML = emailSignupBtn.innerHTML;
signupForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatus("");

  const fullName = signupName.value.trim();
  const username = (signupUsername?.value || "").trim().toLowerCase();
  const email = signupEmail.value.trim();
  const password = signupPassword.value;
  const confirm = confirmPassword.value;

  if (!fullName) {
    setStatus("Full name is required.", "error");
    signupName.focus();
    return;
  }

  if (!username || !/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    setStatus("User ID must be 3–24 characters (letters, numbers, or underscore only).", "error");
    signupUsername?.focus();
    return;
  }

  if (!email) {
    setStatus("Email address is required.", "error");
    signupEmail.focus();
    return;
  }

  if (!password || password.length < 6) {
    setStatus("Password must be at least 6 characters.", "error");
    signupPassword.focus();
    return;
  }

  if (password !== confirm) {
    setStatus("Passwords do not match.", "error");
    confirmPassword.focus();
    return;
  }

  setButtonLoading(emailSignupBtn, true, emailDefaultHTML, "Creating Account...");

  try {
    await signupWithEmail(fullName, email, password, username);
    playSuccessAndRedirect(fullName);
  } catch (error) {
    setStatus(getAuthErrorMessage(error), "error");
    setButtonLoading(emailSignupBtn, false, emailDefaultHTML);
  }
});
