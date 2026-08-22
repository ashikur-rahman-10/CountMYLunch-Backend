const ExcelJS = require("exceljs");

const CURRENCY_FORMAT = '"৳"#,##0.00';
const DATE_FORMAT = "dd-mmm-yy";

function styleHeaderRow(row) {
    row.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FF1F6F50" },
        };
        cell.alignment = { vertical: "middle", horizontal: "center" };
        cell.border = {
            top: { style: "thin" },
            bottom: { style: "thin" },
            left: { style: "thin" },
            right: { style: "thin" },
        };
    });
}

function styleTotalsRow(row) {
    row.eachCell((cell) => {
        cell.font = { bold: true };
        cell.border = {
            top: { style: "thin" },
            bottom: { style: "double" },
        };
    });
}

/**
 * buildDailyLunchReportWorkbook(reportData, companyName)
 *
 * reportData is exactly what reportService.generateDailyLunchReport()
 * returns -- the same object the on-screen Daily Report renders, so
 * this can never diverge from what the admin sees (spec section 36).
 */
async function buildDailyLunchReportWorkbook(reportData, companyName) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "CountMyLunch";
    workbook.created = new Date();

    const sheet = workbook.addWorksheet("Daily Lunch Report", {
        views: [{ state: "frozen", ySplit: 3 }],
    });

    sheet.mergeCells("A1:J1");
    const titleCell = sheet.getCell("A1");
    titleCell.value = `${companyName} Employee List for Lunch`;
    titleCell.font = { bold: true, size: 14 };
    titleCell.alignment = { horizontal: "center" };

    sheet.mergeCells("A2:J2");
    const subtitleCell = sheet.getCell("A2");
    subtitleCell.value = `Date: ${reportData.dateString}${
        reportData.isFriday
            ? " (Friday - no lunch)"
            : reportData.isHoliday
            ? ` (${reportData.holidayName || "Holiday"} - no lunch)`
            : ""
    }`;
    subtitleCell.font = { italic: true };
    subtitleCell.alignment = { horizontal: "center" };

    const headerRow = sheet.addRow([
        "SL No",
        "Employee Name",
        "Employee ID",
        "Department",
        "Designation",
        "Office Station",
        "Phone Number",
        "Religion",
        "Meal Rate",
        "Meal",
    ]);
    styleHeaderRow(headerRow);

    reportData.rows.forEach((row) => {
        const excelRow = sheet.addRow([
            row.sl,
            row.employeeName,
            row.employeeId,
            row.department,
            row.designation,
            row.officeStation,
            row.phone,
            row.religion,
            row.mealRate,
            row.meal,
        ]);

        excelRow.getCell(9).numFmt = CURRENCY_FORMAT;
    });

    const totalsRow = sheet.addRow([
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "Total",
        reportData.totalAmount,
        reportData.totalMeal,
    ]);
    totalsRow.getCell(9).numFmt = CURRENCY_FORMAT;
    styleTotalsRow(totalsRow);

    sheet.columns.forEach((column, index) => {
        const widths = [8, 22, 14, 18, 18, 16, 14, 12, 12, 8];
        column.width = widths[index] || 14;
    });

    sheet.autoFilter = {
        from: { row: 3, column: 1 },
        to: { row: 3, column: 10 },
    };

    if (reportData.departmentBreakdown.length > 0) {
        const summarySheet = workbook.addWorksheet("Department Summary");

        const summaryHeader = summarySheet.addRow([
            "Department",
            "Meal Count",
        ]);
        styleHeaderRow(summaryHeader);

        reportData.departmentBreakdown.forEach((entry) => {
            summarySheet.addRow([entry.department, entry.count]);
        });

        summarySheet.columns = [{ width: 24 }, { width: 14 }];
    }

    return workbook;
}

/**
 * buildMonthlyLunchReportWorkbook(reportData, companyName)
 *
 * reportData is exactly what reportService.generateMonthlyLunchReport()
 * returns. Date columns are generated dynamically from the report's
 * own dateMeta/workingDates -- never hardcoded (spec section 33/36).
 */
async function buildMonthlyLunchReportWorkbook(reportData, companyName) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "CountMyLunch";
    workbook.created = new Date();

    const sheet = workbook.addWorksheet("Monthly Lunch Report", {
        views: [{ state: "frozen", ySplit: 3, xSplit: 9 }],
    });

    const monthLabel = new Date(
        reportData.year,
        reportData.month - 1,
        1
    ).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

    const fixedHeaders = [
        "SL No",
        "Employee Name",
        "Employee ID",
        "Department",
        "Designation",
        "Office Station",
        "Phone Number",
        "Religion",
        "Security Amount",
        "Meal Rate",
    ];

    const dateColumns = reportData.workingDates.map((meta) =>
        new Date(meta.date).toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "short",
        })
    );

    const trailingHeaders = [
        "Total Meal",
        "Total Amount",
        "Opening Balance",
        "Paid/Advance",
        "Adjustments",
        "Due Amount",
    ];

    const totalColumns =
        fixedHeaders.length + dateColumns.length + trailingHeaders.length;

    sheet.mergeCells(1, 1, 1, totalColumns);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `${companyName} Employee List for Lunch`;
    titleCell.font = { bold: true, size: 14 };
    titleCell.alignment = { horizontal: "center" };

    sheet.mergeCells(2, 1, 2, totalColumns);
    const subtitleCell = sheet.getCell(2, 1);
    subtitleCell.value = monthLabel;
    subtitleCell.font = { italic: true };
    subtitleCell.alignment = { horizontal: "center" };

    const headerRow = sheet.addRow([
        ...fixedHeaders,
        ...dateColumns,
        ...trailingHeaders,
    ]);
    styleHeaderRow(headerRow);

    reportData.rows.forEach((row) => {
        const dailyValues = reportData.workingDates.map((meta) => {
            const mark = row.dailyMarks.find(
                (mark) => mark.dateString === meta.dateString
            );

            return mark?.taken ? 1 : 0;
        });

        const excelRow = sheet.addRow([
            row.sl,
            row.employeeName,
            row.employeeId,
            row.department,
            row.designation,
            row.officeStation,
            row.phone,
            row.religion,
            row.securityAmount,
            row.mealRate,
            ...dailyValues,
            row.totalMeal,
            row.totalAmount,
            row.openingBalance,
            row.paidAdvance,
            row.adjustments,
            row.dueAmount,
        ]);

        // Currency-format the money columns: Security Amount (9),
        // Meal Rate (10), and the six trailing summary columns.
        [9, 10].forEach((col) => {
            excelRow.getCell(col).numFmt = CURRENCY_FORMAT;
        });

        const trailingStart = fixedHeaders.length + dateColumns.length + 1;

        [1, 2, 3, 4, 5].forEach((offset) => {
            excelRow.getCell(trailingStart + offset).numFmt =
                CURRENCY_FORMAT;
        });
    });

    const totalsRowValues = [
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "Total",
        "",
        "",
        ...reportData.workingDates.map((meta) => {
            const dayTotal = reportData.rows.reduce((sum, row) => {
                const mark = row.dailyMarks.find(
                    (mark) => mark.dateString === meta.dateString
                );
                return sum + (mark?.taken ? 1 : 0);
            }, 0);
            return dayTotal;
        }),
        reportData.grandTotalMeal,
        reportData.grandTotalAmount,
        "",
        "",
        "",
        "",
    ];

    const totalsRow = sheet.addRow(totalsRowValues);
    styleTotalsRow(totalsRow);

    sheet.getColumn(1).width = 6;
    sheet.getColumn(2).width = 20;
    sheet.getColumn(3).width = 12;
    sheet.getColumn(4).width = 16;
    sheet.getColumn(5).width = 16;
    sheet.getColumn(6).width = 14;
    sheet.getColumn(7).width = 13;
    sheet.getColumn(8).width = 10;
    sheet.getColumn(9).width = 12;
    sheet.getColumn(10).width = 10;

    for (let i = 0; i < dateColumns.length; i++) {
        sheet.getColumn(11 + i).width = 7;
    }

    const trailingStartCol = 11 + dateColumns.length;
    for (let i = 0; i < trailingHeaders.length; i++) {
        sheet.getColumn(trailingStartCol + i).width = 14;
    }

    // Weekly subtotal sheet (Wk. Total Meal quantity/amount per week,
    // per employee) as a separate tab -- keeps the main grid readable
    // while still surfacing the weekly totals the spec asks for.
    const weekSheet = workbook.addWorksheet("Weekly Totals");

    const weekHeader = weekSheet.addRow([
        "Employee Name",
        ...reportData.weekGroups.map((_, index) => `Week ${index + 1} Qty`),
        ...reportData.weekGroups.map(
            (_, index) => `Week ${index + 1} Amount`
        ),
    ]);
    styleHeaderRow(weekHeader);

    reportData.rows.forEach((row) => {
        weekSheet.addRow([
            row.employeeName,
            ...row.weeklyTotals.map((week) => week.quantity),
            ...row.weeklyTotals.map((week) => week.amount),
        ]);
    });

    weekSheet.getColumn(1).width = 24;

    return workbook;
}

/**
 * buildSimpleTableWorkbook(title, columns, rows, companyName)
 *
 * Generic single-sheet exporter used for the flatter reports (Employee
 * Report, Payment Report, Security Deposit Report, Meal History,
 * Financial Ledger) that don't need the daily/monthly grid layout.
 *
 * columns: [{ header, key, width, numFmt }]
 * rows: array of plain objects keyed by column.key
 */
async function buildSimpleTableWorkbook(title, columns, rows, companyName) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "CountMyLunch";
    workbook.created = new Date();

    const sheet = workbook.addWorksheet(title.slice(0, 31), {
        views: [{ state: "frozen", ySplit: 2 }],
    });

    sheet.mergeCells(1, 1, 1, columns.length);
    const titleCell = sheet.getCell(1, 1);
    titleCell.value = `${companyName} - ${title}`;
    titleCell.font = { bold: true, size: 13 };
    titleCell.alignment = { horizontal: "center" };

    const headerRow = sheet.addRow(columns.map((column) => column.header));
    styleHeaderRow(headerRow);

    rows.forEach((row) => {
        const excelRow = sheet.addRow(
            columns.map((column) => row[column.key] ?? "")
        );

        columns.forEach((column, index) => {
            if (column.numFmt) {
                excelRow.getCell(index + 1).numFmt = column.numFmt;
            }
        });
    });

    sheet.columns.forEach((col, index) => {
        col.width = columns[index]?.width || 16;
    });

    sheet.autoFilter = {
        from: { row: 2, column: 1 },
        to: { row: 2, column: columns.length },
    };

    return workbook;
}

module.exports = {
    buildDailyLunchReportWorkbook,
    buildMonthlyLunchReportWorkbook,
    buildSimpleTableWorkbook,
    CURRENCY_FORMAT,
    DATE_FORMAT,
};
