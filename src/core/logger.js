// Filename: src/core/logger.js
// Placement: new file

export function createLogger({ vfs } = {}) {
  return {
    async writeCrashArtifact({ crashId, err, state, proc }) {
      if (!vfs) return;

      const path = `/var/crash/kernel-${crashId}.log`;
      const data = {
        crashId,
        message: String(err?.message ?? err),
        stack: String(err?.stack ?? ""),
        power: state.power,
        uptimeMs: state.uptimeMs,
        processes: proc,
        at: Date.now()
      };

      await vfs.writeFile(
        path,
        JSON.stringify(data, null, 2),
        { system: true, mode: 0o600 }
      );
    }
  };
}
