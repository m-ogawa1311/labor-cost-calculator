const api = window.laborApi;
const $ = id => document.getElementById(id);
let schemas;
let data;
let editingKey = null;
let currentReport = null;
let activeTab = null;
let reportVersion = 0;
let summaryVersion = 0;
let selectedPeriod;
let revision = -1;
let reportRevision = -1;
let editingOriginal = null;
const query = new URLSearchParams(location.search);
const mode = query.get("mode") === "応援" ? "応援" : "仕掛";
const view = ["costs", "master"].includes(query.get("view")) ? query.get("view") : "report";
const drafts = new Map();
const labels = [
  ["pay", "支給総額"], ["health", "健康保険"], ["general", "（内）一般保険"],
  ["childSupport", "（内）子子支援金"], ["care", "（内）介護保険"], ["pension", "厚生年金保険"],
  ["employment", "雇用保険"], ["childContribution", "子供拠出金"], ["total", "合計"], ["unit", "1H単価"]
];
const format = value => new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 }).format(value);
const formatHours = value => new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
const formatSummaryHours = value => new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 2 }).format(value);
const type = () => activeTab;
const hasDateFilter = () => ["monthly", "costs", "work"].includes(type());
const draftKey = () => hasDateFilter() ? JSON.stringify([type(), selectedPeriod.year, selectedPeriod.month, type() === "work" ? mode : null]) : type();
const keyOf = (record, schema) => schema.key.length ? JSON.stringify(schema.key.map(key => record[key])) : record._id;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function setStatus(message, error = false) {
  $("status").textContent = message;
  $("status").className = error ? "error" : "success";
}
function fail(error) { setStatus(error.message || String(error), true); }
function clearReport() {
  reportVersion++;
  currentReport = null;
  reportRevision = -1;
  $("report").replaceChildren();
  $("export").disabled = true;
  $("print").disabled = true;
}
function applySnapshot(snapshot, remote = false) {
  if (snapshot.revision <= revision) return;
  if (remote) rememberDraft();
  data = snapshot.data;
  revision = snapshot.revision;
  if (remote && activeTab) {
    clearReport();
    if (activeTab !== "report") { restoreDraft(); renderRecords(); }
    setStatus("別の画面でデータが更新されました。編集中の場合は内容を確認してください。");
  }
}
function rememberDraft() {
  if (activeTab && activeTab !== "report") {
    drafts.set(draftKey(), {
      record: Object.fromEntries(new FormData($("record-form")).entries()),
      editingKey,
      editingOriginal
    });
  }
}
function restoreDraft() {
  const draft = drafts.get(draftKey());
  editingKey = draft ? draft.editingKey : null;
  editingOriginal = draft ? draft.editingOriginal : null;
  $("cancel-edit").hidden = !editingKey;
  $("record-form").querySelector("button[type=submit]").textContent = editingKey ? "更新" : "登録";
  renderFields(draft ? draft.record : {});
}
function renderMode() {
  const baseTitle = view === "costs" ? "労務費登録" : view === "master" ? "マスタ登録" : `${mode}労務費計算`;
  $("app-title").textContent = baseTitle;
  document.title = baseTitle;
  $("registration-title").textContent = activeTab === "work" ? `${mode}就労時間登録`
    : activeTab && activeTab !== "report" ? `${schemas[activeTab].label}${["departments", "employees"].includes(activeTab) ? "マスタ" : "登録"}` : "";
  $("report-title").textContent = `${mode}帳票出力`;
}
function selectTab(key) {
  if (key === activeTab) return;
  rememberDraft();
  activeTab = key;
  const master = key === "departments" || key === "employees";
  const tabs = [...$("tabs").querySelectorAll('[role="tab"]')];
  for (const button of tabs) {
    const selected = button.dataset.tab === key;
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  const isReport = key === "report";
  $("period-controls").hidden = master;
  $("registration-panel").hidden = isReport;
  $("report-panel").hidden = !isReport;
  setStatus("");
  if (!isReport) {
    $("registration-panel").setAttribute("aria-labelledby", master ? "registration-title" : `tab-${key}`);
    renderMode();
    restoreDraft();
    renderRecords();
  }
}
async function registrationAction(action) {
  $("registration-panel").inert = true;
  $("period-controls").inert = true;
  const controls = [...$("tabs").querySelectorAll("button")];
  for (const control of controls) control.disabled = true;
  try {
    return await action();
  } finally {
    $("registration-panel").inert = false;
    $("period-controls").inert = false;
    for (const control of controls) control.disabled = false;
  }
}
function resetForm() {
  drafts.delete(draftKey());
  editingKey = null;
  editingOriginal = null;
  $("cancel-edit").hidden = true;
  $("record-form").querySelector("button[type=submit]").textContent = "登録";
  renderFields();
}
function employeeLabels() {
  const departmentNames = new Map(data.departments.map(department => [department.id, department.name]));
  const names = new Map();
  const nameDepartments = new Map();
  for (const employee of data.employees) {
    const department = departmentNames.get(employee.department);
    if (department === undefined) throw new Error(`社員 ${employee.id} の所属課が見つかりません。`);
    const key = JSON.stringify([employee.name, department]);
    names.set(employee.name, (names.get(employee.name) || 0) + 1);
    nameDepartments.set(key, (nameDepartments.get(key) || 0) + 1);
  }
  const used = new Set();
  return new Map(data.employees.map(employee => {
    const department = departmentNames.get(employee.department);
    const sameName = names.get(employee.name) > 1;
    const sameDepartment = nameDepartments.get(JSON.stringify([employee.name, department])) > 1;
    const label = !sameName ? employee.name : sameDepartment
      ? `${employee.name}（${department}・${employee.id}）` : `${employee.name}（${department}）`;
    let uniqueLabel = label;
    let suffix = 1;
    while (used.has(uniqueLabel)) {
      uniqueLabel = `${label}（社員番号 ${employee.id}${suffix === 1 ? "" : `-${suffix}`}）`;
      suffix++;
    }
    used.add(uniqueLabel);
    return [employee.id, uniqueLabel];
  }));
}
function renderFields(record = {}) {
  const container = $("fields");
  container.replaceChildren();
  const employees = hasDateFilter() ? employeeLabels() : null;
  for (const [key, title, kind, optional] of schemas[type()].fields) {
    if ((hasDateFilter() && (key === "year" || key === "month")) || (type() === "work" && key === "type")) continue;
    const label = node("label", key === "employee" ? "社員名" : optional ? `${title}（任意）` : title);
    let input;
    if (key === "department" || key === "employee" || key === "type") {
      input = document.createElement("select");
      const options = key === "department" ? data.departments.map(x => [x.id, `${x.id} ${x.name}`])
        : key === "employee" ? data.employees.map(x => [x.id, employees.get(x.id)])
          : [["仕掛", "仕掛"], ["応援", "応援"]];
      input.append(node("option", "選択してください"));
      input.firstChild.value = "";
      for (const [value, text] of options) {
        const option = node("option", text); option.value = value; input.append(option);
      }
    } else {
      input = document.createElement("input");
      input.type = kind ? "number" : "text";
      if (kind) { input.min = "0"; input.step = kind === "hours" ? "0.0001" : "1"; }
      if (key === "year") { input.min = "1900"; input.max = "9999"; }
      if (key === "month") { input.min = "1"; input.max = "12"; }
      if (key === "day") { input.min = "1"; input.max = "31"; }
      input.maxLength = 255;
      if (key === "reportName") input.placeholder = "日報上の氏名が異なる場合に入力";
    }
    input.name = key; input.required = !optional;
    if (record[key] !== undefined) input.value = record[key];
    label.append(input); container.append(label);
  }
}
function renderRecords() {
  const table = $("records"); table.replaceChildren();
  $("work-summary-panel").hidden = type() !== "work";
  const schema = schemas[type()];
  const employees = hasDateFilter() ? employeeLabels() : null;
  const fields = schema.fields.filter(([key]) =>
    !(hasDateFilter() && (key === "year" || key === "month")) && !(type() === "work" && key === "type"));
  const head = node("thead"); const hr = node("tr");
  for (const [key, title] of fields) hr.append(node("th", key === "employee" ? "社員名" : title));
  hr.append(node("th", "操作")); head.append(hr); table.append(head);
  const body = node("tbody");
  let records = data[type()];
  if (hasDateFilter()) {
    records = records.filter(record => record.year === selectedPeriod.year && record.month === selectedPeriod.month && (type() !== "work" || record.type === mode));
    $("filter-message").textContent = records.length ? `${records.length}件を表示しています。` : "選択した年月のデータはありません。";
  } else $("filter-message").textContent = "";
  for (const record of records) {
    const row = node("tr");
    for (const [key] of fields) {
      const value = key === "employee" ? employees.get(record[key]) : record[key];
      if (value === undefined) throw new Error(`社員 ${record[key]} が見つかりません。`);
      row.append(node("td", String(value)));
    }
    const actions = node("td"); actions.className = "actions";
    const edit = node("button", "編集"); edit.type = "button";
    edit.addEventListener("click", () => {
      editingKey = keyOf(record, schema);
      editingOriginal = record;
      renderFields(record);
      $("cancel-edit").hidden = false;
      $("record-form").querySelector("button[type=submit]").textContent = "更新";
      $("record-form").scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    const del = node("button", "削除"); del.type = "button";
    del.addEventListener("click", async () => {
      if (!confirm("このデータを削除しますか？")) return;
      try {
        await registrationAction(async () => {
          applySnapshot(await api.remove(type(), keyOf(record, schema), record, mode));
          clearReport(); resetForm(); renderRecords(); setStatus("削除しました。");
        });
      } catch (error) { fail(error); }
    });
    actions.append(edit, del); row.append(actions); body.append(row);
  }
  table.append(body);
  if (type() === "work") renderWorkSummary();
}
async function renderWorkSummary() {
  const version = ++summaryVersion;
  const year = selectedPeriod.year;
  const month = selectedPeriod.month;
  let rows;
  try {
    rows = await api.summarizeWorkHours(year, month, mode);
  } catch (error) {
    if (version === summaryVersion) fail(error);
    return;
  }
  if (version !== summaryVersion || activeTab !== "work" ||
      selectedPeriod.year !== year || selectedPeriod.month !== month) return;
  const table = $("work-summary");
  table.replaceChildren();
  const header = node("thead");
  const heading = node("tr");
  for (const title of ["課", "見積・工程番号", "合計時間"]) heading.append(node("th", title));
  header.append(heading);
  table.append(header);
  const body = node("tbody");
  for (const row of rows) {
    const tr = node("tr");
    tr.append(node("td", `${row.departmentId} ${row.department}`));
    tr.append(node("td", row.estimate));
    tr.append(node("td", formatSummaryHours(row.hours)));
    body.append(tr);
  }
  table.append(body);
}
function reportTable(rows, detail) {
  const table = node("table", undefined, `report-table ${detail ? "detail" : "summary"}`);
  const columns = node("colgroup");
  columns.append(node("col", undefined, "estimate"));
  if (detail) columns.append(node("col", undefined, "hours"), node("col", undefined, "ratio"));
  for (const _ of labels) columns.append(node("col", undefined, "cost"));
  table.append(columns);
  const headings = detail ? ["見積・工程番号", "時間", "割合"] : ["見積・工程番号"];
  const header = node("tr");
  for (const text of [...headings, ...labels.map(x => x[1])]) header.append(node("th", text));
  const head = node("thead"); head.append(header); table.append(head);
  const body = node("tbody");
  for (const row of rows) {
    const tr = node("tr");
    const values = detail ? [row.estimate, formatHours(row.hours), `${(row.ratio * 100).toFixed(2)}%`] : [row.estimate];
    for (const value of [...values, ...labels.map(([key]) => format(row[key]))]) tr.append(node("td", String(value)));
    body.append(tr);
  }
  const total = node("tr", undefined, "report-total-row");
  const totalValues = detail ? ["合計", formatHours(rows.reduce((sum, row) => sum + row.hours, 0)), `${(rows.reduce((sum, row) => sum + row.ratio, 0) * 100).toFixed(2)}%`]
    : ["合計"];
  for (const value of [...totalValues, ...labels.map(([key]) => format(rows.reduce((sum, row) => sum + row[key], 0)))]) {
    total.append(node("td", String(value)));
  }
  body.append(total);
  table.append(body); return table;
}
function renderReport(report) {
  const root = $("report"); root.replaceChildren();
  for (const detail of [true, false]) {
    const section = node("section", undefined, "report-section");
    const heading = node("div", undefined, "report-heading");
    heading.append(node("h2", `${report.type}${detail ? "内訳" : "一覧"}`), node("span", new Date().toLocaleDateString("ja-JP"), "report-date"));
    section.append(heading);
    for (const warning of report.warnings) section.append(node("p", warning, "error"));
    const source = detail ? report.rows : report.summary;
    if (!detail && report.type !== "応援") {
      section.append(reportTable(source, false));
      root.append(section);
      continue;
    }
    const departments = new Map();
    for (const row of source) {
      if (!departments.has(row.departmentId)) departments.set(row.departmentId, []);
      departments.get(row.departmentId).push(row);
    }
    for (const rows of departments.values()) {
      const group = node("div", undefined, "department-group");
      if (detail) {
        const people = new Map();
        for (const row of rows) {
          if (!people.has(row.employeeId)) people.set(row.employeeId, []);
          people.get(row.employeeId).push(row);
        }
        for (const personRows of people.values()) {
          const person = node("div", undefined, "person-group");
          person.append(node("h4", `${personRows[0].employee}　${formatHours(personRows[0].monthlyHours)}`));
          person.append(reportTable(personRows, true)); group.append(person);
        }
      } else {
        group.append(node("h3", rows[0].department), reportTable(rows, false));
      }
      section.append(group);
    }
    root.append(section);
  }
}

async function initialize() {
  const [loadedSchemas, snapshot, period] = await Promise.all([api.schema(), api.list(), api.getPeriod()]);
  schemas = loadedSchemas;
  applySnapshot(snapshot);
  const tabEntries = view === "costs" ? [["costs", schemas.costs.label]]
    : view === "master" ? [["departments", "課マスタ"], ["employees", "社員マスタ"]]
      : [["report", "帳票出力"]];
  for (const [key, title] of tabEntries) {
    const button = node("button", title);
    button.type = "button";
    button.id = `tab-${key}`;
    button.dataset.tab = key;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", key === "report" ? "report-panel" : "registration-panel");
    button.addEventListener("click", () => selectTab(key));
    $("tabs").append(button);
  }
  selectedPeriod = { year: period.year, month: period.month };
  const years = document.createDocumentFragment();
  for (let year = 9999; year >= 1900; year--) {
    const option = node("option", `${year}年`); option.value = String(year); years.append(option);
  }
  $("filter-year").append(years);
  $("filter-year").value = String(selectedPeriod.year);
  for (let month = 1; month <= 12; month++) {
    const option = node("option", `${month}月`); option.value = String(month); $("filter-month").append(option);
  }
  $("filter-month").value = String(selectedPeriod.month);
  $("master-hint").hidden = view === "master";
  selectTab(view === "costs" ? "costs" : view === "master" ? "departments" : "report");
  renderMode();
}
api.onDataChanged(snapshot => {
  try { applySnapshot(snapshot, true); } catch (error) { fail(error); }
});
$("tabs").addEventListener("keydown", event => {
  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
  const buttons = [...$("tabs").querySelectorAll('[role="tab"]')];
  const index = buttons.indexOf(event.target);
  if (index < 0) return;
  const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
    : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
  event.preventDefault();
  selectTab(buttons[next].dataset.tab);
  buttons[next].focus();
});
$("cancel-edit").addEventListener("click", resetForm);
function applyPeriod(period, remote) {
  if (selectedPeriod && period.year === selectedPeriod.year && period.month === selectedPeriod.month) return;
  rememberDraft();
  selectedPeriod = { year: period.year, month: period.month };
  $("filter-year").value = String(period.year);
  $("filter-month").value = String(period.month);
  clearReport();
  setStatus("");
  if (hasDateFilter()) { restoreDraft(); renderRecords(); }
  if (!remote) api.setPeriod(period.year, period.month).catch(fail);
}
for (const id of ["filter-year", "filter-month"]) $(id).addEventListener("change", () => {
  if (!data) return;
  applyPeriod({ year: Number($("filter-year").value), month: Number($("filter-month").value) }, false);
});
api.onPeriodChanged(period => {
  if (!data || !selectedPeriod) { selectedPeriod = period; return; }
  try { applyPeriod(period, true); } catch (error) { fail(error); }
});
$("record-form").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const record = Object.fromEntries(new FormData(event.currentTarget).entries());
    if (hasDateFilter()) Object.assign(record, selectedPeriod);
    if (type() === "work") record.type = mode;
    if (type() === "work" && editingKey) record._id = editingKey;
    await registrationAction(async () => {
      applySnapshot(await api.save(type(), record, editingKey, editingOriginal, mode));
      clearReport(); resetForm(); renderRecords(); setStatus("保存しました。");
    });
  } catch (error) { fail(error); }
});
$("template").addEventListener("click", async () => {
  try { await registrationAction(async () => { if (await api.template(type())) setStatus("CSVひな形を保存しました。"); }); } catch (error) { fail(error); }
});
$("import").addEventListener("click", async () => {
  try {
    await registrationAction(async () => {
      const result = await api.importCsv(type(), mode);
      if (result) { applySnapshot(result.snapshot); clearReport(); resetForm(); renderRecords(); setStatus(`${result.count}件を取り込みました。`); }
    });
  } catch (error) { fail(error); }
});
$("report-form").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    clearReport();
    const version = reportVersion;
    const result = await api.calculate(selectedPeriod.year, selectedPeriod.month, mode);
    if (version !== reportVersion) return;
    if (result.revision !== revision) throw new Error("データが更新されました。帳票を再計算してください。");
    currentReport = result.report;
    reportRevision = result.revision;
    renderReport(currentReport); $("export").disabled = false; $("print").disabled = false;
    setStatus(currentReport.warnings.length ? `計算しました。${currentReport.warnings.join(" ")}` : "計算しました。", currentReport.warnings.length > 0);
  } catch (error) { fail(error); }
});
$("export").addEventListener("click", async () => {
  try {
    if (currentReport && await api.exportExcel(currentReport.year, currentReport.month, currentReport.type, reportRevision)) setStatus("Excelファイルを保存しました。");
  } catch (error) { fail(error); }
});
$("print").addEventListener("click", () => { if (currentReport) window.print(); });
initialize().catch(fail);
