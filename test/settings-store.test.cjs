const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { readSettings, writeSettings, sanitizeSettings } = require("../settings-store");
const { readWipNumbers, writeWipNumbers } = require("../settings-store");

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
    assert.deepEqual(await readWipNumbers(filePath), { "2026-12": { wip: ["111", "222"], support: ["333", "444"] } });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
