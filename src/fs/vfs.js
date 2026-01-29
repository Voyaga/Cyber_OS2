// Filename: src/fs/vfs.js
// Placement: new file

import { joinPath, normalizePath, splitPath } from "./vfs_path.js";
import { createIdbStore } from "./store-idb.js";
import { maybeCorrupt, maybeReadFault } from "./corruption.js";
import { decryptIfNeeded, encryptIfNeeded } from "./crypto.js";

const NODE = {
  FILE: "file",
  DIR: "dir",
};

function now() {
  return Date.now();
}

export class VFS {
  constructor({ bus, entropy, store = null } = {}) {
    this.bus = bus;
    this.entropy = entropy;
    this.store = store ?? createIdbStore({ dbName: "neoos-vfs" });

    this._locks = new Set(); // locked system paths
  }

  async init() {
    await this.store.init();
    const hasRoot = await this.store.getNode("/");
    if (!hasRoot) await this._format();
  }

  async _format() {
  // root
  await this._putNode("/", {
    type: NODE.DIR,
    mode: 0o755,
    owner: "root",
    meta: { createdAt: now() }
  });

  // system directories (order matters)
  for (const d of [
    "/bin",
    "/etc",
    "/home",
    "/home/user",
    "/var",
    "/var/log",
    "/var/crash",
    "/var/tombstone",
    "/sys"
  ]) {
    await this.mkdir(d, { system: true, mode: 0o755, owner: "root" });
  }

  // system files
  await this.writeFile(
    "/etc/hostname",
    "NeoOS",
    { system: true, mode: 0o644, owner: "root" }
  );

  await this.writeFile(
    "/sys/kernel",
    "NEOOS ядро",
    { system: true, mode: 0o444, owner: "root", locked: true }
  );

  // user seed
  await this.writeFile(
    "/home/user/readme.txt",
    "Neon Never Dies.\nSignal Lost is intentional.\n",
    { mode: 0o644, owner: "user" }
  );
}


  lock(path) {
    this._locks.add(normalizePath(path));
  }

  unlock(path) {
    this._locks.delete(normalizePath(path));
  }

  async stat(path) {
    path = normalizePath(path);
    const node = await this.store.getNode(path);
    if (!node) throw new Error(`ENOENT: ${path}`);
    return this._publicNode(path, node);
  }

  async ls(path = "/", opt = {}) {
    path = normalizePath(path);
    const dir = await this.store.getNode(path);
    if (!dir || dir.type !== NODE.DIR) throw new Error(`ENOTDIR: ${path}`);

    const entries = await this.store.listChildren(path);
    const out = entries.map(e => this._publicNode(e.path, e.node));
    this.bus?.emit("fs:ls", { path, count: out.length });
    return out;
  }

  async mkdir(path, opt = {}) {
    path = normalizePath(path);
    if (path === "/") return;

    const parent = splitPath(path).dir;
    await this._assertDir(parent);

    if (await this.store.getNode(path)) throw new Error(`EEXIST: ${path}`);

    await this._putNode(path, {
      type: NODE.DIR,
      mode: opt.mode ?? 0o755,
      owner: opt.owner ?? (opt.system ? "root" : "user"),
      meta: { createdAt: now(), modifiedAt: now() },
      system: !!opt.system,
      locked: !!opt.locked,
      encrypted: !!opt.encrypted,
      corrupted: false,
    });

    this.bus?.emit("fs:mkdir", { path });
  }

  async readFile(path, opt = {}) {
    path = normalizePath(path);

    const node = await this.store.getNode(path);
    if (!node) throw new Error(`ENOENT: ${path}`);
    if (node.type !== NODE.FILE) throw new Error(`EISDIR: ${path}`);

    this._enforceRead(path, node, opt);

    // “Glitch” read faults (rare, narrative weight)
    const maybeFault = maybeReadFault({ entropy: this.entropy, node, opt });
    if (maybeFault) {
      this.bus?.emit("fs:read:fault", { path, code: maybeFault.code });
      throw new Error(maybeFault.code);
    }

    let data = await this.store.getFileData(path);
    if (data == null) data = "";

    if (node.encrypted) data = await decryptIfNeeded(data, opt);

    this.bus?.emit("fs:read", { path, bytes: data.length });
    return data;
  }

  async writeFile(path, data, opt = {}) {
    path = normalizePath(path);

    const parent = splitPath(path).dir;
    await this._assertDir(parent);

    let node = await this.store.getNode(path);
    if (node && node.type !== NODE.FILE) throw new Error(`EISDIR: ${path}`);

    if (!node) {
      node = {
        type: NODE.FILE,
        mode: opt.mode ?? 0o644,
        owner: opt.owner ?? (opt.system ? "root" : "user"),
        meta: { createdAt: now(), modifiedAt: now() },
        system: !!opt.system,
        locked: !!opt.locked,
        encrypted: !!opt.encrypted,
        corrupted: false,
      };
    } else {
      this._enforceWrite(path, node, opt);
      node.meta = node.meta ?? {};
      node.meta.modifiedAt = now();
      if (opt.encrypted != null) node.encrypted = !!opt.encrypted;
      if (opt.locked != null) node.locked = !!opt.locked;
    }

    // corruption model: improper shutdown or targeted corruption can mutate writes
    const { nodePatch, dataPatch } = maybeCorrupt({ entropy: this.entropy, node, data, opt });
    if (nodePatch) Object.assign(node, nodePatch);
    if (dataPatch != null) data = dataPatch;

    if (node.encrypted) data = await encryptIfNeeded(data, opt);

    await this._putNode(path, node);
    await this.store.putFileData(path, data);

    this.bus?.emit("fs:write", { path, bytes: String(data).length, corrupted: !!node.corrupted });
    return true;
  }

  async rm(path, opt = {}) {
    path = normalizePath(path);
    if (path === "/") throw new Error("EPERM: /");

    const node = await this.store.getNode(path);
    if (!node) throw new Error(`ENOENT: ${path}`);

    if (node.type === NODE.DIR) {
      const children = await this.store.listChildren(path);
      if (children.length) throw new Error(`ENOTEMPTY: ${path}`);
    }

    this._enforceWrite(path, node, opt);
    await this.store.deleteNode(path);
    await this.store.deleteFileData(path);

    this.bus?.emit("fs:rm", { path });
  }

  async corrupt(path, { severity = 0.5 } = {}) {
    path = normalizePath(path);
    const node = await this.store.getNode(path);
    if (!node || node.type !== NODE.FILE) throw new Error(`EINVAL: ${path}`);

    node.corrupted = true;
    node.meta = node.meta ?? {};
    node.meta.corruptAt = now();
    node.meta.corruptSeverity = severity;

    const data = (await this.store.getFileData(path)) ?? "";
    const mangled = maybeCorrupt({ entropy: this.entropy, node, data, opt: { severity, force: true } }).dataPatch ?? data;

    await this._putNode(path, node);
    await this.store.putFileData(path, mangled);
    this.bus?.emit("fs:corrupt", { path, severity });
  }

  // --- internal enforcement

  _enforceRead(path, node, opt) {
    if (node.system && !opt.system) {
      // security service + vex will intercept via event
      this.bus?.emit("fs:read:protected", { path });
      throw new Error(`EACCES: ${path}`);
    }
    if (node.locked || this._locks.has(path)) {
      this.bus?.emit("fs:read:locked", { path });
      throw new Error(`ELOCKED: ${path}`);
    }
  }

  _enforceWrite(path, node, opt) {
    if (node.system && !opt.system) {
      this.bus?.emit("fs:write:protected", { path });
      throw new Error(`EACCES: ${path}`);
    }
    if ((node.locked || this._locks.has(path)) && !opt.overrideLock) {
      this.bus?.emit("fs:write:locked", { path });
      throw new Error(`ELOCKED: ${path}`);
    }
  }

  async _assertDir(path) {
    const node = await this.store.getNode(path);
    if (!node) throw new Error(`ENOENT: ${path}`);
    if (node.type !== NODE.DIR) throw new Error(`ENOTDIR: ${path}`);
  }

  async _putNode(path, node) {
    await this.store.putNode(path, node);
  }

  _publicNode(path, node) {
    return {
      path,
      type: node.type,
      mode: node.mode,
      owner: node.owner,
      system: !!node.system,
      locked: !!node.locked,
      encrypted: !!node.encrypted,
      corrupted: !!node.corrupted,
      meta: node.meta ?? {},
    };
  }
}
