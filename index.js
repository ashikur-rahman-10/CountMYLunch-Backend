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
        origin: [
            "http://localhost:5173",
        ],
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


        // =========================
        // Users APIP
        // =========================

        app.post("/users", async (req, res) => {
            try {
                console.log("POST /users called");
                console.log("Received user:", req.body);

                const {
                    name,
                    email
                } = req.body;

                const existingUser = await userCollection.findOne({
                    email: email,
                });

                if (existingUser) {
                    console.log("User already exists");

                    return res.send({
                        success: true,
                        message: "User already exists",
                        user: existingUser,
                    });
                }

                const newUser = {
                    name,
                    email,
                    role: "user",

                    profileCompleted: false,

                    createdAt: new Date(),
                    updatedAt: new Date(),
                };

                console.log("Saving user:", newUser);

                const result = await userCollection.insertOne(newUser);

                console.log("MongoDB result:", result);

                res.send({
                    success: true,
                    message: "User created successfully",
                    insertedId: result.insertedId,
                });

            } catch (error) {
                console.error("POST /users ERROR:", error);

                res.status(500).send({
                    success: false,
                    message: "Failed to create user",
                    error: error.message,
                });
            }
        });

        // =========================
        // Get User by Email
        // =========================

        app.get("/users/:email", async (req, res) => {
            try {
                const email = req.params.email;

                const user = await userCollection.findOne({
                    email: email,
                });

                if (!user) {
                    return res.status(404).send({
                        message: "User not found",
                    });
                }

                res.send(user);

            } catch (error) {
                console.error(error);

                res.status(500).send({
                    message: "Failed to get user",
                });
            }
        });

        // Get active departments
        app.get("/departments", async (req, res) => {
            try {
                const departments = await departmentCollection
                    .find({
                        status: "active"
                    })
                    .sort({
                        name: 1
                    })
                    .toArray();

                res.send(departments);

            } catch (error) {
                console.error(error);

                res.status(500).send({
                    message: "Failed to get departments",
                });
            }
        });

        // Get active designations
        app.get("/designations", async (req, res) => {
            try {
                const designations = await designationCollection
                    .find({
                        status: "active"
                    })
                    .sort({
                        name: 1
                    })
                    .toArray();

                res.send(designations);

            } catch (error) {
                console.error(error);

                res.status(500).send({
                    message: "Failed to get designations",
                });
            }
        });





        await client.db("admin").command({
            ping: 1
        });

        console.log(
            "Successfully connected to MongoDB!"
        );

    } catch (error) {
        console.error(error);
    }
}

run().catch(console.dir);

app.listen(port, () => {
    console.log(`CountMyLunch server running on port ${port}`);
});