const express = require("express");
const cors = require("cors");
require("dotenv").config();

const {
    MongoClient,
    ServerApiVersion,
    ObjectId,
} = require("mongodb");

const {
    verifyFirebaseToken,
    verifySameUserOrAdmin,
    verifyAdmin,
} = require("./middleware/auth");

const { createBusinessRules } = require("./services/businessRules");
const { createAuditService } = require("./services/auditService");
const { createReportService } = require("./services/reportService");
const { mountPhase2Routes } = require("./routes/phase2");

const app = express();
const port = process.env.PORT || 5000;

// ================================
// MIDDLEWARE
// ================================

app.use(
    cors({
        origin: (process.env.CLIENT_URL || "http://localhost:5173").split(
            ","
        ),
    })
);

app.use(express.json());

// ================================
// ROOT
// ================================

app.get("/", (req, res) => {
    res.send("CountMyLunch server is running...");
});

// ================================
// MONGODB
// ================================

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.a46jnic.mongodb.net/?retryWrites=true&w=majority`;

const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    },
});

// ================================
// HELPER FUNCTIONS
// ================================

// YYYY-MM-DD
function getDateString(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
        2,
        "0"
    )}-${String(date.getDate()).padStart(2, "0")}`;
}

// Start of day
function getStartOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

// Next day
function getStartOfNextDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
}

// Tomorrow
function getTomorrow(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
}

// Check Friday
function isFriday(date) {
    return date.getDay() === 5;
}

// ================================
// RUN SERVER
// ================================

async function run() {
    try {
        await client.connect();

        const db = client.db("CountMyLunch");

        const userCollection = db.collection("users");
        const mealCollection = db.collection("meals");
        const paymentCollection = db.collection("payments");
        const holidayCollection = db.collection("holidays");
        const departmentCollection = db.collection("departments");
        const designationCollection = db.collection("designations");
        const securityDepositCollection = db.collection("securityDeposits");
        const financialTransactionCollection = db.collection(
            "financialTransactions"
        );
        const auditLogCollection = db.collection("auditLogs");
        const settingsCollection = db.collection("settings");

        const collections = {
            userCollection,
            mealCollection,
            paymentCollection,
            holidayCollection,
            departmentCollection,
            designationCollection,
            securityDepositCollection,
            financialTransactionCollection,
            auditLogCollection,
            settingsCollection,
        };

        const businessRules = createBusinessRules(collections);
        const auditService = createAuditService(auditLogCollection);
        const reportService = createReportService(collections, businessRules);
        const { recordAudit } = auditService;

        // Bind the collection-dependent middleware factories now that we
        // have a live connection.
        const requireAdmin = verifyAdmin(userCollection);
        const requireSelfOrAdmin = (paramName) =>
            verifySameUserOrAdmin(userCollection, paramName);

        // ============================================================
        // USERS
        // ============================================================

        // CREATE USER (called right after Google sign-in)
        // The identity (email/uid) is taken ONLY from the verified token,
        // never from the request body, so a client cannot register an
        // account as someone else.
        app.post("/users", verifyFirebaseToken, async (req, res) => {
            try {
                const { name } = req.body;
                const email = req.decodedUser.email;

                if (!name || !email) {
                    return res.status(400).send({
                        success: false,
                        message: "Name and email are required.",
                    });
                }

                const existingUser = await userCollection.findOne({
                    email,
                });

                if (existingUser) {
                    return res.send({
                        success: true,
                        message: "User already exists.",
                        user: existingUser,
                    });
                }

                const newUser = {
                    firebaseUid: req.decodedUser.uid,
                    name,
                    email,
                    role: "user",

                    // Approval / access state machine (see spec section 5)
                    accountStatus: "pending",
                    approvalStatus: "pending",
                    mealAccess: false,

                    employeeId: "",
                    phone: "",
                    religion: "",
                    floor: "",

                    departmentId: null,
                    designationId: null,

                    profileCompleted: false,

                    createdAt: new Date(),
                    updatedAt: new Date(),
                };

                const result = await userCollection.insertOne(newUser);

                res.status(201).send({
                    success: true,
                    message: "User created successfully.",
                    insertedId: result.insertedId,
                    user: {
                        ...newUser,
                        _id: result.insertedId,
                    },
                });
            } catch (error) {
                console.error("POST /users ERROR:", error);

                res.status(500).send({
                    success: false,
                    message: "Failed to create user.",
                    error: error.message,
                });
            }
        });

        // GET ALL USERS (admin only)
        app.get(
            "/users",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const users = await userCollection
                        .find({})
                        .sort({ createdAt: -1 })
                        .toArray();

                    res.send({ success: true, users });
                } catch (error) {
                    console.error("GET /users ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get users.",
                    });
                }
            }
        );

        // GET USER BY EMAIL (self or admin)
        app.get(
            "/users/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const user = await userCollection.findOne({ email });

                    if (!user) {
                        return res.status(404).send({
                            success: false,
                            message: "User not found.",
                        });
                    }

                    res.send({ success: true, user });
                } catch (error) {
                    console.error("GET /users/:email ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get user.",
                    });
                }
            }
        );

        // UPDATE USER PROFILE (self or admin)
        app.patch(
            "/users/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const {
                        employeeId,
                        phone,
                        religion,
                        floor,
                        departmentId,
                        designationId,
                    } = req.body;

                    if (
                        !employeeId ||
                        !phone ||
                        !religion ||
                        !floor ||
                        !departmentId ||
                        !designationId
                    ) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "All profile information is required.",
                        });
                    }

                    const existingUser = await userCollection.findOne({
                        email,
                    });

                    if (!existingUser) {
                        return res.status(404).send({
                            success: false,
                            message: "User not found.",
                        });
                    }

                    // Never trust department/designation IDs blindly --
                    // verify they exist and are active server-side.
                    if (!ObjectId.isValid(departmentId)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid department.",
                        });
                    }

                    const department = await departmentCollection.findOne({
                        _id: new ObjectId(departmentId),
                        status: "active",
                    });

                    if (!department) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid department.",
                        });
                    }

                    if (!ObjectId.isValid(designationId)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid designation.",
                        });
                    }

                    const designation = await designationCollection.findOne({
                        _id: new ObjectId(designationId),
                        status: "active",
                    });

                    if (!designation) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid designation.",
                        });
                    }

                    const result = await userCollection.updateOne(
                        { email },
                        {
                            $set: {
                                employeeId,
                                phone,
                                religion,
                                floor,
                                departmentId,
                                designationId,
                                profileCompleted: true,
                                updatedAt: new Date(),
                            },
                        }
                    );

                    res.send({
                        success: true,
                        message: "Profile updated successfully.",
                        modifiedCount: result.modifiedCount,
                    });
                } catch (error) {
                    console.error("PATCH /users/:email ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to update profile.",
                        error: error.message,
                    });
                }
            }
        );

        // UPDATE USER ROLE (admin only -- role must never be settable by
        // the user themselves, even via requireSelfOrAdmin)
        app.patch(
            "/users/role/:id",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { id } = req.params;
                    const { role } = req.body;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid user ID.",
                        });
                    }

                    if (!["user", "admin"].includes(role)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid role.",
                        });
                    }

                    const beforeUser = await userCollection.findOne({
                        _id: new ObjectId(id),
                    });

                    const result = await userCollection.updateOne(
                        { _id: new ObjectId(id) },
                        { $set: { role, updatedAt: new Date() } }
                    );

                    if (result.matchedCount === 0) {
                        return res.status(404).send({
                            success: false,
                            message: "User not found.",
                        });
                    }

                    await recordAudit({
                        action: "user_role_changed",
                        entityType: "User",
                        entityId: id,
                        oldData: { role: beforeUser?.role },
                        newData: { role },
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.send({
                        success: true,
                        message: "User role updated successfully.",
                    });
                } catch (error) {
                    console.error("PATCH /users/role ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to update user role.",
                    });
                }
            }
        );

        // ============================================================
        // DEPARTMENTS
        // ============================================================

        // Any authenticated user can read the active list (needed for the
        // profile form). Only admins can see inactive ones or mutate.
        app.get("/departments", verifyFirebaseToken, async (req, res) => {
            try {
                const departments = await departmentCollection
                    .find({ status: "active" })
                    .sort({ name: 1 })
                    .toArray();

                res.send(departments);
            } catch (error) {
                console.error(error);

                res.status(500).send({
                    success: false,
                    message: "Failed to get departments.",
                });
            }
        });

        app.get(
            "/departments/all",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const departments = await departmentCollection
                        .find({})
                        .sort({ name: 1 })
                        .toArray();

                    res.send({ success: true, departments });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get departments.",
                    });
                }
            }
        );

        app.post(
            "/departments",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { name } = req.body;

                    if (!name?.trim()) {
                        return res.status(400).send({
                            success: false,
                            message: "Department name is required.",
                        });
                    }

                    const departmentName = name.trim();

                    const existing = await departmentCollection.findOne({
                        name: departmentName,
                    });

                    if (existing) {
                        return res.status(409).send({
                            success: false,
                            message: "Department already exists.",
                        });
                    }

                    const department = {
                        name: departmentName,
                        status: "active",
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    };

                    const result = await departmentCollection.insertOne(
                        department
                    );

                    await recordAudit({
                        action: "department_created",
                        entityType: "Department",
                        entityId: result.insertedId,
                        oldData: null,
                        newData: department,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.status(201).send({
                        success: true,
                        message: "Department created successfully.",
                        insertedId: result.insertedId,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to create department.",
                    });
                }
            }
        );

        app.patch(
            "/departments/:id",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { id } = req.params;
                    const { name, status } = req.body;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid department ID.",
                        });
                    }

                    const updateData = { updatedAt: new Date() };

                    if (name !== undefined) {
                        const trimmedName = name.trim();

                        if (!trimmedName) {
                            return res.status(400).send({
                                success: false,
                                message:
                                    "Department name cannot be empty.",
                            });
                        }

                        updateData.name = trimmedName;
                    }

                    if (status !== undefined) {
                        updateData.status = status;
                    }

                    const result = await departmentCollection.updateOne(
                        { _id: new ObjectId(id) },
                        { $set: updateData }
                    );

                    if (result.matchedCount === 0) {
                        return res.status(404).send({
                            success: false,
                            message: "Department not found.",
                        });
                    }

                    res.send({
                        success: true,
                        message: "Department updated successfully.",
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to update department.",
                    });
                }
            }
        );

        app.delete(
            "/departments/:id",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { id } = req.params;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid department ID.",
                        });
                    }

                    const usersUsingDepartment =
                        await userCollection.countDocuments({
                            departmentId: id,
                        });

                    if (usersUsingDepartment > 0) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "This department is currently assigned to users.",
                        });
                    }

                    const result = await departmentCollection.deleteOne({
                        _id: new ObjectId(id),
                    });

                    if (result.deletedCount === 0) {
                        return res.status(404).send({
                            success: false,
                            message: "Department not found.",
                        });
                    }

                    await recordAudit({
                        action: "department_deleted",
                        entityType: "Department",
                        entityId: id,
                        oldData: null,
                        newData: null,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.send({
                        success: true,
                        message: "Department deleted successfully.",
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to delete department.",
                    });
                }
            }
        );

        // ============================================================
        // DESIGNATIONS
        // ============================================================

        app.get("/designations", verifyFirebaseToken, async (req, res) => {
            try {
                const designations = await designationCollection
                    .find({ status: "active" })
                    .sort({ name: 1 })
                    .toArray();

                res.send(designations);
            } catch (error) {
                console.error(error);

                res.status(500).send({
                    success: false,
                    message: "Failed to get designations.",
                });
            }
        });

        app.get(
            "/designations/all",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const designations = await designationCollection
                        .find({})
                        .sort({ name: 1 })
                        .toArray();

                    res.send({ success: true, designations });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get designations.",
                    });
                }
            }
        );

        app.post(
            "/designations",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { name, mealRate, securityDeposit } = req.body;

                    if (!name?.trim()) {
                        return res.status(400).send({
                            success: false,
                            message: "Designation name is required.",
                        });
                    }

                    const designationName = name.trim();

                    const existing = await designationCollection.findOne({
                        name: designationName,
                    });

                    if (existing) {
                        return res.status(409).send({
                            success: false,
                            message: "Designation already exists.",
                        });
                    }

                    const numericMealRate = Number(mealRate);
                    const numericSecurityDeposit = Number(securityDeposit);

                    const designation = {
                        name: designationName,
                        mealRate:
                            numericMealRate > 0 ? numericMealRate : 60,
                        securityDeposit:
                            numericSecurityDeposit >= 0
                                ? numericSecurityDeposit
                                : 0,
                        status: "active",
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    };

                    const result = await designationCollection.insertOne(
                        designation
                    );

                    await recordAudit({
                        action: "designation_created",
                        entityType: "Designation",
                        entityId: result.insertedId,
                        oldData: null,
                        newData: designation,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.status(201).send({
                        success: true,
                        message: "Designation created successfully.",
                        insertedId: result.insertedId,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to create designation.",
                    });
                }
            }
        );

        app.patch(
            "/designations/:id",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { id } = req.params;
                    const { name, mealRate, securityDeposit, status } =
                        req.body;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid designation ID.",
                        });
                    }

                    const updateData = { updatedAt: new Date() };

                    if (name !== undefined) {
                        const trimmedName = name.trim();

                        if (!trimmedName) {
                            return res.status(400).send({
                                success: false,
                                message:
                                    "Designation name cannot be empty.",
                            });
                        }

                        updateData.name = trimmedName;
                    }

                    if (mealRate !== undefined) {
                        const numericMealRate = Number(mealRate);

                        if (numericMealRate <= 0) {
                            return res.status(400).send({
                                success: false,
                                message:
                                    "Meal rate must be greater than 0.",
                            });
                        }

                        updateData.mealRate = numericMealRate;
                    }

                    if (securityDeposit !== undefined) {
                        const numericSecurityDeposit =
                            Number(securityDeposit);

                        if (numericSecurityDeposit < 0) {
                            return res.status(400).send({
                                success: false,
                                message:
                                    "Security deposit cannot be negative.",
                            });
                        }

                        updateData.securityDeposit =
                            numericSecurityDeposit;
                    }

                    if (status !== undefined) {
                        updateData.status = status;
                    }

                    const beforeDesignation =
                        await designationCollection.findOne({
                            _id: new ObjectId(id),
                        });

                    const result = await designationCollection.updateOne(
                        { _id: new ObjectId(id) },
                        { $set: updateData }
                    );

                    if (result.matchedCount === 0) {
                        return res.status(404).send({
                            success: false,
                            message: "Designation not found.",
                        });
                    }

                    await recordAudit({
                        action: "designation_updated",
                        entityType: "Designation",
                        entityId: id,
                        oldData: beforeDesignation,
                        newData: updateData,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.send({
                        success: true,
                        message: "Designation updated successfully.",
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to update designation.",
                    });
                }
            }
        );

        app.delete(
            "/designations/:id",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { id } = req.params;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid designation ID.",
                        });
                    }

                    const usersUsingDesignation =
                        await userCollection.countDocuments({
                            designationId: id,
                        });

                    if (usersUsingDesignation > 0) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "This designation is currently assigned to users.",
                        });
                    }

                    const result = await designationCollection.deleteOne({
                        _id: new ObjectId(id),
                    });

                    if (result.deletedCount === 0) {
                        return res.status(404).send({
                            success: false,
                            message: "Designation not found.",
                        });
                    }

                    await recordAudit({
                        action: "designation_deleted",
                        entityType: "Designation",
                        entityId: id,
                        oldData: null,
                        newData: null,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.send({
                        success: true,
                        message: "Designation deleted successfully.",
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to delete designation.",
                    });
                }
            }
        );

        // ============================================================
        // HOLIDAYS
        // ============================================================

        app.get("/holidays", verifyFirebaseToken, async (req, res) => {
            try {
                const holidays = await holidayCollection
                    .find({})
                    .sort({ date: 1 })
                    .toArray();

                res.send({ success: true, holidays });
            } catch (error) {
                console.error("GET /holidays ERROR:", error);

                res.status(500).send({
                    success: false,
                    message: "Failed to get holidays.",
                });
            }
        });

        app.post(
            "/holidays",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { date, name } = req.body;

                    if (!date) {
                        return res.status(400).send({
                            success: false,
                            message: "Holiday date is required.",
                        });
                    }

                    const holidayDate = date.trim();
                    const holidayName = name?.trim() || "Holiday";

                    const [year, month, day] = holidayDate
                        .split("-")
                        .map(Number);

                    const checkDate = new Date(year, month - 1, day);

                    if (isNaN(checkDate.getTime())) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid holiday date.",
                        });
                    }

                    if (checkDate.getDay() === 5) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "Friday is already an automatic holiday.",
                        });
                    }

                    const existingHoliday = await holidayCollection.findOne(
                        { date: holidayDate }
                    );

                    if (existingHoliday) {
                        return res.status(409).send({
                            success: false,
                            message:
                                "Holiday already exists for this date.",
                        });
                    }

                    const holiday = {
                        date: holidayDate,
                        name: holidayName,
                        createdBy: req.decodedUser.email,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    };

                    const result = await holidayCollection.insertOne(
                        holiday
                    );

                    await recordAudit({
                        action: "holiday_created",
                        entityType: "Holiday",
                        entityId: result.insertedId,
                        oldData: null,
                        newData: holiday,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.status(201).send({
                        success: true,
                        message: "Holiday added successfully.",
                        holiday: { ...holiday, _id: result.insertedId },
                    });
                } catch (error) {
                    console.error("POST /holidays ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to add holiday.",
                    });
                }
            }
        );

        app.delete(
            "/holidays/:id",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { id } = req.params;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid holiday ID.",
                        });
                    }

                    const result = await holidayCollection.deleteOne({
                        _id: new ObjectId(id),
                    });

                    if (result.deletedCount === 0) {
                        return res.status(404).send({
                            success: false,
                            message: "Holiday not found.",
                        });
                    }

                    await recordAudit({
                        action: "holiday_deleted",
                        entityType: "Holiday",
                        entityId: id,
                        oldData: null,
                        newData: null,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.send({
                        success: true,
                        message: "Holiday deleted successfully.",
                    });
                } catch (error) {
                    console.error("DELETE /holidays ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to delete holiday.",
                    });
                }
            }
        );

        // ============================================================
        // MEALS
        // ============================================================

        // TURN TOMORROW'S MEAL ON
        // The acting user is taken ONLY from the verified token. The old
        // version trusted req.body.email, which let anyone flip meals for
        // any other employee just by changing the JSON body.
        app.post("/meals/on", verifyFirebaseToken, async (req, res) => {
            try {
                const email = req.decodedUser.email;

                const user = await userCollection.findOne({ email });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                // Single centralized gate (spec section 48) -- covers
                // approval status, meal access, profile completion,
                // active department/designation, facility closure,
                // 11 PM deadline, and tomorrow's Friday/holiday status.
                const check = await businessRules.canManageTomorrowMeal(
                    user
                );

                if (!check.allowed) {
                    return res.status(400).send({
                        success: false,
                        message: check.reason,
                        deadlinePassed: !!check.deadlinePassed,
                        isFriday: !!check.isFriday,
                        isHoliday: !!check.isHoliday,
                    });
                }

                const { targetDate, designation } = check;
                const startOfTargetDay = getStartOfDay(targetDate);
                const startOfDayAfterTarget =
                    getStartOfNextDay(targetDate);

                const existingMeal = await mealCollection.findOne({
                    email,
                    date: {
                        $gte: startOfTargetDay,
                        $lt: startOfDayAfterTarget,
                    },
                });

                if (existingMeal?.status === "on") {
                    return res.send({
                        success: true,
                        message: "Tomorrow's meal is already ON.",
                        meal: existingMeal,
                    });
                }

                if (existingMeal) {
                    await mealCollection.updateOne(
                        { _id: existingMeal._id },
                        { $set: { status: "on", updatedAt: new Date() } }
                    );

                    const updatedMeal = await mealCollection.findOne({
                        _id: existingMeal._id,
                    });

                    return res.send({
                        success: true,
                        message: "Tomorrow's meal turned ON.",
                        meal: updatedMeal,
                    });
                }

                const meal = {
                    email,
                    userId: user._id,
                    date: startOfTargetDay,
                    mealType: "Lunch",
                    mealRate: Number(designation.mealRate) || 60,
                    designationId: user.designationId,
                    status: "on",
                    createdAt: new Date(),
                    updatedAt: new Date(),
                };

                let result;

                try {
                    result = await mealCollection.insertOne(meal);
                } catch (insertError) {
                    if (insertError.code === 11000) {
                        // Another request created the same meal between
                        // our existence check and this insert -- the DB
                        // unique index caught it. Treat as success.
                        const raceMeal = await mealCollection.findOne({
                            email,
                            date: {
                                $gte: startOfTargetDay,
                                $lt: startOfDayAfterTarget,
                            },
                        });

                        return res.send({
                            success: true,
                            message: "Tomorrow's meal is already ON.",
                            meal: raceMeal,
                        });
                    }

                    throw insertError;
                }

                const savedMeal = await mealCollection.findOne({
                    _id: result.insertedId,
                });

                res.send({
                    success: true,
                    message: "Tomorrow's meal turned ON successfully.",
                    meal: savedMeal,
                });
            } catch (error) {
                console.error("POST /meals/on ERROR:", error);

                res.status(500).send({
                    success: false,
                    message: "Failed to turn on tomorrow's meal.",
                    error: error.message,
                });
            }
        });

        // GET TOMORROW'S MEAL (self or admin)
        app.get(
            "/meals/tomorrow/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;
                    const now = new Date();
                    const tomorrow = getTomorrow(now);
                    const startOfTomorrow = getStartOfDay(tomorrow);
                    const startOfDayAfterTomorrow =
                        getStartOfNextDay(tomorrow);

                    const friday = isFriday(tomorrow);
                    const holidayDate = getDateString(tomorrow);

                    const holiday = await holidayCollection.findOne({
                        date: holidayDate,
                    });

                    const isHoliday = friday || !!holiday;

                    const meal = await mealCollection.findOne({
                        email,
                        date: {
                            $gte: startOfTomorrow,
                            $lt: startOfDayAfterTomorrow,
                        },
                    });

                    res.send({
                        success: true,
                        meal: meal || null,
                        isHoliday,
                        isFriday: friday,
                        holidayName: holiday?.name || "",
                        targetDate: startOfTomorrow,
                        deadlinePassed: now.getHours() >= 23,
                    });
                } catch (error) {
                    console.error("GET /meals/tomorrow ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get tomorrow's meal.",
                    });
                }
            }
        );

        // TURN TOMORROW'S MEAL OFF
        // Ownership of the meal record is checked against the verified
        // token email (unless the requester is an admin) before allowing
        // the mutation -- previously any authenticated-looking request
        // with a valid meal _id could flip ANY user's meal off.
        app.patch("/meals/off/:id", verifyFirebaseToken, async (req, res) => {
            try {
                const { id } = req.params;

                if (!ObjectId.isValid(id)) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid meal ID.",
                    });
                }

                const meal = await mealCollection.findOne({
                    _id: new ObjectId(id),
                });

                if (!meal) {
                    return res.status(404).send({
                        success: false,
                        message: "Meal not found.",
                    });
                }

                if (meal.email !== req.decodedUser.email) {
                    const requester = await userCollection.findOne({
                        email: req.decodedUser.email,
                    });

                    if (requester?.role !== "admin") {
                        return res.status(403).send({
                            success: false,
                            message:
                                "Forbidden. You can only change your own meal.",
                        });
                    }
                }

                const now = new Date();

                if (now.getHours() >= 23) {
                    return res.status(400).send({
                        success: false,
                        deadlinePassed: true,
                        message:
                            "Meal change time is over. You can only manage tomorrow's meal before 11:00 PM.",
                    });
                }

                const tomorrow = getTomorrow(now);
                const startOfTomorrow = getStartOfDay(tomorrow);
                const startOfDayAfterTomorrow = getStartOfNextDay(tomorrow);

                const isTomorrowMeal =
                    meal.date >= startOfTomorrow &&
                    meal.date < startOfDayAfterTomorrow;

                if (!isTomorrowMeal) {
                    return res.status(400).send({
                        success: false,
                        message: "Only tomorrow's meal can be changed.",
                    });
                }

                const holidayCheck = await businessRules.isHoliday(
                    tomorrow
                );

                if (holidayCheck.isFriday) {
                    return res.status(400).send({
                        success: false,
                        isHoliday: true,
                        isFriday: true,
                        message:
                            "Tomorrow is Friday. Meal is automatically OFF.",
                    });
                }

                if (holidayCheck.isHoliday) {
                    return res.status(400).send({
                        success: false,
                        isHoliday: true,
                        holidayName: holidayCheck.holidayName,
                        message: `${holidayCheck.holidayName} is a holiday. Meal is automatically OFF.`,
                    });
                }

                if (meal.status === "off") {
                    return res.send({
                        success: true,
                        message: "Tomorrow's meal is already OFF.",
                    });
                }

                await mealCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: { status: "off", updatedAt: new Date() } }
                );

                res.send({
                    success: true,
                    message: "Tomorrow's meal turned OFF successfully.",
                });
            } catch (error) {
                console.error("PATCH /meals/off ERROR:", error);

                res.status(500).send({
                    success: false,
                    message: "Failed to turn off tomorrow's meal.",
                });
            }
        });

        // GET TODAY'S MEAL (self or admin)
        app.get(
            "/meals/today/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;
                    const now = new Date();
                    const startOfDay = getStartOfDay(now);
                    const startOfNextDay = getStartOfNextDay(now);
                    const todayDate = getDateString(now);
                    const friday = isFriday(now);

                    const holiday = await holidayCollection.findOne({
                        date: todayDate,
                    });

                    const meal = await mealCollection.findOne({
                        email,
                        date: { $gte: startOfDay, $lt: startOfNextDay },
                    });

                    const effectiveMeal =
                        friday || holiday
                            ? null
                            : meal?.status === "on"
                            ? meal
                            : null;

                    res.send({
                        success: true,
                        meal: effectiveMeal || null,
                        isFriday: friday,
                        isHoliday: friday || !!holiday,
                        holidayName: holiday?.name || "",
                        hasMeal: !!effectiveMeal,
                    });
                } catch (error) {
                    console.error("GET /meals/today ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get today's meal.",
                    });
                }
            }
        );

        // RECENT MEALS (self or admin)
        app.get(
            "/meals/recent/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const meals = await mealCollection
                        .find({ email, status: "on" })
                        .sort({ date: -1 })
                        .limit(20)
                        .toArray();

                    const holidays = await holidayCollection
                        .find({})
                        .toArray();

                    const holidayDates = new Set(
                        holidays.map((holiday) => holiday.date)
                    );

                    const validMeals = meals.filter((meal) => {
                        const mealDate = new Date(meal.date);

                        return (
                            !isFriday(mealDate) &&
                            !holidayDates.has(getDateString(mealDate))
                        );
                    });

                    res.send({
                        success: true,
                        meals: validMeals.slice(0, 5),
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get recent meals.",
                    });
                }
            }
        );

        // MEAL HISTORY (self or admin)
        app.get(
            "/meals/history/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const meals = await mealCollection
                        .find({ email })
                        .sort({ date: -1 })
                        .toArray();

                    const holidays = await holidayCollection
                        .find({})
                        .toArray();

                    const holidayDates = new Set(
                        holidays.map((holiday) => holiday.date)
                    );

                    const validMeals = meals.filter((meal) => {
                        if (meal.status !== "on") return false;

                        const mealDate = new Date(meal.date);
                        const dateString = getDateString(mealDate);

                        if (isFriday(mealDate)) return false;
                        if (holidayDates.has(dateString)) return false;

                        return true;
                    });

                    const totalMeals = validMeals.length;

                    const totalAmount = validMeals.reduce(
                        (total, meal) => total + Number(meal.mealRate || 60),
                        0
                    );

                    res.send({
                        success: true,
                        meals,
                        validMeals,
                        totalMeals,
                        totalAmount,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get meal history.",
                    });
                }
            }
        );

        // MONTHLY MEALS (self or admin)
        app.get(
            "/meals/monthly/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;
                    const now = new Date();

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

                    const meals = await mealCollection
                        .find({
                            email,
                            status: "on",
                            date: { $gte: startOfMonth, $lt: startOfNextMonth },
                        })
                        .toArray();

                    const holidays = await holidayCollection
                        .find({})
                        .toArray();

                    const holidayDates = new Set(
                        holidays.map((holiday) => holiday.date)
                    );

                    const validMeals = meals.filter((meal) => {
                        const mealDate = new Date(meal.date);
                        const dateString = getDateString(mealDate);

                        if (isFriday(mealDate)) return false;
                        if (holidayDates.has(dateString)) return false;

                        return true;
                    });

                    const mealCount = validMeals.length;

                    const totalBill = validMeals.reduce(
                        (total, meal) => total + Number(meal.mealRate || 0),
                        0
                    );

                    res.send({
                        success: true,
                        mealCount,
                        totalBill,
                        meals: validMeals,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get monthly meal summary.",
                    });
                }
            }
        );

        // USER MONTH-WISE MEAL HISTORY (self or admin)
        app.get(
            "/meals/monthly-history/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;
                    const { month } = req.query;

                    if (!month || !/^\d{4}-\d{2}$/.test(month)) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "Valid month is required. Example: 2026-08",
                        });
                    }

                    const [year, monthNumber] = month.split("-").map(Number);

                    const startOfMonth = new Date(year, monthNumber - 1, 1);
                    const startOfNextMonth = new Date(year, monthNumber, 1);

                    const meals = await mealCollection
                        .find({
                            email,
                            status: "on",
                            date: {
                                $gte: startOfMonth,
                                $lt: startOfNextMonth,
                            },
                        })
                        .sort({ date: 1 })
                        .toArray();

                    const holidays = await holidayCollection
                        .find({
                            date: {
                                $gte: `${year}-${String(monthNumber).padStart(
                                    2,
                                    "0"
                                )}-01`,
                                $lt: `${year}-${String(monthNumber).padStart(
                                    2,
                                    "0"
                                )}-32`,
                            },
                        })
                        .toArray();

                    const holidayDates = new Set(
                        holidays.map((holiday) => holiday.date)
                    );

                    const validMeals = meals.filter((meal) => {
                        const mealDate = new Date(meal.date);

                        if (mealDate.getDay() === 5) return false;

                        const dateString = [
                            mealDate.getFullYear(),
                            String(mealDate.getMonth() + 1).padStart(2, "0"),
                            String(mealDate.getDate()).padStart(2, "0"),
                        ].join("-");

                        if (holidayDates.has(dateString)) return false;

                        return true;
                    });

                    const totalMeals = validMeals.length;

                    const totalAmount = validMeals.reduce(
                        (total, meal) => total + Number(meal.mealRate || 0),
                        0
                    );

                    res.send({
                        success: true,
                        month,
                        meals: validMeals,
                        totalMeals,
                        totalAmount,
                    });
                } catch (error) {
                    console.error(
                        "GET /meals/monthly-history ERROR:",
                        error
                    );

                    res.status(500).send({
                        success: false,
                        message: "Failed to get monthly meal history.",
                        error: error.message,
                    });
                }
            }
        );

        // ============================================================
        // PAYMENTS
        // ============================================================

        // ADD PAYMENT (admin only)
        app.post(
            "/admin/payments",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { userEmail, amount, paymentDate } = req.body;

                    const numericAmount = Number(amount);

                    if (!userEmail || !numericAmount || numericAmount <= 0) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "User email and valid amount are required.",
                        });
                    }

                    const user = await userCollection.findOne({
                        email: userEmail,
                    });

                    if (!user) {
                        return res.status(404).send({
                            success: false,
                            message: "User not found.",
                        });
                    }

                    const payment = {
                        userEmail,
                        amount: numericAmount,
                        paymentMethod: "cash",
                        status: "paid",
                        paymentDate: paymentDate
                            ? new Date(paymentDate)
                            : new Date(),
                        // addedBy is taken from the verified admin's own
                        // email, never a client-supplied value.
                        addedBy: req.decodedUser.email,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    };

                    const result = await paymentCollection.insertOne(
                        payment
                    );

                    // Mirror into the financial ledger (spec section 9:
                    // every financial change must be recorded) and the
                    // audit trail (spec section 40).
                    await financialTransactionCollection.insertOne({
                        email: userEmail,
                        userId: user._id,
                        type: "meal_payment",
                        amount: numericAmount,
                        date: payment.paymentDate,
                        reference: String(result.insertedId),
                        description: `Payment recorded (${payment.paymentMethod})`,
                        createdBy: req.decodedUser.email,
                        createdAt: new Date(),
                    });

                    await recordAudit({
                        action: "payment_created",
                        entityType: "Payment",
                        entityId: result.insertedId,
                        oldData: null,
                        newData: payment,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.status(201).send({
                        success: true,
                        message: "Payment added successfully.",
                        payment: { ...payment, _id: result.insertedId },
                    });
                } catch (error) {
                    console.error("POST /admin/payments ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to add payment.",
                    });
                }
            }
        );

        // GET ALL PAYMENTS (admin only)
        app.get(
            "/admin/payments",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const payments = await paymentCollection
                        .find({})
                        .sort({ paymentDate: -1 })
                        .toArray();

                    res.send({ success: true, payments });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get payments.",
                    });
                }
            }
        );

        // USER PAYMENT HISTORY (self or admin)
        app.get(
            "/payments/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const payments = await paymentCollection
                        .find({ userEmail: email })
                        .sort({ paymentDate: -1 })
                        .toArray();

                    const totalPaid = payments
                        .filter((payment) => payment.status === "paid")
                        .reduce(
                            (total, payment) =>
                                total + Number(payment.amount || 0),
                            0
                        );

                    res.send({ success: true, payments, totalPaid });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to get payment history.",
                    });
                }
            }
        );

        // UPDATE PAYMENT (admin only)
        app.patch(
            "/admin/payments/:id",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { id } = req.params;
                    const { amount, paymentDate } = req.body;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid payment ID.",
                        });
                    }

                    const numericAmount = Number(amount);

                    if (!numericAmount || numericAmount <= 0) {
                        return res.status(400).send({
                            success: false,
                            message: "Valid amount is required.",
                        });
                    }

                    const beforePayment = await paymentCollection.findOne({
                        _id: new ObjectId(id),
                    });

                    const result = await paymentCollection.updateOne(
                        { _id: new ObjectId(id) },
                        {
                            $set: {
                                amount: numericAmount,
                                paymentDate: paymentDate
                                    ? new Date(paymentDate)
                                    : new Date(),
                                updatedAt: new Date(),
                            },
                        }
                    );

                    if (result.matchedCount === 0) {
                        return res.status(404).send({
                            success: false,
                            message: "Payment not found.",
                        });
                    }

                    // Keep the mirrored ledger entry in sync so the
                    // financial ledger never disagrees with the payment
                    // record it was created from.
                    await financialTransactionCollection.updateOne(
                        {
                            type: "meal_payment",
                            reference: id,
                        },
                        {
                            $set: {
                                amount: numericAmount,
                                date: paymentDate
                                    ? new Date(paymentDate)
                                    : new Date(),
                            },
                        }
                    );

                    await recordAudit({
                        action: "payment_updated",
                        entityType: "Payment",
                        entityId: id,
                        oldData: beforePayment,
                        newData: {
                            amount: numericAmount,
                            paymentDate,
                        },
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.send({
                        success: true,
                        message: "Payment updated successfully.",
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to update payment.",
                    });
                }
            }
        );

        // DELETE PAYMENT (admin only)
        app.delete(
            "/admin/payments/:id",
            verifyFirebaseToken,
            requireAdmin,
            async (req, res) => {
                try {
                    const { id } = req.params;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message: "Invalid payment ID.",
                        });
                    }

                    const beforePayment = await paymentCollection.findOne({
                        _id: new ObjectId(id),
                    });

                    const result = await paymentCollection.deleteOne({
                        _id: new ObjectId(id),
                    });

                    if (result.deletedCount === 0) {
                        return res.status(404).send({
                            success: false,
                            message: "Payment not found.",
                        });
                    }

                    // Reverse the mirrored ledger entry with a negative
                    // counter-entry rather than deleting it, so the
                    // financial ledger keeps a full audit trail instead
                    // of silently losing history (spec section 9/40).
                    if (beforePayment) {
                        await financialTransactionCollection.insertOne({
                            email: beforePayment.userEmail,
                            userId: beforePayment.userId || null,
                            type: "meal_payment",
                            amount: -Number(beforePayment.amount || 0),
                            date: new Date(),
                            reference: id,
                            description:
                                "Reversal: original payment record deleted by admin",
                            createdBy: req.decodedUser.email,
                            createdAt: new Date(),
                        });
                    }

                    await recordAudit({
                        action: "payment_deleted",
                        entityType: "Payment",
                        entityId: id,
                        oldData: beforePayment,
                        newData: null,
                        performedBy: req.decodedUser.email,
                        req,
                    });

                    res.send({
                        success: true,
                        message: "Payment deleted successfully.",
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to delete payment.",
                    });
                }
            }
        );

        // ============================================================
        // DASHBOARD (self or admin)
        // ============================================================

        app.get(
            "/dashboard/:email",
            verifyFirebaseToken,
            requireSelfOrAdmin("email"),
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const user = await userCollection.findOne({ email });

                    if (!user) {
                        return res.status(404).send({
                            success: false,
                            message: "User not found.",
                        });
                    }

                    const now = new Date();

                    const startOfDay = getStartOfDay(now);
                    const startOfNextDay = getStartOfNextDay(now);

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

                    const holidays = await holidayCollection
                        .find({})
                        .toArray();

                    const holidayDates = new Set(
                        holidays.map((holiday) => holiday.date)
                    );

                    const todayMeal = await mealCollection.findOne({
                        email,
                        date: { $gte: startOfDay, $lt: startOfNextDay },
                    });

                    const todayIsFriday = isFriday(now);
                    const todayDateString = getDateString(now);
                    const todayIsHoliday =
                        holidayDates.has(todayDateString);

                    const effectiveTodayMeal =
                        todayIsFriday || todayIsHoliday
                            ? null
                            : todayMeal?.status === "on"
                            ? todayMeal
                            : null;

                    const monthlyMeals = await mealCollection
                        .find({
                            email,
                            status: "on",
                            date: { $gte: startOfMonth, $lt: startOfNextMonth },
                        })
                        .sort({ date: -1 })
                        .toArray();

                    const validMonthlyMeals = monthlyMeals.filter((meal) => {
                        const mealDate = new Date(meal.date);
                        const dateString = getDateString(mealDate);

                        if (isFriday(mealDate)) return false;
                        if (holidayDates.has(dateString)) return false;

                        return true;
                    });

                    const recentMealRecords = await mealCollection
                        .find({ email })
                        .sort({ date: -1 })
                        .limit(20)
                        .toArray();

                    const recentMeals = recentMealRecords
                        .filter((meal) => {
                            if (meal.status !== "on") return false;

                            const mealDate = new Date(meal.date);
                            const dateString = getDateString(mealDate);

                            if (isFriday(mealDate)) return false;
                            if (holidayDates.has(dateString)) return false;

                            return true;
                        })
                        .slice(0, 5);

                    const recentPayments = await paymentCollection
                        .find({ userEmail: email, status: "paid" })
                        .sort({ paymentDate: -1 })
                        .limit(5)
                        .toArray();

                    const monthlyMealCount = validMonthlyMeals.length;

                    const monthlyBill = validMonthlyMeals.reduce(
                        (total, meal) => total + Number(meal.mealRate || 0),
                        0
                    );

                    const paymentResult = await paymentCollection
                        .aggregate([
                            {
                                $match: { userEmail: email, status: "paid" },
                            },
                            {
                                $group: {
                                    _id: null,
                                    totalPaid: { $sum: "$amount" },
                                },
                            },
                        ])
                        .toArray();

                    const totalPaid = paymentResult[0]?.totalPaid || 0;

                    const currentBalance = totalPaid - monthlyBill;

                    res.send({
                        success: true,
                        user,
                        todayMeal: effectiveTodayMeal,
                        todayMealStatus: effectiveTodayMeal ? "on" : "off",
                        todayHasMeal: !!effectiveTodayMeal,
                        todayIsFriday,
                        todayIsHoliday,
                        monthlyMealCount,
                        monthlyBill,
                        totalPaid,
                        currentBalance,
                        recentMeals,
                        recentPayments,
                    });
                } catch (error) {
                    console.error("GET /dashboard ERROR:", error);

                    res.status(500).send({
                        success: false,
                        message: "Failed to load dashboard.",
                        error: error.message,
                    });
                }
            }
        );

        // ============================================================
        // INDEXES (spec section 42)
        // ============================================================

        await userCollection.createIndex(
            { email: 1 },
            { unique: true }
        );
        await userCollection.createIndex({ firebaseUid: 1 });
        await userCollection.createIndex({ employeeId: 1 });
        await userCollection.createIndex({ departmentId: 1 });
        await userCollection.createIndex({ designationId: 1 });
        await userCollection.createIndex({ accountStatus: 1 });

        // Prevents duplicate meal records for the same user/date/type
        // at the database level, backstopping the application-level
        // check already done in POST /meals/on.
        await mealCollection.createIndex(
            { email: 1, date: 1, mealType: 1 },
            { unique: true }
        );
        await mealCollection.createIndex({ date: 1 });
        await mealCollection.createIndex({ status: 1 });

        await paymentCollection.createIndex({ userEmail: 1, paymentDate: 1 });
        await paymentCollection.createIndex({ paymentDate: 1 });
        await paymentCollection.createIndex({ status: 1 });

        await holidayCollection.createIndex({ date: 1 }, { unique: true });

        await financialTransactionCollection.createIndex({
            email: 1,
            date: 1,
        });
        await financialTransactionCollection.createIndex({ type: 1 });
        await financialTransactionCollection.createIndex({ date: 1 });

        await securityDepositCollection.createIndex(
            { email: 1 },
            { unique: true }
        );

        await auditLogCollection.createIndex({ timestamp: -1 });
        await auditLogCollection.createIndex({ entityType: 1 });
        await auditLogCollection.createIndex({ performedBy: 1 });

        // ============================================================
        // PHASE 2-12 ROUTES (approvals, deposits, ledger, settlement,
        // reports, dashboard, audit logs, settings)
        // ============================================================

        mountPhase2Routes({
            app,
            collections,
            middleware: {
                verifyFirebaseToken,
                verifyAdmin,
                verifySameUserOrAdmin,
            },
            businessRules,
            auditService,
            reportService,
        });

        // ============================================================
        // MONGODB PING
        // ============================================================

        await db.command({ ping: 1 });

        console.log("Successfully connected to MongoDB!");
    } catch (error) {
        console.error("MongoDB connection error:", error);
    }
}

run().catch(console.dir);

// START SERVER

app.listen(port, () => {
    console.log(`CountMyLunch server running on port ${port}`);
});
