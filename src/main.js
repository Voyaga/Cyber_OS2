// Filename: src/main.js
// Placement: replace entire file

import { NeoKernel } from "./core/kernel.js";
import { ProcessManager } from "./proc/process-manager.js";
import { VFS } from "./fs/vfs.js";
import { VexDaemon } from "./vex/vexd.js";
import { PowerService } from "./services/power.js";

import { createBus } from "./core/bus.js";
import { createEntropy } from "./core/entropy.js";

import { mountTerminal } from "./apps/terminal/terminal-app.js";
import { WindowManager } from "./wm/window-manager.js";

/* ---------------- DOM ---------------- */

const bootEl = document.getElementById("boot");
const termRoot = document.getElementById("terminal");
const desktop = document.getElementById("desktop");
const taskbar = document.getElementById("taskbar");

if (!bootEl || !termRoot) {
  throw new Error("index.html missing #boot or #terminal");
}

const log = (msg) => {
  bootEl.textContent += `\n${msg}`;
};

/* ---------------- system primitives ---------------- */

const bus = createBus();
const entropy = createEntropy();

/* ---------------- core subsystems ---------------- */

const vfs = new VFS({ bus, entropy });
await vfs.init();

const proc = new ProcessManager({ bus, vfs });
const power = new PowerService({ bus, vfs });
const vexd = new VexDaemon();

/* ---------------- kernel ---------------- */

const kernel = new NeoKernel({
  vfs,
  proc,
  services: { power, vexd },
  bus,
  entropy,
});

/* ---------------- observability ---------------- */

bus.on("system:boot", (e) => log(`boot ${e.bootId}`));
bus.on("system:ready", () => log("system ready"));
bus.on("system:crash", (e) => log(`CRASH: ${e.message}`));
bus.on("vex:speak", (e) => log(`vex: ${e.text}`));

/* ---------------- boot ---------------- */

await kernel.boot();

/* ---------------- wallpaper control (MUST BE EARLY) ---------------- */

const WALLPAPERS = ["nebula", "grid", "dark", "photo"];
let currentWallpaper = 0;

// set default immediately
document.body.dataset.wallpaper = WALLPAPERS[currentWallpaper];

const wallpaper = {
  set(name) {
    if (!WALLPAPERS.includes(name)) return;
    document.body.dataset.wallpaper = name;
    currentWallpaper = WALLPAPERS.indexOf(name);
  },
  next() {
    currentWallpaper = (currentWallpaper + 1) % WALLPAPERS.length;
    document.body.dataset.wallpaper = WALLPAPERS[currentWallpaper];
  },
  list() {
    return [...WALLPAPERS];
  },
};

// expose for debug / future terminal use
window.neoos = window.neoos || {};
window.neoos.wallpaper = wallpaper;

/* ---------------- window manager (GUARDED) ---------------- */

let wm = null;

if (desktop) {
  try {
    wm = new WindowManager({ bus, root: desktop });

    bus.on("wm:close", ({ pid }) => {
      proc.kill({ pid, reason: "window-closed" });
    });

    bus.on("proc:exit", ({ pid }) => {
      wm.destroyWindowByPid(pid);
    });
  } catch (err) {
    console.warn("WM disabled:", err);
    wm = null;
  }
}

/* ---------------- taskbar / panel ---------------- */

const taskbarItems = new Map();

const taskbarCenter = taskbar?.querySelector(".taskbar-center") ?? null;
const activitiesBtn = taskbar?.querySelector(".taskbar-activities") ?? null;
const clockEl = taskbar?.querySelector(".taskbar-clock") ?? null;

// tray
const trayNet = document.getElementById("tray-net");
const trayPower = document.getElementById("tray-power");
const trayVex = document.getElementById("tray-vex");

/* ---------------- tray interactions ---------------- */

// NET: explain status
if (trayNet) {
  trayNet.onclick = () => {
    const online = navigator.onLine;
    const conn = navigator.connection || {};
    const type = conn.effectiveType || "unknown";

    const vex = kernel.getService("vexd");
    vex?.say?.(
      online
        ? `Network online. Connection type is estimated as ${type}.`
        : "Network appears offline."
    );
  };
}

// PWR: power hint (non-destructive)
if (trayPower) {
  trayPower.onclick = () => {
    const vex = kernel.getService("vexd");
    vex?.say?.("Power controls are available. Shutdown and sleep coming soon.");
  };
}

// VEX: presence + hint
if (trayVex) {
  trayVex.onclick = () => {
    const vex = kernel.getService("vexd");
    vex?.say?.("I’m here. You can ask about files, processes, or system state.");
  };
}


/* ---------------- Activities button ---------------- */

if (activitiesBtn) {
  activitiesBtn.onclick = () => {
    wallpaper.next(); // ✅ THIS NOW WORKS
  };
}

/* ---------------- App icons ---------------- */

const APP_ICONS = {
  terminal: `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" ry="2"
            fill="none" stroke="currentColor" stroke-width="1.5"/>
      <path d="M7 9l3 3-3 3"
            fill="none" stroke="currentColor" stroke-width="1.8"
            stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M12 15h5"
            stroke="currentColor" stroke-width="1.8"
            stroke-linecap="round"/>
    </svg>
  `,
};

/* ---------------- taskbar process buttons ---------------- */

if (taskbarCenter) {
  bus.on("proc:spawn", ({ pid, name }) => {
    const item = document.createElement("div");
    item.className = "taskbar-item";
    item.title = name;

    const icon = APP_ICONS[name];
    if (icon) {
      item.innerHTML = icon;
    } else {
      item.textContent = name?.[0]?.toUpperCase() ?? "?";
    }

    item.onclick = () => {
      if (wm?.focusByPid) wm.focusByPid(pid);
    };

    taskbarCenter.appendChild(item);
    taskbarItems.set(pid, item);
  });

  bus.on("wm:focus", ({ pid }) => {
    for (const [p, el] of taskbarItems) {
      el.classList.toggle("active", p === pid);
    }
  });

  bus.on("proc:exit", ({ pid }) => {
    const el = taskbarItems.get(pid);
    if (el) el.remove();
    taskbarItems.delete(pid);
  });
}

/* ---------------- clock ---------------- */

if (clockEl) {
  const tick = () => {
    const d = new Date();
    clockEl.textContent =
      d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  tick();
  setInterval(tick, 30_000);
}

/* ---------------- tray (net / power / vex) ---------------- */

function setTrayState(el, { text, title, state }) {
  if (!el) return;
  el.textContent = text;
  el.title = title;
  el.classList.remove("ok", "warn", "bad");
  if (state) el.classList.add(state);
}

function networkInfo() {
  const online = navigator.onLine;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;

  let detail = online ? "Online" : "Offline";
  if (online && conn) {
    const t = conn.effectiveType || conn.type;
    const dl = conn.downlink ? `${conn.downlink}Mb/s` : null;
    if (t && dl) detail = `Online • ${t} • ${dl}`;
    else if (t) detail = `Online • ${t}`;
  }

  return { online, detail };
}

if (trayNet) {
  const update = () => {
    const { online, detail } = networkInfo();
    setTrayState(trayNet, {
      text: online ? "NET" : "OFF",
      title: detail,
      state: online ? "ok" : "bad",
    });
  };
  update();
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
}

if (trayPower) {
  setTrayState(trayPower, {
    text: "PWR",
    title: "Power",
    state: "ok",
  });
}

if (trayVex) {
  setTrayState(trayVex, {
    text: "VEX",
    title: "Vex online",
    state: "ok",
  });
}

/* ---------------- terminal = REAL PROCESS ---------------- */

bootEl.style.display = "none";
termRoot.hidden = false;

await proc.spawn({
  name: "terminal",
  windowable: true,
  entry: ({ pid }) => {
    const vex = kernel.getService("vexd");

    const root = wm
      ? wm.createWindow({
          title: "terminal",
          pid,
          width: 900,
          height: 520,
        }).content
      : termRoot;

    mountTerminal({
      root,
      kernel,
      vfs,
      proc,
      bus,
      vex,
      pid,
    });
  },
});

/* ---------------- debug ---------------- */

window.neoos = { ...window.neoos, kernel, vfs, proc, wm };
log("type `neoos` in devtools");
