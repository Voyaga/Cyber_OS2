// Filename: src/apps/terminal/terminal-process.js
// Placement: new file

import { mountTerminal } from "./terminal-app.js";

export function createTerminalProcess({ kernel, vfs, proc, bus, vex }) {
  return {
    name: "terminal",
    kind: "app",
    async start({ pid, root }) {
      const ui = mountTerminal({
        root,
        kernel,
        vfs,
        proc,
        bus,
        vex,
        pid,
      });

      bus.emit("terminal:started", { pid });

      return {
        crash(reason) {
          bus.emit("terminal:crash", { pid, reason });
        },
        stop() {
          ui?.clear?.();
          bus.emit("terminal:stopped", { pid });
        },
      };
    },
  };
}
