const admin = require("firebase-admin");

/**
 * Firebase Admin is initialized from a base64-encoded service account JSON
 * stored in the FIREBASE_SERVICE_ACCOUNT_BASE64 env var.
 *
 * Why base64: service account JSON has multi-line private keys that are
 * painful/fragile to store directly in a .env file or in most host
 * dashboards (Render, Railway, Vercel, etc.). Base64-encoding it into a
 * single line avoids escaping issues.
 *
 * To generate the value locally:
 *   base64 -i serviceAccountKey.json | tr -d '\n'
 * (on Windows/PowerShell: [Convert]::ToBase64String([IO.File]::ReadAllBytes("serviceAccountKey.json")))
 *
 * NEVER commit the raw JSON or the base64 string to source control.
 */

if (!process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    throw new Error(
        "FIREBASE_SERVICE_ACCOUNT_BASE64 is not set. " +
            "Firebase Admin cannot verify ID tokens without it. " +
            "See .env.example."
    );
}

let serviceAccount;

try {
    const decoded = Buffer.from(
        process.env.FIREBASE_SERVICE_ACCOUNT_BASE64,
        "base64"
    ).toString("utf-8");

    serviceAccount = JSON.parse(decoded);
} catch (error) {
    throw new Error(
        "FIREBASE_SERVICE_ACCOUNT_BASE64 could not be decoded/parsed as JSON. " +
            "Double check the value was base64-encoded correctly. " +
            error.message
    );
}

if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
    });
}

module.exports = admin;
