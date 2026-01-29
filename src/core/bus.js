// Filename: src/core/bus.js
// Placement: new file

export function createBus() {
  const map = new Map();

  return {
    on(event, fn) {
      if (!map.has(event)) map.set(event, new Set());
      map.get(event).add(fn);
    },

    off(event, fn) {
      map.get(event)?.delete(fn);
    },

    emit(event, payload) {
      if (!map.has(event)) return;
      for (const fn of map.get(event)) {
        try {
          fn(payload);
        } catch (err) {
          console.error("bus handler error", event, err);
        }
      }
    }
  };
}
