import { resetUserPassword } from "./auth.js";

const authCard = document.querySelector(".auth-card");
const forgotPasswordForm = document.getElementById("forgotPasswordForm");
const resetEmail = document.getElementById("resetEmail");
const resetSubmitBtn = document.getElementById("resetSubmitBtn");
const statusMsg = document.getElementById("statusMsg");

const successOverlay = document.createElement("div");
successOverlay.className = "success-overlay";
successOverlay.innerHTML = `
  <div class="success-badge">
    <i class="fa-solid fa-paper-plane"></i>
  </div>
  <h3>Reset Link Sent!</h3>
  <p id="resetSentDesc">The Prompt Ghor team has sent a password reset link to your email.</p>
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

function setButtonLoading(loading, defaultHTML) {
  resetSubmitBtn.disabled = loading;
  if (loading) {
    resetSubmitBtn.innerHTML = `<span class="btn-spinner"></span><span>Sending Link...</span>`;
  } else {
    resetSubmitBtn.innerHTML = defaultHTML;
  }
}

function getResetErrorMessage(error) {
  switch (error?.code) {
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/user-not-found":
      return "No account found with this email address.";
    case "auth/too-many-requests":
      return "Too many requests. Please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    default:
      return error?.message || "Could not send reset link. Please try again.";
  }
}

const submitDefaultHTML = resetSubmitBtn.innerHTML;

forgotPasswordForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatus("");

  const email = resetEmail.value.trim();

  if (!email) {
    setStatus("Email address is required.", "error");
    resetEmail.focus();
    return;
  }

  setButtonLoading(true, submitDefaultHTML);

  try {
    await resetUserPassword(email);
    const desc = document.getElementById("resetSentDesc");
    if (desc) {
      desc.textContent = `The Prompt Ghor team has sent a password reset link to ${email}. Check your inbox or spam folder.`;
    }
    successOverlay.classList.add("active");
    setStatus("The Prompt Ghor team sent a password reset link to your email.", "success");
  } catch (error) {
    setStatus(getResetErrorMessage(error), "error");
  } finally {
    setButtonLoading(false, submitDefaultHTML);
  }
});
