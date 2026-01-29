// Filename: src/proc/process-manager.js
// Placement: replace entire file

export class ProcessManager {
  constructor({ bus, vfs, logger } = {}) {
    this.bus = bus;
    this.vfs = vfs;
    this.logger = logger;

    this._nextPid = 100;
    this._procs = new Map(); // pid -> proc
  }

  _allocPid() {
    return this._nextPid++;
  }

  snapshot() {
    return [...this._procs.values()].map(p => ({
      pid: p.pid,
      name: p.name,
      state: p.state,
      memMb: p.memMb,
      startedAt: p.startedAt,
      crashedAt: p.crashedAt ?? null,
      exitCode: p.exitCode ?? null,
    }));
  }

  get(pid) {
    const p = this._procs.get(pid);
    if (!p) throw new Error(`no such pid: ${pid}`);
    return p;
  }

  getMemorySnapshot() {
    let used = 0;
    for (const p of this._procs.values()) {
      if (p.state === "running" || p.state === "suspended") used += p.memMb;
    }
    return { usedMb: used };
  }

  async spawn({ name, entry, args = {}, memMb = null, windowable = true } = {}) {
    if (!name || typeof entry !== "function") {
      throw new Error("spawn requires { name, entry:function }");
    }

    const pid = this._allocPid();

    const proc = {
      pid,
      name,
      state: "running", // running | suspended | crashed | exited
      memMb: memMb ?? this._defaultMem(name),
      startedAt: Date.now(),
      crashedAt: null,
      exitCode: null,
      windowable,
      _entry: entry,
      _ctx: null,
    };

    this._procs.set(pid, proc);
    this.bus?.emit("proc:spawn", { pid, name, memMb: proc.memMb, windowable });

    try {
      const ctx = Object.freeze({
        pid,
        bus: this.bus,
        sys: {
          read: (path, opt) =>
            this.bus.emit("syscall", { op: "fs.read", payload: { path, opt } }),
        },
      });

      proc._ctx = ctx;

      const result = entry({ pid, args, ctx });
      if (result && typeof result.then === "function") {
        result.catch(err => this._crash(pid, err));
      }
    } catch (err) {
      await this._crash(pid, err);
    }

    return { pid };
  }

  async suspend({ pid, reason = "user" } = {}) {
    const p = this.get(pid);
    if (p.state !== "running") return;
    p.state = "suspended";
    this.bus?.emit("proc:state", { pid, state: "suspended", reason });
  }

  async resume({ pid, reason = "user" } = {}) {
    const p = this.get(pid);
    if (p.state !== "suspended") return;
    p.state = "running";
    this.bus?.emit("proc:state", { pid, state: "running", reason });
  }

  async kill({ pid, signal = "SIGTERM", reason = "user" } = {}) {
    const p = this.get(pid);
    if (p.state === "exited") return;

    if (p.state === "crashed") {
      this._procs.delete(pid);
      this.bus?.emit("proc:exit", {
        pid,
        name: p.name,
        exitCode: 137,
        reason: "reaped-crash",
      });
      return;
    }

    p.state = "exited";
    p.exitCode = signal === "SIGKILL" ? 137 : 0;

    this.bus?.emit("proc:exit", {
      pid,
      name: p.name,
      exitCode: p.exitCode,
      reason,
    });

    await this._writeTombstone(p, { reason, signal });
    this._procs.delete(pid);
  }

  async _crash(pid, err) {
    const p = this.get(pid);
    if (p.state === "crashed" || p.state === "exited") return;

    p.state = "crashed";
    p.crashedAt = Date.now();
    p.exitCode = 1;

    const crash = {
      pid,
      name: p.name,
      at: p.crashedAt,
      message: String(err?.message ?? err),
      stack: String(err?.stack ?? ""),
    };

    this.bus?.emit("proc:crash", crash);

    if (this.logger?.writeProcessCrashArtifact) {
      await this.logger.writeProcessCrashArtifact(crash);
    } else if (this.vfs) {
      const path = `/var/crash/${pid}-${p.crashedAt}.log`;
      await this.vfs.writeFile(
        path,
        JSON.stringify(crash, null, 2),
        { system: true, mode: 0o600 }
      );
    }

    return crash;
  }

  async panicStop({ crashId } = {}) {
    for (const p of this._procs.values()) {
      if (p.state === "running" || p.state === "suspended") {
        p.state = "exited";
        p.exitCode = 255;
        this.bus?.emit("proc:exit", {
          pid: p.pid,
          name: p.name,
          exitCode: 255,
          reason: `panic:${crashId}`,
        });
      }
    }
    this._procs.clear();
  }

  async shutdownAll({ reason = "shutdown" } = {}) {
    const pids = [...this._procs.keys()];
    for (const pid of pids) {
      await this.kill({ pid, signal: "SIGTERM", reason });
    }
  }

  _defaultMem(name) {
    let base = 22;
    for (let i = 0; i < name.length; i++) {
      base = (base * 31 + name.charCodeAt(i)) % 64;
    }
    return 28 + base; // 28..91 MB
  }

  async _writeTombstone(proc, meta) {
    if (!this.vfs) return;
    const path = `/var/tombstone/${proc.pid}-${Date.now()}.json`;
    const data = {
      pid: proc.pid,
      name: proc.name,
      startedAt: proc.startedAt,
      state: proc.state,
      memMb: proc.memMb,
      exitCode: proc.exitCode,
      meta,
    };
    await this.vfs
      .writeFile(path, JSON.stringify(data, null, 2), { system: true, mode: 0o600 })
      .catch(() => {});
  }
}
