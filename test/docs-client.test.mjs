import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const script = await readFile("scripts/docs-client.js", "utf8");
const managers = ["npm", "pnpm", "yarn", "bun"];

function button(dataset) {
  return {
    dataset,
    attributes: {},
    handlers: {},
    disabled: true,
    textContent: "",
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    addEventListener(name, handler) {
      this.handlers[name] = handler;
    },
  };
}

function block({ alternatives = true, chinese = false } = {}) {
  const examples = (alternatives ? managers : ["plain"]).map((manager) => ({
    dataset: { packageManager: manager },
    hidden: manager !== "npm" && manager !== "plain",
    textContent: manager === "plain" ? '{\n  "ok": true\n}\n' : `${manager} example\n`,
  }));
  const buttons = alternatives
    ? managers.map((manager) => {
        const element = button({ selectManager: manager });
        element.attributes["aria-pressed"] = String(manager === "npm");
        return element;
      })
    : [];
  const copy = button({
    copyLabel: chinese ? "複製" : "Copy",
    copiedLabel: chinese ? "已複製" : "Copied",
    copyFailed: chinese ? "無法複製" : "Copy failed",
  });
  const status = { textContent: "" };
  return {
    buttons,
    examples,
    copy,
    status,
    querySelectorAll(selector) {
      if (selector === "[data-package-manager]") return examples;
      if (selector === "[data-select-manager]") return buttons;
      throw new Error(`Unexpected selector ${selector}`);
    },
    querySelector(selector) {
      if (selector === "[data-copy-code]") return copy;
      if (selector === "[data-copy-status]") return status;
      if (selector === "pre:not([hidden]) code") return examples.find((example) => !example.hidden);
      throw new Error(`Unexpected selector ${selector}`);
    },
  };
}

function start(blocks, writeText) {
  runInNewContext(script, {
    document: {
      querySelectorAll(selector) {
        assert.equal(selector, ".code-block");
        return blocks;
      },
    },
    navigator: { clipboard: { writeText } },
  });
}

test("each code block switches independently and copies only its visible example", async () => {
  const first = block();
  const second = block();
  const copied = [];
  start([first, second], async (text) => copied.push(text));
  first.buttons[2].handlers.click();
  assert.equal(first.examples.find((example) => !example.hidden).dataset.packageManager, "yarn");
  assert.equal(second.examples.find((example) => !example.hidden).dataset.packageManager, "npm");
  assert.equal(first.buttons[2].attributes["aria-pressed"], "true");
  assert.equal(first.buttons[0].attributes["aria-pressed"], "false");
  await first.copy.handlers.click();
  assert.deepEqual(copied, ["yarn example\n"]);
  assert.equal(first.status.textContent, "Copied");
  assert.equal(second.status.textContent, "");
  first.buttons[3].handlers.click();
  assert.equal(first.status.textContent, "");
  assert.equal(first.copy.dataset.copyState, "idle");
  assert.equal(first.copy.attributes["aria-label"], "Copy");
});

test("copy preserves plain code formatting and localizes feedback", async () => {
  const plain = block({ alternatives: false, chinese: true });
  let copied;
  start([plain], async (text) => {
    copied = text;
  });
  assert.equal(plain.copy.disabled, false);
  await plain.copy.handlers.click();
  assert.equal(copied, '{\n  "ok": true\n}\n');
  assert.equal(plain.copy.dataset.copyState, "copied");
  assert.equal(plain.copy.attributes["aria-label"], "已複製");
});

test("clipboard failures are reported without claiming success", async () => {
  const example = block();
  start([example], async () => {
    throw new Error("Permission denied");
  });
  await example.copy.handlers.click();
  assert.equal(example.status.textContent, "Copy failed");
  assert.equal(example.copy.dataset.copyState, "idle");
});

test("a delayed copy result cannot mark a newly selected example as copied", async () => {
  const example = block();
  let finish;
  start(
    [example],
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = example.copy.handlers.click();
  example.buttons[1].handlers.click();
  finish();
  await pending;
  assert.equal(example.status.textContent, "");
  assert.equal(example.copy.dataset.copyState, "idle");
});
