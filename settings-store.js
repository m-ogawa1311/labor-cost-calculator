const fs = require("node:fs/promises");
const path = require("node:path");
const { profiles } = require("./parser");

const settingKeys = [
  "startRow", "endRow", "employeeRow",
  "estimateColumn", "processColumn", "descriptionColumn",
  "workPlaceColumn", "allowanceColumn", "hourColumns"
];

function sanitizeSettings(raw) {
  const result = {};
  if (!raw || typeof raw !== "object") return result;
  for (const profile of profiles) {
    const entry = raw[profile.department];
    if (!entry || typeof entry !== "object") continue;
    const settings = {};
    for (const key of settingKeys) {
      if (typeof entry[key] === "string") settings[key] = entry[key].trim().slice(0, 30);
    }
    if (Object.keys(settings).length) result[profile.department] = settings;
  }
  return result;
}

async function readSettings(filePath) {
  try {
    return sanitizeSettings(JSON.parse(await fs.readFile(filePath, "utf8")));
  } catch {
    return {};
  }
}

async function writeSettings(filePath, settings) {
  const sanitized = sanitizeSettings(settings);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(sanitized, null, 2), "utf8");
  return sanitized;
}

function sanitizeNumberList(value) {
  const items = Array.isArray(value) ? value
    : typeof value === "string" ? value.split(/[\n\r,、;；\t]+/) : [];
  const result = [];
  for (const item of items) {
    const number = String(item).trim().slice(0, 20);
    if (number && !result.includes(number)) result.push(number);
  }
  return result;
}

function sanitizeWipNumbers(raw) {
  const result = {};
  if (!raw || typeof raw !== "object") return result;
  for (const [key, value] of Object.entries(raw)) {
    const match = /^\d{4}-(\d{2})$/.exec(key);
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 12) continue;
    const entry = typeof value === "string" ? { wip: value } : value;
    if (!entry || typeof entry !== "object") continue;
    const sanitized = {};
    for (const field of ["wip", "support"]) {
      const list = sanitizeNumberList(entry[field]);
      if (list.length) sanitized[field] = list;
    }
    if (entry.departments && typeof entry.departments === "object") {
      const departments = {};
      for (const [department, departmentEntry] of Object.entries(entry.departments)) {
        if (!departmentEntry || typeof departmentEntry !== "object") continue;
        const support = sanitizeNumberList(departmentEntry.support);
        if (support.length) departments[department] = { support };
      }
      if (Object.keys(departments).length) sanitized.departments = departments;
    }
    if (Object.keys(sanitized).length) result[key] = sanitized;
  }
  return result;
}

async function readWipNumbers(filePath) {
  try {
    return sanitizeWipNumbers(JSON.parse(await fs.readFile(filePath, "utf8")));
  } catch {
    return {};
  }
}

async function writeWipNumbers(filePath, numbers) {
  const sanitized = sanitizeWipNumbers(numbers);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(sanitized, null, 2), "utf8");
  return sanitized;
}

module.exports = {
  sanitizeSettings, readSettings, writeSettings,
  sanitizeWipNumbers, readWipNumbers, writeWipNumbers
};
