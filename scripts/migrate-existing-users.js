/**
 * One-time migration: backfill accountStatus / approvalStatus / mealAccess
 * on users created before the approval workflow existed.
 *
 * Why this is needed: index.js now requires
 *   accountStatus === "approved" && approvalStatus === "approved" && mealAccess === true
 * before a user can turn a meal on/off. Users created before this change
 * don't have those fields at all, so without this migration they would be
 * silently locked out of meal controls the moment this deploys.
 *
 * This script marks any EXISTING user (one that already has
 * profileCompleted: true, i.e. was actually using the app) as approved,
 * since they were effectively already "trusted" under the old rules.
 * Brand-new users created AFTER this migration will correctly start out
 * as pending and go through the real admin approval flow.
 *
 * Run once:
 *   node scripts/migrate-existing-users.js
 */

require("dotenv").config();
const { MongoClient, ServerApiVersion } = require("mongodb");

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.a46jnic.mongodb.net/?retryWrites=true&w=majority`;

const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    },
});

async function migrate() {
    try {
        await client.connect();

        const db = client.db("CountMyLunch");
        const userCollection = db.collection("users");

        // Only touch documents that don't already have these fields, so
        // this script is safe to re-run.
        const result = await userCollection.updateMany(
            {
                accountStatus: { $exists: false },
                profileCompleted: true,
            },
            {
                $set: {
                    accountStatus: "approved",
                    approvalStatus: "approved",
                    mealAccess: true,
                    updatedAt: new Date(),
                },
            }
        );

        console.log(
            `Migrated ${result.modifiedCount} existing user(s) to approved status.`
        );

        // Users with an incomplete profile were never able to use meal
        // controls anyway (profileCompleted was already required), so
        // they start the new pending-approval flow like any new user.
        const pendingResult = await userCollection.updateMany(
            {
                accountStatus: { $exists: false },
                profileCompleted: { $ne: true },
            },
            {
                $set: {
                    accountStatus: "pending",
                    approvalStatus: "pending",
                    mealAccess: false,
                    updatedAt: new Date(),
                },
            }
        );

        console.log(
            `Left ${pendingResult.modifiedCount} incomplete-profile user(s) pending, as before.`
        );
    } catch (error) {
        console.error("Migration failed:", error);
    } finally {
        await client.close();
    }
}

migrate();
