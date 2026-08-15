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


// Middleware

app.use(
    cors({
        origin: [
            "http://localhost:5173",
        ],
    })
);

app.use(express.json());


// Root API

app.get("/", (req, res) => {
    res.send("CountMyLunch server is running...");
});


// MongoDB Connection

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

        // Collections


        const userCollection =
            db.collection("users");

        const mealCollection =
            db.collection("meals");

        const paymentCollection =
            db.collection("payments");

        const holidayCollection =
            db.collection("holidays");

        const departmentCollection =
            db.collection("departments");

        const designationCollection =
            db.collection("designations");


        // USERS API



                // Create User
        
        app.post("/users", async (req, res) => {

            try {

                console.log("POST /users called");
                console.log("Received user:", req.body);


                const {
                    name,
                    email,
                } = req.body;


                // Basic validation

                if (!name || !email) {

                    return res.status(400).send({
                        success: false,
                        message:
                            "Name and email are required.",
                    });

                }


                // Check existing user

                const existingUser =
                    await userCollection.findOne({
                        email: email,
                    });


                if (existingUser) {

                    console.log(
                        "User already exists"
                    );

                    return res.send({
                        success: true,
                        message:
                            "User already exists",
                        user: existingUser,
                    });

                }


                // New user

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


                console.log(
                    "Saving user:",
                    newUser
                );


                const result =
                    await userCollection.insertOne(
                        newUser
                    );


                console.log(
                    "MongoDB result:",
                    result
                );


                res.status(201).send({

                    success: true,

                    message:
                        "User created successfully",

                    insertedId:
                        result.insertedId,

                });

            } catch (error) {

                console.error(
                    "POST /users ERROR:",
                    error
                );


                res.status(500).send({

                    success: false,

                    message:
                        "Failed to create user",

                    error:
                        error.message,

                });

            }

        });


        app.get(
            "/users/:email",
            async (req, res) => {

                try {

                    const email =
                        req.params.email;


                    const user =
                        await userCollection.findOne({
                            email: email,
                        });


                    if (!user) {

                        return res.status(404).send({

                            success: false,

                            message:
                                "User not found",

                        });

                    }


                    res.send(user);

                } catch (error) {

                    console.error(error);


                    res.status(500).send({

                        success: false,

                        message:
                            "Failed to get user",

                    });

                }

            }
        );


                // Update User Profile
        
        app.patch(
            "/users/:email",
            async (req, res) => {

                try {

                    const email =
                        req.params.email;

                    const {
                        employeeId,
                        phone,
                        religion,
                        floor,
                        departmentId,
                        designationId,
                    } = req.body;


                    // Required profile fields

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


                    // Check user

                    const existingUser =
                        await userCollection.findOne({
                            email: email,
                        });


                    if (!existingUser) {

                        return res.status(404).send({

                            success: false,

                            message:
                                "User not found",

                        });

                    }


                    // Update profile

                    const updateDoc = {

                        $set: {

                            employeeId:
                                employeeId,

                            phone:
                                phone,

                            religion:
                                religion,

                            floor:
                                floor,

                            departmentId:
                                departmentId,

                            designationId:
                                designationId,

                            profileCompleted:
                                true,

                            updatedAt:
                                new Date(),

                        },

                    };


                    const result =
                        await userCollection.updateOne(
                            {
                                email: email,
                            },
                            updateDoc
                        );


                    res.send({

                        success: true,

                        message:
                            "Profile updated successfully",

                        modifiedCount:
                            result.modifiedCount,

                    });

                } catch (error) {

                    console.error(
                        "PATCH /users/:email ERROR:",
                        error
                    );


                    res.status(500).send({

                        success: false,

                        message:
                            "Failed to update profile",

                        error:
                            error.message,

                    });

                }

            }
        );


        // DEPARTMENT API


        app.get(
            "/departments",
            async (req, res) => {

                try {

                    const departments =
                        await departmentCollection
                            .find({
                                status: "active",
                            })
                            .sort({
                                name: 1,
                            })
                            .toArray();


                    res.send(departments);

                } catch (error) {

                    console.error(
                        "GET /departments ERROR:",
                        error
                    );


                    res.status(500).send({

                        success: false,

                        message:
                            "Failed to get departments",

                    });

                }

            }
        );


        // DESIGNATION API


        app.get(
            "/designations",
            async (req, res) => {

                try {

                    const designations =
                        await designationCollection
                            .find({
                                status: "active",
                            })
                            .sort({
                                name: 1,
                            })
                            .toArray();


                    res.send(designations);

                } catch (error) {

                    console.error(
                        "GET /designations ERROR:",
                        error
                    );


                    res.status(500).send({

                        success: false,

                        message:
                            "Failed to get designations",

                    });

                }

            }
        );

        // Turn on meal
app.post("/meals/on", async (req, res) => {
    try {
        const { email } = req.body;

        if (!email) {
            return res.status(400).send({
                success: false,
                message: "Email is required",
            });
        }

        const user = await userCollection.findOne({
            email: email,
        });

        if (!user) {
            return res.status(404).send({
                success: false,
                message: "User not found",
            });
        }

        if (!user.profileCompleted) {
            return res.status(400).send({
                success: false,
                message: "Complete your profile before turning on meal.",
            });
        }

        const today = new Date();

        const startOfDay = new Date(today);
        startOfDay.setHours(0, 0, 0, 0);

        const endOfDay = new Date(today);
        endOfDay.setHours(23, 59, 59, 999);

        const existingMeal = await mealCollection.findOne({
            email: email,
            date: {
                $gte: startOfDay,
                $lte: endOfDay,
            },
        });

        if (existingMeal) {
            return res.send({
                success: true,
                message: "Meal is already turned on.",
                meal: existingMeal,
            });
        }

        const designation = await designationCollection.findOne({
            _id: new ObjectId(user.designationId),
            status: "active",
        });

        if (!designation) {
            return res.status(400).send({
                success: false,
                message: "Active designation not found.",
            });
        }

        const newMeal = {
            email: user.email,
            userId: user._id,

            date: today,

            status: "on",

            mealRate: designation.mealRate,

            designationId: user.designationId,

            createdAt: today,
            updatedAt: today,
        };

        const result = await mealCollection.insertOne(
            newMeal
        );

        res.send({
            success: true,
            message: "Meal turned on successfully.",
            insertedId: result.insertedId,
            meal: newMeal,
        });

    } catch (error) {
        console.error("POST /meals/on ERROR:", error);

        res.status(500).send({
            success: false,
            message: "Failed to turn on meal.",
            error: error.message,
        });
    }
});

// Get today's meal
app.get("/meals/today/:email", async (req, res) => {
    try {
        const email = req.params.email;

        const today = new Date();

        const startOfDay = new Date(today);
        startOfDay.setHours(0, 0, 0, 0);

        const endOfDay = new Date(today);
        endOfDay.setHours(23, 59, 59, 999);

        const meal = await mealCollection.findOne({
            email: email,
            date: {
                $gte: startOfDay,
                $lte: endOfDay,
            },
        });

        if (!meal) {
            return res.send({
                success: true,
                meal: null,
            });
        }

        res.send({
            success: true,
            meal: meal,
        });

        // Turn off meal
app.patch("/meals/off/:id", async (req, res) => {
    try {
        const id = req.params.id;

        const meal = await mealCollection.findOne({
            _id: new ObjectId(id),
        });

        if (!meal) {
            return res.status(404).send({
                success: false,
                message: "Meal not found.",
            });
        }

        if (meal.status === "off") {
            return res.send({
                success: true,
                message: "Meal is already turned off.",
            });
        }

        const result = await mealCollection.updateOne(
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

        res.send({
            success: true,
            message: "Meal turned off successfully.",
            modifiedCount: result.modifiedCount,
        });

    } catch (error) {
        console.error(
            "PATCH /meals/off ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message: "Failed to turn off meal.",
            error: error.message,
        });
    }
});

// Get recent meals
app.get("/meals/recent/:email", async (req, res) => {
    try {
        const email = req.params.email;

        const meals = await mealCollection
            .find({
                email: email,
                status: "on",
            })
            .sort({
                date: -1,
            })
            .limit(5)
            .toArray();

        res.send({
            success: true,
            meals: meals,
        });

    } catch (error) {
        console.error(
            "GET /meals/recent ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message: "Failed to get recent meals.",
        });
    }
});

// Get current month meal summary
app.get("/meals/monthly/:email", async (req, res) => {
    try {
        const email = req.params.email;

        const now = new Date();

        const startOfMonth = new Date(
            now.getFullYear(),
            now.getMonth(),
            1,
            0,
            0,
            0,
            0
        );

        const startOfNextMonth = new Date(
            now.getFullYear(),
            now.getMonth() + 1,
            1,
            0,
            0,
            0,
            0
        );

        const meals = await mealCollection
            .find({
                email: email,
                status: "on",
                date: {
                    $gte: startOfMonth,
                    $lt: startOfNextMonth,
                },
            })
            .toArray();

        const mealCount = meals.length;

        const totalBill = meals.reduce(
            (total, meal) => {
                return total + Number(meal.mealRate || 0);
            },
            0
        );

        res.send({
            success: true,
            mealCount: mealCount,
            totalBill: totalBill,
        });

    } catch (error) {
        console.error(
            "GET /meals/monthly ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message: "Failed to get monthly meal summary.",
        });
    }
});

// Get dashboard data
app.get("/dashboard/:email", async (req, res) => {
    try {
        const email = req.params.email;

        const user = await userCollection.findOne({
            email: email,
        });

        if (!user) {
            return res.status(404).send({
                success: false,
                message: "User not found",
            });
        }

        const now = new Date();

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

        const todayMeal = await mealCollection.findOne({
            email: email,
            date: {
                $gte: startOfDay,
                $lt: startOfNextDay,
            },
        });

        const monthlyMeals = await mealCollection
            .find({
                email: email,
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

        const recentMeals = await mealCollection
            .find({
                email: email,
                status: "on",
            })
            .sort({
                date: -1,
            })
            .limit(5)
            .toArray();

        const recentPayments = await paymentCollection
            .find({
                email: email,
            })
            .sort({
                date: -1,
            })
            .limit(5)
            .toArray();

        const monthlyMealCount = monthlyMeals.length;

        const monthlyBill = monthlyMeals.reduce(
            (total, meal) => {
                return total + Number(meal.mealRate || 0);
            },
            0
        );

        const paymentResult = await paymentCollection
            .aggregate([
                {
                    $match: {
                        email: email,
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

        const currentBalance =
            totalPaid - monthlyBill;

        res.send({
            success: true,

            user: user,

            todayMeal: todayMeal,

            monthlyMealCount:
                monthlyMealCount,

            monthlyBill:
                monthlyBill,

            currentBalance:
                currentBalance,

            recentMeals:
                recentMeals,

            recentPayments:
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
        });
    }
});

// Create payment
app.post("/payments", async (req, res) => {
    try {
        const {
            email,
            amount,
        } = req.body;

        if (!email || !amount) {
            return res.status(400).send({
                success: false,
                message: "Email and amount are required.",
            });
        }

        const payment = {
            email: email,
            amount: Number(amount),
            status: "paid",
            date: new Date(),
            createdAt: new Date(),
        };

        const result =
            await paymentCollection.insertOne(
                payment
            );

        res.send({
            success: true,
            message: "Payment created successfully.",
            insertedId: result.insertedId,
            payment: payment,
        });

    } catch (error) {
        console.error(
            "POST /payments ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message: "Failed to create payment.",
        });
    }
});

// Get today's meal
app.get("/meals/today/:email", async (req, res) => {
    try {
        const email = req.params.email;

        const now = new Date();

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

        const meal = await mealCollection.findOne({
            email: email,
            date: {
                $gte: startOfDay,
                $lt: startOfNextDay,
            },
        });

        res.send({
            success: true,
            meal: meal || null,
        });

    } catch (error) {
        console.error(error);

        res.status(500).send({
            success: false,
            message: "Failed to get today's meal.",
        });
    }
});

app.post("/meals/on", async (req, res) => {
    try {
        const { email } = req.body;

        if (!email) {
            return res.status(400).send({
                success: false,
                message: "Email is required.",
            });
        }

        const user = await userCollection.findOne({
            email: email,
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
                message: "Please complete your profile first.",
            });
        }

        const now = new Date();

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

        const existingMeal = await mealCollection.findOne({
            email: email,
            date: {
                $gte: startOfDay,
                $lt: startOfNextDay,
            },
        });

        if (existingMeal) {
            if (existingMeal.status === "on") {
                return res.send({
                    success: true,
                    message: "Today's meal is already ON.",
                    meal: existingMeal,
                });
            }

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
                message: "Today's meal turned ON.",
                meal: updatedMeal,
            });
        }

        const newMeal = {
            email: email,
            date: now,
            mealType: "Lunch",
            mealRate: 60,
            status: "on",
            createdAt: now,
            updatedAt: now,
        };

        const result = await mealCollection.insertOne(
            newMeal
        );

        const meal = await mealCollection.findOne({
            _id: result.insertedId,
        });

        res.send({
            success: true,
            message: "Today's meal turned ON.",
            meal: meal,
        });

    } catch (error) {
        console.error(error);

        res.status(500).send({
            success: false,
            message: "Failed to turn on meal.",
        });
    }
});

app.post("/meals/on", async (req, res) => {
    try {
        const { email } = req.body;

        if (!email) {
            return res.status(400).send({
                success: false,
                message: "Email is required.",
            });
        }

        const user = await userCollection.findOne({
            email: email,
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
                message: "Please complete your profile first.",
            });
        }

        const now = new Date();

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

        const existingMeal = await mealCollection.findOne({
            email: email,
            date: {
                $gte: startOfDay,
                $lt: startOfNextDay,
            },
        });

        if (existingMeal) {
            if (existingMeal.status === "on") {
                return res.send({
                    success: true,
                    message: "Today's meal is already ON.",
                    meal: existingMeal,
                });
            }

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
                message: "Today's meal turned ON.",
                meal: updatedMeal,
            });
        }

        const newMeal = {
            email: email,
            date: now,
            mealType: "Lunch",
            mealRate: 60,
            status: "on",
            createdAt: now,
            updatedAt: now,
        };

        const result = await mealCollection.insertOne(
            newMeal
        );

        const meal = await mealCollection.findOne({
            _id: result.insertedId,
        });

        res.send({
            success: true,
            message: "Today's meal turned ON.",
            meal: meal,
        });

    } catch (error) {
        console.error(error);

        res.status(500).send({
            success: false,
            message: "Failed to turn on meal.",
        });
    }
});


    } catch (error) {
        console.error(
            "GET /meals/today ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message: "Failed to get today's meal.",
            error: error.message,
        });
    }
});


// Get meal history
app.get("/meals/history/:email", async (req, res) => {
    try {
        const email = req.params.email;

        const meals = await mealCollection
            .find({
                email: email,
            })
            .sort({
                date: -1,
            })
            .toArray();

        const totalMeals = meals.filter(
            (meal) => meal.status === "on"
        ).length;

        const totalAmount = meals
            .filter((meal) => meal.status === "on")
            .reduce(
                (total, meal) =>
                    total + Number(meal.mealRate || 60),
                0
            );

        res.send({
            success: true,
            meals: meals,
            totalMeals: totalMeals,
            totalAmount: totalAmount,
        });

    } catch (error) {
        console.error(
            "GET /meals/history ERROR:",
            error
        );

        res.status(500).send({
            success: false,
            message: "Failed to get meal history.",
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


app.listen(
    port,
    () => {

        console.log(
            `CountMyLunch server running on port ${port}`
        );

    }
);