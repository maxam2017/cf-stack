// A single selection applies to all command examples. npm remains visible
// when JavaScript or storage is unavailable.
const managers = ["npm", "pnpm", "yarn", "bun"];
function selectManager(manager) {
  if (!managers.includes(manager)) return;
  document.querySelectorAll("[data-package-manager]").forEach((example) => {
    example.hidden = example.dataset.packageManager !== manager;
  });
  document.querySelectorAll("[data-select-manager]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.selectManager === manager));
  });
  try { localStorage.setItem("cf-stack-package-manager", manager); } catch {}
}
document.querySelectorAll("[data-select-manager]").forEach((button) => {
  button.addEventListener("click", () => selectManager(button.dataset.selectManager));
});
try { selectManager(localStorage.getItem("cf-stack-package-manager") || "npm"); } catch {}
