const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const ExcelJS = require("exceljs");
const { emptyData, upsert, remove, calculate, summarizeWorkHours, saveRecord, deleteRecord, importRecords } = require("../model");
const { csvRecords } = require("../csv");
const { createWorkbook } = require("../excel-export");
const { createStore } = require("../store");

function fixture() {
  let data = emptyData();
  data = upsert(data, "departments", [{ id: "01", name: "機工" }, { id: "02", name: "電気" }]);
  data = upsert(data, "employees", [{ id: "001", name: "栗山", department: "01" }, { id: "002", name: "山田", department: "01" }, { id: "003", name: "田中", department: "02" }]);
  data = upsert(data, "monthly", ["001", "002", "003"].map(employee => ({ year: 2026, month: 12, employee, hours: 100 })));
  data = upsert(data, "costs", ["001", "002", "003"].map(employee => ({
    year: 2026, month: 12, employee, pay: 10001, health: 1001, general: 700, childSupport: 101, care: 200,
    pension: 2001, employment: 501, childContribution: 101
  })));
  data = upsert(data, "work", [
    { type: "仕掛", year: 2026, month: 12, day: 1, employee: "001", estimate: "A", hours: 5 },
    { type: "仕掛", year: 2026, month: 12, day: 2, employee: "001", estimate: "A", hours: 5 },
    { type: "仕掛", year: 2026, month: 12, day: 2, employee: "002", estimate: "A", hours: 20 },
    { type: "仕掛", year: 2026, month: 12, day: 2, employee: "003", estimate: "B", hours: 30 },
    { type: "応援", year: 2026, month: 12, day: 3, employee: "001", estimate: "A", hours: 15 }
  ]);
  return data;
}

test("社員・番号ごとの内訳と番号ごとの一覧集計を分けて生成する", () => {
  const report = calculate(fixture(), 2026, 12, "仕掛");
  assert.equal(report.rows.length, 3);
  const row = report.rows[0];
  assert.equal(row.employeeId, "001");
  assert.equal(row.hours, 10);
  assert.equal(row.ratio, 0.1);
  assert.deepEqual([row.pay, row.health, row.general, row.childSupport, row.care, row.pension, row.employment, row.childContribution], [1000, 100, 70, 10, 20, 200, 50, 10]);
  assert.equal(row.total, 1360);
  assert.equal(row.unit, 136);
  assert.equal(report.summary.length, 2);
  assert.equal(report.summary[0].hours, 30);
  assert.equal(report.summary[0].total, 4080);
  assert.equal(report.summary[0].unit, 272);
  assert.equal(calculate(fixture(), 2026, 12, "応援").rows[0].hours, 15);
});

test("応援一覧は課と番号ごとに集計し、仕掛一覧は課をまたいで集計する", async () => {
  const data = upsert(fixture(), "work", [
    { type: "応援", year: 2026, month: 12, day: 1, employee: "002", estimate: "A", hours: 5 },
    { type: "応援", year: 2026, month: 12, day: 1, employee: "003", estimate: "A", hours: 20 },
    { type: "応援", year: 2026, month: 12, day: 1, employee: "003", estimate: "B", hours: 10 },
    { type: "仕掛", year: 2026, month: 12, day: 1, employee: "003", estimate: "A", hours: 10 }
  ]);
  const report = calculate(data, 2026, 12, "応援");
  assert.deepEqual(report.summary.map(row => [row.departmentId, row.department, row.estimate, row.hours, row.total]), [
    ["01", "機工", "A", 20, 2720],
    ["02", "電気", "A", 20, 2720],
    ["02", "電気", "B", 10, 1360]
  ]);
  assert.equal(calculate(data, 2026, 12, "仕掛").summary.find(row => row.estimate === "A").hours, 40);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await createWorkbook(report));
  const rows = workbook.getWorksheet("応援一覧").getRows(1, workbook.getWorksheet("応援一覧").rowCount);
  const contents = rows.map(row => [row.getCell(1).value, row.getCell(10).value]);
  assert.deepEqual(contents.filter(([value]) => ["機工", "電気", "A", "B", "合計"].includes(value)), [
    ["機工", null], ["A", 2720], ["合計", 2720],
    ["電気", null], ["A", 2720], ["B", 1360], ["合計", 4080]
  ]);
});

test("就労時間を課・見積番号別に合算し、区分と対象年月を分ける", () => {
  const data = upsert(fixture(), "work", [
    { type: "仕掛", year: 2026, month: 12, day: 3, employee: "003", estimate: "A", hours: 2.3456 }
  ]);
  assert.deepEqual(summarizeWorkHours(data, 2026, 12, "仕掛"), [
    { departmentId: "01", department: "機工", estimate: "A", hours: 30 },
    { departmentId: "02", department: "電気", estimate: "A", hours: 2.3456 },
    { departmentId: "02", department: "電気", estimate: "B", hours: 30 }
  ]);
  assert.deepEqual(summarizeWorkHours(data, 2026, 12, "応援"), [
    { departmentId: "01", department: "機工", estimate: "A", hours: 15 }
  ]);
  assert.deepEqual(summarizeWorkHours(data, 2027, 1, "仕掛"), []);
});

test("丸めは個人別の項目単位で行い、一覧は番号ごとの金額を合算する", () => {
  let data = fixture();
  data = upsert(data, "costs", ["001", "002"].map(employee => ({
    year: 2026, month: 12, employee, pay: 5, health: 0, general: 0, childSupport: 0, care: 0, pension: 0, employment: 0, childContribution: 0
  })));
  const report = calculate(data, 2026, 12, "仕掛");
  assert.equal(report.rows[0].pay, 1);
  assert.equal(report.rows[1].pay, 1);
  assert.equal(report.summary[0].pay, 2);
  assert.equal(report.summary[0].total, 2);
});

test("小数時間の按分でちょうど0.5円の端数を正しく切り上げる", () => {
  let data = fixture();
  data = upsert(data, "costs", [{ year: 2026, month: 12, employee: "001", pay: 50, health: 0, general: 0, childSupport: 0, care: 0, pension: 0, employment: 0, childContribution: 0 }]);
  data = upsert(data, "work", [{ type: "仕掛", year: 2026, month: 12, day: 1, estimate: "端数", employee: "001", hours: 29 }]);
  assert.equal(calculate(data, 2026, 12, "仕掛").rows.find(row => row.estimate === "端数").pay, 15);
});

test("入力・参照・対象月の不足を拒否し、超過を警告する", () => {
  const data = fixture();
  assert.throws(() => remove(data, "departments", JSON.stringify(["01"])), /所属課/);
  assert.throws(() => upsert(data, "monthly", [{ year: 2026, month: 12, employee: "001", hours: 0 }]), /0より大きく/);
  assert.throws(() => upsert(data, "work", [{ type: "仕掛", year: 2026, month: 2, day: 29, estimate: "A", employee: "001", hours: 1 }]), /日付/);
  assert.throws(() => upsert(data, "work", [{ type: "仕掛", year: 2026, month: 12, day: 1, estimate: "A", employee: "999", hours: 1 }]), /見つかりません/);
  const missing = remove(data, "costs", JSON.stringify([2026, 12, "001"]));
  assert.throws(() => calculate(missing, 2026, 12, "仕掛"), /未登録/);
  const extra = upsert(data, "work", [{ type: "応援", year: 2026, month: 12, day: 1, estimate: "A", employee: "001", hours: 80 }]);
  assert.match(calculate(extra, 2026, 12, "仕掛").warnings[0], /超えています/);
  assert.equal(data.work.length, 5);
});

test("CSVの文字列・引用符・見出しを扱い、重複キーは一括拒否する", () => {
  const records = csvRecords("departments", '\ufeff課ID,課名\r\n01,"機工,製造"\r\n');
  assert.deepEqual(records, [{ id: "01", name: "機工,製造" }]);
  assert.throws(() => csvRecords("departments", "課名,課ID\n機工,01"), /見出し/);
  assert.throws(() => csvRecords("departments", "課ID,課名\n"), /データ行/);
  assert.throws(() => upsert(emptyData(), "departments", [{ id: "1", name: "A" }, { id: "1", name: "B" }]), /重複/);
});

test("社員CSVは日報名列の有無どちらでも取り込める", () => {
  assert.deepEqual(csvRecords("employees", "社員番号,氏名,所属（課ID）,日報名\n001,栗山,01,栗山（機）"),
    [{ id: "001", name: "栗山", department: "01", reportName: "栗山（機）" }]);
  assert.deepEqual(csvRecords("employees", "社員番号,氏名,所属（課ID）\n001,栗山,01"),
    [{ id: "001", name: "栗山", department: "01" }]);
  const data = upsert(upsert(emptyData(), "departments", [{ id: "01", name: "機工" }]),
    "employees", [{ id: "001", name: "栗山", department: "01" }]);
  assert.equal(data.employees[0].reportName, "");
});

test("Excelは帳票名、表示形式、行間、統一した見出しの書式を出力する", async () => {
  const report = calculate(fixture(), 2026, 12, "仕掛");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await createWorkbook(report));
  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ["仕掛内訳", "仕掛一覧"]);
  const detail = workbook.getWorksheet("仕掛内訳");
  assert.equal(detail.getCell("A1").value, "仕掛内訳");
  assert.match(detail.getCell("M1").value, /^\d{4}\/\d{1,2}\/\d{1,2}$/);
  assert.equal(detail.getCell("M1").alignment.horizontal, "right");
  assert.equal(detail.getCell("A2").value, null);
  const detailRows = detail.getRows(1, detail.rowCount);
  assert.equal(detailRows.some(row => row.getCell(1).value === "機工"), false);
  const person = detailRows.find(row => row.getCell(1).value === "栗山");
  assert.equal(person.getCell(2).value, 100);
  assert.equal(person.getCell(2).numFmt, "#,##0.0");
  const first = detail.getRows(1, detail.rowCount).find(row => row.getCell(1).value === "A");
  assert.equal(first.getCell(2).value, 10);
  assert.equal(first.getCell(2).numFmt, "#,##0.0");
  assert.equal(first.getCell(3).value, 0.1);
  assert.equal(first.getCell(3).numFmt, "0.00%");
  assert.equal(first.getCell(12).value, 1360);
  assert.equal(first.height, 24);
  const detailTotal = detail.getRows(1, detail.rowCount).find(row => row.getCell(1).value === "合計");
  assert.equal(detailTotal.getCell(2).value, 10);
  assert.equal(detailTotal.getCell(12).value, 1360);
  const header = detailRows.find(row => row.getCell(1).value === "見積・工程番号");
  assert.equal(header.getCell(6).value, "（内）一般保険");
  assert.equal(header.getCell(7).value, "（内）子子支援金");
  assert.equal(header.getCell(8).value, "（内）介護保険");
  assert.equal(header.getCell(4).fill.fgColor.argb, "FFC8C8C8");
  assert.equal(header.height, 30);
  assert.equal(new Set(Array.from({ length: 8 }, (_, i) => detail.getColumn(i + 4).width)).size, 1);
  const summary = workbook.getWorksheet("仕掛一覧");
  const summaryFirst = summary.getRows(1, summary.rowCount).find(row => row.getCell(1).value === "A");
  assert.equal(summaryFirst.getCell(11).value, 272);
  const summaryTotals = summary.getRows(1, summary.rowCount).filter(row => row.getCell(1).value === "合計");
  assert.equal(summaryTotals.length, 1);
  assert.equal(summaryTotals[0].getCell(10).value, 8160);
  assert.equal(summaryTotals[0].getCell(11).value, 408);
  const supportWorkbook = new ExcelJS.Workbook();
  await supportWorkbook.xlsx.load(await createWorkbook(calculate(fixture(), 2026, 12, "応援")));
  assert.deepEqual(supportWorkbook.worksheets.map(sheet => sheet.name), ["応援内訳", "応援一覧"]);
});

test("Excelは時間を小数第1位で表示しても元の精度を保持し、割合と金額の桁数をそろえる", async () => {
  let data = fixture();
  data = upsert(data, "monthly", [{ year: 2026, month: 12, employee: "001", hours: 100.1234 }]);
  data = upsert(data, "work", [{ type: "仕掛", year: 2026, month: 12, day: 3, employee: "001", estimate: "C", hours: 1.2345 }]);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await createWorkbook(calculate(data, 2026, 12, "仕掛")));
  const sheet = workbook.getWorksheet("仕掛内訳");
  const rows = sheet.getRows(1, sheet.rowCount);
  const person = rows.find(row => row.getCell(1).value === "栗山");
  const row = rows.find(item => item.getCell(1).value === "C");
  assert.equal(person.getCell(2).value, 100.1234);
  assert.equal(person.getCell(2).numFmt, "#,##0.0");
  assert.equal(row.getCell(2).value, 1.2345);
  assert.equal(row.getCell(2).numFmt, "#,##0.0");
  assert.equal(row.getCell(3).numFmt, "0.00%");
  for (let column = 4; column <= 13; column++) assert.equal(row.getCell(column).numFmt, "#,##0");
});

test("区分ごとの就労時間は他方を変更せず、異なる区分の操作を拒否する", () => {
  const data = fixture();
  const work = data.work.find(row => row.type === "応援");
  assert.throws(() => saveRecord(data, "work", { ...work, hours: 30 }, work._id, work, "仕掛"), /区分/);
  assert.throws(() => deleteRecord(data, "work", work._id, work, "仕掛"), /別の区分/);
  assert.throws(() => importRecords(data, "work", [work], data, "仕掛"), /異なる区分/);
  const updated = saveRecord(data, "work", { ...work, hours: 30 }, work._id, work, "応援");
  assert.equal(calculate(updated, 2026, 12, "応援").rows[0].hours, 30);
  assert.equal(calculate(updated, 2026, 12, "仕掛").rows[0].hours, 10);
  assert.deepEqual(updated.monthly, data.monthly);
  assert.deepEqual(updated.costs, data.costs);
});

test("同一行の古い編集・削除やCSV取込を拒否し、他の行は更新できる", () => {
  const data = fixture();
  const key = JSON.stringify([2026, 12, "001"]);
  const original = data.monthly[0];
  const changed = saveRecord(data, "monthly", { ...original, hours: 120 }, key, original, "仕掛");
  assert.throws(() => saveRecord(changed, "monthly", { ...original, hours: 150 }, key, original, "応援"), /別の画面/);
  assert.throws(() => deleteRecord(changed, "monthly", key, original, "応援"), /別の画面/);
  assert.throws(() => importRecords(changed, "monthly", [{ ...original, hours: 130 }], data, "応援"), /別の画面/);
  assert.throws(() => saveRecord(changed, "monthly", original, null, null, "応援"), /既にあります/);
  const other = changed.monthly[1];
  const updated = saveRecord(changed, "monthly", { ...other, hours: 90 }, JSON.stringify([2026, 12, "002"]), other, "応援");
  assert.equal(updated.monthly[0].hours, 120);
  assert.equal(updated.monthly[1].hours, 90);
  const deleted = deleteRecord(changed, "monthly", key, changed.monthly[0], "仕掛");
  assert.throws(() => saveRecord(deleted, "monthly", original, key, original, "応援"), /削除/);
  assert.throws(() => importRecords(changed, "monthly", [{ year: 2026, month: 11, employee: "001", hours: 10 }], upsert(data, "monthly", [{ year: 2026, month: 11, employee: "001", hours: 10 }]), "仕掛"), /別の画面/);
});

test("印刷CSSは画面のエラー表示を印刷から除外する", async () => {
  const css = await fs.readFile(path.join(__dirname, "../styles.css"), "utf8");
  assert.match(css, /@media print \{[\s\S]*\.report-section \.error \{ display: none; \}/);
});

test("共有ストアは従来データを保持し、同時操作を直列化して通知する", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "labor-store-test-"));
  const file = path.join(directory, "labor-cost-data.json");
  try {
    const data = fixture();
    await fs.writeFile(file, JSON.stringify(data));
    const notifications = [];
    const store = createStore(file, (sender, snapshot) => notifications.push([sender, snapshot.revision]));
    assert.deepEqual((await store.read()).data, data);
    const key1 = JSON.stringify([2026, 12, "001"]);
    const key2 = JSON.stringify([2026, 12, "002"]);
    const [first, second] = await Promise.all([
      store.modify(1, current => saveRecord(current, "monthly", { ...data.monthly[0], hours: 110 }, key1, data.monthly[0], "仕掛")),
      store.modify(2, current => saveRecord(current, "monthly", { ...data.monthly[1], hours: 90 }, key2, data.monthly[1], "応援"))
    ]);
    assert.deepEqual([first.revision, second.revision], [1, 2]);
    await assert.rejects(store.modify(2, current => deleteRecord(current, "monthly", key1, data.monthly[0], "応援")), /別の画面/);
    const final = await store.read();
    assert.deepEqual(final.data.monthly.map(row => row.hours), [110, 90, 100]);
    assert.deepEqual(final.data.work, data.work);
    assert.equal(final.revision, 2);
    assert.deepEqual(notifications, [[1, 1], [2, 2]]);
    assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), final.data);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
