// Each block has independent examples. npm remains visible without JavaScript.
const managers = ["npm", "pnpm", "yarn", "bun"];
document.querySelectorAll(".code-block").forEach((block) => {
  const copyButton = block.querySelector("[data-copy-code]");
  const status = block.querySelector("[data-copy-status]");
  let selection = 0;
  const setCopied = (copied) => {
    copyButton.dataset.copyState = copied ? "copied" : "idle";
    const label = copied ? copyButton.dataset.copiedLabel : copyButton.dataset.copyLabel;
    copyButton.setAttribute("aria-label", label);
    copyButton.setAttribute("title", label);
  };
  block.querySelectorAll("[data-select-manager]").forEach((button) => {
    button.addEventListener("click", () => {
      const manager = button.dataset.selectManager;
      if (!managers.includes(manager)) return;
      selection++;
      block.querySelectorAll("[data-package-manager]").forEach((example) => {
        example.hidden = example.dataset.packageManager !== manager;
      });
      block.querySelectorAll("[data-select-manager]").forEach((option) => {
        option.setAttribute("aria-pressed", String(option === button));
      });
      status.textContent = "";
      setCopied(false);
    });
  });
  copyButton.disabled = false;
  copyButton.addEventListener("click", async () => {
    const code = block.querySelector("pre:not([hidden]) code");
    if (!code) return;
    setCopied(false);
    status.textContent = "";
    const copiedSelection = selection;
    try {
      await navigator.clipboard.writeText(code.textContent);
      if (selection !== copiedSelection) return;
      setCopied(true);
      status.textContent = copyButton.dataset.copiedLabel;
    } catch {
      if (selection !== copiedSelection) return;
      status.textContent = copyButton.dataset.copyFailed;
    }
  });
});
