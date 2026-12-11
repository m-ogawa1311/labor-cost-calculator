const ExcelJS = require("exceljs");

const fields = [
  ["pay", "支給総額"], ["health", "健康保険"], ["general", "（内）一般保険"],
  ["childSupport", "（内）子子支援金"], ["care", "（内）介護保険"], ["pension", "厚生年金保険"],
  ["employment", "雇用保険"], ["childContribution", "子供拠出金"], ["total", "合計"], ["unit", "1H単価"]
];

function createSheet(workbook, report, detail, outputDate) {
  const title = `${report.type}${detail ? "内訳" : "一覧"}`;
  const sheet = workbook.addWorksheet(title, {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    properties: { defaultRowHeight: 24 }
  });
  const headings = detail ? ["見積・工程番号", "時間", "割合"] : ["見積・工程番号"];
  const titleRow = sheet.addRow([title]);
  const dateCell = titleRow.getCell(headings.length + fields.length);
  dateCell.value = outputDate;
  dateCell.alignment = { horizontal: "right", vertical: "middle" };
  titleRow.height = 28;
  sheet.getCell("A1").font = { bold: true, size: 14 };
  for (const warning of report.warnings) sheet.addRow([warning]);
  sheet.addRow([]);
  const source = detail ? report.rows : report.summary;
  if (!detail && report.type !== "応援") {
    sheet.addRow([...headings, ...fields.map(x => x[1])]);
    for (const row of source) {
      const excelRow = sheet.addRow([row.estimate, ...fields.map(([key]) => row[key])]);
      for (let i = headings.length + 1; i <= headings.length + fields.length; i++) excelRow.getCell(i).numFmt = "#,##0";
      excelRow.height = 24;
      excelRow.eachCell(cell => {
        cell.alignment = { vertical: "middle" };
        cell.border = { bottom: { style: "thin" }, top: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
      });
    }
    const totalRow = sheet.addRow(["合計", ...fields.map(([key]) => source.reduce((sum, row) => sum + row[key], 0))]);
    for (let i = headings.length + 1; i <= headings.length + fields.length; i++) totalRow.getCell(i).numFmt = "#,##0";
    totalRow.font = { bold: true };
  } else {
  const departments = new Map();
  for (const row of source) {
    if (!departments.has(row.departmentId)) departments.set(row.departmentId, []);
    departments.get(row.departmentId).push(row);
  }
  let departmentIndex = 0;
  for (const rows of departments.values()) {
    if (departmentIndex++ > 0) { sheet.addRow([]); sheet.addRow([]); }
    if (!detail) {
      sheet.addRow([rows[0].department]);
      sheet.addRow([...headings, ...fields.map(x => x[1])]);
    }
    if (detail) {
      const people = new Map();
      for (const row of rows) {
        if (!people.has(row.employeeId)) people.set(row.employeeId, []);
        people.get(row.employeeId).push(row);
      }
      let employeeIndex = 0;
      for (const personRows of people.values()) {
        if (employeeIndex++ > 0) sheet.addRow([]);
        const personRow = sheet.addRow([personRows[0].employee, personRows[0].monthlyHours]);
        personRow.getCell(2).numFmt = "#,##0.0";
        personRow.height = 24;
        sheet.addRow([...headings, ...fields.map(x => x[1])]);
        for (const row of personRows) {
          const excelRow = sheet.addRow([row.estimate, row.hours, row.ratio, ...fields.map(([key]) => row[key])]);
          excelRow.getCell(2).numFmt = "#,##0.0";
          excelRow.getCell(3).numFmt = "0.00%";
          for (let i = headings.length + 1; i <= headings.length + fields.length; i++) excelRow.getCell(i).numFmt = "#,##0";
          excelRow.height = 24;
          excelRow.eachCell(cell => {
            cell.alignment = { vertical: "middle" };
            cell.border = { bottom: { style: "thin" }, top: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
          });
        }
        const totalValues = [
          "合計",
          personRows.reduce((sum, row) => sum + row.hours, 0),
          personRows.reduce((sum, row) => sum + row.ratio, 0),
          ...fields.map(([key]) => personRows.reduce((sum, row) => sum + row[key], 0))
        ];
        const totalRow = sheet.addRow(totalValues);
        totalRow.getCell(2).numFmt = "#,##0.0";
        totalRow.getCell(3).numFmt = "0.00%";
        for (let i = headings.length + 1; i <= headings.length + fields.length; i++) totalRow.getCell(i).numFmt = "#,##0";
        totalRow.font = { bold: true };
      }
    } else {
      for (const row of rows) {
        const excelRow = sheet.addRow([row.estimate, ...fields.map(([key]) => row[key])]);
        for (let i = headings.length + 1; i <= headings.length + fields.length; i++) excelRow.getCell(i).numFmt = "#,##0";
        excelRow.height = 24;
        excelRow.eachCell(cell => {
          cell.alignment = { vertical: "middle" };
          cell.border = { bottom: { style: "thin" }, top: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
        });
      }
      const totalValues = ["合計", ...fields.map(([key]) => rows.reduce((sum, row) => sum + row[key], 0))];
      const totalRow = sheet.addRow(totalValues);
      for (let i = headings.length + 1; i <= headings.length + fields.length; i++) totalRow.getCell(i).numFmt = "#,##0";
      totalRow.font = { bold: true };
    }
  }
  }
  sheet.columns.forEach((column, i) => { column.width = i === 0 ? 23 : 15; });
  sheet.eachRow(row => {
    const isHeader = row.values.includes("見積・工程番号");
    if (isHeader) {
      row.height = 30;
      row.eachCell(cell => {
        cell.font = { bold: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC8C8C8" } };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        cell.border = { bottom: { style: "thin" }, top: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
      });
    }
  });
}

async function createWorkbook(report) {
  const workbook = new ExcelJS.Workbook();
  const outputDate = new Date().toLocaleDateString("ja-JP");
  createSheet(workbook, report, true, outputDate);
  createSheet(workbook, report, false, outputDate);
  return workbook.xlsx.writeBuffer();
}

module.exports = { createWorkbook };
