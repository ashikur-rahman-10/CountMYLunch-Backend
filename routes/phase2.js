const { ObjectId } = require("mongodb");
const {
    buildDailyLunchReportWorkbook,
    buildMonthlyLunchReportWorkbook,
    buildSimpleTableWorkbook,
    CURRENCY_FORMAT,
} = require("../services/excelService");

const DEPOSIT_STATUSES = [
    "pending",
    "partially_paid",
    "paid",
    "adjusted",
    "refund_pending",
    "refunded",
    "forfeited",
];

/**
 * mountPhase2Routes
 *
 * Adds every route from spec Phases 2-12 onto the existing Express app.
 * Kept in its own module (rather than growing index.js further) since
 * index.js is already large; this file is required and invoked from
 * inside index.js's run() once the MongoDB connection and collections
 * are ready.
 */
function mountPhase2Routes({
    app,
    collections,
    middleware,
    businessRules,
    auditService,
    reportService,
}) {
    const {
        userCollection,
        departmentCollection,
        designationCollection,
        mealCollection,
        paymentCollection,
        holidayCollection,
        securityDepositCollection,
        financialTransactionCollection,
        auditLogCollection,
        settingsCollection,
    } = collections;

    const { verifyFirebaseToken, verifyAdmin, verifySameUserOrAdmin } =
        middleware;

    const requireAdmin = verifyAdmin(userCollection);
    const requireSelfOrAdmin = (paramName) =>
        verifySameUserOrAdmin(userCollection, paramName);

    const { recordAudit } = auditService;

    // ============================================================
    // SETTINGS (spec Phase 12)
    // ============================================================

    const DEFAULT_SETTINGS = {
        companyName: "Labaid Kalabagan",
        reportTitle: "Labaid Kalabagan Employee List for Lunch",
        currency: "৳",
        mealDeadlineHour: 23,
        fridayIsWeeklyHoliday: true, // always true, not editable -- see PATCH guard below
        securityDepositPolicy: "required", // "required" | "optional"
        partialDepositPolicy: "block", // "block" | "allow"
        refundPolicy: "admin_controlled",
        accountApprovalRequired: true,
        mealAccessRequiresDeposit: true,
    };

    async function getSettings() {
        const settings = await settingsCollection.findOne({
            _id: "singleton",
        });

        if (!settings) {
            const seeded = { _id: "singleton", ...DEFAULT_SETTINGS };
            await settingsCollection.insertOne(seeded);
            return seeded;
        }

        // Merge in any new default keys added since the doc was first
        // created, without clobbering the admin's saved choices.
        return { ...DEFAULT_SETTINGS, ...settings };
    }

    app.get("/settings", verifyFirebaseToken, async (req, res) => {
        try {
            const settings = await getSettings();
            res.send({ success: true, settings });
        } catch (error) {
            console.error("GET /settings ERROR:", error);
            res.status(500).send({
                success: false,
                message: "Failed to load settings.",
            });
        }
    });

    app.patch(
        "/admin/settings",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const before = await getSettings();

                const updates = { ...req.body };

                // Friday is protected as the default weekly holiday per
                // spec section 39 -- never settable from the client.
                delete updates.fridayIsWeeklyHoliday;
                delete updates._id;

                await settingsCollection.updateOne(
                    { _id: "singleton" },
                    { $set: updates },
                    { upsert: true }
                );

                const after = await getSettings();

                await recordAudit({
                    action: "settings_updated",
                    entityType: "Settings",
                    entityId: "singleton",
                    oldData: before,
                    newData: after,
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.send({ success: true, settings: after });
            } catch (error) {
                console.error("PATCH /admin/settings ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to update settings.",
                });
            }
        }
    );

    // ============================================================
    // APPROVAL WORKFLOW (spec Phase 2 / sections 5, 6, 38)
    // ============================================================

    app.get(
        "/admin/approvals/pending",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const pendingUsers = await userCollection
                    .find({
                        $or: [
                            { approvalStatus: "pending" },
                            { approvalStatus: { $exists: false } },
                        ],
                    })
                    .sort({ createdAt: 1 })
                    .toArray();

                const designations = await designationCollection
                    .find({})
                    .toArray();
                const departments = await departmentCollection
                    .find({})
                    .toArray();

                const designationMap = new Map(
                    designations.map((designation) => [
                        String(designation._id),
                        designation,
                    ])
                );

                const departmentMap = new Map(
                    departments.map((department) => [
                        String(department._id),
                        department,
                    ])
                );

                const rows = await Promise.all(
                    pendingUsers.map(async (user) => {
                        const designation = designationMap.get(
                            String(user.designationId)
                        );

                        const deposit =
                            await businessRules.calculateSecurityDepositBalance(
                                user.email
                            );

                        return {
                            _id: user._id,
                            name: user.name,
                            email: user.email,
                            employeeId: user.employeeId,
                            phone: user.phone,
                            religion: user.religion,
                            floor: user.floor,
                            profileCompleted: user.profileCompleted,
                            createdAt: user.createdAt,
                            department:
                                departmentMap.get(String(user.departmentId))
                                    ?.name || "-",
                            designation: designation?.name || "-",
                            requiredDeposit:
                                designation?.securityDeposit ?? 0,
                            depositReceived: deposit.paidAmount,
                        };
                    })
                );

                res.send({ success: true, users: rows });
            } catch (error) {
                console.error(
                    "GET /admin/approvals/pending ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to load pending approvals.",
                });
            }
        }
    );

    app.post(
        "/admin/approvals/:userId/approve",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const { userId } = req.params;

                if (!ObjectId.isValid(userId)) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid user ID.",
                    });
                }

                const { receivedAmount, paymentMethod, reference } =
                    req.body;

                const numericReceived = Number(receivedAmount) || 0;

                if (numericReceived < 0) {
                    return res.status(400).send({
                        success: false,
                        message: "Received amount cannot be negative.",
                    });
                }

                const user = await userCollection.findOne({
                    _id: new ObjectId(userId),
                });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                if (!user.profileCompleted) {
                    return res.status(400).send({
                        success: false,
                        message:
                            "This user's profile is not complete yet.",
                    });
                }

                if (
                    !user.designationId ||
                    !ObjectId.isValid(user.designationId)
                ) {
                    return res.status(400).send({
                        success: false,
                        message:
                            "This user has no designation set -- cannot determine required deposit.",
                    });
                }

                const designation = await designationCollection.findOne({
                    _id: new ObjectId(user.designationId),
                });

                if (!designation) {
                    return res.status(400).send({
                        success: false,
                        message: "This user's designation was not found.",
                    });
                }

                const settings = await getSettings();
                const requiredDeposit = Number(
                    designation.securityDeposit || 0
                );

                if (
                    settings.securityDepositPolicy === "required" &&
                    settings.partialDepositPolicy === "block" &&
                    numericReceived < requiredDeposit
                ) {
                    return res.status(400).send({
                        success: false,
                        message: `Received deposit (${numericReceived}) is less than the required deposit (${requiredDeposit}). Partial deposits are not allowed by current settings.`,
                    });
                }

                const existingDeposit =
                    await securityDepositCollection.findOne({
                        email: user.email,
                    });

                const previousPaid = existingDeposit?.paidAmount || 0;
                const newPaidTotal = previousPaid + numericReceived;

                let depositStatus = "pending";
                if (newPaidTotal >= requiredDeposit && requiredDeposit > 0) {
                    depositStatus = "paid";
                } else if (newPaidTotal > 0) {
                    depositStatus = "partially_paid";
                } else if (requiredDeposit === 0) {
                    depositStatus = "paid";
                }

                const depositUpdate = {
                    email: user.email,
                    userId: user._id,
                    requiredAmount: requiredDeposit,
                    paidAmount: newPaidTotal,
                    adjustedAmount: existingDeposit?.adjustedAmount || 0,
                    refundedAmount: existingDeposit?.refundedAmount || 0,
                    status: depositStatus,
                    updatedAt: new Date(),
                };

                if (existingDeposit) {
                    await securityDepositCollection.updateOne(
                        { email: user.email },
                        { $set: depositUpdate }
                    );
                } else {
                    await securityDepositCollection.insertOne({
                        ...depositUpdate,
                        createdAt: new Date(),
                    });
                }

                if (numericReceived > 0) {
                    await financialTransactionCollection.insertOne({
                        email: user.email,
                        userId: user._id,
                        type: "security_deposit",
                        amount: numericReceived,
                        date: new Date(),
                        reference: reference || "",
                        description: `Security deposit received during approval (${
                            paymentMethod || "cash"
                        })`,
                        createdBy: req.decodedUser.email,
                        createdAt: new Date(),
                    });
                }

                const mealAccessEligible =
                    depositStatus === "paid" ||
                    settings.securityDepositPolicy !== "required";

                const userUpdate = {
                    accountStatus: "approved",
                    approvalStatus: "approved",
                    mealAccess: mealAccessEligible,
                    updatedAt: new Date(),
                };

                await userCollection.updateOne(
                    { _id: new ObjectId(userId) },
                    { $set: userUpdate }
                );

                await recordAudit({
                    action: "user_approved",
                    entityType: "User",
                    entityId: userId,
                    oldData: {
                        accountStatus: user.accountStatus,
                        approvalStatus: user.approvalStatus,
                        mealAccess: user.mealAccess,
                    },
                    newData: userUpdate,
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.send({
                    success: true,
                    message: mealAccessEligible
                        ? "User approved. Meal access enabled."
                        : "User approved, but meal access remains disabled until the required deposit is fully paid.",
                    depositStatus,
                });
            } catch (error) {
                console.error(
                    "POST /admin/approvals/:userId/approve ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to approve user.",
                    error: error.message,
                });
            }
        }
    );

    app.post(
        "/admin/approvals/:userId/reject",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const { userId } = req.params;
                const { reason } = req.body;

                if (!ObjectId.isValid(userId)) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid user ID.",
                    });
                }

                const user = await userCollection.findOne({
                    _id: new ObjectId(userId),
                });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                const userUpdate = {
                    accountStatus: "rejected",
                    approvalStatus: "rejected",
                    mealAccess: false,
                    rejectionReason: reason || "",
                    updatedAt: new Date(),
                };

                await userCollection.updateOne(
                    { _id: new ObjectId(userId) },
                    { $set: userUpdate }
                );

                await recordAudit({
                    action: "user_rejected",
                    entityType: "User",
                    entityId: userId,
                    oldData: {
                        accountStatus: user.accountStatus,
                        approvalStatus: user.approvalStatus,
                    },
                    newData: userUpdate,
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.send({
                    success: true,
                    message: "User rejected.",
                });
            } catch (error) {
                console.error(
                    "POST /admin/approvals/:userId/reject ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to reject user.",
                });
            }
        }
    );

    app.patch(
        "/admin/users/:userId/suspend",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const { userId } = req.params;

                if (!ObjectId.isValid(userId)) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid user ID.",
                    });
                }

                const user = await userCollection.findOne({
                    _id: new ObjectId(userId),
                });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                const userUpdate = {
                    accountStatus: "suspended",
                    mealAccess: false,
                    updatedAt: new Date(),
                };

                await userCollection.updateOne(
                    { _id: new ObjectId(userId) },
                    { $set: userUpdate }
                );

                await recordAudit({
                    action: "user_suspended",
                    entityType: "User",
                    entityId: userId,
                    oldData: { accountStatus: user.accountStatus },
                    newData: userUpdate,
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.send({ success: true, message: "User suspended." });
            } catch (error) {
                console.error("PATCH /admin/users/:userId/suspend ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to suspend user.",
                });
            }
        }
    );

    // ============================================================
    // SECURITY DEPOSITS (spec Phase 2 / section 7)
    // ============================================================

    app.get(
        "/admin/deposits",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const { status } = req.query;
                const query = {};

                if (status && DEPOSIT_STATUSES.includes(status)) {
                    query.status = status;
                }

                const deposits = await securityDepositCollection
                    .find(query)
                    .sort({ updatedAt: -1 })
                    .toArray();

                res.send({ success: true, deposits });
            } catch (error) {
                console.error("GET /admin/deposits ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to load deposits.",
                });
            }
        }
    );

    app.get(
        "/deposits/:email",
        verifyFirebaseToken,
        requireSelfOrAdmin("email"),
        async (req, res) => {
            try {
                const email = req.params.email;

                const balance =
                    await businessRules.calculateSecurityDepositBalance(
                        email
                    );

                res.send({ success: true, deposit: balance });
            } catch (error) {
                console.error("GET /deposits/:email ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to load deposit.",
                });
            }
        }
    );

    // Manual admin adjustment against a user's deposit (spec section 7:
    // admin must explicitly control adjustments -- never auto-assumed).
    app.post(
        "/admin/deposits/:email/adjust",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const email = req.params.email;
                const { amount, note } = req.body;

                const numericAmount = Number(amount);

                if (!numericAmount || numericAmount <= 0) {
                    return res.status(400).send({
                        success: false,
                        message: "A valid adjustment amount is required.",
                    });
                }

                const deposit = await securityDepositCollection.findOne({
                    email,
                });

                if (!deposit) {
                    return res.status(404).send({
                        success: false,
                        message: "No deposit record found for this user.",
                    });
                }

                const newAdjusted =
                    (deposit.adjustedAmount || 0) + numericAmount;

                await securityDepositCollection.updateOne(
                    { email },
                    {
                        $set: {
                            adjustedAmount: newAdjusted,
                            status: "adjusted",
                            updatedAt: new Date(),
                        },
                    }
                );

                await financialTransactionCollection.insertOne({
                    email,
                    userId: deposit.userId,
                    type: "deposit_adjustment",
                    amount: numericAmount,
                    date: new Date(),
                    reference: "",
                    description: note || "Manual deposit adjustment",
                    createdBy: req.decodedUser.email,
                    createdAt: new Date(),
                });

                await recordAudit({
                    action: "deposit_adjusted",
                    entityType: "SecurityDeposit",
                    entityId: email,
                    oldData: { adjustedAmount: deposit.adjustedAmount },
                    newData: { adjustedAmount: newAdjusted },
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.send({
                    success: true,
                    message: "Deposit adjustment recorded.",
                });
            } catch (error) {
                console.error(
                    "POST /admin/deposits/:email/adjust ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to adjust deposit.",
                });
            }
        }
    );

    app.post(
        "/admin/deposits/:email/refund",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const email = req.params.email;
                const { amount, note, paymentMethod, reference } = req.body;

                const numericAmount = Number(amount);

                if (!numericAmount || numericAmount <= 0) {
                    return res.status(400).send({
                        success: false,
                        message: "A valid refund amount is required.",
                    });
                }

                const deposit = await securityDepositCollection.findOne({
                    email,
                });

                if (!deposit) {
                    return res.status(404).send({
                        success: false,
                        message: "No deposit record found for this user.",
                    });
                }

                const remaining =
                    (deposit.paidAmount || 0) -
                    (deposit.adjustedAmount || 0) -
                    (deposit.refundedAmount || 0);

                if (numericAmount > remaining) {
                    return res.status(400).send({
                        success: false,
                        message: `Refund amount (${numericAmount}) exceeds the remaining deposit balance (${remaining}).`,
                    });
                }

                const newRefunded =
                    (deposit.refundedAmount || 0) + numericAmount;

                const newRemaining =
                    (deposit.paidAmount || 0) -
                    (deposit.adjustedAmount || 0) -
                    newRefunded;

                const newStatus = newRemaining <= 0 ? "refunded" : "adjusted";

                await securityDepositCollection.updateOne(
                    { email },
                    {
                        $set: {
                            refundedAmount: newRefunded,
                            status: newStatus,
                            updatedAt: new Date(),
                        },
                    }
                );

                await financialTransactionCollection.insertOne({
                    email,
                    userId: deposit.userId,
                    type: "deposit_refund",
                    amount: numericAmount,
                    date: new Date(),
                    reference: reference || "",
                    description:
                        note ||
                        `Deposit refund (${paymentMethod || "cash"})`,
                    createdBy: req.decodedUser.email,
                    createdAt: new Date(),
                });

                await recordAudit({
                    action: "deposit_refunded",
                    entityType: "SecurityDeposit",
                    entityId: email,
                    oldData: { refundedAmount: deposit.refundedAmount },
                    newData: { refundedAmount: newRefunded },
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.send({
                    success: true,
                    message: "Deposit refund recorded.",
                });
            } catch (error) {
                console.error(
                    "POST /admin/deposits/:email/refund ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to refund deposit.",
                });
            }
        }
    );

    // ============================================================
    // FINANCIAL LEDGER (spec Phase 3 / section 9)
    // ============================================================

    app.get(
        "/ledger/:email",
        verifyFirebaseToken,
        requireSelfOrAdmin("email"),
        async (req, res) => {
            try {
                const email = req.params.email;

                const transactions = await financialTransactionCollection
                    .find({ email })
                    .sort({ date: -1 })
                    .toArray();

                const balance =
                    await businessRules.calculateOutstandingBalance(email);

                res.send({
                    success: true,
                    transactions,
                    balance,
                });
            } catch (error) {
                console.error("GET /ledger/:email ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to load ledger.",
                });
            }
        }
    );

    // Manual opening-balance / adjustment entry (admin override, spec
    // section 59) -- every override creates an audit log.
    app.post(
        "/admin/ledger/:email/manual-entry",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const email = req.params.email;
                const { type, amount, description, reference } = req.body;

                const allowedTypes = [
                    "opening_balance",
                    "manual_adjustment",
                ];

                if (!allowedTypes.includes(type)) {
                    return res.status(400).send({
                        success: false,
                        message: `Type must be one of: ${allowedTypes.join(
                            ", "
                        )}.`,
                    });
                }

                const numericAmount = Number(amount);

                if (!Number.isFinite(numericAmount) || numericAmount === 0) {
                    return res.status(400).send({
                        success: false,
                        message: "A non-zero amount is required.",
                    });
                }

                const user = await userCollection.findOne({ email });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                const transaction = {
                    email,
                    userId: user._id,
                    type,
                    amount: numericAmount,
                    date: new Date(),
                    reference: reference || "",
                    description: description || "",
                    createdBy: req.decodedUser.email,
                    createdAt: new Date(),
                };

                const result = await financialTransactionCollection.insertOne(
                    transaction
                );

                await recordAudit({
                    action: "manual_ledger_entry",
                    entityType: "FinancialTransaction",
                    entityId: result.insertedId,
                    oldData: null,
                    newData: transaction,
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.status(201).send({
                    success: true,
                    message: "Ledger entry recorded.",
                    transaction: {
                        ...transaction,
                        _id: result.insertedId,
                    },
                });
            } catch (error) {
                console.error(
                    "POST /admin/ledger/:email/manual-entry ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to record ledger entry.",
                });
            }
        }
    );

    // ============================================================
    // FINAL SETTLEMENT (spec Phase 6 / sections 8, 49)
    // ============================================================

    app.get(
        "/admin/settlement/:email/preview",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const email = req.params.email;
                const closureDate = req.query.closureDate
                    ? new Date(req.query.closureDate)
                    : new Date();

                const user = await userCollection.findOne({ email });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                const settlement =
                    await businessRules.calculateFinalSettlement(
                        email,
                        closureDate
                    );

                res.send({ success: true, settlement });
            } catch (error) {
                console.error(
                    "GET /admin/settlement/:email/preview ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to calculate settlement preview.",
                });
            }
        }
    );

    app.post(
        "/admin/settlement/:email/confirm",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const email = req.params.email;
                const {
                    closureDate,
                    closureReason,
                    adjustmentAmount,
                    refundAmount,
                    paymentMethod,
                    reference,
                } = req.body;

                if (!closureDate) {
                    return res.status(400).send({
                        success: false,
                        message: "Closure date is required.",
                    });
                }

                const user = await userCollection.findOne({ email });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                const closure = new Date(closureDate);

                const numericAdjustment = Number(adjustmentAmount) || 0;
                const numericRefund = Number(refundAmount) || 0;

                if (numericAdjustment < 0 || numericRefund < 0) {
                    return res.status(400).send({
                        success: false,
                        message:
                            "Adjustment and refund amounts cannot be negative.",
                    });
                }

                const settlement =
                    await businessRules.calculateFinalSettlement(
                        email,
                        closure
                    );

                const deposit = await securityDepositCollection.findOne({
                    email,
                });

                const availableDeposit = deposit
                    ? (deposit.paidAmount || 0) -
                      (deposit.adjustedAmount || 0) -
                      (deposit.refundedAmount || 0)
                    : 0;

                if (numericAdjustment + numericRefund > availableDeposit) {
                    return res.status(400).send({
                        success: false,
                        message: `Adjustment + refund (${
                            numericAdjustment + numericRefund
                        }) exceeds the available deposit (${availableDeposit}).`,
                    });
                }

                // 1. Stop future meal access & record closure on the user.
                const userUpdate = {
                    mealAccess: false,
                    mealFacilityStatus: "inactive",
                    mealFacilityEndDate: closure,
                    closureReason: closureReason || "",
                    accountStatus: "inactive",
                    updatedAt: new Date(),
                };

                await userCollection.updateOne(
                    { email },
                    { $set: userUpdate }
                );

                // 2. Record the settlement's financial transactions.
                if (numericAdjustment > 0) {
                    await financialTransactionCollection.insertOne({
                        email,
                        userId: user._id,
                        type: "deposit_adjustment",
                        amount: numericAdjustment,
                        date: new Date(),
                        reference: reference || "",
                        description: `Final settlement: deposit applied against outstanding bill (closure ${closure
                            .toISOString()
                            .slice(0, 10)})`,
                        createdBy: req.decodedUser.email,
                        createdAt: new Date(),
                    });
                }

                if (numericRefund > 0) {
                    await financialTransactionCollection.insertOne({
                        email,
                        userId: user._id,
                        type: "deposit_refund",
                        amount: numericRefund,
                        date: new Date(),
                        reference: reference || "",
                        description: `Final settlement refund (${
                            paymentMethod || "cash"
                        })`,
                        createdBy: req.decodedUser.email,
                        createdAt: new Date(),
                    });
                }

                // 3. Update the deposit ledger doc to reflect the
                // adjustment/refund actually applied.
                if (deposit) {
                    const newAdjusted =
                        (deposit.adjustedAmount || 0) + numericAdjustment;
                    const newRefunded =
                        (deposit.refundedAmount || 0) + numericRefund;

                    const newRemaining =
                        (deposit.paidAmount || 0) -
                        newAdjusted -
                        newRefunded;

                    await securityDepositCollection.updateOne(
                        { email },
                        {
                            $set: {
                                adjustedAmount: newAdjusted,
                                refundedAmount: newRefunded,
                                status:
                                    newRemaining <= 0
                                        ? "refunded"
                                        : "adjusted",
                                updatedAt: new Date(),
                            },
                        }
                    );
                }

                // 4. Audit log.
                await recordAudit({
                    action: "final_settlement",
                    entityType: "User",
                    entityId: String(user._id),
                    oldData: {
                        mealAccess: user.mealAccess,
                        accountStatus: user.accountStatus,
                    },
                    newData: {
                        ...userUpdate,
                        settlementSummary: settlement,
                        adjustmentApplied: numericAdjustment,
                        refundApplied: numericRefund,
                    },
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.send({
                    success: true,
                    message: "Final settlement completed.",
                    settlement,
                    adjustmentApplied: numericAdjustment,
                    refundApplied: numericRefund,
                });
            } catch (error) {
                console.error(
                    "POST /admin/settlement/:email/confirm ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to complete final settlement.",
                    error: error.message,
                });
            }
        }
    );

    // ============================================================
    // REPORTS (spec Phases 7, 8, 9)
    // ============================================================

    function parseReportFilters(query) {
        return {
            department: query.department,
            designation: query.designation,
            officeStation: query.officeStation,
            religion: query.religion,
            search: query.search,
        };
    }

    app.get(
        "/admin/reports/daily",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const date = req.query.date
                    ? new Date(req.query.date)
                    : new Date();

                const report = await reportService.generateDailyLunchReport(
                    date,
                    parseReportFilters(req.query)
                );

                res.send({ success: true, report });
            } catch (error) {
                console.error("GET /admin/reports/daily ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to generate daily report.",
                });
            }
        }
    );

    app.get(
        "/admin/reports/daily/excel",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const date = req.query.date
                    ? new Date(req.query.date)
                    : new Date();

                const report = await reportService.generateDailyLunchReport(
                    date,
                    parseReportFilters(req.query)
                );

                const settings = await getSettings();

                const workbook = await buildDailyLunchReportWorkbook(
                    report,
                    settings.companyName
                );

                res.setHeader(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                );
                res.setHeader(
                    "Content-Disposition",
                    `attachment; filename="daily-lunch-report-${report.dateString}.xlsx"`
                );

                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error(
                    "GET /admin/reports/daily/excel ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to generate daily report Excel file.",
                });
            }
        }
    );

    app.get(
        "/admin/reports/monthly",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const year = Number(req.query.year) || new Date().getFullYear();
                const month =
                    Number(req.query.month) || new Date().getMonth() + 1;

                const report =
                    await reportService.generateMonthlyLunchReport(
                        year,
                        month,
                        parseReportFilters(req.query)
                    );

                res.send({ success: true, report });
            } catch (error) {
                console.error("GET /admin/reports/monthly ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to generate monthly report.",
                });
            }
        }
    );

    app.get(
        "/admin/reports/monthly/excel",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const year = Number(req.query.year) || new Date().getFullYear();
                const month =
                    Number(req.query.month) || new Date().getMonth() + 1;

                const report =
                    await reportService.generateMonthlyLunchReport(
                        year,
                        month,
                        parseReportFilters(req.query)
                    );

                const settings = await getSettings();

                const workbook = await buildMonthlyLunchReportWorkbook(
                    report,
                    settings.companyName
                );

                res.setHeader(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                );
                res.setHeader(
                    "Content-Disposition",
                    `attachment; filename="monthly-lunch-report-${year}-${String(
                        month
                    ).padStart(2, "0")}.xlsx"`
                );

                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error(
                    "GET /admin/reports/monthly/excel ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message:
                        "Failed to generate monthly report Excel file.",
                });
            }
        }
    );

    app.get(
        "/admin/reports/employees/excel",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const employees = await reportService.getFilteredEmployees(
                    parseReportFilters(req.query)
                );

                const rows = await Promise.all(
                    employees.map(async (employee, index) => {
                        const deposit =
                            await businessRules.calculateSecurityDepositBalance(
                                employee.email
                            );

                        return {
                            sl: index + 1,
                            name: employee.name,
                            employeeId: employee.employeeId,
                            email: employee.email,
                            phone: employee.phone,
                            religion: employee.religion,
                            department: employee.departmentName,
                            designation: employee.designationName,
                            officeStation: employee.floor,
                            accountStatus: employee.accountStatus,
                            mealAccess: employee.mealAccess ? "Yes" : "No",
                            requiredDeposit: deposit.requiredAmount,
                            paidDeposit: deposit.paidAmount,
                        };
                    })
                );

                const settings = await getSettings();

                const workbook = await buildSimpleTableWorkbook(
                    "Employee Report",
                    [
                        { header: "SL", key: "sl", width: 6 },
                        { header: "Name", key: "name", width: 22 },
                        {
                            header: "Employee ID",
                            key: "employeeId",
                            width: 14,
                        },
                        { header: "Email", key: "email", width: 26 },
                        { header: "Phone", key: "phone", width: 14 },
                        { header: "Religion", key: "religion", width: 12 },
                        {
                            header: "Department",
                            key: "department",
                            width: 18,
                        },
                        {
                            header: "Designation",
                            key: "designation",
                            width: 18,
                        },
                        {
                            header: "Office Station",
                            key: "officeStation",
                            width: 16,
                        },
                        {
                            header: "Account Status",
                            key: "accountStatus",
                            width: 14,
                        },
                        {
                            header: "Meal Access",
                            key: "mealAccess",
                            width: 12,
                        },
                        {
                            header: "Required Deposit",
                            key: "requiredDeposit",
                            width: 16,
                            numFmt: CURRENCY_FORMAT,
                        },
                        {
                            header: "Paid Deposit",
                            key: "paidDeposit",
                            width: 16,
                            numFmt: CURRENCY_FORMAT,
                        },
                    ],
                    rows,
                    settings.companyName
                );

                res.setHeader(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                );
                res.setHeader(
                    "Content-Disposition",
                    `attachment; filename="employee-report.xlsx"`
                );

                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error(
                    "GET /admin/reports/employees/excel ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to generate employee report.",
                });
            }
        }
    );

    app.get(
        "/admin/reports/payments/excel",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const payments = await paymentCollection
                    .find({})
                    .sort({ paymentDate: -1 })
                    .toArray();

                const rows = payments.map((payment, index) => ({
                    sl: index + 1,
                    userEmail: payment.userEmail,
                    amount: payment.amount,
                    paymentDate: payment.paymentDate
                        ? new Date(payment.paymentDate).toLocaleDateString(
                              "en-GB"
                          )
                        : "",
                    paymentMethod: payment.paymentMethod || "cash",
                    status: payment.status,
                    addedBy: payment.addedBy,
                }));

                const settings = await getSettings();

                const workbook = await buildSimpleTableWorkbook(
                    "Payment Report",
                    [
                        { header: "SL", key: "sl", width: 6 },
                        { header: "Employee", key: "userEmail", width: 26 },
                        {
                            header: "Amount",
                            key: "amount",
                            width: 14,
                            numFmt: CURRENCY_FORMAT,
                        },
                        {
                            header: "Payment Date",
                            key: "paymentDate",
                            width: 16,
                        },
                        { header: "Method", key: "paymentMethod", width: 14 },
                        { header: "Status", key: "status", width: 12 },
                        { header: "Added By", key: "addedBy", width: 22 },
                    ],
                    rows,
                    settings.companyName
                );

                res.setHeader(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                );
                res.setHeader(
                    "Content-Disposition",
                    `attachment; filename="payment-report.xlsx"`
                );

                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error(
                    "GET /admin/reports/payments/excel ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to generate payment report.",
                });
            }
        }
    );

    app.get(
        "/admin/reports/deposits/excel",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const deposits = await securityDepositCollection
                    .find({})
                    .sort({ updatedAt: -1 })
                    .toArray();

                const rows = deposits.map((deposit, index) => ({
                    sl: index + 1,
                    email: deposit.email,
                    required: deposit.requiredAmount,
                    paid: deposit.paidAmount,
                    adjusted: deposit.adjustedAmount,
                    refunded: deposit.refundedAmount,
                    remaining:
                        (deposit.paidAmount || 0) -
                        (deposit.adjustedAmount || 0) -
                        (deposit.refundedAmount || 0),
                    status: deposit.status,
                }));

                const settings = await getSettings();

                const workbook = await buildSimpleTableWorkbook(
                    "Security Deposit Report",
                    [
                        { header: "SL", key: "sl", width: 6 },
                        { header: "Employee", key: "email", width: 26 },
                        {
                            header: "Required",
                            key: "required",
                            width: 14,
                            numFmt: CURRENCY_FORMAT,
                        },
                        {
                            header: "Paid",
                            key: "paid",
                            width: 14,
                            numFmt: CURRENCY_FORMAT,
                        },
                        {
                            header: "Adjusted",
                            key: "adjusted",
                            width: 14,
                            numFmt: CURRENCY_FORMAT,
                        },
                        {
                            header: "Refunded",
                            key: "refunded",
                            width: 14,
                            numFmt: CURRENCY_FORMAT,
                        },
                        {
                            header: "Remaining",
                            key: "remaining",
                            width: 14,
                            numFmt: CURRENCY_FORMAT,
                        },
                        { header: "Status", key: "status", width: 16 },
                    ],
                    rows,
                    settings.companyName
                );

                res.setHeader(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                );
                res.setHeader(
                    "Content-Disposition",
                    `attachment; filename="security-deposit-report.xlsx"`
                );

                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error(
                    "GET /admin/reports/deposits/excel ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to generate deposit report.",
                });
            }
        }
    );

    app.get(
        "/reports/meal-history/:email/excel",
        verifyFirebaseToken,
        requireSelfOrAdmin("email"),
        async (req, res) => {
            try {
                const email = req.params.email;

                const meals = await mealCollection
                    .find({ email, status: "on" })
                    .sort({ date: 1 })
                    .toArray();

                const validMeals = await businessRules.getCountableMeals(
                    email
                );
                const validDateStrings = new Set(
                    validMeals.map((meal) =>
                        businessRules.getDateString(new Date(meal.date))
                    )
                );

                const rows = meals.map((meal, index) => {
                    const dateString = businessRules.getDateString(
                        new Date(meal.date)
                    );

                    return {
                        sl: index + 1,
                        date: new Date(meal.date).toLocaleDateString(
                            "en-GB"
                        ),
                        mealRate: meal.mealRate,
                        countable: validDateStrings.has(dateString)
                            ? "Yes"
                            : "No",
                    };
                });

                const settings = await getSettings();

                const workbook = await buildSimpleTableWorkbook(
                    "Meal History",
                    [
                        { header: "SL", key: "sl", width: 6 },
                        { header: "Date", key: "date", width: 16 },
                        {
                            header: "Meal Rate",
                            key: "mealRate",
                            width: 14,
                            numFmt: CURRENCY_FORMAT,
                        },
                        { header: "Countable", key: "countable", width: 12 },
                    ],
                    rows,
                    settings.companyName
                );

                res.setHeader(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                );
                res.setHeader(
                    "Content-Disposition",
                    `attachment; filename="meal-history-${email}.xlsx"`
                );

                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error(
                    "GET /reports/meal-history/:email/excel ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to generate meal history export.",
                });
            }
        }
    );

    app.get(
        "/reports/ledger/:email/excel",
        verifyFirebaseToken,
        requireSelfOrAdmin("email"),
        async (req, res) => {
            try {
                const email = req.params.email;

                const transactions = await financialTransactionCollection
                    .find({ email })
                    .sort({ date: 1 })
                    .toArray();

                const rows = transactions.map((transaction, index) => ({
                    sl: index + 1,
                    date: new Date(transaction.date).toLocaleDateString(
                        "en-GB"
                    ),
                    type: transaction.type,
                    amount: transaction.amount,
                    description: transaction.description || "",
                    createdBy: transaction.createdBy || "",
                }));

                const settings = await getSettings();

                const workbook = await buildSimpleTableWorkbook(
                    "Financial Ledger",
                    [
                        { header: "SL", key: "sl", width: 6 },
                        { header: "Date", key: "date", width: 16 },
                        { header: "Type", key: "type", width: 18 },
                        {
                            header: "Amount",
                            key: "amount",
                            width: 14,
                            numFmt: CURRENCY_FORMAT,
                        },
                        {
                            header: "Description",
                            key: "description",
                            width: 32,
                        },
                        { header: "Created By", key: "createdBy", width: 22 },
                    ],
                    rows,
                    settings.companyName
                );

                res.setHeader(
                    "Content-Type",
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                );
                res.setHeader(
                    "Content-Disposition",
                    `attachment; filename="financial-ledger-${email}.xlsx"`
                );

                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error(
                    "GET /reports/ledger/:email/excel ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to generate ledger export.",
                });
            }
        }
    );

    // ============================================================
    // ADMIN MEAL OVERRIDE (spec section 59: admin can correct meal
    // records for exceptional cases. Every override is audit-logged.
    // Unlike the user-facing meals/on and meals/off routes, this is
    // NOT restricted to "tomorrow only" or the 11 PM deadline -- an
    // admin can set any user's meal for any date, at any time,
    // including today. Normal users can never reach these routes.
    // ============================================================

    // GET the raw meal record (if any) for a user on a specific date,
    // plus Friday/holiday context so the admin UI can warn (not
    // block) when the chosen date would never be countable in
    // billing/reports.
    app.get(
        "/admin/meals/:email",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const email = req.params.email;
                const dateParam = req.query.date;

                if (!dateParam) {
                    return res.status(400).send({
                        success: false,
                        message:
                            "A date query parameter (YYYY-MM-DD) is required.",
                    });
                }

                const targetDate = new Date(`${dateParam}T00:00:00`);

                if (isNaN(targetDate.getTime())) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid date.",
                    });
                }

                const startOfDay =
                    businessRules.getStartOfDay(targetDate);
                const startOfNextDay =
                    businessRules.getStartOfNextDay(targetDate);

                const meal = await mealCollection.findOne({
                    email,
                    date: { $gte: startOfDay, $lt: startOfNextDay },
                });

                const holidayCheck = await businessRules.isHoliday(
                    startOfDay
                );

                res.send({
                    success: true,
                    meal: meal || null,
                    isFriday: holidayCheck.isFriday,
                    isHoliday: holidayCheck.isHoliday,
                    holidayName: holidayCheck.holidayName,
                    date: startOfDay,
                });
            } catch (error) {
                console.error("GET /admin/meals/:email ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to load meal.",
                });
            }
        }
    );

    // Set (create or overwrite) a user's meal status for any date --
    // no deadline, no "tomorrow only" restriction. Friday/holiday
    // dates are still allowed (an admin correction may legitimately
    // need to touch one), but the response includes isFriday/
    // isHoliday flags so the UI can warn that the date will still
    // never be counted by getCountableMeals() in billing or reports --
    // that exclusion rule is structural and applies regardless of who
    // created the record.
    app.post(
        "/admin/meals/:email/set",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const email = req.params.email;
                const { date: dateParam, status } = req.body;

                if (!["on", "off"].includes(status)) {
                    return res.status(400).send({
                        success: false,
                        message: "Status must be 'on' or 'off'.",
                    });
                }

                if (!dateParam) {
                    return res.status(400).send({
                        success: false,
                        message: "A date is required.",
                    });
                }

                const targetDate = new Date(`${dateParam}T00:00:00`);

                if (isNaN(targetDate.getTime())) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid date.",
                    });
                }

                const user = await userCollection.findOne({ email });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                const startOfDay =
                    businessRules.getStartOfDay(targetDate);
                const startOfNextDay =
                    businessRules.getStartOfNextDay(targetDate);

                const holidayCheck = await businessRules.isHoliday(
                    startOfDay
                );

                const existingMeal = await mealCollection.findOne({
                    email,
                    date: { $gte: startOfDay, $lt: startOfNextDay },
                });

                let savedMeal;

                if (existingMeal) {
                    // Only the status changes -- the meal rate snapshot
                    // taken when the record was first created is never
                    // recalculated (spec section 13).
                    await mealCollection.updateOne(
                        { _id: existingMeal._id },
                        {
                            $set: {
                                status,
                                updatedAt: new Date(),
                            },
                        }
                    );

                    savedMeal = await mealCollection.findOne({
                        _id: existingMeal._id,
                    });
                } else {
                    let mealRate = 0;

                    if (
                        user.designationId &&
                        ObjectId.isValid(user.designationId)
                    ) {
                        const designation =
                            await designationCollection.findOne({
                                _id: new ObjectId(user.designationId),
                            });

                        mealRate = Number(designation?.mealRate) || 0;
                    }

                    const newMeal = {
                        email,
                        userId: user._id,
                        date: startOfDay,
                        mealType: "Lunch",
                        mealRate,
                        designationId: user.designationId || null,
                        status,
                        setByAdmin: true,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    };

                    try {
                        const result = await mealCollection.insertOne(
                            newMeal
                        );
                        savedMeal = {
                            ...newMeal,
                            _id: result.insertedId,
                        };
                    } catch (insertError) {
                        if (insertError.code === 11000) {
                            // Race: someone else created this exact
                            // record between our check and insert.
                            // Fall back to updating it instead.
                            const raceMeal = await mealCollection.findOne(
                                {
                                    email,
                                    date: {
                                        $gte: startOfDay,
                                        $lt: startOfNextDay,
                                    },
                                }
                            );

                            await mealCollection.updateOne(
                                { _id: raceMeal._id },
                                {
                                    $set: {
                                        status,
                                        updatedAt: new Date(),
                                    },
                                }
                            );

                            savedMeal = await mealCollection.findOne({
                                _id: raceMeal._id,
                            });
                        } else {
                            throw insertError;
                        }
                    }
                }

                await recordAudit({
                    action: "admin_meal_override",
                    entityType: "Meal",
                    entityId: savedMeal._id,
                    oldData: existingMeal
                        ? { status: existingMeal.status }
                        : null,
                    newData: { email, date: dateParam, status },
                    performedBy: req.decodedUser.email,
                    req,
                });

                res.send({
                    success: true,
                    message: `Meal for ${email} on ${dateParam} set to ${status.toUpperCase()}.`,
                    meal: savedMeal,
                    isFriday: holidayCheck.isFriday,
                    isHoliday: holidayCheck.isHoliday,
                    holidayName: holidayCheck.holidayName,
                });
            } catch (error) {
                console.error(
                    "POST /admin/meals/:email/set ERROR:",
                    error
                );
                res.status(500).send({
                    success: false,
                    message: "Failed to update meal.",
                    error: error.message,
                });
            }
        }
    );

    // ============================================================
    // ADMIN DASHBOARD (spec Phase 10)
    // ============================================================

    app.get(
        "/admin/dashboard",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const now = new Date();
                const startOfDay = businessRules.getStartOfDay(now);
                const startOfNextDay =
                    businessRules.getStartOfNextDay(now);
                const startOfMonth = new Date(
                    now.getFullYear(),
                    now.getMonth(),
                    1
                );
                const startOfNextMonth = new Date(
                    now.getFullYear(),
                    now.getMonth() + 1,
                    1
                );

                const totalEmployees = await userCollection.countDocuments(
                    {}
                );

                const pendingApprovals = await userCollection.countDocuments(
                    {
                        $or: [
                            { approvalStatus: "pending" },
                            { approvalStatus: { $exists: false } },
                        ],
                    }
                );

                const activeMealUsers = await userCollection.countDocuments(
                    { mealAccess: true }
                );

                const holidayCheck = await businessRules.isHoliday(now);

                let todaysLunchCount = 0;
                let todaysLunchExpense = 0;

                if (!holidayCheck.isHoliday) {
                    const todayMeals = await mealCollection
                        .find({
                            status: "on",
                            date: { $gte: startOfDay, $lt: startOfNextDay },
                        })
                        .toArray();

                    todaysLunchCount = todayMeals.length;
                    todaysLunchExpense = todayMeals.reduce(
                        (sum, meal) => sum + Number(meal.mealRate || 0),
                        0
                    );
                }

                const monthMeals = await mealCollection
                    .find({
                        status: "on",
                        date: { $gte: startOfMonth, $lt: startOfNextMonth },
                    })
                    .toArray();

                const holidayDates = await businessRules.getHolidayDateSet(
                    startOfMonth,
                    startOfNextMonth
                );

                const validMonthMeals = monthMeals.filter((meal) => {
                    const mealDate = new Date(meal.date);
                    if (businessRules.isFriday(mealDate)) return false;
                    if (
                        holidayDates.has(
                            businessRules.getDateString(mealDate)
                        )
                    )
                        return false;
                    return true;
                });

                const currentMonthMeals = validMonthMeals.length;
                const currentMonthExpense = validMonthMeals.reduce(
                    (sum, meal) => sum + Number(meal.mealRate || 0),
                    0
                );

                const totalPaymentsAgg = await paymentCollection
                    .aggregate([
                        { $match: { status: "paid" } },
                        { $group: { _id: null, total: { $sum: "$amount" } } },
                    ])
                    .toArray();

                const totalPayments = totalPaymentsAgg[0]?.total || 0;

                const pendingDeposits =
                    await securityDepositCollection.countDocuments({
                        status: { $in: ["pending", "partially_paid"] },
                    });

                const refundPending =
                    await securityDepositCollection.countDocuments({
                        status: "refund_pending",
                    });

                // Outstanding amount across all users with a positive
                // due balance -- bounded to active meal users to keep
                // this fast; inactive/settled users are excluded since
                // their balance was already resolved at settlement.
                const activeUsers = await userCollection
                    .find({ mealAccess: true })
                    .project({ email: 1 })
                    .toArray();

                let outstandingAmount = 0;
                let usersWithOutstanding = 0;
                let usersWithCredit = 0;

                for (const user of activeUsers) {
                    const balance =
                        await businessRules.calculateOutstandingBalance(
                            user.email
                        );

                    if (balance.dueAmount > 0) {
                        outstandingAmount += balance.dueAmount;
                        usersWithOutstanding += 1;
                    } else if (balance.dueAmount < 0) {
                        usersWithCredit += 1;
                    }
                }

                res.send({
                    success: true,
                    totalEmployees,
                    pendingApprovals,
                    activeMealUsers,
                    todaysLunchCount,
                    todaysLunchExpense,
                    currentMonthMeals,
                    currentMonthExpense,
                    totalPayments,
                    pendingDeposits,
                    refundPending,
                    outstandingAmount,
                    usersWithOutstanding,
                    usersWithCredit,
                    todayIsHoliday: holidayCheck.isHoliday,
                    todayIsFriday: holidayCheck.isFriday,
                });
            } catch (error) {
                console.error("GET /admin/dashboard ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to load admin dashboard.",
                    error: error.message,
                });
            }
        }
    );

    // ============================================================
    // AUDIT LOGS (spec Phase 11)
    // ============================================================

    app.get(
        "/admin/audit-logs",
        verifyFirebaseToken,
        requireAdmin,
        async (req, res) => {
            try {
                const {
                    entityType,
                    performedBy,
                    action,
                    page = 1,
                    pageSize = 50,
                } = req.query;

                const query = {};

                if (entityType) query.entityType = entityType;
                if (performedBy) query.performedBy = performedBy;
                if (action) query.action = action;

                const numericPage = Math.max(1, Number(page) || 1);
                const numericPageSize = Math.min(
                    200,
                    Math.max(1, Number(pageSize) || 50)
                );

                const total = await auditLogCollection.countDocuments(
                    query
                );

                const logs = await auditLogCollection
                    .find(query)
                    .sort({ timestamp: -1 })
                    .skip((numericPage - 1) * numericPageSize)
                    .limit(numericPageSize)
                    .toArray();

                res.send({
                    success: true,
                    logs,
                    total,
                    page: numericPage,
                    pageSize: numericPageSize,
                });
            } catch (error) {
                console.error("GET /admin/audit-logs ERROR:", error);
                res.status(500).send({
                    success: false,
                    message: "Failed to load audit logs.",
                });
            }
        }
    );
}

module.exports = { mountPhase2Routes };