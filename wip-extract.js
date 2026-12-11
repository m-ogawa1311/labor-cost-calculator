const { randomUUID } = require("node:crypto");

function normalizeName(name) {
  return String(name || "").replace(/[\s\u3000]+/g, "");
}

function parseWipNumbers(text) {
  if (typeof text !== "string") return [];
  return [...new Set(text.split(/[\n\r,、;；\t]+/).map(token => token.trim()).filter(Boolean))];
}

function isKanjiPattern(pattern) {
  return /^[\u3400-\u4dbf\u4e00-\u9fff]{1,2}$/.test(pattern);
}

function matchesSupportNumber(pattern, candidate) {
  if (!pattern || !candidate) return false;
  if (isKanjiPattern(pattern)) return candidate.startsWith(pattern);
  if (/^[A-Za-z]$/.test(pattern)) return /^[A-Za-z]\d{3,4}$/.test(candidate) && candidate.startsWith(pattern);
  return pattern === candidate;
}

function employeeNameMap(employees) {
  const nameMap = new Map();
  const duplicateNames = new Set();
  for (const employee of employees) {
    // 日報名(任意)と氏名の両方を同じ社員に紐づける。別社員と重複した名前は照合不可として警告対象にする
    const keys = new Set([normalizeName(employee.reportName), normalizeName(employee.name)]);
    keys.delete("");
    for (const key of keys) {
      if (nameMap.has(key) && nameMap.get(key) !== employee.id) duplicateNames.add(key);
      else nameMap.set(key, employee.id);
    }
  }
  return { nameMap, duplicateNames };
}

function buildWorkRecords(records, numbers, employees, period, type = "仕掛", departmentNumbers = null) {
  const { nameMap, duplicateNames } = employeeNameMap(employees);
  const numberSet = new Set(numbers);
  const unmatchedEmployees = new Map();
  const ambiguousEmployees = new Set();
  const usedNumbers = new Set();
  const work = [];
  for (const record of Array.isArray(records) ? records : []) {
    const estimate = String(record.estimate || "").trim();
    const process = String(record.process || "").trim();
    let matched = null;
    if (type === "応援") {
      const departmentPatterns = departmentNumbers?.departments?.[String(record.department || "")]?.support || [];
      const commonPatterns = departmentNumbers?.globalSupport || [];
      const patterns = [...departmentPatterns, ...commonPatterns.filter(pattern => pattern !== "Y")];
      const candidates = [estimate, process].filter(Boolean);
      const matchingPatterns = patterns.filter(pattern =>
        candidates.some(candidate => matchesSupportNumber(String(pattern), candidate)));
      const matchesCommonY = commonPatterns.includes("Y") && !estimate && process.startsWith("Y");
      for (const pattern of matchingPatterns) usedNumbers.add(pattern);
      if (matchesCommonY) usedNumbers.add("Y");
      if (matchingPatterns.length || matchesCommonY) continue;
      matched = estimate || process;
    } else {
      matched = numberSet.has(estimate) ? estimate : numberSet.has(process) ? process : null;
    }
    if (!matched) continue;
    usedNumbers.add(matched);
    const nameKey = normalizeName(record.employee);
    if (duplicateNames.has(nameKey)) {
      ambiguousEmployees.add(record.employee);
      continue;
    }
    const employeeId = nameMap.get(nameKey);
    if (!employeeId) {
      unmatchedEmployees.set(record.employee, (unmatchedEmployees.get(record.employee) || 0) + 1);
      continue;
    }
    work.push({
      _id: randomUUID(),
      type,
      year: period.year,
      month: period.month,
      day: Number(String(record.date).slice(8, 10)),
      estimate: matched,
      employee: employeeId,
      hours: Math.round(record.hours * 10000) / 10000
    });
  }
  return {
    work,
    matchedCount: work.length,
    unmatchedEmployees: [...unmatchedEmployees.entries()].map(([name, count]) => ({ name, count })),
    ambiguousEmployees: [...ambiguousEmployees],
    unusedNumbers: type === "応援"
      ? [...new Set([
        ...Object.values(departmentNumbers?.departments || {}).flatMap(entry => entry.support || []),
        ...(departmentNumbers?.globalSupport || [])
      ])].filter(number => !usedNumbers.has(number))
      : numbers.filter(number => !usedNumbers.has(number))
  };
}

function buildMonthlyTotals(records, employees, period) {
  const { nameMap, duplicateNames } = employeeNameMap(employees);
  const totals = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const nameKey = normalizeName(record.employee);
    if (duplicateNames.has(nameKey)) continue;
    const employeeId = nameMap.get(nameKey);
    if (!employeeId) continue;
    totals.set(employeeId, (totals.get(employeeId) || 0) + Math.round(record.hours * 10000));
  }
  return [...totals.entries()]
    .filter(([, units]) => units > 0)
    .map(([employee, units]) => ({ year: period.year, month: period.month, employee, hours: units / 10000 }));
}

module.exports = { parseWipNumbers, isKanjiPattern, matchesSupportNumber, buildWorkRecords, buildMonthlyTotals };
