const express = require("express");
const cors = require("cors");
require("dotenv").config();

const {
    MongoClient,
    ServerApiVersion,
    ObjectId,
} = require("mongodb");

const app = express();
const port = process.env.PORT || 5000;

app.use(
    cors({
        origin: ["http://localhost:5173"],
    })
);

app.use(express.json());

app.get("/", (req, res) => {
    res.send("CountMyLunch server is running...");
});

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.a46jnic.mongodb.net/?retryWrites=true&w=majority`;

const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    },
});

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

        // USERS

        app.post("/users", async (req, res) => {
            try {
                const { name, email } = req.body;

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
                    name,
                    email,
                    role: "user",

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
                    user: newUser,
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

        app.get("/users", async (req, res) => {
            try {
                const users = await userCollection
                    .find({})
                    .sort({ createdAt: -1 })
                    .toArray();

                res.send({
                    success: true,
                    users,
                });
            } catch (error) {
                console.error("GET /users ERROR:", error);

                res.status(500).send({
                    success: false,
                    message: "Failed to get users.",
                });
            }
        });

        app.get("/users/:email", async (req, res) => {
            try {
                const email = req.params.email;

                const user = await userCollection.findOne({
                    email,
                });

                if (!user) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                res.send({
                    success: true,
                    user,
                });
            } catch (error) {
                console.error("GET /users/:email ERROR:", error);

                res.status(500).send({
                    success: false,
                    message: "Failed to get user.",
                });
            }
        });

        app.patch("/users/:email", async (req, res) => {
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

                const designation =
                    await designationCollection.findOne({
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
        });

        app.patch("/users/role/:id", async (req, res) => {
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

                const result = await userCollection.updateOne(
                    {
                        _id: new ObjectId(id),
                    },
                    {
                        $set: {
                            role,
                            updatedAt: new Date(),
                        },
                    }
                );

                if (result.matchedCount === 0) {
                    return res.status(404).send({
                        success: false,
                        message: "User not found.",
                    });
                }

                res.send({
                    success: true,
                    message: "User role updated successfully.",
                });
            } catch (error) {
                console.error(
                    "PATCH /users/role ERROR:",
                    error
                );

                res.status(500).send({
                    success: false,
                    message: "Failed to update user role.",
                });
            }
        });

        // DEPARTMENTS

        app.get("/departments", async (req, res) => {
            try {
                const departments = await departmentCollection
                    .find({
                        status: "active",
                    })
                    .sort({
                        name: 1,
                    })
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

        app.get("/departments/all", async (req, res) => {
            try {
                const departments = await departmentCollection
                    .find({})
                    .sort({
                        name: 1,
                    })
                    .toArray();

                res.send({
                    success: true,
                    departments,
                });
            } catch (error) {
                console.error(error);

                res.status(500).send({
                    success: false,
                    message: "Failed to get departments.",
                });
            }
        });

        app.post("/departments", async (req, res) => {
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

                const result =
                    await departmentCollection.insertOne(
                        department
                    );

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
        });

        app.patch("/departments/:id", async (req, res) => {
            try {
                const { id } = req.params;
                const { name, status } = req.body;

                if (!ObjectId.isValid(id)) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid department ID.",
                    });
                }

                const updateData = {
                    updatedAt: new Date(),
                };

                if (name !== undefined) {
                    updateData.name = name.trim();
                }

                if (status !== undefined) {
                    updateData.status = status;
                }

                const result =
                    await departmentCollection.updateOne(
                        {
                            _id: new ObjectId(id),
                        },
                        {
                            $set: updateData,
                        }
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
        });

        app.delete("/departments/:id", async (req, res) => {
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

                const result =
                    await departmentCollection.deleteOne({
                        _id: new ObjectId(id),
                    });

                if (result.deletedCount === 0) {
                    return res.status(404).send({
                        success: false,
                        message: "Department not found.",
                    });
                }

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
        });

        // DESIGNATIONS

        app.get("/designations", async (req, res) => {
            try {
                const designations = await designationCollection
                    .find({
                        status: "active",
                    })
                    .sort({
                        name: 1,
                    })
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

        app.get("/designations/all", async (req, res) => {
            try {
                const designations = await designationCollection
                    .find({})
                    .sort({
                        name: 1,
                    })
                    .toArray();

                res.send({
                    success: true,
                    designations,
                });
            } catch (error) {
                console.error(error);

                res.status(500).send({
                    success: false,
                    message: "Failed to get designations.",
                });
            }
        });

        app.post("/designations", async (req, res) => {
            try {
                const { name, mealRate } = req.body;

                if (!name?.trim()) {
                    return res.status(400).send({
                        success: false,
                        message: "Designation name is required.",
                    });
                }

                const designationName = name.trim();

                const existing =
                    await designationCollection.findOne({
                        name: designationName,
                    });

                if (existing) {
                    return res.status(409).send({
                        success: false,
                        message: "Designation already exists.",
                    });
                }

                const designation = {
                    name: designationName,
                    mealRate: Number(mealRate) || 60,
                    status: "active",
                    createdAt: new Date(),
                    updatedAt: new Date(),
                };

                const result =
                    await designationCollection.insertOne(
                        designation
                    );

                res.status(201).send({
                    success: true,
                    message:
                        "Designation created successfully.",
                    insertedId: result.insertedId,
                });
            } catch (error) {
                console.error(error);

                res.status(500).send({
                    success: false,
                    message:
                        "Failed to create designation.",
                });
            }
        });

        app.patch("/designations/:id", async (req, res) => {
            try {
                const { id } = req.params;
                const { name, mealRate, status } = req.body;

                if (!ObjectId.isValid(id)) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid designation ID.",
                    });
                }

                const updateData = {
                    updatedAt: new Date(),
                };

                if (name !== undefined) {
                    updateData.name = name.trim();
                }

                if (mealRate !== undefined) {
                    updateData.mealRate =
                        Number(mealRate) || 60;
                }

                if (status !== undefined) {
                    updateData.status = status;
                }

                const result =
                    await designationCollection.updateOne(
                        {
                            _id: new ObjectId(id),
                        },
                        {
                            $set: updateData,
                        }
                    );

                if (result.matchedCount === 0) {
                    return res.status(404).send({
                        success: false,
                        message: "Designation not found.",
                    });
                }

                res.send({
                    success: true,
                    message:
                        "Designation updated successfully.",
                });
            } catch (error) {
                console.error(error);

                res.status(500).send({
                    success: false,
                    message:
                        "Failed to update designation.",
                });
            }
        });

        app.delete("/designations/:id", async (req, res) => {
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

                const result =
                    await designationCollection.deleteOne({
                        _id: new ObjectId(id),
                    });

                if (result.deletedCount === 0) {
                    return res.status(404).send({
                        success: false,
                        message: "Designation not found.",
                    });
                }

                res.send({
                    success: true,
                    message:
                        "Designation deleted successfully.",
                });
            } catch (error) {
                console.error(error);

                res.status(500).send({
                    success: false,
                    message:
                        "Failed to delete designation.",
                });
            }
        });

        // MEALS

app.post("/meals/on", async (req, res) => {
    try {
        const { email } = req.body;

        if (!email) {
            return res.status(400).send({
                success: false,
                message: "Email is required.",
            });
        }

        const user = await userCollection.findOne({ email });

        if (!user) {
            return res.status(404).send({
                success: false,
                message: "User not found.",
            });
        }

        const now = new Date();

        // ==========================================
        // TODAY'S 11:00 PM DEADLINE
        // ==========================================

        const deadline = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            23,
            0,
            0,
            0
        );

        if (now >= deadline) {
            return res.status(400).send({
                success: false,
                deadlinePassed: true,
                message:
                    "Today's meal change deadline has passed. You can manage the next day's meal after midnight.",
            });
        }

        // ==========================================
        // TARGET = TOMORROW
        // ==========================================

        const startOfTomorrow = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 1
        );

        const startOfDayAfterTomorrow = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 2
        );

        // ==========================================
        // FRIDAY CHECK
        // ==========================================

        const isFriday = startOfTomorrow.getDay() === 5;

        if (isFriday) {
            return res.status(400).send({
                success: false,
                isHoliday: true,
                isFriday: true,
                message:
                    "Tomorrow is Friday. Meal is automatically OFF.",
            });
        }

        // ==========================================
        // ADMIN HOLIDAY CHECK
        // ==========================================

        const holidayDate =
            `${startOfTomorrow.getFullYear()}-${String(
                startOfTomorrow.getMonth() + 1
            ).padStart(2, "0")}-${String(
                startOfTomorrow.getDate()
            ).padStart(2, "0")}`;

        const holiday = await holidayCollection.findOne({
            date: holidayDate,
        });

        if (holiday) {
            return res.status(400).send({
                success: false,
                isHoliday: true,
                isFriday: false,
                holidayName: holiday.name,
                message: `${holiday.name} is a holiday. Tomorrow's meal cannot be turned on.`,
            });
        }

        // ==========================================
        // PROFILE CHECK
        // ==========================================

        if (!user.profileCompleted) {
            return res.status(400).send({
                success: false,
                message:
                    "Please complete your profile first.",
            });
        }

        if (!user.designationId) {
            return res.status(400).send({
                success: false,
                message:
                    "Designation is required before turning on meal.",
            });
        }

        const designation =
            await designationCollection.findOne({
                _id: new ObjectId(user.designationId),
                status: "active",
            });

        if (!designation) {
            return res.status(400).send({
                success: false,
                message:
                    "Your designation is no longer active.",
            });
        }

        // ==========================================
        // FIND TOMORROW'S MEAL
        // ==========================================

        const existingMeal =
            await mealCollection.findOne({
                email,
                date: {
                    $gte: startOfTomorrow,
                    $lt: startOfDayAfterTomorrow,
                },
            });

        // Already ON
        if (existingMeal?.status === "on") {
            return res.send({
                success: true,
                message:
                    "Tomorrow's meal is already ON.",
                meal: existingMeal,
            });
        }

        // Existing OFF -> ON
        if (existingMeal) {
            await mealCollection.updateOne(
                {
                    _id: existingMeal._id,
                },
                {
                    $set: {
                        status: "on",
                        updatedAt: new Date(),
                    },
                }
            );

            const updatedMeal =
                await mealCollection.findOne({
                    _id: existingMeal._id,
                });

            return res.send({
                success: true,
                message:
                    "Tomorrow's meal turned ON successfully.",
                meal: updatedMeal,
            });
        }

        // ==========================================
        // CREATE TOMORROW'S MEAL
        // ==========================================

        const meal = {
            email,
            userId: user._id,
            date: startOfTomorrow,
            mealType: "Lunch",
            mealRate:
                Number(designation.mealRate) || 60,
            designationId: user.designationId,
            status: "on",
            createdAt: new Date(),
            updatedAt: new Date(),
        };

        const result =
            await mealCollection.insertOne(meal);

        const savedMeal =
            await mealCollection.findOne({
                _id: result.insertedId,
            });

        res.send({
            success: true,
            message:
                "Tomorrow's meal turned ON successfully.",
            meal: savedMeal,
        });
    } catch (error) {
        console.error(
            "POST /meals/on ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message:
                "Failed to turn on tomorrow's meal.",
            error: error.message,
        });
    }
});

app.get("/meals/tomorrow/:email", async (req, res) => {
    try {
        const { email } = req.params;

        const now = new Date();

        // ==========================================
        // TOMORROW
        // ==========================================

        const startOfTomorrow = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 1
        );

        const startOfDayAfterTomorrow = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 2
        );

        // ==========================================
        // DEADLINE
        // ==========================================

        const deadline = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            23,
            0,
            0,
            0
        );

        const deadlinePassed = now >= deadline;

        // ==========================================
        // FRIDAY
        // ==========================================

        const isFriday =
            startOfTomorrow.getDay() === 5;

        // ==========================================
        // HOLIDAY
        // ==========================================

        const holidayDate =
            `${startOfTomorrow.getFullYear()}-${String(
                startOfTomorrow.getMonth() + 1
            ).padStart(2, "0")}-${String(
                startOfTomorrow.getDate()
            ).padStart(2, "0")}`;

        const holiday =
            await holidayCollection.findOne({
                date: holidayDate,
            });

        const isHoliday =
            isFriday || !!holiday;

        // ==========================================
        // FIND TOMORROW'S MEAL
        // ==========================================

        const meal =
            await mealCollection.findOne({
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
            isFriday,

            holidayName:
                holiday?.name || "",

            targetDate: startOfTomorrow,

            deadlinePassed,

            canChange:
                !deadlinePassed && !isHoliday,
        });
    } catch (error) {
        console.error(
            "GET /meals/tomorrow ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message:
                "Failed to get tomorrow's meal.",
        });
    }
});
app.patch("/meals/off/:id", async (req, res) => {
    try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
            return res.status(400).send({
                success: false,
                message: "Invalid meal ID.",
            });
        }

        const now = new Date();

        // ==========================================
        // 11:00 PM DEADLINE
        // ==========================================

        const deadline = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            23,
            0,
            0,
            0
        );

        if (now >= deadline) {
            return res.status(400).send({
                success: false,
                deadlinePassed: true,
                message:
                    "Today's meal change deadline has passed. You cannot change tomorrow's meal now.",
            });
        }

        // ==========================================
        // TOMORROW
        // ==========================================

        const startOfTomorrow = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 1
        );

        const startOfDayAfterTomorrow = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 2
        );

        // ==========================================
        // FRIDAY
        // ==========================================

        if (startOfTomorrow.getDay() === 5) {
            return res.status(400).send({
                success: false,
                isHoliday: true,
                isFriday: true,
                message:
                    "Tomorrow is Friday. Meal is automatically OFF.",
            });
        }

        // ==========================================
        // ADMIN HOLIDAY
        // ==========================================

        const holidayDate =
            `${startOfTomorrow.getFullYear()}-${String(
                startOfTomorrow.getMonth() + 1
            ).padStart(2, "0")}-${String(
                startOfTomorrow.getDate()
            ).padStart(2, "0")}`;

        const holiday =
            await holidayCollection.findOne({
                date: holidayDate,
            });

        if (holiday) {
            return res.status(400).send({
                success: false,
                isHoliday: true,
                isFriday: false,
                holidayName: holiday.name,
                message:
                    `${holiday.name} is a holiday. Tomorrow's meal is automatically OFF.`,
            });
        }

        // ==========================================
        // FIND MEAL
        // ==========================================

        const meal =
            await mealCollection.findOne({
                _id: new ObjectId(id),
            });

        if (!meal) {
            return res.status(404).send({
                success: false,
                message: "Meal not found.",
            });
        }

        // ==========================================
        // ENSURE THIS IS TOMORROW'S MEAL
        // ==========================================

        if (
            meal.date < startOfTomorrow ||
            meal.date >= startOfDayAfterTomorrow
        ) {
            return res.status(400).send({
                success: false,
                message:
                    "Only tomorrow's meal can be changed.",
            });
        }

        // ==========================================
        // ALREADY OFF
        // ==========================================

        if (meal.status === "off") {
            return res.send({
                success: true,
                message:
                    "Tomorrow's meal is already OFF.",
                meal,
            });
        }

        // ==========================================
        // TURN OFF
        // ==========================================

        await mealCollection.updateOne(
            {
                _id: new ObjectId(id),
            },
            {
                $set: {
                    status: "off",
                    updatedAt: new Date(),
                },
            }
        );

        const updatedMeal =
            await mealCollection.findOne({
                _id: new ObjectId(id),
            });

        res.send({
            success: true,
            message:
                "Tomorrow's meal turned OFF successfully.",
            meal: updatedMeal,
        });
    } catch (error) {
        console.error(
            "PATCH /meals/off ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message:
                "Failed to turn off tomorrow's meal.",
        });
    }
});
        app.get(
            "/meals/recent/:email",
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const meals =
                        await mealCollection
                            .find({
                                email,
                                status: "on",
                            })
                            .sort({
                                date: -1,
                            })
                            .limit(5)
                            .toArray();

                    res.send({
                        success: true,
                        meals,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message:
                            "Failed to get recent meals.",
                    });
                }
            }
        );

        app.get(
            "/meals/history/:email",
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const meals =
                        await mealCollection
                            .find({
                                email,
                            })
                            .sort({
                                date: -1,
                            })
                            .toArray();

                    const activeMeals =
                        meals.filter(
                            (meal) =>
                                meal.status === "on"
                        );

                    const totalMeals =
                        activeMeals.length;

                    const totalAmount =
                        activeMeals.reduce(
                            (total, meal) =>
                                total +
                                Number(
                                    meal.mealRate || 60
                                ),
                            0
                        );

                    res.send({
                        success: true,
                        meals,
                        totalMeals,
                        totalAmount,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message:
                            "Failed to get meal history.",
                    });
                }
            }
        );

        app.get(
            "/meals/monthly/:email",
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const now = new Date();

                    const startOfMonth =
                        new Date(
                            now.getFullYear(),
                            now.getMonth(),
                            1
                        );

                    const startOfNextMonth =
                        new Date(
                            now.getFullYear(),
                            now.getMonth() + 1,
                            1
                        );

                    const meals =
                        await mealCollection
                            .find({
                                email,
                                status: "on",
                                date: {
                                    $gte: startOfMonth,
                                    $lt: startOfNextMonth,
                                },
                            })
                            .toArray();

                    const mealCount =
                        meals.length;

                    const totalBill =
                        meals.reduce(
                            (total, meal) =>
                                total +
                                Number(
                                    meal.mealRate || 0
                                ),
                            0
                        );

                    res.send({
                        success: true,
                        mealCount,
                        totalBill,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message:
                            "Failed to get monthly meal summary.",
                    });
                }
            }
        );

        // PAYMENTS

        app.post(
            "/admin/payments",
            async (req, res) => {
                try {
                    const {
                        userEmail,
                        amount,
                        paymentDate,
                        addedBy,
                    } = req.body;

                    const numericAmount =
                        Number(amount);

                    if (
                        !userEmail ||
                        !numericAmount ||
                        numericAmount <= 0
                    ) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "User email and valid amount are required.",
                        });
                    }

                    const user =
                        await userCollection.findOne({
                            email: userEmail,
                        });

                    if (!user) {
                        return res.status(404).send({
                            success: false,
                            message:
                                "User not found.",
                        });
                    }

                    const payment = {
                        userEmail,
                        amount: numericAmount,
                        paymentMethod: "cash",
                        status: "paid",
                        paymentDate:
                            paymentDate
                                ? new Date(paymentDate)
                                : new Date(),
                        addedBy:
                            addedBy || "admin",
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    };

                    const result =
                        await paymentCollection.insertOne(
                            payment
                        );

                    res.status(201).send({
                        success: true,
                        message:
                            "Payment added successfully.",
                        payment: {
                            ...payment,
                            _id: result.insertedId,
                        },
                    });
                } catch (error) {
                    console.error(
                        "POST /admin/payments ERROR:",
                        error
                    );

                    res.status(500).send({
                        success: false,
                        message:
                            "Failed to add payment.",
                    });
                }
            }
        );

        app.get(
            "/admin/payments",
            async (req, res) => {
                try {
                    const payments =
                        await paymentCollection
                            .find({})
                            .sort({
                                paymentDate: -1,
                            })
                            .toArray();

                    res.send({
                        success: true,
                        payments,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message:
                            "Failed to get payments.",
                    });
                }
            }
        );

        app.get(
            "/payments/:email",
            async (req, res) => {
                try {
                    const email = req.params.email;

                    const payments =
                        await paymentCollection
                            .find({
                                userEmail: email,
                            })
                            .sort({
                                paymentDate: -1,
                            })
                            .toArray();

                    const totalPaid =
                        payments
                            .filter(
                                (payment) =>
                                    payment.status ===
                                    "paid"
                            )
                            .reduce(
                                (total, payment) =>
                                    total +
                                    Number(
                                        payment.amount ||
                                            0
                                    ),
                                0
                            );

                    res.send({
                        success: true,
                        payments,
                        totalPaid,
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message:
                            "Failed to get payment history.",
                    });
                }
            }
        );

        app.patch(
            "/admin/payments/:id",
            async (req, res) => {
                try {
                    const { id } = req.params;
                    const {
                        amount,
                        paymentDate,
                    } = req.body;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "Invalid payment ID.",
                        });
                    }

                    const numericAmount =
                        Number(amount);

                    if (
                        !numericAmount ||
                        numericAmount <= 0
                    ) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "Valid amount is required.",
                        });
                    }

                    const result =
                        await paymentCollection.updateOne(
                            {
                                _id: new ObjectId(id),
                            },
                            {
                                $set: {
                                    amount:
                                        numericAmount,
                                    paymentDate:
                                        paymentDate
                                            ? new Date(
                                                  paymentDate
                                              )
                                            : new Date(),
                                    updatedAt:
                                        new Date(),
                                },
                            }
                        );

                    if (
                        result.matchedCount ===
                        0
                    ) {
                        return res.status(404).send({
                            success: false,
                            message:
                                "Payment not found.",
                        });
                    }

                    res.send({
                        success: true,
                        message:
                            "Payment updated successfully.",
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message:
                            "Failed to update payment.",
                    });
                }
            }
        );

        app.delete(
            "/admin/payments/:id",
            async (req, res) => {
                try {
                    const { id } = req.params;

                    if (!ObjectId.isValid(id)) {
                        return res.status(400).send({
                            success: false,
                            message:
                                "Invalid payment ID.",
                        });
                    }

                    const result =
                        await paymentCollection.deleteOne(
                            {
                                _id: new ObjectId(
                                    id
                                ),
                            }
                        );

                    if (
                        result.deletedCount ===
                        0
                    ) {
                        return res.status(404).send({
                            success: false,
                            message:
                                "Payment not found.",
                        });
                    }

                    res.send({
                        success: true,
                        message:
                            "Payment deleted successfully.",
                    });
                } catch (error) {
                    console.error(error);

                    res.status(500).send({
                        success: false,
                        message:
                            "Failed to delete payment.",
                    });
                }
            }
        );

        // DASHBOARD

       app.get("/dashboard/:email", async (req, res) => {
    try {
        const email = req.params.email;

        const user = await userCollection.findOne({
            email,
        });

        if (!user) {
            return res.status(404).send({
                success: false,
                message: "User not found.",
            });
        }

        const now = new Date();

        // =========================
        // TODAY
        // =========================

        const startOfDay = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate()
        );

        const startOfNextDay = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate() + 1
        );

        // =========================
        // CURRENT MONTH
        // =========================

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

        // =========================
        // TODAY'S MEAL
        // =========================

        const todayMeal = await mealCollection.findOne({
            email,
            date: {
                $gte: startOfDay,
                $lt: startOfNextDay,
            },
        });

        const todayMealStatus =
            todayMeal?.status === "on"
                ? "on"
                : "off";

        // =========================
        // MONTHLY MEALS
        // =========================

        const monthlyMeals =
            await mealCollection
                .find({
                    email,
                    status: "on",
                    date: {
                        $gte: startOfMonth,
                        $lt: startOfNextMonth,
                    },
                })
                .sort({
                    date: -1,
                })
                .toArray();

        // =========================
        // RECENT MEALS
        // =========================

        const recentMeals =
            await mealCollection
                .find({
                    email,
                    status: "on",
                })
                .sort({
                    date: -1,
                })
                .limit(5)
                .toArray();

        // =========================
        // RECENT PAYMENTS
        // =========================

        const recentPayments =
            await paymentCollection
                .find({
                    userEmail: email,
                    status: "paid",
                })
                .sort({
                    paymentDate: -1,
                })
                .limit(5)
                .toArray();

        // =========================
        // MONTHLY BILL
        // =========================

        const monthlyMealCount =
            monthlyMeals.length;

        const monthlyBill =
            monthlyMeals.reduce(
                (total, meal) =>
                    total +
                    Number(meal.mealRate || 0),
                0
            );

        // =========================
        // TOTAL PAID
        // =========================

        const paymentResult =
            await paymentCollection
                .aggregate([
                    {
                        $match: {
                            userEmail: email,
                            status: "paid",
                        },
                    },
                    {
                        $group: {
                            _id: null,
                            totalPaid: {
                                $sum: "$amount",
                            },
                        },
                    },
                ])
                .toArray();

        const totalPaid =
            paymentResult[0]?.totalPaid || 0;

        // =========================
        // CURRENT BALANCE
        // =========================

        const currentBalance =
            totalPaid - monthlyBill;

        // =========================
        // RESPONSE
        // =========================

        res.send({
            success: true,

            user,

            // Today's actual meal
            todayMeal,
            todayMealStatus,

            // Monthly
            monthlyMealCount,
            monthlyBill,

            // Payment
            totalPaid,
            currentBalance,

            // Recent data
            recentMeals,
            recentPayments,
        });
    } catch (error) {
        console.error(
            "GET /dashboard ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message: "Failed to load dashboard.",
            error: error.message,
        });
    }
});
        // HOLIDAYS

// Get all holidays
app.get("/holidays", async (req, res) => {
    try {
        const holidays = await holidayCollection
            .find({})
            .sort({
                date: 1,
            })
            .toArray();

        res.send({
            success: true,
            holidays,
        });
    } catch (error) {
        console.error("GET /holidays ERROR:", error);

        res.status(500).send({
            success: false,
            message: "Failed to get holidays.",
        });
    }
});


// Add holiday
app.post("/holidays", async (req, res) => {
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

        // Friday cannot be added manually
        const [year, month, day] = holidayDate
            .split("-")
            .map(Number);

        const checkDate = new Date(
            year,
            month - 1,
            day
        );

        if (checkDate.getDay() === 5) {
            return res.status(400).send({
                success: false,
                message:
                    "Friday is already an automatic holiday.",
            });
        }

        const existingHoliday =
            await holidayCollection.findOne({
                date: holidayDate,
            });

        if (existingHoliday) {
            return res.status(409).send({
                success: false,
                message: "Holiday already exists for this date.",
            });
        }

        const holiday = {
            date: holidayDate,
            name: holidayName,
            createdAt: new Date(),
            updatedAt: new Date(),
        };

        const result =
            await holidayCollection.insertOne(holiday);

        res.status(201).send({
            success: true,
            message: "Holiday added successfully.",
            holiday: {
                ...holiday,
                _id: result.insertedId,
            },
        });
    } catch (error) {
        console.error("POST /holidays ERROR:", error);

        res.status(500).send({
            success: false,
            message: "Failed to add holiday.",
        });
    }
});


// Delete holiday
app.delete("/holidays/:id", async (req, res) => {
    try {
        const { id } = req.params;

        if (!ObjectId.isValid(id)) {
            return res.status(400).send({
                success: false,
                message: "Invalid holiday ID.",
            });
        }

        const result =
            await holidayCollection.deleteOne({
                _id: new ObjectId(id),
            });

        if (result.deletedCount === 0) {
            return res.status(404).send({
                success: false,
                message: "Holiday not found.",
            });
        }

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
});


        await client
            .db("admin")
            .command({
                ping: 1,
            });

        console.log(
            "Successfully connected to MongoDB!"
        );
    } catch (error) {
        console.error(
            "MongoDB connection error:",
            error
        );
    }
}

run().catch(console.dir);

app.listen(port, () => {
    console.log(
        `CountMyLunch server running on port ${port}`
    );
});