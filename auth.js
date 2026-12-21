import { auth, provider, db } from "./firebase-config.js";
import {
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  onAuthStateChanged,
  getAdditionalUserInfo
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc,
  setDoc,
  collection,
  query,
  where,
  getDocs,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

async function syncUserProfile(user, extraName = "", isNewAccount = false, extraUsername = "") {
  const finalName = extraName.trim() || user.displayName || "Creator";
  const cleanUsername = String(extraUsername || "").trim().toLowerCase();

  if (!user.displayName && finalName) {
    await updateProfile(user, { displayName: finalName });
  }

  const userPayload = {
    uid: user.uid,
    name: finalName,
    email: user.email || "",
    photoURL: user.photoURL || "",
    lastActiveAt: serverTimestamp(),
    isOnline: true,
    updatedAt: serverTimestamp()
  };

  if (cleanUsername) {
    userPayload.username = cleanUsername;
  }

  if (isNewAccount) {
    userPayload.role = "user";
    userPayload.accountStatus = "active";
    userPayload.createdAt = serverTimestamp();
  }

  await setDoc(doc(db, "users", user.uid), userPayload, { merge: true });
}

export async function resolveEmailFromIdentifier(identifier) {
  const raw = String(identifier || "").trim();
  if (!raw) return "";

  if (raw.includes("@")) {
    return raw;
  }

  const cleanUsername = raw.replace(/^@+/, "").toLowerCase();
  const qRef = query(
    collection(db, "users"),
    where("username", "==", cleanUsername),
    limit(1)
  );
  const snap = await getDocs(qRef);
  if (snap.empty) {
    throw new Error("No account found with this User ID.");
  }

  const userData = snap.docs[0].data() || {};
  if (!userData.email) {
    throw new Error("This User ID does not have a linked email address.");
  }

  return String(userData.email).trim();
}

export async function loginWithGoogle() {
  const result = await signInWithPopup(auth, provider);
  const isNew = Boolean(getAdditionalUserInfo(result)?.isNewUser);
  await syncUserProfile(result.user, "", isNew, "");
  return result.user;
}

export async function loginWithEmail(identifierOrEmail, password) {
  const email = await resolveEmailFromIdentifier(identifierOrEmail);
  const result = await signInWithEmailAndPassword(auth, email, password);
  await syncUserProfile(result.user, "", false, "");
  return result.user;
}

export async function signupWithEmail(fullName, email, password, username = "") {
  const result = await createUserWithEmailAndPassword(auth, email, password);
  await syncUserProfile(result.user, fullName, true, username);
  return result.user;
}

export async function resetUserPassword(email) {
  await sendPasswordResetEmail(auth, email);
}

export async function logoutUser() {
  await signOut(auth);
}

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}
