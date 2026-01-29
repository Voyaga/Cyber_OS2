// Filename: src/apps/terminal/shell.js
// Placement: new file

function tokenize(line) {
  const out = [];
  let cur = "";
  let q = null;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === q) q = null;
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      q = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) out.push(cur), (cur = "");
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export class NeoShell {
  constructor({ kernel, vfs, proc, bus, vex } = {}) {
    this.kernel = kernel;
    this.vfs = vfs;
    this.proc = proc;
    this.bus = bus;
    this.vex = vex;

    this.cwd = "/home/user";
  }

  async run(line) {
    const argv = tokenize(line.trim());
    if (!argv.length) return "";

    const cmd = argv[0];
    const args = argv.slice(1);

    this.bus?.emit("telemetry:action", { kind: "terminal", cmd, args, at: Date.now() });

    try {
      switch (cmd) {
        case "mkdir":
          await this.vfs.mkdir(args[0]);
          return;
        case "rm":
          await this.vfs.remove(args[0]);
          return;
        case "touch":
          await this.vfs.write(args[0], "");
          return;
        case "kill":
          this.proc.kill(Number(args[0]));
          return;
        case "ps":
          return this.proc.list().map(
            (p) => `${p.pid}\t${p.state}\t${p.name}`
          ).join("\n");
        case "ls":
          return await this._ls(args);
        case "cat":
          return await this._cat(args);
        case "open":
          return await this._open(args);
        case "ps":
          return this._ps();
        case "kill":
          return await this._kill(args);
        case "uptime":
          return this._uptime();
        case "sysinfo":
          return this._sysinfo();
        case "vex":
          return await this._vex(args);
        case "cd":
          return await this._cd(args);
        default:
          // hostile minimalism: no “helpful” suggestions unless Vex chooses
          this.vex?.observeUnknownCommand?.(cmd);
          throw new Error(`command not found: ${cmd}`);
      }
    } catch (err) {
      const msg = String(err?.message ?? err);
      this.vex?.observeShellError?.(cmd, msg);
      return msg;
    }
  }

  _resolve(p) {
    if (!p) return this.cwd;
    if (p.startsWith("/")) return p;
    return `${this.cwd}/${p}`.replace(/\/+/g, "/");
  }

  async _cd(args) {
    const p = this._resolve(args[0] ?? "/home/user");
    const st = await this.vfs.stat(p);
    if (st.type !== "dir") throw new Error(`not a directory: ${p}`);
    this.cwd = p;
    return "";
  }

  async _ls(args) {
    const p = this._resolve(args[0] ?? this.cwd);
    const items = await this.vfs.ls(p);
    return items
      .map(n => {
        const flags = [
          n.system ? "S" : "-",
          n.locked ? "L" : "-",
          n.encrypted ? "E" : "-",
          n.corrupted ? "C" : "-",
        ].join("");
        return `${n.type === "dir" ? "d" : "-"} ${flags} ${n.mode.toString(8)} ${n.owner} ${n.path}`;
      })
      .join("\n");
  }

  async _cat(args) {
    const p = this._resolve(args[0]);
    if (!p) throw new Error("usage: cat <path>");
    // Let Vex intercept forbidden reads (security is enforced in VFS, but Vex can “comment” first)
    this.vex?.observeFileReadAttempt?.(p);
    const data = await this.vfs.readFile(p);
    return data;
  }

  async _open(args) {
    const p = this._resolve(args[0]);
    if (!p) throw new Error("usage: open <path>");
    const st = await this.vfs.stat(p);
    if (st.type === "dir") {
      this.bus?.emit("wm:open", { app: "files", path: p });
      return `opened: ${p}`;
    }
    this.bus?.emit("wm:open", { app: "editor", path: p });
    return `opened: ${p}`;
  }

  _ps() {
    const list = this.proc.snapshot();
    return list
      .map(p => `${p.pid}\t${p.state}\t${p.memMb}MB\t${p.name}`)
      .join("\n");
  }

  async _kill(args) {
    const pid = Number(args[0]);
    if (!Number.isFinite(pid)) throw new Error("usage: kill <pid>");
    await this.proc.kill({ pid, signal: "SIGTERM" });
    return "";
  }

  _uptime() {
    const ms = this.kernel.nowUptimeMs();
    const sec = Math.floor(ms / 1000);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}h ${m}m ${s}s`;
  }

  _sysinfo() {
    const st = this.kernel.state;
    const mem = st.memory;
    return [
      `kernel: NEOOS ядро`,
      `boot: ${st.bootId}`,
      `power: ${st.power}`,
      `uptime: ${this._uptime()}`,
      `mem: ${mem.usedMb}MB / ${mem.totalMb}MB (pressure ${(mem.pressure * 100).toFixed(1)}%)`,
      `processes: ${this.proc.snapshot().length}`,
    ].join("\n");
  }

  async _vex(args) {
    const sub = args[0] ?? "";
    if (sub === "status") return this.vex?.status?.() ?? "vex: offline";
    if (sub === "say") return this.vex?.say?.(args.slice(1).join(" ")) ?? "";
    return "usage: vex status | vex say <text>";
  }
}
