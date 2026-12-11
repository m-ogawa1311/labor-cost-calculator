const { app, BrowserWindow, WebContentsView, dialog, ipcMain, webContents } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { schemas, saveRecord, deleteRecord, importRecords, summarizeWorkHours, calculate } = require("./model");
const { csvRecords } = require("./csv");
const { createWorkbook } = require("./excel-export");
const { createStore } = require("./store");
const { extractDailyReports, profiles } = require("./parser");
const { readSettings, writeSettings, readWipNumbers, writeWipNumbers, validatePeriod,
  migrateSupportNumbers, previousPeriod, copyPreviousSupport } = require("./settings-store");
const { buildWorkRecords, buildMonthlyTotals } = require("./wip-extract");

let store;
let launchTab;
let lastExtract = null;
const selectedReportFiles = new Map();

const TAB_HEIGHT = 44;
const tabDefinitions = [
  { id: "master", file: "index.html", query: { mode: "仕掛", view: "master" }, preload: "preload.js" },
  { id: "extract", file: "extractor.html", query: null, preload: "extractor-preload.js" },
  { id: "numbers", file: "numbers.html", query: null, preload: "numbers-preload.js" },
  { id: "costs", file: "index.html", query: { mode: "仕掛", view: "costs" }, preload: "preload.js" },
  { id: "wip", file: "index.html", query: { mode: "仕掛", view: "report" }, preload: "preload.js" },
  { id: "support", file: "index.html", query: { mode: "応援", view: "report" }, preload: "preload.js" }
];
let mainWindow = null;
const tabViews = new Map();
let activeTab = "wip";
let numbersQueue = Promise.resolve();
const sharedPeriod = (() => {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
})();

function tabFromArguments(args) {
  if (args.includes("--labor-mode=extract")) return "extract";
  return args.includes("--labor-mode=support") ? "support" : "wip";
}

function ownerWindow(sender) {
  return BrowserWindow.fromWebContents(sender) || mainWindow;
}

function extractorSettingsPath() {
  return path.join(app.getPath("userData"), "extract-settings.json");
}

function wipNumbersPath() {
  return path.join(app.getPath("userData"), "wip-numbers.json");
}

function modifyNumbers(action) {
  const operation = numbersQueue.then(async () => action(await readWipNumbers(wipNumbersPath())));
  numbersQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

function requireSupportMigration(numbers) {
  if (numbers.supportExclusions) throw new Error("先に全期間共通の応援除外番号を対象年月に移行してください。");
}

function profileForDepartment(department) {
  const profile = profiles.find(item => item.department === department);
  if (!profile) throw new Error("課の指定が正しくありません。");
  return profile;
}

function extractorCsvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function reportsCsv(records) {
  const columns = [
    ["date", "日付"], ["department", "課"], ["employee", "社員"],
    ["estimate", "見積・工程番号"], ["process", "工程No."],
    ["description", "作業内容"], ["workPlace", "作業場所"],
    ["allowance", "諸手当"], ["hours", "時間"],
    ["sourceFile", "日報ファイル"], ["sourceSheet", "シート"],
    ["sourceRow", "行"]
  ];
  return [
    columns.map(([, title]) => extractorCsvCell(title)).join(","),
    ...records.map(record => columns.map(([key]) =>
      extractorCsvCell(key === "hours" ? Math.round(record.hours * 100) / 100 : record[key])).join(","))
  ].join("\r\n");
}

function registerExtractorHandlers() {
  ipcMain.handle("reports:get-departments", async () => {
    const saved = await readSettings(extractorSettingsPath());
    return profiles.map(profile => ({
      department: profile.department,
      settings: { ...profile.settings, ...(saved[profile.department] || {}) }
    }));
  });

  ipcMain.handle("reports:save-settings", (_event, settings) =>
    writeSettings(extractorSettingsPath(), settings));

  ipcMain.handle("reports:select-file", async (event, department) => {
    profileForDepartment(department);
    const result = await dialog.showOpenDialog(ownerWindow(event.sender), {
      title: `${department}の日報Excelを選択`,
      properties: ["openFile"],
      filters: [{ name: "Excel", extensions: ["xlsx", "xlsm"] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    const filePath = result.filePaths[0];
    selectedReportFiles.set(department, filePath);
    return path.basename(filePath);
  });

  ipcMain.handle("reports:clear-file", (_event, department) => {
    profileForDepartment(department);
    selectedReportFiles.delete(department);
  });

  ipcMain.handle("reports:load", async (_event, requestedPeriod, departmentSettings) => {
    const files = profiles
      .filter(profile => selectedReportFiles.has(profile.department))
      .map(profile => ({ department: profile.department, filePath: selectedReportFiles.get(profile.department) }));
    const result = await extractDailyReports(files, requestedPeriod, departmentSettings);
    lastExtract = result;
    return result;
  });

  ipcMain.handle("reports:save-csv", async (event, records, period) => {
    if (!Array.isArray(records) || !records.length) throw new Error("保存する抽出データがありません。");
    const result = await dialog.showSaveDialog(ownerWindow(event.sender), {
      title: "抽出データをCSV保存",
      defaultPath: `就労時間抽出_${period.year}年${period.month}月.csv`,
      filters: [{ name: "CSV", extensions: ["csv"] }]
    });
    if (result.canceled || !result.filePath) return false;
    await fs.writeFile(result.filePath, `\ufeff${reportsCsv(records)}`, "utf8");
    return true;
  });

  ipcMain.handle("numbers:get", () => readWipNumbers(wipNumbersPath()));
  ipcMain.handle("numbers:getDepartments", () => profiles.map(profile => profile.department));

  ipcMain.handle("numbers:add", async (_event, period, field, value, department) => {
    validateNumbersTarget(period, field);
    const number = normalizeNumberInput(value);
    if (field === "support") validateSupportNumber(number, department);
    return modifyNumbers(async numbers => {
      if (field === "support") requireSupportMigration(numbers);
      const entry = { ...(numbers[period] || {}) };
      if (field === "support" && department && department !== "__common__") {
        const departments = { ...(entry.departments || {}) };
        const departmentEntry = { ...(departments[department] || {}) };
        const list = [...(departmentEntry.support || [])];
        if (list.includes(number)) throw new Error("同じ番号が既に登録されています。");
        list.push(number);
        departments[department] = { support: list };
        entry.departments = departments;
      } else {
        const list = [...(entry[field] || [])];
        if (list.includes(number)) throw new Error("同じ番号が既に登録されています。");
        list.push(number);
        entry[field] = list;
      }
      numbers[period] = entry;
      return writeWipNumbers(wipNumbersPath(), numbers);
    });
  });

  ipcMain.handle("numbers:remove", async (_event, period, field, value, department) => {
    validateNumbersTarget(period, field);
    const number = String(value ?? "").trim();
    return modifyNumbers(async numbers => {
      if (field === "support") requireSupportMigration(numbers);
      const entry = { ...(numbers[period] || {}) };
      if (field === "support" && department && department !== "__common__") {
        const departments = { ...(entry.departments || {}) };
        const departmentEntry = { ...(departments[department] || {}) };
        departmentEntry.support = (departmentEntry.support || []).filter(item => item !== number);
        if (!departmentEntry.support.length) delete departmentEntry.support;
        if (Object.keys(departmentEntry).length) departments[department] = departmentEntry;
        else delete departments[department];
        if (Object.keys(departments).length) entry.departments = departments;
        else delete entry.departments;
      } else {
        entry[field] = (entry[field] || []).filter(item => item !== number);
        if (!entry[field].length) delete entry[field];
      }
      if (Object.keys(entry).length) numbers[period] = entry;
      else delete numbers[period];
      return writeWipNumbers(wipNumbersPath(), numbers);
    });
  });

  ipcMain.handle("numbers:migrateSupport", (_event, period) => {
    validatePeriod(period);
    return modifyNumbers(numbers => writeWipNumbers(wipNumbersPath(), migrateSupportNumbers(numbers, period)));
  });

  ipcMain.handle("numbers:copyPreviousSupport", (event, period) => {
    const previous = previousPeriod(period);
    return modifyNumbers(async numbers => {
      const copied = copyPreviousSupport(numbers, period);
      const confirmation = await dialog.showMessageBox(ownerWindow(event.sender), {
        type: "warning", buttons: ["コピーする", "キャンセル"], defaultId: 1, cancelId: 1,
        message: `${previous} の応援除外番号を ${period} にコピーしますか？`,
        detail: "全課共通とすべての課の登録を置き換えます。仕掛番号は変更されません。"
      });
      if (confirmation.response !== 0) return null;
      return writeWipNumbers(wipNumbersPath(), copied);
    });
  });
}

function validateNumbersTarget(period, field) {
  if (!["wip", "support"].includes(field)) throw new Error("区分が不正です。");
  validatePeriod(period);
}

function normalizeNumberInput(value) {
  const number = String(value ?? "").trim();
  if (!number) throw new Error("番号を入力してください。");
  if (number.length > 20) throw new Error("番号は20文字以内で入力してください。");
  if (/[\s\u3000,、;；]/.test(number)) throw new Error("番号に空白や区切り文字は使えません。");
  return number;
}

function validateSupportNumber(number, department) {
  if (!department) throw new Error("課または全課共通を選択してください。");
  if (!/^(?:[\u3400-\u4dbf\u4e00-\u9fff]{1,2}|\d{4}|[A-Za-z](?:\d{3,4})?)$/.test(number)) {
    throw new Error("応援番号は漢字1～2文字、数値4桁、アルファベット1文字、またはアルファベット1文字＋数値3～4桁で登録してください。");
  }
}

async function buildReportInputs(year, month, type) {
  if (!lastExtract || lastExtract.period.year !== year || lastExtract.period.month !== month) {
    throw new Error("対象年月の日報が読み込まれていません。「日報読込」タブで日報を読み込んでください。");
  }
  const stored = await readWipNumbers(wipNumbersPath());
  if (type === "応援") requireSupportMigration(stored);
  const monthEntry = stored[`${year}-${String(month).padStart(2, "0")}`] || {};
  const numbers = monthEntry.wip || [];
  if (type !== "応援" && !numbers.length) {
    throw new Error("仕掛の見積・工程番号が未登録です。「仕掛・応援番号登録」タブで登録してください。");
  }
  const snapshot = await store.read();
  const matched = type === "応援"
    ? buildWorkRecords(lastExtract.records, [], snapshot.data.employees, lastExtract.period, type,
      { departments: monthEntry.departments || {}, globalSupport: monthEntry.support || [] })
    : buildWorkRecords(lastExtract.records, numbers, snapshot.data.employees, lastExtract.period, type);
  const warnings = [];
  for (const item of matched.unmatchedEmployees) {
   warnings.push(`社員マスタに「${item.name}」が見つからないため ${item.count}件を除外しました。社員マスタの日報名に登録すると照合できます。`);
  }
  for (const name of matched.ambiguousEmployees) {
   warnings.push(`「${name}」は氏名・日報名が複数の社員に該当するため除外しました。社員マスタを確認してください。`);
  }
  if (matched.unusedNumbers.length) {
    warnings.push(`一致する日報データがない番号: ${matched.unusedNumbers.join("、")}`);
  }
  if (!matched.work.length) {
    throw new Error(`登録した番号に一致する計算対象がありません。${warnings.join(" ")}`);
  }
  const monthly = buildMonthlyTotals(lastExtract.records, snapshot.data.employees, lastExtract.period);
  const data = { ...structuredClone(snapshot.data), monthly, work: matched.work };
  return { snapshot, data, warnings };
}

function registerHandlers() {
  ipcMain.handle("schema", () => schemas);
  ipcMain.handle("data:list", () => store.read());
  ipcMain.handle("work:summarize", async (_event, year, month, mode) => {
    const snapshot = await store.read();
    return summarizeWorkHours(snapshot.data, year, month, mode);
  });
  ipcMain.handle("data:save", (event, type, record, originalKey, expected, mode) =>
    store.modify(event.sender.id, data => saveRecord(data, type, record, originalKey, expected, mode)));
  ipcMain.handle("data:remove", (event, type, key, expected, mode) =>
    store.modify(event.sender.id, data => deleteRecord(data, type, key, expected, mode)));
  ipcMain.handle("data:import", async (event, type, mode) => {
    const baseline = await store.read();
    const result = await dialog.showOpenDialog(ownerWindow(event.sender), {
      title: "CSVを選択", properties: ["openFile"], filters: [{ name: "CSV", extensions: ["csv"] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    const buffer = await fs.readFile(result.filePaths[0]);
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
    catch { throw new Error("CSVはUTF-8形式で保存してください。"); }
    const records = csvRecords(type, text);
    const snapshot = await store.modify(event.sender.id, current => importRecords(current, type, records, baseline.data, mode));
    return { snapshot, count: records.length };
  });
  ipcMain.handle("data:template", async (event, type) => {
    if (!schemas[type]) throw new Error("データ種別が不正です。");
    const result = await dialog.showSaveDialog(ownerWindow(event.sender), {
      title: "CSVひな形を保存", defaultPath: `${schemas[type].label}.csv`,
      filters: [{ name: "CSV", extensions: ["csv"] }]
    });
    if (result.canceled || !result.filePath) return false;
    const header = schemas[type].fields.map(field => `"${field[1].replace(/"/g, '""')}"`).join(",");
    await fs.writeFile(result.filePath, `\ufeff${header}\r\n`, "utf8");
    return true;
  });
  ipcMain.handle("report:calculate", async (_event, year, month, type) => {
    year = Number(year); month = Number(month);
    const { snapshot, data, warnings } = await buildReportInputs(year, month, type);
    const report = calculate(data, year, month, type);
    return { report: { ...report, warnings: [...warnings, ...report.warnings] }, revision: snapshot.revision };
  });
  ipcMain.handle("report:export", async (event, year, month, type, expectedRevision) => {
    year = Number(year); month = Number(month);
    const snapshot = await store.read();
    if (snapshot.revision !== expectedRevision) throw new Error("データが更新されました。帳票を再計算してください。");
    const { data, warnings } = await buildReportInputs(year, month, type);
    const report = calculate(data, year, month, type);
    const result = await dialog.showSaveDialog(ownerWindow(event.sender), {
      title: "Excelファイルを保存", defaultPath: `${year}年${month}月_${type}労務費.xlsx`,
      filters: [{ name: "Excel", extensions: ["xlsx"] }]
    });
    if (result.canceled || !result.filePath) return false;
    if ((await store.read()).revision !== expectedRevision) throw new Error("データが更新されました。帳票を再計算してください。");
    await fs.writeFile(result.filePath, await createWorkbook({ ...report, warnings: [...warnings, ...report.warnings] }));
    return true;
  });
}

function createWindow(initialTab = "wip") {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    selectTab(initialTab);
    return;
  }
  mainWindow = new BrowserWindow({
    width: 1500, height: 940, minWidth: 850, minHeight: 700, autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "tabs-preload.js"),
      nodeIntegration: false, contextIsolation: true, sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.loadFile(path.join(__dirname, "tabs.html")).catch(error => {
    dialog.showErrorBox("起動エラー", error.message);
    mainWindow.close();
  });
  for (const definition of tabDefinitions) {
    const view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, definition.preload),
        nodeIntegration: false, contextIsolation: true, sandbox: true
      }
    });
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const loading = definition.query
      ? view.webContents.loadFile(path.join(__dirname, definition.file), { query: definition.query })
      : view.webContents.loadFile(path.join(__dirname, definition.file));
    loading.catch(error => dialog.showErrorBox("起動エラー", error.message));
    mainWindow.contentView.addChildView(view);
    tabViews.set(definition.id, view);
  }
  const layout = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [width, height] = mainWindow.getContentSize();
    const bounds = { x: 0, y: TAB_HEIGHT, width, height: Math.max(0, height - TAB_HEIGHT) };
    for (const view of tabViews.values()) view.setBounds(bounds);
  };
  mainWindow.on("resize", layout);
  mainWindow.on("closed", () => {
    for (const view of tabViews.values()) {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    tabViews.clear();
    mainWindow = null;
  });
  layout();
  selectTab(initialTab);
}

function selectTab(id) {
  if (!tabViews.has(id)) id = "wip";
  activeTab = id;
  for (const [tabId, view] of tabViews) {
    view.setVisible(tabId === id);
  }
  const view = tabViews.get(id);
  if (view && !view.webContents.isDestroyed()) view.webContents.focus();
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send("tabs:changed", id);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  launchTab = tabFromArguments(process.argv);
  app.on("second-instance", (_event, commandLine) => {
    app.whenReady().then(() => createWindow(tabFromArguments(commandLine)));
  });
  app.whenReady().then(() => {
    store = createStore(path.join(app.getPath("userData"), "labor-cost-data.json"), (senderId, snapshot) => {
      for (const contents of webContents.getAllWebContents()) {
        if (!contents.isDestroyed() && contents.id !== senderId) contents.send("data:changed", snapshot);
      }
    });
    ipcMain.handle("tabs:select", (_event, id) => selectTab(typeof id === "string" ? id : "wip"));
    ipcMain.handle("period:get", () => sharedPeriod);
    ipcMain.handle("period:set", (event, year, month) => {
      year = Number(year); month = Number(month);
      if (!Number.isInteger(year) || year < 1900 || year > 9999 ||
          !Number.isInteger(month) || month < 1 || month > 12) {
        throw new Error("対象年月を正しく指定してください。");
      }
      if (sharedPeriod.year !== year || sharedPeriod.month !== month) {
        sharedPeriod.year = year;
        sharedPeriod.month = month;
        for (const contents of webContents.getAllWebContents()) {
          if (!contents.isDestroyed() && contents.id !== event.sender.id) {
            contents.send("period:changed", { ...sharedPeriod });
          }
        }
      }
      return { ...sharedPeriod };
    });
    registerHandlers();
    registerExtractorHandlers();
    createWindow(launchTab);
    app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(launchTab); });
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
