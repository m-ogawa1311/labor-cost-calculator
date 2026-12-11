const test = require("node:test");
const assert = require("node:assert/strict");
const { parseWipNumbers, matchesSupportNumber, buildWorkRecords, buildMonthlyTotals } = require("../wip-extract");
const { calculate } = require("../model");

const employees = [
  { id: "E001", name: "山田 太郎" },
  { id: "E002", name: "佐藤　花子" },
  { id: "E101", name: "鈴木 一" },
  { id: "E102", name: "鈴木 一" }
];
const period = { year: 2026, month: 12 };

test("登録番号テキストを改行・カンマ区切りで解釈し重複を除く", () => {
  assert.deepEqual(parseWipNumbers("12345\n67890, 12345、A-1\n\n"), ["12345", "67890", "A-1"]);
  assert.deepEqual(parseWipNumbers(""), []);
  assert.deepEqual(parseWipNumbers(null), []);
});

test("応援番号は課別登録に対応し、登録番号を除外して登録外を応援集計する", () => {
  assert.equal(matchesSupportNumber("機", "機工番号123"), true);
  assert.equal(matchesSupportNumber("機工", "機工番号123"), true);
  assert.equal(matchesSupportNumber("機工", "電工番号123"), false);
  assert.equal(matchesSupportNumber("1234", "1234"), true);
  assert.equal(matchesSupportNumber("1234", "12345"), false);
  assert.equal(matchesSupportNumber("A1234", "A1234"), true);
  assert.equal(matchesSupportNumber("B123", "B123"), true);
  assert.equal(matchesSupportNumber("A", "A123"), true);
  assert.equal(matchesSupportNumber("A", "A1234"), true);
  assert.equal(matchesSupportNumber("A", "B123"), false);

  const records = [
    { date: "2026-12-01", department: "機工", employee: "山田 太郎", estimate: "機工番号123", process: "", hours: 2 },
    { date: "2026-12-02", department: "機工", employee: "山田 太郎", estimate: "1234", process: "", hours: 3 },
    { date: "2026-12-03", department: "機工", employee: "山田 太郎", estimate: "7777", process: "", hours: 4 },
    { date: "2026-12-04", department: "機工", employee: "山田 太郎", estimate: "987654", process: "", hours: 5 }
  ];
  const result = buildWorkRecords(
    records,
    ["5555"],
    employees,
    period,
    "応援",
    {
      departments: { 機工: { support: ["機工", "1234"] } },
      globalSupport: []
    }
  );
  assert.deepEqual(result.work.map(item => [item.estimate, item.hours]), [
    ["7777", 4],
    ["987654", 5]
  ]);
});

test("応援除外番号は課別と全課共通を併用できる", () => {
  const records = [
    { date: "2026-12-01", department: "機工", employee: "山田 太郎", estimate: "A1234", process: "", hours: 2 },
    { date: "2026-12-01", department: "機工", employee: "山田 太郎", estimate: "B123", process: "", hours: 1 },
    { date: "2026-12-01", department: "機工", employee: "山田 太郎", estimate: "C999", process: "", hours: 1 },
    { date: "2026-12-02", department: "電工", employee: "佐藤花子", estimate: "共通番号", process: "", hours: 3 },
    { date: "2026-12-03", department: "機工", employee: "山田 太郎", estimate: "7777", process: "", hours: 4 }
  ];
  const result = buildWorkRecords(records, [], employees, period, "応援", {
    departments: { 機工: { support: ["機"] } },
    globalSupport: ["A1234", "B123", "C", "共通"]
  });
  assert.deepEqual(result.work.map(item => [item.employee, item.estimate, item.hours]), [
    ["E001", "7777", 4]
  ]);
});

test("全課共通のY登録は見積番号がないY始まりの工程番号だけを除外する", () => {
  const records = [
    { date: "2026-12-01", department: "機工", employee: "山田 太郎", estimate: "", process: "Y1234", hours: 2 },
    { date: "2026-12-02", department: "電工", employee: "山田 太郎", estimate: "  ", process: " Y-特別 ", hours: 3 },
    { date: "2026-12-03", department: "機工", employee: "山田 太郎", estimate: "12345", process: "Y1234", hours: 4 },
    { date: "2026-12-04", department: "電工", employee: "山田 太郎", estimate: "", process: "A1234", hours: 5 },
    { date: "2026-12-05", department: "機工", employee: "山田 太郎", estimate: "Y9999", process: "Y1234", hours: 6 }
  ];
  const result = buildWorkRecords(records, [], employees, period, "応援", { globalSupport: ["Y"] });
  assert.deepEqual(result.work.map(item => [item.estimate, item.hours]), [
    ["12345", 4], ["A1234", 5], ["Y9999", 6]
  ]);
  assert.deepEqual(result.unusedNumbers, []);
  assert.equal(buildWorkRecords(records, [], employees, period, "応援").work.length, 5);
  assert.deepEqual(buildWorkRecords([records[2]], [], employees, period, "応援", { globalSupport: ["Y"] }).unusedNumbers, ["Y"]);
  assert.deepEqual(buildWorkRecords([records[2]], [], employees, period, "応援", { globalSupport: ["Y", "Y1234"] }).work, []);
  assert.deepEqual(buildWorkRecords([records[2]], [], employees, period, "応援", {
    departments: { 機工: { support: ["Y"] } }
  }).work, []);
  assert.deepEqual(buildWorkRecords(records, ["Y1234"], employees, period, "仕掛").work.map(item => item.hours), [2, 4, 6]);
  assert.equal(buildMonthlyTotals(records, employees, period)[0].hours, 20);
});

test("見積・工程番号の一致で区分付きの就労時間を作り、不一致を報告する", () => {
  const records = [
    { date: "2026-12-01", employee: "山田 太郎", estimate: "12345", process: "01", hours: 2.5 },
    { date: "2026-12-02", employee: "佐藤花子", estimate: "99999", process: "67890", hours: 1.25 },
    { date: "2026-12-03", employee: "不明 社員", estimate: "12345", process: "", hours: 3 },
    { date: "2026-12-04", employee: "鈴木 一", estimate: "12345", process: "", hours: 4 },
    { date: "2026-12-05", employee: "山田 太郎", estimate: "対象外", process: "対象外", hours: 5 }
  ];
  const result = buildWorkRecords(records, ["12345", "67890", "00000"], employees, period, "応援");

  assert.equal(result.matchedCount, 3);
  assert.deepEqual(result.work.map(item => [item.employee, item.estimate, item.day, item.hours, item.type]), [
    ["E001", "12345", 1, 2.5, "応援"],
    ["E002", "99999", 2, 1.25, "応援"],
    ["E001", "対象外", 5, 5, "応援"]
  ]);
  assert.ok(result.work.every(item => item._id && item.year === 2026 && item.month === 12));
  assert.deepEqual(result.unmatchedEmployees, [{ name: "不明 社員", count: 1 }]);
  assert.deepEqual(result.ambiguousEmployees, ["鈴木 一"]);
  assert.deepEqual(result.unusedNumbers, []);
});

test("社員マスタの日報名で日報の氏名と紐づけできる", () => {
  const mapped = [
    { id: "E001", name: "山田 太郎", reportName: "山田（太）" },
    { id: "E002", name: "佐藤　花子", reportName: "" }
  ];
  const records = [
    { date: "2026-12-01", employee: "山田（太）", estimate: "12345", process: "", hours: 2 },
    { date: "2026-12-02", employee: "山田 太郎", estimate: "12345", process: "", hours: 1 },
    { date: "2026-12-03", employee: "佐藤花子", estimate: "12345", process: "", hours: 3 }
  ];
  const result = buildWorkRecords(records, ["12345"], mapped, period);
  assert.deepEqual(result.work.map(item => [item.employee, item.hours]), [["E001", 2], ["E001", 1], ["E002", 3]]);
  assert.deepEqual(result.unmatchedEmployees, []);
  assert.deepEqual(buildMonthlyTotals(records, mapped, period), [
    { year: 2026, month: 12, employee: "E001", hours: 3 },
    { year: 2026, month: 12, employee: "E002", hours: 3 }
  ]);
});

test("日報名が別社員の氏名と重複する場合は照合せず警告する", () => {
  const conflicted = [
    { id: "E001", name: "山田 太郎" },
    { id: "E002", name: "佐藤 花子", reportName: "山田太郎" }
  ];
  const records = [
    { date: "2026-12-01", employee: "山田 太郎", estimate: "12345", process: "", hours: 2 },
    { date: "2026-12-02", employee: "佐藤 花子", estimate: "12345", process: "", hours: 4 }
  ];
  const result = buildWorkRecords(records, ["12345"], conflicted, period);
  assert.deepEqual(result.work.map(item => [item.employee, item.hours]), [["E002", 4]]);
  assert.deepEqual(result.ambiguousEmployees, ["山田 太郎"]);
});

test("月間就労時間を日報の社員ごとの全時間合計から求める", () => {
  const records = [
    { date: "2026-12-01", employee: "山田太郎", estimate: "12345", process: "", hours: 7.75 },
    { date: "2026-12-02", employee: "山田 太郎", estimate: "対象外", process: "", hours: 8 },
    { date: "2026-12-03", employee: "佐藤 花子", estimate: "67890", process: "", hours: 6.5 },
    { date: "2026-12-04", employee: "鈴木 一", estimate: "12345", process: "", hours: 4 },
    { date: "2026-12-05", employee: "不明 社員", estimate: "12345", process: "", hours: 3 }
  ];
  const monthly = buildMonthlyTotals(records, employees, period);
  assert.deepEqual(monthly, [
    { year: 2026, month: 12, employee: "E001", hours: 15.75 },
    { year: 2026, month: 12, employee: "E002", hours: 6.5 }
  ]);
});

test("労務費と登録番号だけで日報から仕掛労務費を計算できる", () => {
  const records = [
    { date: "2026-12-01", employee: "山田太郎", estimate: "12345", process: "", hours: 10 },
    { date: "2026-12-02", employee: "山田 太郎", estimate: "", process: "12345", hours: 6 },
    { date: "2026-12-03", employee: "山田 太郎", estimate: "対象外", process: "99", hours: 144 }
  ];
  const { work } = buildWorkRecords(records, ["12345"], employees, period);
  const monthly = buildMonthlyTotals(records, employees, period);
  const data = {
    departments: [{ id: "D1", name: "常傭課" }],
    employees: [{ id: "E001", name: "山田 太郎", department: "D1" }],
    monthly,
    costs: [{
      year: 2026, month: 12, employee: "E001",
      pay: 320000, health: 16000, general: 0, childSupport: 0, care: 0,
      pension: 30000, employment: 2000, childContribution: 1000
    }],
    work
  };
  const report = calculate(data, 2026, 12, "仕掛");
  assert.equal(report.rows.length, 1);
  const row = report.rows[0];
  assert.equal(row.monthlyHours, 160);
  assert.equal(row.hours, 16);
  assert.equal(row.ratio, 0.1);
  assert.equal(row.pay, 32000);
  assert.equal(row.total, 32000 + 1600 + 3000 + 200 + 100);
  assert.equal(report.summary[0].total, row.total);
});
