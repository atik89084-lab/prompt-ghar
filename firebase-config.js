import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDL1dm1gP4Y9UZcPyO5vrhO0qbZkuGYlbg",
  authDomain: "prompt-ghor-43dd7.firebaseapp.com",
  projectId: "prompt-ghor-43dd7",
  storageBucket: "prompt-ghor-43dd7.firebasestorage.app",
  messagingSenderId: "974158244277",
  appId: "1:974158244277:web:175119eab88e5c1481d1fc",
  measurementId: "G-P8KKGQ41TN"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const provider = new GoogleAuthProvider();

export const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager()
  })
});
