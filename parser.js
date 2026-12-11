const path = require("node:path");
const ExcelJS = require("exceljs");
const MAX_EXCEL_ROW = 1048576;
const MAX_EXCEL_COLUMN = 16384;

const profiles = [
  {
    department: "常傭",
    settings: {
      startRow: "5", endRow: "", employeeRow: "3",
      estimateColumn: "A", processColumn: "M", descriptionColumn: "B",
      workPlaceColumn: "", allowanceColumn: "", hourColumns: "O:S"
    }
  },
  {
    department: "機工",
    settings: {
      startRow: "5", endRow: "", employeeRow: "3",
      estimateColumn: "A", processColumn: "M", descriptionColumn: "B",
      workPlaceColumn: "", allowanceColumn: "", hourColumns: "O:S"
    }
  },
  {
    department: "電工",
    settings: {
      startRow: "5", endRow: "", employeeRow: "3",
      estimateColumn: "B", processColumn: "N", descriptionColumn: "C",
      workPlaceColumn: "", allowanceColumn: "", hourColumns: "O:Q"
    }
  },
  {
    department: "技術",
    settings: {
      startRow: "5", endRow: "", employeeRow: "3",
      estimateColumn: "B", processColumn: "N", descriptionColumn: "C",
      workPlaceColumn: "", allowanceColumn: "", hourColumns: "O:P"
    }
  },
  {
    department: "管理",
    settings: {
      startRow: "4", endRow: "", employeeRow: "3",
      estimateColumn: "E", processColumn: "", descriptionColumn: "D",
      workPlaceColumn: "C", allowanceColumn: "B", hourColumns: "G:N"
    }
  }
];
const departmentOrder = new Map(profiles.map((profile, index) => [profile.department, index]));

function columnNumber(column) {
  const normalized = String(column || "").trim().toUpperCase();
  if (!/^[A-Z]+$/.test(normalized)) throw new Error(`列指定「${column}」が正しくありません。`);
  const number = normalized.split("").reduce((result, character) =>
    result * 26 + character.charCodeAt(0) - 64, 0);
  if (number > MAX_EXCEL_COLUMN) throw new Error(`列指定「${column}」はExcelの範囲外です。`);
  return number;
}

function columnName(number) {
  let value = number;
  let name = "";
  while (value > 0) {
    value -= 1;
    name = String.fromCharCode(65 + value % 26) + name;
    value = Math.floor(value / 26);
  }
  return name;
}

function parseHourColumns(expression) {
  if (typeof expression !== "string" || !expression.trim()) {
    throw new Error("時間列を指定してください。");
  }
  const columns = [];
  for (const token of expression.split(",")) {
    const range = /^\s*([A-Z]+)\s*[:\-]\s*([A-Z]+)\s*$/i.exec(token);
    if (range) {
      const start = columnNumber(range[1]);
      const end = columnNumber(range[2]);
      if (end < start) throw new Error(`時間列の範囲「${token.trim()}」が逆順です。`);
      for (let number = start; number <= end; number += 1) columns.push(columnName(number));
    } else {
      columns.push(columnName(columnNumber(token)));
    }
  }
  return [...new Set(columns)];
}

function normalizeSettings(profile, settings) {
  const values = { ...profile.settings, ...(settings || {}) };
  const startRow = Number(values.startRow);
  const employeeRow = Number(values.employeeRow);
  const endRow = values.endRow === "" || values.endRow === null ? null : Number(values.endRow);
  if (!Number.isInteger(startRow) || startRow < 1 || startRow > MAX_EXCEL_ROW ||
      !Number.isInteger(employeeRow) || employeeRow < 1 || employeeRow > MAX_EXCEL_ROW ||
      (endRow !== null && (!Number.isInteger(endRow) || endRow < startRow || endRow > MAX_EXCEL_ROW))) {
    throw new Error("開始行・終了行・社員名行を確認してください。");
  }
  for (const field of ["estimateColumn", "processColumn", "descriptionColumn", "workPlaceColumn", "allowanceColumn"]) {
    if (values[field]) columnNumber(values[field]);
    values[field] = String(values[field] || "").trim().toUpperCase();
  }
  if (!values.estimateColumn || !values.descriptionColumn) {
    throw new Error("見積・番号列と作業内容列を指定してください。");
  }
  return {
    startRow,
    endRow,
    employeeRow,
    estimateColumn: values.estimateColumn,
    processColumn: values.processColumn,
    descriptionColumn: values.descriptionColumn,
    workPlaceColumn: values.workPlaceColumn,
    allowanceColumn: values.allowanceColumn,
    hourColumns: parseHourColumns(values.hourColumns)
  };
}

function sourceCell(sheet, rowNumber, column) {
  const cell = sheet.getCell(rowNumber, columnNumber(column));
  return cell.isMerged && cell.master ? cell.master : cell;
}

function cellValue(cell) {
  const value = cell.value;
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value !== "object") return value;
  if (Object.prototype.hasOwnProperty.call(value, "result")) return value.result;
  if (typeof value.text === "string") return value.text;
  if (Array.isArray(value.richText)) return value.richText.map(part => part.text).join("");
  if (value.error) return value.error;
  return null;
}

function cellText(sheet, rowNumber, column) {
  const cell = sourceCell(sheet, rowNumber, column);
  const value = cellValue(cell);
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number") return String(cell.text || value).trim();
  return String(value).trim();
}

function cellHours(sheet, rowNumber, column) {
  const value = cellValue(sourceCell(sheet, rowNumber, column));
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const hours = Number(value);
  return Number.isFinite(hours) && hours > 0 ? hours : null;
}

function parsePeriod(requestedPeriod) {
  const requestedMatch = /^(\d{4})-(\d{2})$/.exec(requestedPeriod || "");
  const year = Number(requestedMatch && requestedMatch[1]);
  const month = Number(requestedMatch && requestedMatch[2]);
  if (!Number.isInteger(year) || year < 1900 || year > 9999 ||
      !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("対象年月を指定してください。");
  }
  return { year, month };
}

async function readReport(filePath, profile, settings, period) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const fileName = path.basename(filePath);
  const records = [];
  const daySheets = workbook.worksheets
    .map(sheet => ({ sheet, day: Number(sheet.name) }))
    .filter(({ sheet, day }) => /^\d{1,2}$/.test(sheet.name) &&
      Number.isInteger(day) && day >= 1 && day <= 31)
    .sort((a, b) => a.day - b.day);

  for (const { sheet, day } of daySheets) {
    if (new Date(Date.UTC(period.year, period.month - 1, day)).getUTCMonth() !== period.month - 1) continue;
    const date = `${period.year}-${String(period.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const lastRow = settings.endRow === null ? sheet.rowCount : Math.min(settings.endRow, sheet.rowCount);
    for (let rowNumber = settings.startRow; rowNumber <= lastRow; rowNumber += 1) {
      for (const hourColumn of settings.hourColumns) {
        const hours = cellHours(sheet, rowNumber, hourColumn);
        if (hours === null) continue;
        const employee = cellText(sheet, settings.employeeRow, hourColumn) ||
          `列 ${hourColumn}`;
        records.push({
          date,
          department: profile.department,
          estimate: cellText(sheet, rowNumber, settings.estimateColumn),
          process: settings.processColumn ? cellText(sheet, rowNumber, settings.processColumn) : "",
          description: cellText(sheet, rowNumber, settings.descriptionColumn),
          workPlace: settings.workPlaceColumn ? cellText(sheet, rowNumber, settings.workPlaceColumn) : "",
          allowance: settings.allowanceColumn ? cellText(sheet, rowNumber, settings.allowanceColumn) : "",
          employee,
          hours,
          sourceFile: fileName,
          sourceSheet: sheet.name,
          sourceRow: rowNumber
        });
      }
    }
  }
  return records;
}

async function extractDailyReports(selectedFiles, requestedPeriod, departmentSettings) {
  if (!Array.isArray(selectedFiles) || selectedFiles.length === 0) {
    throw new Error("課ごとのExcelファイルを選択してください。");
  }
  const requested = selectedFiles.map(file => ({
    ...file,
    profile: profiles.find(profile => profile.department === file.department)
  }));
  if (requested.some(file => !file.profile || typeof file.filePath !== "string")) {
    throw new Error("選択された課またはExcelファイルを確認してください。");
  }
  const period = parsePeriod(requestedPeriod);
  const records = [];
  const warnings = [];
  const loadedFiles = [];
  for (const { filePath, profile } of requested) {
    const fileName = path.basename(filePath);
    try {
      const settings = normalizeSettings(
        profile,
        departmentSettings && departmentSettings[profile.department]
      );
      const fileRecords = await readReport(filePath, profile, settings, period);
      records.push(...fileRecords);
      loadedFiles.push({ name: fileName, department: profile.department, recordCount: fileRecords.length });
    } catch (error) {
      warnings.push(`${fileName}: ${error.message}`);
    }
  }
  if (!loadedFiles.length) throw new Error(`日報を読み込めませんでした。${warnings.join(" ")}`);
  records.sort((a, b) => a.date.localeCompare(b.date, "ja") ||
    departmentOrder.get(a.department) - departmentOrder.get(b.department) ||
    a.sourceRow - b.sourceRow ||
    a.employee.localeCompare(b.employee, "ja"));
  return {
    period,
    loadedFiles,
    warnings,
    records
  };
}

module.exports = { extractDailyReports, parseHourColumns, profiles };
