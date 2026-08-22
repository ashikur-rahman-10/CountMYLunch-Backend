const admin = require("../config/firebaseAdmin");

/**
 * verifyFirebaseToken
 *
 * Requires a valid Firebase ID token in the Authorization header:
 *   Authorization: Bearer <idToken>
 *
 * On success, attaches the DECODED, SERVER-VERIFIED identity to the
 * request as req.decodedUser = { uid, email }.
 *
 * Nothing downstream should ever trust req.body.email, req.params.email,
 * or req.query.email as an identity claim -- those are client-supplied
 * and can be forged. req.decodedUser.email is the only trustworthy source
 * of "who is making this request."
 */
async function verifyFirebaseToken(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).send({
            success: false,
            message: "Unauthorized access. No token provided.",
        });
    }

    const idToken = authHeader.split(" ")[1];

    try {
        const decoded = await admin.auth().verifyIdToken(idToken);

        req.decodedUser = {
            uid: decoded.uid,
            email: decoded.email,
        };

        next();
    } catch (error) {
        console.error("Token verification failed:", error.message);

        return res.status(401).send({
            success: false,
            message: "Unauthorized access. Invalid or expired token.",
        });
    }
}

/**
 * verifySameUserOrAdmin(paramName)
 *
 * Use on routes shaped like /resource/:email or /resource/:id where a
 * regular user should only be able to act on their OWN data, but an
 * admin should be able to act on anyone's.
 *
 * Must run AFTER verifyFirebaseToken (needs req.decodedUser) and needs
 * access to the user collection to check role, so it's a factory that
 * takes the collection in.
 *
 * paramIsEmail: true if the route param IS the email directly
 * (e.g. /users/:email). If the identity check should instead be based
 * on a resource's owning email fetched separately, do that check in the
 * route handler itself using req.decodedUser.email.
 */
function verifySameUserOrAdmin(userCollection, paramName = "email") {
    return async function (req, res, next) {
        try {
            const requestedEmail = req.params[paramName];
            const requesterEmail = req.decodedUser?.email;

            if (!requesterEmail) {
                return res.status(401).send({
                    success: false,
                    message: "Unauthorized access.",
                });
            }

            if (requestedEmail === requesterEmail) {
                return next();
            }

            const requester = await userCollection.findOne({
                email: requesterEmail,
            });

            if (requester?.role === "admin") {
                return next();
            }

            return res.status(403).send({
                success: false,
                message: "Forbidden. You can only access your own data.",
            });
        } catch (error) {
            console.error("verifySameUserOrAdmin error:", error);

            return res.status(500).send({
                success: false,
                message: "Authorization check failed.",
            });
        }
    };
}

/**
 * verifyAdmin(userCollection)
 *
 * Use on admin-only routes. Must run AFTER verifyFirebaseToken.
 * Looks the requester up by their VERIFIED email (never a client-supplied
 * one) and checks role === "admin" in the database -- never trusts a
 * role claim from the request itself.
 */
function verifyAdmin(userCollection) {
    return async function (req, res, next) {
        try {
            const requesterEmail = req.decodedUser?.email;

            if (!requesterEmail) {
                return res.status(401).send({
                    success: false,
                    message: "Unauthorized access.",
                });
            }

            const requester = await userCollection.findOne({
                email: requesterEmail,
            });

            if (requester?.role !== "admin") {
                return res.status(403).send({
                    success: false,
                    message: "Forbidden. Admin access required.",
                });
            }

            req.dbUser = requester;
            next();
        } catch (error) {
            console.error("verifyAdmin error:", error);

            return res.status(500).send({
                success: false,
                message: "Authorization check failed.",
            });
        }
    };
}

module.exports = {
    verifyFirebaseToken,
    verifySameUserOrAdmin,
    verifyAdmin,
};
