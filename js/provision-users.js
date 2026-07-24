/* ==========================================================================
   PROVISION ADMIN + WIFE ACCOUNTS
   ==========================================================================
   Why this is a script, not an in-app button: creating another user's
   account requires the Firebase ADMIN SDK, which needs a service account
   key and must never run in a browser. The client SDK you use everywhere
   else in this app can only sign the *current* browser session in/out —
   it has no privilege to create arbitrary accounts.

   SETUP:
   1. npm install firebase-admin
   2. Firebase Console → Project Settings → Service Accounts →
      "Generate new private key" → save as serviceAccountKey.json
      next to this script (DO NOT commit this file — add it to .gitignore)
   3. Edit the two account blocks below with real passwords + names.
   4. Run:  node provision-users.js
   ========================================================================== */

const admin = require("firebase-admin");
const serviceAccount = require("./serviceAccountKey.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const auth = admin.auth();
const db = admin.firestore();

const ACCOUNTS = [
  {
    userId: "admin",                       // maps to admin@financeos.local — must match js/firebase/auth.js's userIdToEmail()
    password: "CHANGE_ME_STRONG_PASSWORD",
    role: "admin",
    name: "Arun"
  },
  {
    userId: "wife",                        // maps to wife@financeos.local
    password: "CHANGE_ME_STRONG_PASSWORD",
    role: "wife",
    name: "Change me"
  }
];

async function provision() {
  for (const acc of ACCOUNTS) {
    const email = `${acc.userId}@financeos.local`;
    let userRecord;
    try {
      userRecord = await auth.getUserByEmail(email);
      console.log(`Found existing account for ${email} (${userRecord.uid}), updating password + profile...`);
      await auth.updateUser(userRecord.uid, { password: acc.password });
    } catch (err) {
      if (err.code !== "auth/user-not-found") throw err;
      userRecord = await auth.createUser({ email, password: acc.password, displayName: acc.name });
      console.log(`Created account for ${email} (${userRecord.uid})`);
    }

    await db.collection("users").doc(userRecord.uid).set({
      role: acc.role,
      name: acc.name
    }, { merge: true });
    console.log(`  → users/${userRecord.uid} set to role="${acc.role}"`);
  }

  console.log("\nDone. Log in from the app with User ID: admin / wife and the passwords set above.");
  process.exit(0);
}

provision().catch((err) => {
  console.error("Provisioning failed:", err);
  process.exit(1);
});