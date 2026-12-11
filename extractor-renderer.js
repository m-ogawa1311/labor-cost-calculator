const $ = id => document.getElementById(id);
const pageSize = 100;
const settingFields = [
  ["startRow", "開始行", "number"],
  ["endRow", "終了行", "number"],
  ["employeeRow", "社員名行", "number"],
  ["estimateColumn", "見積・番号列", "text"],
  ["processColumn", "工程No.列", "text"],
  ["descriptionColumn", "作業内容列", "text"],
  ["workPlaceColumn", "作業場所列", "text"],
  ["allowanceColumn", "諸手当列", "text"],
  ["hourColumns", "時間列", "text"]
];
let loaded = null;
let currentPage = 0;
let departments = [];
let selectedDepartment = "";

function localMonth(period) {
  return `${period.year}-${String(period.month).padStart(2, "0")}`;
}

function setStatus(message, error = false) {
  $("status").textContent = message;
  $("status").className = error ? "error" : "success";
}

function makeCell(value) {
  const cell = document.createElement("td");
  cell.textContent = value === null || value === undefined ? "" : String(value);
  return cell;
}

function makeSettingInput(department, key, label, type, value) {
  const input = document.createElement("input");
  input.type = type;
  input.value = value;
  input.dataset.department = department;
  input.dataset.setting = key;
  if (type === "number") {
    input.min = "1";
    input.step = "1";
  }
  input.setAttribute("aria-label", `${department} ${label}`);
  return input;
}

function invalidateLoadedData() {
  if (!loaded) return;
  loaded = null;
  $("summary").hidden = true;
  $("results-panel").hidden = true;
  $("save-csv").disabled = true;
}

function renderDepartmentSettings(items) {
  departments = items;
  const body = $("department-settings");
  body.replaceChildren();
  for (const item of items) {
    const row = document.createElement("tr");
    const departmentCell = makeCell(item.department);
    row.append(departmentCell);

    const fileCell = document.createElement("td");
    fileCell.className = "file-cell";
    const selectButton = document.createElement("button");
    selectButton.type = "button";
    selectButton.textContent = "Excelを選択";
    const clearButton = document.createElement("button");
    clearButton.type = "button";
    clearButton.textContent = "解除";
    clearButton.disabled = true;
    const fileName = document.createElement("span");
    fileName.className = "file-name";
    fileName.textContent = "未選択";
    selectButton.addEventListener("click", async () => {
      try {
        const selected = await window.dailyReportsApi.selectFile(item.department);
        if (!selected) return;
        fileName.textContent = selected;
        clearButton.disabled = false;
        invalidateLoadedData();
        setStatus(`${item.department}の日報Excelを指定しました。`);
      } catch (error) {
        setStatus(error.message || String(error), true);
      }
    });
    clearButton.addEventListener("click", async () => {
      try {
        await window.dailyReportsApi.clearFile(item.department);
        fileName.textContent = "未選択";
        clearButton.disabled = true;
        invalidateLoadedData();
        setStatus(`${item.department}の日報Excelを解除しました。`);
      } catch (error) {
        setStatus(error.message || String(error), true);
      }
    });
    fileCell.append(selectButton, clearButton, fileName);
    row.append(fileCell);

    for (const [key, label, type] of settingFields) {
      const cell = document.createElement("td");
      cell.append(makeSettingInput(item.department, key, label, type, item.settings[key] ?? ""));
      row.append(cell);
    }
    body.append(row);
  }
}

function collectSettings() {
  const result = {};
  for (const item of departments) {
    result[item.department] = { ...item.settings };
  }
  for (const input of $("department-settings").querySelectorAll("[data-setting]")) {
    result[input.dataset.department][input.dataset.setting] = input.value.trim();
  }
  return result;
}

function renderDepartmentTabs(result) {
  const tabs = $("department-tabs");
  tabs.replaceChildren();
  selectedDepartment = "";
  const counts = new Map();
  for (const record of result.records) {
    counts.set(record.department, (counts.get(record.department) || 0) + 1);
  }
  const availableDepartments = [...new Set(result.loadedFiles.map(file => file.department))];
  const choices = [
    { department: "", label: `全課（${result.records.length}件）` },
    ...availableDepartments.map(department => ({
      department,
      label: `${department}（${counts.get(department) || 0}件）`
    }))
  ];
  for (const choice of choices) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "department-tab";
    button.dataset.department = choice.department;
    button.textContent = choice.label;
    button.setAttribute("aria-pressed", String(choice.department === selectedDepartment));
    tabs.append(button);
  }
}

function filteredRecords() {
  const query = $("search").value.trim().toLocaleLowerCase("ja");
  return loaded.records.filter(record =>
    (!selectedDepartment || record.department === selectedDepartment) &&
    (!query || Object.values(record).some(value =>
      String(value ?? "").toLocaleLowerCase("ja").includes(query))));
}

function formatHours(hours) {
  return new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(hours);
}

function renderTotals(records) {
  const totals = new Map();
  for (const record of records) {
    const key = `${record.department}\u0000${record.employee}`;
    const entry = totals.get(key) ||
      { department: record.department, employee: record.employee, hours: 0 };
    entry.hours += record.hours;
    totals.set(key, entry);
  }
  const departmentTotals = new Map();
  for (const entry of totals.values()) {
    departmentTotals.set(entry.department, (departmentTotals.get(entry.department) || 0) + entry.hours);
  }
  const body = $("totals");
  body.replaceChildren();
  for (const [department, departmentHours] of departmentTotals) {
    const employees = [...totals.values()]
      .filter(entry => entry.department === department)
      .sort((a, b) => a.employee.localeCompare(b.employee, "ja"));
    for (const entry of employees) {
      const row = document.createElement("tr");
      row.append(makeCell(entry.department), makeCell(entry.employee), makeCell(formatHours(entry.hours)));
      body.append(row);
    }
    const subtotal = document.createElement("tr");
    subtotal.className = "subtotal-row";
    subtotal.append(makeCell(department), makeCell("課合計"), makeCell(formatHours(departmentHours)));
    body.append(subtotal);
  }
  if (departmentTotals.size > 1) {
    const grandTotal = [...departmentTotals.values()].reduce((sum, hours) => sum + hours, 0);
    const row = document.createElement("tr");
    row.className = "grand-total-row";
    row.append(makeCell("全課"), makeCell("合計"), makeCell(formatHours(grandTotal)));
    body.append(row);
  }
}

function renderRecords() {
  if (!loaded) return;
  const records = filteredRecords();
  renderTotals(records);
  const pageCount = Math.max(1, Math.ceil(records.length / pageSize));
  currentPage = Math.min(currentPage, pageCount - 1);
  const start = currentPage * pageSize;
  const body = $("records");
  body.replaceChildren();
  for (const record of records.slice(start, start + pageSize)) {
    const row = document.createElement("tr");
    row.append(
      makeCell(record.date),
      makeCell(record.department),
      makeCell(record.employee),
      makeCell(record.estimate),
      makeCell(record.process),
      makeCell(record.description),
      makeCell(record.workPlace),
      makeCell(record.allowance),
      makeCell(formatHours(record.hours)),
      makeCell(`${record.sourceFile} / ${record.sourceSheet}行${record.sourceRow}`)
    );
    body.append(row);
  }
  $("page-info").textContent = records.length
    ? `${start + 1}〜${Math.min(start + pageSize, records.length)}件 / ${records.length}件`
    : "該当するデータはありません。";
  $("previous-page").disabled = currentPage === 0;
  $("next-page").disabled = currentPage + 1 >= pageCount;
}

function renderLoadedData(result) {
  loaded = result;
  currentPage = 0;
  $("summary").hidden = false;
  $("results-panel").hidden = false;
  $("summary-period").textContent = `${result.period.year}年${result.period.month}月`;
  $("summary-files").textContent = `${result.loadedFiles.length}件`;
  $("summary-records").textContent = `${result.records.length}件`;
  $("summary-errors").textContent = `${result.warnings.length}件`;
  $("loaded-departments").textContent =
    `読み込み済み: ${result.loadedFiles.map(file => file.department).join("、")}`;
  $("save-csv").disabled = result.records.length === 0;
  renderDepartmentTabs(result);

  const warnings = $("warnings");
  warnings.replaceChildren();
  warnings.hidden = result.warnings.length === 0;
  for (const message of result.warnings) {
    const item = document.createElement("li");
    item.textContent = message;
    warnings.append(item);
  }
  renderRecords();
}

$("load-reports").addEventListener("click", async () => {
  $("load-reports").disabled = true;
  setStatus("日報を読み込んでいます…");
  try {
    const result = await window.dailyReportsApi.loadReports($("period").value, collectSettings());
    renderLoadedData(result);
    setStatus(`${result.records.length}件を読み込みました。${result.warnings.length ? `エラー ${result.warnings.length}件を確認してください。` : ""}`, result.warnings.length > 0);
  } catch (error) {
    setStatus(error.message || String(error), true);
  } finally {
    $("load-reports").disabled = false;
  }
});

$("save-csv").addEventListener("click", async () => {
  if (!loaded) return;
  try {
    if (await window.dailyReportsApi.saveCsv(loaded.records, loaded.period)) {
      setStatus("抽出データをCSVに保存しました。");
    }
  } catch (error) {
    setStatus(error.message || String(error), true);
  }
});

$("department-tabs").addEventListener("click", event => {
  const button = event.target.closest("button[data-department]");
  if (!button) return;
  selectedDepartment = button.dataset.department;
  for (const tab of $("department-tabs").querySelectorAll("button[data-department]")) {
    tab.setAttribute("aria-pressed", String(tab === button));
  }
  currentPage = 0;
  renderRecords();
});
$("search").addEventListener("input", () => { currentPage = 0; renderRecords(); });
$("previous-page").addEventListener("click", () => { currentPage -= 1; renderRecords(); });
$("next-page").addEventListener("click", () => { currentPage += 1; renderRecords(); });
let saveSettingsTimer = null;

function scheduleSettingsSave() {
  clearTimeout(saveSettingsTimer);
  saveSettingsTimer = setTimeout(() => {
    window.dailyReportsApi.saveSettings(collectSettings()).catch(error => {
      setStatus(`設定を保存できませんでした。${error.message || error}`, true);
    });
  }, 400);
}

$("department-settings").addEventListener("input", () => {
  invalidateLoadedData();
  scheduleSettingsSave();
});
$("period").addEventListener("change", () => {
  invalidateLoadedData();
  const match = /^(\d{4})-(\d{2})$/.exec($("period").value);
  if (match) {
    window.dailyReportsApi.setPeriod(Number(match[1]), Number(match[2])).catch(error => {
      setStatus(error.message || String(error), true);
    });
  }
});
window.dailyReportsApi.onPeriodChanged(period => {
  const value = localMonth(period);
  if ($("period").value !== value) {
    $("period").value = value;
    invalidateLoadedData();
  }
});
window.dailyReportsApi.getPeriod().then(period => {
  $("period").value = localMonth(period);
}).catch(error => {
  setStatus(error.message || String(error), true);
});
window.dailyReportsApi.getDepartments().then(renderDepartmentSettings).catch(error => {
  setStatus(error.message || String(error), true);
});
