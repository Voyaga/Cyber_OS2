// Filename: src/services/power.js
// Placement: new file

export class PowerService {
  constructor({ vfs } = {}) {
    this.vfs = vfs;
    this.path = "/var/log/boot.json";
  }

  attach(kernel) {
    this.kernel = kernel;
  }

  async loadBootRecord() {
    try {
      const raw = await this.vfs.readFile(this.path, { system: true });
      return JSON.parse(raw);
    } catch {
      // first boot or corrupted record
      return {
        bootCount: 0,
        lastShutdown: { kind: "unknown", at: 0 },
        dirtySeverity: 0
      };
    }
  }

  async persistBootRecord(record) {
    const data = {
      bootCount: record.bootCount ?? 0,
      lastShutdown: record.lastShutdown ?? { kind: "unknown", at: 0 },
      dirtySeverity:
        record.lastShutdown?.kind === "improper" ? 0.35 : 0
    };

    await this.vfs.writeFile(
      this.path,
      JSON.stringify(data, null, 2),
      { system: true, mode: 0o600 }
    );
  }
}
