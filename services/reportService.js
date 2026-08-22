const { ObjectId } = require("mongodb");

function createReportService(collections, businessRules) {
    const {
        userCollection,
        mealCollection,
        departmentCollection,
        designationCollection,
        holidayCollection,
    } = collections;

    const { isFriday, getDateString } = businessRules;

    /**
     * Resolves department/designation filters (which may be names or
     * ids from the query string) down to a set of matching user
     * criteria, and builds the base employee list with joined
     * department/designation/security-deposit info.
     */
    async function getFilteredEmployees(filters = {}) {
        const {
            department,
            designation,
            officeStation,
            religion,
            search,
        } = filters;

        const userQuery = {};

        if (officeStation) {
            userQuery.floor = officeStation;
        }

        if (religion) {
            userQuery.religion = religion;
        }

        if (search) {
            const regex = new RegExp(search.trim(), "i");
            userQuery.$or = [
                { name: regex },
                { employeeId: regex },
                { email: regex },
            ];
        }

        if (department && ObjectId.isValid(department)) {
            userQuery.departmentId = department;
        }

        if (designation && ObjectId.isValid(designation)) {
            userQuery.designationId = designation;
        }

        const users = await userCollection
            .find(userQuery)
            .sort({ name: 1 })
            .toArray();

        const departments = await departmentCollection.find({}).toArray();
        const designations = await designationCollection.find({}).toArray();

        const departmentMap = new Map(
            departments.map((department) => [
                String(department._id),
                department,
            ])
        );

        const designationMap = new Map(
            designations.map((designation) => [
                String(designation._id),
                designation,
            ])
        );

        return users.map((user) => ({
            ...user,
            departmentName:
                departmentMap.get(String(user.departmentId))?.name || "-",
            designationName:
                designationMap.get(String(user.designationId))?.name || "-",
            currentMealRate:
                designationMap.get(String(user.designationId))?.mealRate ??
                null,
        }));
    }

    /**
     * generateDailyLunchReport(date, filters)
     *
     * date: JS Date for the report day.
     * Returns employees whose lunch is countable (ON, not Friday, not
     * holiday) for that date, plus summary totals. This is the single
     * function both the on-screen Daily Report and its Excel export
     * call (spec section 36).
     */
    async function generateDailyLunchReport(date, filters = {}) {
        const targetDate = new Date(date);
        const startOfDay = new Date(
            targetDate.getFullYear(),
            targetDate.getMonth(),
            targetDate.getDate()
        );
        const startOfNextDay = new Date(
            targetDate.getFullYear(),
            targetDate.getMonth(),
            targetDate.getDate() + 1
        );

        const friday = isFriday(startOfDay);
        const dateString = getDateString(startOfDay);

        const holiday = await holidayCollection.findOne({
            date: dateString,
        });

        const employees = await getFilteredEmployees(filters);

        // Friday/holiday -> nobody is countable, but we still return
        // the structure so the UI can show "no countable meals" state
        // with a clear reason rather than an empty unexplained table.
        if (friday || holiday) {
            return {
                date: startOfDay,
                dateString,
                isFriday: friday,
                isHoliday: !!holiday,
                holidayName: holiday?.name || (friday ? "Friday" : ""),
                rows: [],
                totalEmployees: 0,
                totalMeal: 0,
                totalAmount: 0,
                departmentBreakdown: [],
            };
        }

        const meals = await mealCollection
            .find({
                status: "on",
                date: { $gte: startOfDay, $lt: startOfNextDay },
            })
            .toArray();

        const mealByEmail = new Map(meals.map((meal) => [meal.email, meal]));

        const rows = [];

        employees.forEach((employee, index) => {
            const meal = mealByEmail.get(employee.email);

            if (!meal) return;

            rows.push({
                sl: rows.length + 1,
                employeeName: employee.name,
                employeeId: employee.employeeId,
                department: employee.departmentName,
                designation: employee.designationName,
                officeStation: employee.floor,
                phone: employee.phone,
                religion: employee.religion,
                mealRate: Number(meal.mealRate || 0),
                meal: 1,
            });
        });

        const totalAmount = rows.reduce((sum, row) => sum + row.mealRate, 0);

        const departmentTotals = new Map();

        rows.forEach((row) => {
            const key = row.department || "-";
            departmentTotals.set(key, (departmentTotals.get(key) || 0) + 1);
        });

        const departmentBreakdown = Array.from(
            departmentTotals.entries()
        ).map(([department, count]) => ({ department, count }));

        return {
            date: startOfDay,
            dateString,
            isFriday: false,
            isHoliday: false,
            holidayName: "",
            rows,
            totalEmployees: rows.length,
            totalMeal: rows.length,
            totalAmount,
            departmentBreakdown,
        };
    }

    /**
     * Splits the working (non-Friday) dates of a month into weekly
     * chunks of up to 7 calendar days starting from the 1st, for the
     * "Wk. Total Meal" grouping in the monthly report (spec section
     * 31/50).
     */
    function buildWeekGroups(dates) {
        const groups = [];

        for (let i = 0; i < dates.length; i += 7) {
            groups.push(dates.slice(i, i + 7));
        }

        return groups;
    }

    /**
     * generateMonthlyLunchReport(year, month, filters)
     *
     * Dynamically builds every calendar date in the given month (spec
     * section 33 -- never hardcoded), marks Fridays/holidays, and for
     * each filtered employee computes a day-by-day 1/0 grid, weekly
     * subtotals, and monthly totals including opening balance / paid /
     * due (via businessRules.calculateOutstandingBalance so the number
     * can never drift from what the user's own dashboard shows).
     */
    async function generateMonthlyLunchReport(year, month, filters = {}) {
        const startOfMonth = new Date(year, month - 1, 1);
        const startOfNextMonth = new Date(year, month, 1);
        const daysInMonth = new Date(year, month, 0).getDate();

        const allDates = [];

        for (let day = 1; day <= daysInMonth; day++) {
            allDates.push(new Date(year, month - 1, day));
        }

        const holidays = await holidayCollection
            .find({
                date: {
                    $gte: `${year}-${String(month).padStart(2, "0")}-01`,
                    $lte: `${year}-${String(month).padStart(2, "0")}-31`,
                },
            })
            .toArray();

        const holidayDates = new Set(
            holidays.map((holiday) => holiday.date)
        );

        const holidayNameByDate = new Map(
            holidays.map((holiday) => [holiday.date, holiday.name])
        );

        const dateMeta = allDates.map((date) => {
            const dateString = getDateString(date);

            return {
                date,
                dateString,
                isFriday: isFriday(date),
                isHoliday: holidayDates.has(dateString),
                holidayName: holidayNameByDate.get(dateString) || "",
            };
        });

        // Working dates exclude Friday + admin holidays -- these are
        // the columns that can ever have a meal, and the basis for
        // weekly groupings.
        const workingDates = dateMeta.filter(
            (meta) => !meta.isFriday && !meta.isHoliday
        );

        const weekGroups = buildWeekGroups(workingDates);

        const employees = await getFilteredEmployees(filters);

        const meals = await mealCollection
            .find({
                status: "on",
                date: { $gte: startOfMonth, $lt: startOfNextMonth },
            })
            .toArray();

        const mealsByEmail = new Map();

        meals.forEach((meal) => {
            if (!mealsByEmail.has(meal.email)) {
                mealsByEmail.set(meal.email, new Map());
            }

            mealsByEmail
                .get(meal.email)
                .set(getDateString(new Date(meal.date)), meal);
        });

        const rows = [];

        for (const [index, employee] of employees.entries()) {
            const employeeMeals =
                mealsByEmail.get(employee.email) || new Map();

            const dailyMarks = dateMeta.map((meta) => {
                if (meta.isFriday || meta.isHoliday) {
                    return { ...meta, taken: false, amount: 0 };
                }

                const meal = employeeMeals.get(meta.dateString);

                return {
                    ...meta,
                    taken: !!meal,
                    amount: meal ? Number(meal.mealRate || 0) : 0,
                };
            });

            const weeklyTotals = weekGroups.map((week) => {
                const weekDateStrings = new Set(
                    week.map((meta) => meta.dateString)
                );

                const weekMarks = dailyMarks.filter((mark) =>
                    weekDateStrings.has(mark.dateString)
                );

                const quantity = weekMarks.filter((mark) => mark.taken)
                    .length;

                const amount = weekMarks.reduce(
                    (sum, mark) => sum + mark.amount,
                    0
                );

                return { quantity, amount };
            });

            const totalMeal = dailyMarks.filter((mark) => mark.taken).length;

            const totalAmount = dailyMarks.reduce(
                (sum, mark) => sum + mark.amount,
                0
            );

            // Ledger-based figures -- same function the user dashboard
            // and settlement screens use, so this can never disagree
            // with what the employee sees.
            const balance = await businessRules.calculateOutstandingBalance(
                employee.email,
                new Date(year, month - 1, daysInMonth)
            );

            const deposit =
                await businessRules.calculateSecurityDepositBalance(
                    employee.email
                );

            rows.push({
                sl: index + 1,
                employeeName: employee.name,
                employeeId: employee.employeeId,
                department: employee.departmentName,
                designation: employee.designationName,
                officeStation: employee.floor,
                phone: employee.phone,
                religion: employee.religion,
                securityAmount: deposit.requiredAmount,
                mealRate: employee.currentMealRate,
                dailyMarks,
                weeklyTotals,
                totalMeal,
                totalAmount,
                openingBalance: balance.openingBalance,
                paidAdvance: balance.paidAdvance,
                adjustments: balance.adjustments,
                dueAmount: balance.dueAmount,
            });
        }

        return {
            year,
            month,
            dateMeta,
            workingDates,
            weekGroups,
            rows,
            totalEmployees: rows.length,
            grandTotalMeal: rows.reduce((sum, row) => sum + row.totalMeal, 0),
            grandTotalAmount: rows.reduce(
                (sum, row) => sum + row.totalAmount,
                0
            ),
        };
    }

    return {
        getFilteredEmployees,
        generateDailyLunchReport,
        generateMonthlyLunchReport,
    };
}

module.exports = { createReportService };
