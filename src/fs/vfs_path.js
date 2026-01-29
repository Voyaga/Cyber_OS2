// Filename: src/fs/vfs_path.js
// Placement: new file

export function normalizePath(p) {
  if (!p) return "/";
  p = String(p).replace(/\\/g, "/");
  if (!p.startsWith("/")) p = "/" + p;
  p = p.replace(/\/+/g, "/");
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  const parts = [];
  for (const seg of p.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return "/" + parts.join("/");
}

export function splitPath(p) {
  p = normalizePath(p);
  if (p === "/") return { dir: "/", base: "" };
  const idx = p.lastIndexOf("/");
  return { dir: idx === 0 ? "/" : p.slice(0, idx), base: p.slice(idx + 1) };
}

export function joinPath(a, b) {
  return normalizePath(`${a}/${b}`);
}
