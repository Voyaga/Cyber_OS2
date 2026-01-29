// Filename: src/core/kernel.js
// Placement: new file

import { createBus } from "./bus.js";
import { createLogger } from "./logger.js";
import { createEntropy } from "./entropy.js";

export class NeoKernel {
  constructor({ vfs, proc, services = {}, bus = null, entropy = null, logger = null } = {}) {
    this.bus = bus ?? createBus();
    this.entropy = entropy ?? createEntropy();
    this.logger = logger ?? createLogger({ vfs });

    this.vfs = vfs;
    this.proc = proc;

    this.services = new Map();
    for (const [name, svc] of Object.entries(services)) this.registerService(name, svc);

    this.state = {
      power: "cold", // cold|booting|running|sleeping|shutdown|crashed|recovering
      bootId: null,
      bootCount: 0,
      lastShutdown: { kind: "unknown", at: 0 },
      uptimeMs: 0,
      startedAtPerf: 0,
      tick: 0,
      memory: {
        totalMb: 1024,
        usedMb: 0,
        pressure: 0, // 0..1
      },
    };

    this._interval = null;
    this._lastPerf = 0;
    this._frozenUptime = null;
  }

  registerService(name, svc) {
    if (this.services.has(name)) throw new Error(`service already registered: ${name}`);
    this.services.set(name, svc);
    if (typeof svc.attach === "function") svc.attach(this);
  }

  getService(name) {
    const svc = this.services.get(name);
    if (!svc) throw new Error(`missing service: ${name}`);
    return svc;
  }

  nowUptimeMs() {
    if (this.state.power === "sleeping" && this._frozenUptime != null) return this._frozenUptime;
    return this.state.uptimeMs;
  }

  async boot() {
    if (this.state.power !== "cold" && this.state.power !== "shutdown") return;

    this.state.power = "booting";
    this.state.bootId = crypto.randomUUID();
    this.state.startedAtPerf = performance.now();
    this._lastPerf = this.state.startedAtPerf;

    // Load boot record (last shutdown state drives boot behavior)
    const power = this.getService("power");
    const record = await power.loadBootRecord().catch(() => null);

    this.state.bootCount = (record?.bootCount ?? 0) + 1;
    this.state.lastShutdown = record?.lastShutdown ?? { kind: "unknown", at: 0 };

    this.bus.emit("system:boot", {
      bootId: this.state.bootId,
      bootCount: this.state.bootCount,
      lastShutdown: this.state.lastShutdown,
    });

    // Services init (order matters: fs->logger->security->proc->wm->vex)
    for (const name of ["security", "telemetry", "wm", "vexd"]) {
      if (this.services.has(name) && typeof this.getService(name).start === "function") {
        await this.getService(name).start();
      }
    }

    // If improper shutdown, trigger deterministic corruption window
    if (this.state.lastShutdown.kind === "improper") {
      this.bus.emit("system:boot:dirty", { severity: record?.dirtySeverity ?? 0.35 });
    }

    this.state.power = "running";
    this.bus.emit("system:ready", { bootId: this.state.bootId });

    this._startLoop();
  }

  _startLoop() {
    if (this._interval) return;
    this._interval = setInterval(() => this._tick(), 50); // 20Hz: enough for “OS feel”
  }

  _stopLoop() {
    if (!this._interval) return;
    clearInterval(this._interval);
    this._interval = null;
  }

  _tick() {
    if (this.state.power !== "running") return;

    const now = performance.now();
    const dt = Math.max(0, now - this._lastPerf);
    this._lastPerf = now;

    this.state.uptimeMs += dt;
    this.state.tick++;

    // update memory pressure from process table (simulated but consistent)
    const mem = this.proc?.getMemorySnapshot?.();
    if (mem) {
      this.state.memory.usedMb = mem.usedMb;
      this.state.memory.pressure = Math.min(1, mem.usedMb / this.state.memory.totalMb);
    }

    // emit heartbeat for services/UI
    this.bus.emit("system:tick", {
      tick: this.state.tick,
      uptimeMs: this.state.uptimeMs,
      memory: { ...this.state.memory },
    });

    // crash if pressure crosses “panic” threshold with some entropy
    if (this.state.memory.pressure > 0.97 && this.entropy.chance(0.02)) {
      this.crash(new Error("KERNEL_PANIC: memory pressure exceeded"));
    }
  }

  async sleep() {
    if (this.state.power !== "running") return;
    this._frozenUptime = this.state.uptimeMs;
    this.state.power = "sleeping";
    this.bus.emit("system:sleep", { uptimeMs: this._frozenUptime });
    this._stopLoop();

    const power = this.getService("power");
    await power.persistBootRecord({ lastShutdown: { kind: "sleep", at: Date.now() }, bootCount: this.state.bootCount });
  }

  async wake() {
    if (this.state.power !== "sleeping") return;
    this.state.power = "running";
    this.bus.emit("system:wake", { uptimeMs: this.state.uptimeMs });
    this._lastPerf = performance.now();
    this._frozenUptime = null;
    this._startLoop();
  }

  async shutdown({ kind = "proper" } = {}) {
    if (this.state.power === "shutdown") return;
    this.bus.emit("system:shutdown", { kind });

    this.state.power = "shutdown";
    this._stopLoop();

    // terminate processes (shutdown does not preserve memory)
    await this.proc?.shutdownAll?.({ reason: "shutdown" });

    const power = this.getService("power");
    await power.persistBootRecord({
      bootCount: this.state.bootCount,
      lastShutdown: { kind, at: Date.now() },
    });
  }

  async crash(err) {
    if (this.state.power === "crashed") return;
    this.state.power = "crashed";
    this._stopLoop();

    const crashId = crypto.randomUUID();
    await this.logger.writeCrashArtifact({ crashId, err, state: this.state, proc: this.proc?.snapshot?.() });

    this.bus.emit("system:crash", { crashId, message: String(err?.message ?? err) });

    // hard-stop processes but leave artifacts
    await this.proc?.panicStop?.({ crashId });

    // auto-recover sometimes (diegetic “Signal Lost is intentional”)
    if (this.entropy.chance(0.55)) {
      await this.recover({ crashId });
    }
  }

  async recover({ crashId } = {}) {
    if (this.state.power !== "crashed") return;
    this.state.power = "recovering";
    this.bus.emit("system:recover", { crashId });

    // try to restart critical services
    for (const name of ["vexd", "wm", "telemetry"]) {
      const svc = this.services.get(name);
      if (svc && typeof svc.recover === "function") await svc.recover({ crashId });
    }

    this.state.power = "running";
    this._lastPerf = performance.now();
    this._startLoop();
    this.bus.emit("system:ready", { bootId: this.state.bootId, recoveredFrom: crashId });
  }

  // single syscall gate (optional but recommended for future permissions/auditing)
  call(op, payload) {
    this.bus.emit("syscall", { op, payload });
    switch (op) {
      case "proc.spawn":
        return this.proc.spawn(payload);
      case "proc.kill":
        return this.proc.kill(payload);
      case "fs.read":
        return this.vfs.readFile(payload.path, payload);
      case "fs.write":
        return this.vfs.writeFile(payload.path, payload.data, payload);
      default:
        throw new Error(`unknown syscall: ${op}`);
    }
  }
}
