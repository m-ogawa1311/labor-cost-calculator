const buttons = [...document.querySelectorAll(".tab-bar button")];

function markActive(id) {
  for (const button of buttons) {
    button.setAttribute("aria-selected", String(button.dataset.tab === id));
  }
}

for (const button of buttons) {
  button.addEventListener("click", () => {
    window.tabsApi.select(button.dataset.tab);
  });
}

window.tabsApi.onChanged(markActive);
