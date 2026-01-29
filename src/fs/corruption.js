// Filename: src/fs/corruption.js
// Placement: new file

export function maybeCorrupt({ entropy, node, data, opt = {} }) {
  const force = opt.force === true;
  const severity = opt.severity ?? node.meta?.corruptSeverity ?? 0.25;

  if (!force && (!entropy || !entropy.chance(severity))) {
    return { nodePatch: null, dataPatch: null };
  }

  // mark node corrupted
  const nodePatch = {
    corrupted: true,
    meta: {
      ...(node.meta || {}),
      corruptAt: Date.now(),
      corruptSeverity: severity
    }
  };

  if (typeof data !== "string") return { nodePatch, dataPatch: null };

  // mangle a slice
  const chars = data.split("");
  const n = Math.max(1, Math.floor(chars.length * severity * 0.1));
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(Math.random() * chars.length);
    chars[idx] = "�";
  }

  return {
    nodePatch,
    dataPatch: chars.join("")
  };
}

export function maybeReadFault({ entropy, node }) {
  if (!node.corrupted) return null;
  if (!entropy?.chance(0.15)) return null;

  return { code: "EIO: corrupted data" };
}
