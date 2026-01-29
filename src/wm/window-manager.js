// Filename: src/wm/window-manager.js
// Placement: replace entire file

export class WindowManager {
  constructor({ bus, root }) {
    if (!root) throw new Error("WindowManager requires root");

    this.bus = bus;
    this.root = root;

    this._nextWid = 1;
    this._windows = new Map();
    this._z = 10;
  }

  createWindow({ title, pid, width = 800, height = 500 }) {
    const wid = this._nextWid++;

    const win = document.createElement("div");
    win.className = "neo-window";
    win.style.width = width + "px";
    win.style.height = height + "px";
    win.style.left = "120px";
    win.style.top = "80px";
    win.style.zIndex = String(this._z++);

    const bar = document.createElement("div");
    bar.className = "neo-window-bar";
    bar.textContent = title;

    const close = document.createElement("button");
    close.className = "neo-window-close";
    close.textContent = "×";
    bar.appendChild(close);

    const content = document.createElement("div");
    content.className = "neo-window-content";

    win.appendChild(bar);
    win.appendChild(content);

    this._addResizeHandles(win);
    this.root.appendChild(win);

    // focus
    win.addEventListener("mousedown", () => this.focus(wid));

    close.onclick = (e) => {
      e.stopPropagation();
      this.bus.emit("wm:close", { pid, wid });
    };

    this._makeDraggable({ wid, win, bar });
    this._windows.set(wid, { wid, pid, win, content });
    this.focus(wid);

    return { wid, content };
  }

  focus(wid) {
    for (const w of this._windows.values()) {
      if (w.wid === wid) {
        w.win.classList.add("focused");
        w.win.style.zIndex = String(this._z++);
        this.bus?.emit("wm:focus", { pid: w.pid });
      } else {
        w.win.classList.remove("focused");
      }
    }
  }

  focusByPid(pid) {
    for (const w of this._windows.values()) {
      if (w.pid === pid) {
        this.focus(w.wid);
        return;
      }
    }
  }

  destroyWindowByPid(pid) {
    for (const [wid, w] of this._windows) {
      if (w.pid === pid) {
        w.win.remove();
        this._windows.delete(wid);
      }
    }
  }

  /* ========================
     Dragging with tilt
     ======================== */

  _makeDraggable({ wid, win, bar }) {
    let dragging = false;
    let sx = 0, sy = 0, sl = 0, st = 0;
    const MAX_TILT = 3;

    const move = (e) => {
      if (!dragging) return;

      const dx = e.clientX - sx;
      const dy = e.clientY - sy;

      win.style.left = sl + dx + "px";
      win.style.top = st + dy + "px";

      const rx = clamp(dy / 40, -MAX_TILT, MAX_TILT);
      const ry = clamp(-dx / 40, -MAX_TILT, MAX_TILT);

      win.style.transform = `translateZ(28px) rotateX(${rx}deg) rotateY(${ry}deg)`;
    };

    const up = () => {
      dragging = false;
      win.style.transform = "";
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };

    bar.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.focus(wid);

      const r = win.getBoundingClientRect();
      dragging = true;
      sx = e.clientX; sy = e.clientY;
      sl = r.left; st = r.top;

      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
    });
  }

  /* ========================
     Resizing
     ======================== */

  _addResizeHandles(win) {
    const dirs = ["n","s","e","w","ne","nw","se","sw"];
    dirs.forEach(d => {
      const h = document.createElement("div");
      h.className = `neo-resize ${d}`;
      win.appendChild(h);
      h.addEventListener("mousedown", (e) => this._startResize(e, win, d));
    });
  }

  _startResize(e, win, dir) {
    e.preventDefault();
    e.stopPropagation();

    const r = win.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;

    const start = {
      w: r.width,
      h: r.height,
      l: r.left,
      t: r.top,
    };

    const MIN_W = 320;
    const MIN_H = 200;

    const move = (ev) => {
      let dx = ev.clientX - sx;
      let dy = ev.clientY - sy;

      let w = start.w;
      let h = start.h;
      let l = start.l;
      let t = start.t;

      if (dir.includes("e")) w = start.w + dx;
      if (dir.includes("s")) h = start.h + dy;
      if (dir.includes("w")) { w = start.w - dx; l = start.l + dx; }
      if (dir.includes("n")) { h = start.h - dy; t = start.t + dy; }

      w = Math.max(MIN_W, w);
      h = Math.max(MIN_H, h);

      win.style.width = w + "px";
      win.style.height = h + "px";
      win.style.left = l + "px";
      win.style.top = t + "px";
    };

    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };

    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }
}

/* ---------------- helpers ---------------- */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}
