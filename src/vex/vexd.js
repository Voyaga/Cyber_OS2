// Filename: src/vex/vexd.js
// Placement: replace entire file

export class VexDaemon {
  constructor() {
    this.kernel = null;
    this.bus = null;
    this.vfs = null;
    this.entropy = null;

    this._lastSpokeAt = 0;
    this._lastHelpfulAt = 0;

    this._watch = {
      fileAttempts: 0,
      forbiddenHits: 0,
      terminalErrors: 0,
      terminalCommands: 0,
    };

    // Optional: if you later emit terminal:commands:list, we’ll use it for suggestions.
    this._knownCommands = null;
  }

  attach(kernel) {
    this.kernel = kernel;
    this.bus = kernel.bus;
    this.vfs = kernel.vfs;
    this.entropy = kernel.entropy;

    if (!this.bus) return;

    // Observability
    this.bus.on("telemetry:action", (e) => this._onAction(e));
    this.bus.on("system:boot:dirty", (e) => this._onDirtyBoot(e));
    this.bus.on("proc:crash", (e) => this._onProcCrash(e));

    // FS protection events
    this.bus.on("fs:read:protected", (e) => this._onProtected("read", e?.path));
    this.bus.on("fs:write:protected", (e) => this._onProtected("write", e?.path));

    // Terminal (helpful, non-hostile)
    this.bus.on("terminal:command", (e) => this._onTerminalCommand(e));
    this.bus.on("terminal:error", (e) => this._onTerminalError(e));

    // Optional: if terminal emits a command list
    this.bus.on("terminal:commands:list", (e) => {
      if (Array.isArray(e?.commands)) this._knownCommands = e.commands.map(String);
    });
  }

  async start() {
    // Friendly, minimal
    this._speakMaybe("Online.");
  }

  recover() {
    this._speakMaybe("Recovered. Systems nominal.");
  }

  status() {
    return `vexd: resident | watch=${JSON.stringify(this._watch)}`;
  }

  say(text) {
    if (!this.bus) return "";
    this.bus.emit("vex:speak", { text: String(text || "").slice(0, 200), provoked: true });
    return "";
  }

  /* ---------------- internal events ---------------- */

  _onAction(e) {
    // keep quiet; we can expand later
    if (e?.kind !== "terminal") return;
  }

  _onDirtyBoot({ severity } = {}) {
    if (severity > 0.25) this._speakMaybe("Note: last shutdown was unclean. You may want to check /var/crash.");
  }

  _onProcCrash({ name, pid } = {}) {
    // Helpful, not snarky
    this._helpMaybe(`${name ?? "process"} (${pid ?? "?"}) crashed. Check /var/crash for details.`);
  }

  _onProtected(kind, path) {
    this._watch.forbiddenHits++;
    if (!path) return;

    // Explain + redirect, no hostility
    this._helpMaybe(
      `Protected path blocked (${kind} ${path}). Try working under /home or /tmp, or use the Files app when available.`
    );
  }

  _onTerminalCommand(e = {}) {
    this._watch.terminalCommands++;

    const text = String(e.text || "").trim();
    if (!text) return;

    // Light “Jarvis” assistance: detect likely intent and offer a tip.
    const [cmd, ...rest] = text.split(/\s+/);

    if (cmd === "help") return;

    if (cmd === "cat" && rest.length === 0) {
      this._helpMaybe("Tip: cat <file>. Try: cat readme.txt");
      return;
    }

    if (cmd === "cd" && rest.length === 0) {
      this._helpMaybe("Tip: cd <dir>. Try: cd ..  or  cd /home");
      return;
    }

    if (cmd === "ls" && rest.length > 1) {
      this._helpMaybe("Tip: ls takes 0–1 paths. Example: ls /home");
      return;
    }
  }

  _onTerminalError(e = {}) {
    this._watch.terminalErrors++;

    // Expecting optional shape: { cmd, message } (best), but tolerate anything.
    const cmd = e.cmd ? String(e.cmd) : null;
    const msg = e.message ? String(e.message) : null;
    const raw = e.text ? String(e.text) : null;

    // Unknown command: suggest closest matches if we have a list
    if (msg && /command not found/i.test(msg)) {
      const typed = cmd || raw || "";
      const hint = this._suggest(typed);
      this._helpMaybe(hint ? `Unknown command: ${typed}. Did you mean: ${hint}?` : `Unknown command: ${typed}. Try: help`);
      return;
    }

    // Generic error: quick guidance, no sarcasm
    if (msg) {
      this._helpMaybe(`Error${cmd ? ` in ${cmd}` : ""}: ${msg}`);
      return;
    }

    this._helpMaybe("Something went wrong. Try `help` or re-run the command.");
  }

  /* ---------------- helpers ---------------- */

  _speakMaybe(text) {
    if (!this.bus || !text) return;

    // Sparse “ambient” voice
    const now = Date.now();
    if (now - this._lastSpokeAt < 12_000) return;

    this._lastSpokeAt = now;
    this.bus.emit("vex:speak", { text, provoked: false });
  }

  _helpMaybe(text) {
    if (!this.bus || !text) return;

    // More responsive than ambient, still rate-limited
    const now = Date.now();
    if (now - this._lastHelpfulAt < 2_500) return;

    this._lastHelpfulAt = now;
    this.bus.emit("vex:speak", { text, provoked: false });
  }

  _suggest(input) {
    const cmds = this._knownCommands;
    if (!cmds || !input) return null;

    const token = String(input).trim().split(/\s+/)[0];
    if (!token) return null;

    // Simple Levenshtein-lite: score by shared prefix + length distance
    let best = null;
    let bestScore = -Infinity;

    for (const c of cmds) {
      const score = this._prefixScore(token, c) - Math.abs(c.length - token.length) * 0.2;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }

    // avoid nonsense suggestions
    if (bestScore < 1.2) return null;
    return best;
  }

  _prefixScore(a, b) {
    const n = Math.min(a.length, b.length);
    let k = 0;
    for (; k < n; k++) if (a[k] !== b[k]) break;
    return k;
  }
}
