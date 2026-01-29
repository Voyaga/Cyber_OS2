export function createIdbStore({ dbName = "neoos-vfs" } = {}) {
  let db = null;

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);

      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("nodes")) d.createObjectStore("nodes", { keyPath: "path" });
        if (!d.objectStoreNames.contains("data")) d.createObjectStore("data", { keyPath: "path" });
      };

      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
  }

  function store(name, mode = "readonly") {
    return db.transaction(name, mode).objectStore(name);
  }

  function getReq(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  function putReq(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  return {
    async init() {
      db = await open();
    },

    async getNode(path) {
      const rec = await getReq(store("nodes").get(path)).catch(() => null);
      return rec?.node ?? null;
    },

    async putNode(path, node) {
      await putReq(store("nodes", "readwrite").put({ path, node }));
    },

    async deleteNode(path) {
      await putReq(store("nodes", "readwrite").delete(path));
    },

    async listChildren(dir) {
      // Return immediate children only.
      // Examples:
      //  dir="/" -> "/bin", "/etc", "/home"
      //  dir="/var" -> "/var/log", "/var/crash"
      return new Promise((resolve, reject) => {
        const out = [];
        const prefix = dir === "/" ? "/" : dir + "/";

        const req = store("nodes").openCursor();
        req.onerror = () => reject(req.error);

        req.onsuccess = e => {
          const cur = e.target.result;
          if (!cur) return resolve(out);

          const key = cur.key;

          if (key !== dir && key.startsWith(prefix)) {
            const rest = dir === "/" ? key.slice(1) : key.slice(prefix.length);
            // Immediate child: no further slashes
            if (rest && !rest.includes("/")) out.push({ path: key, node: cur.value.node });
          }

          cur.continue();
        };
      });
    },

    async getFileData(path) {
      const rec = await getReq(store("data").get(path)).catch(() => null);
      return rec?.data ?? null;
    },

    async putFileData(path, data) {
      await putReq(store("data", "readwrite").put({ path, data }));
    },

    async deleteFileData(path) {
      await putReq(store("data", "readwrite").delete(path));
    }
  };
}
