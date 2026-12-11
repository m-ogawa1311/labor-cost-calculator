const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { readSettings, writeSettings, sanitizeSettings } = require("../settings-store");
const { readWipNumbers, writeWipNumbers, migrateSupportNumbers, copyPreviousSupport } = require("../settings-store");
const { buildWorkRecords } = require("../wip-extract");

test("persists department settings and restores them", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "daily-report-store-"));
  const filePath = path.join(directory, "nested", "extract-settings.json");
  try {
    await writeSettings(filePath, {
      常傭: { startRow: "6", hourColumns: " O:T " },
      存在しない課: { startRow: "9" },
      管理: { startRow: "4", unknownKey: "x", employeeRow: 3 }
    });
    const restored = await readSettings(filePath);
    assert.deepEqual(restored, {
      常傭: { startRow: "6", hourColumns: "O:T" },
      管理: { startRow: "4" }
    });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("returns empty settings for missing or broken files", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "daily-report-store-"));
  try {
    assert.deepEqual(await readSettings(path.join(directory, "none.json")), {});
    const broken = path.join(directory, "broken.json");
    await fs.writeFile(broken, "{ not json");
    assert.deepEqual(await readSettings(broken), {});
    assert.deepEqual(sanitizeSettings(null), {});
    assert.deepEqual(sanitizeSettings([1, 2]), {});
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("仕掛・応援番号を1件ずつの一覧で保存し、旧形式の文字列も変換して読む", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "daily-report-numbers-"));
  const filePath = path.join(directory, "wip-numbers.json");
  try {
    await fs.writeFile(filePath, JSON.stringify({ "2026-11": "123\n456" }), "utf8");
    assert.deepEqual(await readWipNumbers(filePath), { "2026-11": { wip: ["123", "456"] } });

    const saved = await writeWipNumbers(filePath, {
      "2026-12": { wip: ["111", "111", " 222 "], support: "333,444", extra: "x" },
      "2026-13": { wip: ["999"] },
      "2027-01": { wip: ["   "] }
    });
    assert.deepEqual(saved, { "2026-12": { wip: ["111", "222"], support: ["333", "444"] } });
    assert.deepEqual(await readWipNumbers(filePath), saved);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("既存の全期間共通の応援除外番号を選択月に移し、他の月を保持する", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "daily-report-numbers-"));
  const filePath = path.join(directory, "wip-numbers.json");
  try {
    await fs.writeFile(filePath, JSON.stringify({
      "2026-11": { wip: ["W1"], support: ["A"] },
      "2026-12": { wip: ["W2"], support: ["B"], departments: { 機工: { support: ["1234"] } } },
      supportExclusions: { support: ["B", "C"], departments: { 機工: { support: ["1234", "A123"] }, 電工: { support: ["電"] } } }
    }));
    const migrated = migrateSupportNumbers(await readWipNumbers(filePath), "2026-12");
    assert.deepEqual(migrated, {
      "2026-11": { wip: ["W1"], support: ["A"] },
      "2026-12": { wip: ["W2"], support: ["B", "C"], departments: { 機工: { support: ["1234", "A123"] }, 電工: { support: ["電"] } } }
    });
    const records = ["A123", "B123", "9999"].map(estimate => ({
      date: "2026-12-01", department: "機工", employee: "山田", estimate, hours: 1
    }));
    const reportFor = month => buildWorkRecords(records, [], [{ id: "1", name: "山田" }], { year: 2026, month }, "応援",
      { departments: migrated[`2026-${month}`].departments, globalSupport: migrated[`2026-${month}`].support });
    assert.deepEqual(reportFor(11).work.map(row => row.estimate), ["B123", "9999"]);
    assert.deepEqual(reportFor(12).work.map(row => row.estimate), ["9999"]);
    migrated["2026-12"].support = ["C"];
    await writeWipNumbers(filePath, migrated);
    assert.deepEqual(await readWipNumbers(filePath), migrated);
    const persisted = JSON.parse(await fs.readFile(filePath, "utf8"));
    assert.deepEqual(persisted, migrated);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("前月コピーは年をまたぎ、全課を置換して仕掛番号と前月を保持する", () => {
  const numbers = {
    "2026-12": { wip: ["OLD"], support: ["Y"], departments: { 機工: { support: ["機"] } } },
    "2027-01": { wip: ["KEEP"], support: ["A"], departments: { 電工: { support: ["電"] } } }
  };
  const copied = copyPreviousSupport(numbers, "2027-01");
  assert.deepEqual(copied["2027-01"], {
    wip: ["KEEP"], support: ["Y"], departments: { 機工: { support: ["機"] } }
  });
  assert.deepEqual(numbers["2027-01"].support, ["A"]);
  copied["2027-01"].departments.機工.support.push("1234");
  assert.deepEqual(copied["2026-12"].departments.機工.support, ["機"]);
  assert.throws(() => copyPreviousSupport(numbers, "2026-12"), /登録されていません/);
  assert.throws(() => copyPreviousSupport(numbers, "1900-01"), /範囲外/);
  assert.throws(() => copyPreviousSupport(numbers, "2027-13"), /対象年月/);
  assert.throws(() => copyPreviousSupport({ ...numbers, supportExclusions: { support: ["Y"] } }, "2027-01"), /移行/);
});

test("破損した番号ファイルは空データとして扱わない", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "daily-report-numbers-"));
  try {
    const filePath = path.join(directory, "broken.json");
    await fs.writeFile(filePath, "{ broken");
    await assert.rejects(readWipNumbers(filePath), SyntaxError);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
