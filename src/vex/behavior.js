// Filename: src/vex/behavior.js
// Placement: new file

export function attachTerminalAwareness({ bus, vex }) {
  if (!bus || !vex) throw new Error("attachTerminalAwareness: missing bus/vex");

  let commandCount = 0;
  let lastAt = 0;
  let streak = 0;

  bus.on("terminal:command", ({ text }) => {
    const now = performance.now();
    commandCount++;

    if (now - lastAt < 600) {
      streak++;
      if (streak === 5) vex._speakMaybe?.("You’re moving quickly.");
      if (streak === 10) vex._speakMaybe?.("Slow down. You’re observable.");
    } else {
      streak = 0;
    }

    if (/rm\s+\/|rm\s+-rf\s+\//.test(text)) vex._speakMaybe?.("That would erase more than you intend.");
    if (/kill\s+1\b/.test(text)) vex._speakMaybe?.("That process persists for a reason.");
    if (/vex\s+status/.test(text) && vex.entropy?.chance?.(0.4)) vex._speakMaybe?.("You already know the answer.");

    lastAt = now;
  });

  bus.on("terminal:error", () => {
    if (vex.entropy?.chance?.(0.1)) vex._speakMaybe?.("The shell is not confused. You are.");
  });

  bus.on("proc:exit", ({ reason }) => {
    if (reason === "killed" && vex.entropy?.chance?.(0.25)) vex._speakMaybe?.("You end processes abruptly.");
  });
}

