const { ObjectId } = require("mongodb");

// ================================
// PURE DATE HELPERS
// ================================

function getDateString(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
        2,
        "0"
    )}-${String(date.getDate()).padStart(2, "0")}`;
}

function getStartOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function getStartOfNextDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
}

function getTomorrow(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
}

function isFriday(date) {
    return date.getDay() === 5;
}

/**
 * createBusinessRules
 *
 * Factory that binds the shared business-rule functions to live MongoDB
 * collections. Every endpoint that needs to know "is this meal
 * countable", "what's this user's monthly bill", "can this user manage
 * tomorrow's meal", etc. should call through here instead of
 * re-implementing the logic -- this is the single source of truth spec
 * section 48 asks for.
 */
function createBusinessRules(collections) {
    const {
        userCollection,
        mealCollection,
        holidayCollection,
        paymentCollection,
        departmentCollection,
        designationCollection,
        securityDepositCollection,
        financialTransactionCollection,
    } = collections;

    /**
     * isHoliday(date)
     * Friday counts as a holiday automatically. Otherwise checks the
     * admin-configured holiday collection by exact date string.
     */
    async function isHoliday(date) {
        if (isFriday(date)) {
            return { isHoliday: true, isFriday: true, holidayName: "" };
        }

        const dateString = getDateString(date);

        const holiday = await holidayCollection.findOne({
            date: dateString,
        });

        return {
            isHoliday: !!holiday,
            isFriday: false,
            holidayName: holiday?.name || "",
        };
    }

    /**
     * getHolidayDateSet(startDate, endDate)
     * Bulk-fetches holiday date strings in a range for efficient
     * filtering of many meals at once (avoids N+1 queries in reports).
     */
    async function getHolidayDateSet(startDate, endDate) {
        const query = {};

        if (startDate || endDate) {
            query.date = {};

            if (startDate) query.date.$gte = getDateString(startDate);
            if (endDate) query.date.$lte = getDateString(endDate);
        }

        const holidays = await holidayCollection.find(query).toArray();

        return new Set(holidays.map((holiday) => holiday.date));
    }

    /**
     * canManageTomorrowMeal(user, now)
     *
     * Checks every gate from spec section 17/19: approval status, meal
     * access, profile completion, active department/designation,
     * deadline, target-day Friday/holiday status, and any meal-facility
     * closure that would make tomorrow unreachable.
     *
     * Returns { allowed, reason, targetDate } -- reason is a
     * human-readable message safe to show directly to the user.
     */
    async function canManageTomorrowMeal(user, now = new Date()) {
        if (!user) {
            return { allowed: false, reason: "User not found." };
        }

        if (
            user.accountStatus !== "approved" ||
            user.approvalStatus !== "approved" ||
            user.mealAccess !== true
        ) {
            return {
                allowed: false,
                reason:
                    "Your account is waiting for administrator approval.",
            };
        }

        if (!user.profileCompleted) {
            return {
                allowed: false,
                reason: "Your profile is incomplete.",
            };
        }

        if (!user.departmentId || !ObjectId.isValid(user.departmentId)) {
            return {
                allowed: false,
                reason: "Your department is not set.",
            };
        }

        const department = await departmentCollection.findOne({
            _id: new ObjectId(user.departmentId),
            status: "active",
        });

        if (!department) {
            return {
                allowed: false,
                reason: "Your department is not active.",
            };
        }

        if (!user.designationId || !ObjectId.isValid(user.designationId)) {
            return {
                allowed: false,
                reason: "Your designation is not set.",
            };
        }

        const designation = await designationCollection.findOne({
            _id: new ObjectId(user.designationId),
            status: "active",
        });

        if (!designation) {
            return {
                allowed: false,
                reason: "Your designation is not active.",
            };
        }

        if (
            user.mealFacilityStatus === "inactive" ||
            user.mealFacilityEndDate
        ) {
            return {
                allowed: false,
                reason: "Your meal facility is currently inactive.",
            };
        }

        if (now.getHours() >= 23) {
            return {
                allowed: false,
                reason:
                    "Meal changes are closed after 11:00 PM. You can only manage tomorrow's meal before 11:00 PM.",
                deadlinePassed: true,
            };
        }

        const targetDate = getTomorrow(now);
        const holidayCheck = await isHoliday(targetDate);

        if (holidayCheck.isFriday) {
            return {
                allowed: false,
                reason: "Tomorrow is a Friday. Lunch is unavailable.",
                isFriday: true,
                targetDate,
            };
        }

        if (holidayCheck.isHoliday) {
            return {
                allowed: false,
                reason: `${
                    holidayCheck.holidayName || "Tomorrow"
                } is a company holiday.`,
                isHoliday: true,
                targetDate,
            };
        }

        return {
            allowed: true,
            reason: "",
            targetDate,
            designation,
        };
    }

    /**
     * getCountableMeals(email, startDate, endDate)
     *
     * THE canonical meal-counting function (spec section 20). Every
     * dashboard, history view, billing calculation, and report MUST
     * route through this instead of re-filtering meals independently,
     * or the numbers will eventually drift apart.
     *
     * Rules applied:
     *   1. Only status: "on" meals count.
     *   2. Fridays are excluded even if a record exists.
     *   3. Admin holidays are excluded even if a record exists.
     *   4. Meals after a facility closure date are excluded.
     *
     * Returns the array of valid meal documents (each carries its own
     * historical mealRate -- callers must NOT recompute using today's
     * designation rate).
     */
    async function getCountableMeals(email, startDate, endDate) {
        const query = { email, status: "on" };

        if (startDate || endDate) {
            query.date = {};
            if (startDate) query.date.$gte = startDate;
            if (endDate) query.date.$lte = endDate;
        }

        const meals = await mealCollection
            .find(query)
            .sort({ date: 1 })
            .toArray();

        if (meals.length === 0) return [];

        const holidayDates = await getHolidayDateSet(startDate, endDate);

        const user = await userCollection.findOne({ email });
        const closureDate = user?.mealFacilityEndDate
            ? new Date(user.mealFacilityEndDate)
            : null;

        return meals.filter((meal) => {
            const mealDate = new Date(meal.date);

            if (isFriday(mealDate)) return false;
            if (holidayDates.has(getDateString(mealDate))) return false;

            if (closureDate && mealDate > closureDate) return false;

            return true;
        });
    }

    /**
     * calculateMonthlyBill(email, year, month)
     *
     * Sums each countable meal's OWN stored mealRate (never today's
     * designation rate -- spec section 13/21).
     */
    async function calculateMonthlyBill(email, year, month) {
        const startOfMonth = new Date(year, month - 1, 1);
        const startOfNextMonth = new Date(year, month, 1);

        const validMeals = await getCountableMeals(
            email,
            startOfMonth,
            new Date(startOfNextMonth.getTime() - 1)
        );

        const mealCount = validMeals.length;

        const totalBill = validMeals.reduce(
            (total, meal) => total + Number(meal.mealRate || 0),
            0
        );

        return { mealCount, totalBill, meals: validMeals };
    }

    /**
     * calculateOutstandingBalance(email, asOfDate)
     *
     * Ledger-based due-amount calculation (spec section 22):
     *
     *   Due = OpeningBalance + CurrentMonthMealExpense
     *         - PaidAdvance - Adjustments
     *
     * OpeningBalance: sum of FinancialTransaction records of type
     *   "opening_balance" for this user (positive = user owes money,
     *   negative = user is in credit).
     * CurrentMonthMealExpense: countable meals for the current
     *   calendar month, summed from their own stored mealRate.
     * PaidAdvance: sum of "paid" payments (meal_payment type in the
     *   payment collection).
     * Adjustments: sum of manual_adjustment / deposit_adjustment
     *   transactions applied against the meal bill (negative values
     *   reduce what's due).
     *
     * A positive result means the user owes the company; a negative
     * result means the user is in credit.
     */
    async function calculateOutstandingBalance(email, asOfDate = new Date()) {
        const openingBalanceAgg = await financialTransactionCollection
            .aggregate([
                {
                    $match: {
                        email,
                        type: "opening_balance",
                    },
                },
                { $group: { _id: null, total: { $sum: "$amount" } } },
            ])
            .toArray();

        const openingBalance = openingBalanceAgg[0]?.total || 0;

        const { totalBill: currentMonthExpense, mealCount } =
            await calculateMonthlyBill(
                email,
                asOfDate.getFullYear(),
                asOfDate.getMonth() + 1
            );

        const paidResult = await paymentCollection
            .aggregate([
                { $match: { userEmail: email, status: "paid" } },
                { $group: { _id: null, total: { $sum: "$amount" } } },
            ])
            .toArray();

        const paidAdvance = paidResult[0]?.total || 0;

        const adjustmentAgg = await financialTransactionCollection
            .aggregate([
                {
                    $match: {
                        email,
                        type: {
                            $in: ["manual_adjustment", "deposit_adjustment"],
                        },
                    },
                },
                { $group: { _id: null, total: { $sum: "$amount" } } },
            ])
            .toArray();

        const adjustments = adjustmentAgg[0]?.total || 0;

        const dueAmount =
            openingBalance + currentMonthExpense - paidAdvance - adjustments;

        return {
            openingBalance,
            currentMonthExpense,
            currentMonthMealCount: mealCount,
            paidAdvance,
            adjustments,
            dueAmount,
        };
    }

    /**
     * calculateSecurityDepositBalance(email)
     *
     * Reads the SecurityDeposit ledger doc for this user. Never derives
     * required/paid/refunded amounts from anywhere else -- deposits are
     * admin-controlled explicitly, per spec section 7.
     */
    async function calculateSecurityDepositBalance(email) {
        const deposit = await securityDepositCollection.findOne({ email });

        if (!deposit) {
            return {
                requiredAmount: 0,
                paidAmount: 0,
                adjustedAmount: 0,
                refundedAmount: 0,
                remainingAmount: 0,
                status: "pending",
            };
        }

        const remainingAmount =
            (deposit.paidAmount || 0) -
            (deposit.adjustedAmount || 0) -
            (deposit.refundedAmount || 0);

        return {
            requiredAmount: deposit.requiredAmount || 0,
            paidAmount: deposit.paidAmount || 0,
            adjustedAmount: deposit.adjustedAmount || 0,
            refundedAmount: deposit.refundedAmount || 0,
            remainingAmount,
            status: deposit.status || "pending",
        };
    }

    /**
     * calculateFinalSettlement(email, closureDate)
     *
     * Read-only preview of what closing a user's meal facility would
     * produce (spec sections 8/49). Does NOT write anything -- callers
     * that want to commit the settlement do so explicitly with the
     * admin's chosen adjustment amount (never auto-assumed, per spec
     * section 7).
     */
    async function calculateFinalSettlement(email, closureDate) {
        const closure = new Date(closureDate);

        const now = new Date();
        const startOfYear = new Date(now.getFullYear(), 0, 1);

        // Final bill = all countable meals from account start through
        // closure date. We use the start of the current calendar year
        // as a practical lower bound for "all meals" since the meal
        // collection has no explicit account-start marker; this keeps
        // settlement calculations bounded and fast. Sites operating
        // across a year boundary should run settlement promptly after
        // year-end billing closes.
        const validMeals = await getCountableMeals(
            email,
            startOfYear,
            closure
        );

        const finalMealCount = validMeals.length;

        const finalMealBill = validMeals.reduce(
            (total, meal) => total + Number(meal.mealRate || 0),
            0
        );

        const balance = await calculateOutstandingBalance(email, closure);

        const deposit = await calculateSecurityDepositBalance(email);

        return {
            email,
            closureDate: closure,
            finalMealCount,
            finalMealBill,
            openingBalance: balance.openingBalance,
            paidAdvance: balance.paidAdvance,
            outstandingAmount: balance.dueAmount,
            securityDeposit: deposit,
        };
    }

    return {
        getDateString,
        getStartOfDay,
        getStartOfNextDay,
        getTomorrow,
        isFriday,
        isHoliday,
        getHolidayDateSet,
        canManageTomorrowMeal,
        getCountableMeals,
        calculateMonthlyBill,
        calculateOutstandingBalance,
        calculateSecurityDepositBalance,
        calculateFinalSettlement,
    };
}

module.exports = {
    createBusinessRules,
    getDateString,
    getStartOfDay,
    getStartOfNextDay,
    getTomorrow,
    isFriday,
};
