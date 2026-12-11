const $ = id => document.getElementById(id);
let allNumbers = {};
let departments = [];

function localMonth(period) {
  return `${period.year}-${String(period.month).padStart(2, "0")}`;
}

function setStatus(message, error = false) {
  $("status").textContent = message;
  $("status").className = error ? "error" : "success";
}

function renderList(listId, field, numbers, department = null) {
  const list = $(listId);
  list.replaceChildren();
  if (!numbers.length) {
    const item = document.createElement("li");
    item.className = "empty";
    item.textContent = "未登録";
    list.append(item);
    return;
  }
  for (const number of numbers) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = number;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "削除";
    remove.addEventListener("click", async () => {
      try {
        allNumbers = await window.numbersApi.remove($("period").value, field, number, department);
        renderLists();
        setStatus(`${number} を削除しました。`);
      } catch (error) {
        setStatus(error.message || String(error), true);
      }
    });
    item.append(label, remove);
    list.append(item);
  }
}

function renderLists() {
  const entry = allNumbers[$("period").value] || {};
  renderList("wip-list", "wip", entry.wip || []);
  const supportEntry = entry;
  $("support-migration").hidden = !allNumbers.supportExclusions;
  const department = $("support-department").value;
  if (department === "__common__") {
    renderList("support-list", "support", supportEntry.support || [], department);
  } else {
    const departmentEntry = department ? (supportEntry.departments?.[department] || {}) : {};
    renderList("support-list", "support", departmentEntry.support || [], department);
  }
}

function hookForm(formId, inputId, field, label, department = null) {
  $(formId).addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const selectedDepartment = department ? $(department).value : null;
      allNumbers = await window.numbersApi.add($("period").value, field, $(inputId).value, selectedDepartment);
      renderLists();
      setStatus(`${label}の番号を登録しました。`);
      $(inputId).value = "";
      $(inputId).focus();
    } catch (error) {
      setStatus(error.message || String(error), true);
    }
  });
}

$("period").addEventListener("change", () => {
  setStatus("");
  renderLists();
  const match = /^(\d{4})-(\d{2})$/.exec($("period").value);
  if (match) {
    window.numbersApi.setPeriod(Number(match[1]), Number(match[2])).catch(error => {
      setStatus(error.message || String(error), true);
    });
  }
});
window.numbersApi.onPeriodChanged(period => {
  const value = localMonth(period);
  if ($("period").value !== value) {
    $("period").value = value;
    setStatus("");
    renderLists();
  }
});
hookForm("wip-form", "wip-input", "wip", "仕掛");
hookForm("support-form", "support-input", "support", "応援", "support-department");
$("support-department").addEventListener("change", () => {
  setStatus("");
  renderLists();
});
$("migrate-support").addEventListener("click", async () => {
  try {
    allNumbers = await window.numbersApi.migrateSupport($("period").value);
    renderLists();
    setStatus("従来の応援除外番号を対象年月に移行しました。");
  } catch (error) {
    setStatus(error.message || String(error), true);
  }
});
$("copy-support").addEventListener("click", async () => {
  try {
    const copied = await window.numbersApi.copyPreviousSupport($("period").value);
    if (!copied) return;
    allNumbers = copied;
    renderLists();
    setStatus("前月の応援除外番号をコピーしました。");
  } catch (error) {
    setStatus(error.message || String(error), true);
  }
});
Promise.all([window.numbersApi.getPeriod(), window.numbersApi.get(), window.numbersApi.getDepartments()]).then(([period, saved, loadedDepartments]) => {
  $("period").value = localMonth(period);
  allNumbers = saved || {};
  departments = loadedDepartments || [];
  const commonOption = document.createElement("option");
  commonOption.value = "__common__";
  commonOption.textContent = "全課共通";
  $("support-department").replaceChildren(commonOption, ...departments.map(department => {
    const option = document.createElement("option");
    option.value = department;
    option.textContent = department;
    return option;
  }));
  renderLists();
}).catch(error => {
  setStatus(error.message || String(error), true);
});
