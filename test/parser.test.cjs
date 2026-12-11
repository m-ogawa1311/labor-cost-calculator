const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const ExcelJS = require("exceljs");
const { extractDailyReports, parseHourColumns } = require("../parser");

async function writeReport(directory, fileName, rows) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("1");
  for (const [address, value] of Object.entries(rows)) sheet.getCell(address).value = value;
  const filePath = path.join(directory, fileName);
  await workbook.xlsx.writeFile(filePath);
  return filePath;
}

async function writeReportForAllDays(directory, fileName) {
  const workbook = new ExcelJS.Workbook();
  for (let day = 1; day <= 31; day += 1) {
    const sheet = workbook.addWorksheet(String(day));
    sheet.getCell("O3").value = "社員A";
    sheet.getCell("A5").value = `見積${day}`;
    sheet.getCell("B5").value = "日次作業";
    sheet.getCell("M5").value = String(day);
    sheet.getCell("O5").value = day;
  }
  const filePath = path.join(directory, fileName);
  await workbook.xlsx.writeFile(filePath);
  return filePath;
}

test("extracts employee-hour rows from selected department workbooks", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "daily-report-test-"));
  const files = [];
  try {
    files.push({ department: "常傭", filePath: await writeReport(root, "常傭.xlsx", {
      O3: "社員A", P3: "社員B", A5: "見積100", B5: "配管作業", M5: "01", O5: 2.25, P5: 1.5
    }) });
    files.push({ department: "機工", filePath: await writeReport(root, "機工.xlsx", {
      O3: "社員C", A5: "機工200", B5: "機器点検", M5: "02", O5: 3
    }) });
    files.push({ department: "電工", filePath: await writeReport(root, "電工.xlsx", {
      O3: "社員D", B5: "電工300", C5: "配線", N5: "03", O5: 4
    }) });
    files.push({ department: "技術", filePath: await writeReport(root, "技術.xlsx", {
      P3: "社員E", B5: "技術400", C5: "設計", N5: "04", P5: 5
    }) });
    files.push({ department: "管理", filePath: await writeReport(root, "管理.xlsm", {
      G3: "社員F", B4: "出張", C4: "現場", D4: "事務作業", E4: "管理500-05", G4: 1.25
    }) });

    const result = await extractDailyReports(files, "2026-11");

    assert.deepEqual(result.period, { year: 2026, month: 11 });
    assert.equal(result.loadedFiles.length, 5);
    assert.deepEqual(result.records.map(record => [
      record.department, record.employee, record.estimate, record.process, record.hours
    ]), [
      ["常傭", "社員A", "見積100", "01", 2.25],
      ["常傭", "社員B", "見積100", "01", 1.5],
      ["機工", "社員C", "機工200", "02", 3],
      ["電工", "社員D", "電工300", "03", 4],
      ["技術", "社員E", "技術400", "04", 5],
      ["管理", "社員F", "管理500-05", "", 1.25]
    ]);
    assert.equal(result.records[0].date, "2026-11-01");
    assert.equal(result.records.at(-1).workPlace, "現場");
    assert.equal(result.records.at(-1).allowance, "出張");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("reads day sheets 1 through 31", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "daily-report-days-"));
  try {
    const filePath = await writeReportForAllDays(directory, "常傭.xlsx");
    const result = await extractDailyReports(
      [{ department: "常傭", filePath }],
      "2026-01"
    );
    assert.equal(result.records.length, 31);
    assert.equal(result.records[0].date, "2026-01-01");
    assert.equal(result.records[30].date, "2026-01-31");
    assert.equal(result.records[30].sourceSheet, "31");
    assert.equal(result.records[30].hours, 31);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("uses per-department row and column settings", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "daily-report-settings-"));
  try {
    const filePath = await writeReport(directory, "custom.xlsx", {
      F2: "社員A", G2: "社員B",
      F4: 99,
      B7: "見積700", C7: "工程7", D7: "設定作業", F7: 2.5, G7: 1.75,
      B8: "対象外", F8: 8
    });
    const result = await extractDailyReports(
      [{ department: "常傭", filePath }],
      "2026-11",
      {
        常傭: {
          startRow: "7", endRow: "7", employeeRow: "2",
          estimateColumn: "B", processColumn: "C", descriptionColumn: "D",
          workPlaceColumn: "", allowanceColumn: "", hourColumns: "F:G"
        }
      }
    );
    assert.deepEqual(result.records.map(record => [
      record.employee, record.estimate, record.process, record.description, record.hours, record.sourceRow
    ]), [
      ["社員A", "見積700", "工程7", "設定作業", 2.5, 7],
      ["社員B", "見積700", "工程7", "設定作業", 1.75, 7]
    ]);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("expands time-column ranges and rejects invalid input", () => {
  assert.deepEqual(parseHourColumns("G:I, K"), ["G", "H", "I", "K"]);
  assert.throws(() => parseHourColumns("I:G"), /逆順/);
  assert.throws(() => parseHourColumns("A:1"), /列指定/);
});

test("requires at least one selected workbook", async () => {
  await assert.rejects(extractDailyReports([], "2026-11"), /課ごとのExcelファイルを選択/);
});
