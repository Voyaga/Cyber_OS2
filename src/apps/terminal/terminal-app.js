// Filename: src/apps/terminal/terminal-app.js
// Placement: new file

import { NeoShell } from "./shell.js";

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, String(v));
  }
  for (const c of children) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  return n;
}

export function mountTerminal({ root, kernel, vfs, proc, bus, vex }) {
  if (!root) throw new Error("mountTerminal: missing root");

  const shell = new NeoShell({ kernel, vfs, proc, bus, vex });

  const out = el("div", { class: "neo-term-out", role: "log", "aria-live": "polite" });
  const input = el("input", {
    class: "neo-term-in",
    type: "text",
    spellcheck: "false",
    autocomplete: "off",
    autocapitalize: "off",
  });

  const chrome = el("div", { class: "neo-term" }, [
    el("div", { class: "neo-term-bar" }, [
      el("div", { class: "neo-term-title", text: "terminal" }),
      el("div", { class: "neo-term-hint", text: "Enter=run · ↑/↓=history · Ctrl+L=clear" }),
    ]),
    out,
    el("div", { class: "neo-term-row" }, [el("span", { class: "neo-term-prompt", text: "" }), input]),
  ]);

  root.innerHTML = "";
  root.appendChild(chrome);

  const promptEl = chrome.querySelector(".neo-term-prompt");

  const history = [];
  let histIdx = 0;

  function prompt() {
    return `neo:${shell.cwd}$`;
  }

  function setPrompt() {
    promptEl.textContent = prompt();
  }

  function appendLine(text, cls = "") {
    const line = el("div", { class: `neo-term-line ${cls}`.trim(), text });
    out.appendChild(line);
    out.scrollTop = out.scrollHeight;
  }

  function appendBlock(text, cls = "") {
    const block = el("pre", { class: `neo-term-block ${cls}`.trim() });
    block.textContent = text;
    out.appendChild(block);
    out.scrollTop = out.scrollHeight;
  }

  async function runLine(raw) {
    const line = raw.trimEnd();
    if (!line.trim()) return;

    appendLine(`${prompt()} ${line}`, "neo-term-echo");

    const res = await shell.run(line);
    if (res) appendBlock(String(res), "neo-term-res");

    setPrompt();
  }

  function clearScreen() {
    out.innerHTML = "";
  }

  input.addEventListener("keydown", async (e) => {
    if (e.ctrlKey && (e.key === "l" || e.key === "L")) {
      e.preventDefault();
      clearScreen();
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      const v = input.value;
      input.value = "";

      history.push(v);
      histIdx = history.length;

      await runLine(v);
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!history.length) return;
      histIdx = Math.max(0, histIdx - 1);
      input.value = history[histIdx] ?? "";
      input.setSelectionRange(input.value.length, input.value.length);
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!history.length) return;
      histIdx = Math.min(history.length, histIdx + 1);
      input.value = history[histIdx] ?? "";
      input.setSelectionRange(input.value.length, input.value.length);
      return;
    }
  });

  // optional: pipe vex speech into terminal
  bus?.on?.("vex:speak", (e) => {
    if (!e?.text) return;
    appendLine(`vex: ${e.text}`, "neo-term-vex");
  });

  // boot banner
  setPrompt();
  appendBlock("NeoOS Terminal\nType: ls, cat, cd, ps, uptime, sysinfo, vex status\n", "neo-term-banner");

  // focus by default
  queueMicrotask(() => input.focus());

  return {
    focus: () => input.focus(),
    clear: clearScreen,
  };
}
