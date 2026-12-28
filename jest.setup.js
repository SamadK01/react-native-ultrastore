/* eslint-env jest */

// Define global variables
global.__DEV__ = true;

// Mock react-native
jest.mock('react-native', () => {
  return {
    Platform: {
      OS: 'ios',
      select: (obj) => obj.ios || obj.default || obj,
    },
    AppState: {
      addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    },
    unstable_batchedUpdates: (callback) => callback(),
    UIManager: {},
    NativeModules: {},
  };
});

// Mock react-native-mmkv v4 (Nitro Modules API)
jest.mock('react-native-mmkv', () => {
  const stores = new Map();
  const listenersByStore = new Map();

  const getStore = (id) => {
    if (!stores.has(id)) {
      stores.set(id, new Map());
    }
    return stores.get(id);
  };

  const getListeners = (id) => {
    if (!listenersByStore.has(id)) {
      listenersByStore.set(id, new Set());
    }
    return listenersByStore.get(id);
  };

  return {
    createMMKV: jest.fn().mockImplementation(({ id = 'default' } = {}) => {
      const storage = getStore(id);
      const listeners = getListeners(id);

      const notify = (key) => {
        listeners.forEach((fn) => fn(key));
      };

      const instance = {
        set: jest.fn((key, value) => {
          storage.set(key, value);
          notify(key);
        }),
        getString: jest.fn((key) => {
          const val = storage.get(key);
          return typeof val === 'string' ? val : undefined;
        }),
        getBuffer: jest.fn((key) => {
          const val = storage.get(key);
          if (val instanceof ArrayBuffer) {
            return val.slice(0);
          }
          if (val instanceof Uint8Array) {
            return val.buffer.slice(
              val.byteOffset,
              val.byteOffset + val.byteLength
            );
          }
          return undefined;
        }),
        remove: jest.fn((key) => {
          storage.delete(key);
          notify(key);
        }),
        contains: jest.fn((key) => storage.has(key)),
        clearAll: jest.fn(() => storage.clear()),
        getAllKeys: jest.fn(() => Array.from(storage.keys())),
        recrypt: jest.fn(),
        trim: jest.fn(),
        get size() {
          let total = 0;
          storage.forEach((val) => {
            if (typeof val === 'string') {
              total += val.length;
            } else if (val instanceof ArrayBuffer) {
              total += val.byteLength;
            }
          });
          return total;
        },
        addOnValueChangedListener: jest.fn((cb) => {
          listeners.add(cb);
          return {
            remove: () => listeners.delete(cb),
          };
        }),
      };

      return instance;
    }),
  };
}, { virtual: true });

jest.mock(
  '@react-native-async-storage/async-storage',
  () => ({
    getAllKeys: jest.fn().mockResolvedValue([]),
    multiGet: jest.fn().mockResolvedValue([]),
    setItem: jest.fn().mockResolvedValue(undefined),
    multiSet: jest.fn().mockResolvedValue(undefined),
    removeItem: jest.fn().mockResolvedValue(undefined),
    multiRemove: jest.fn().mockResolvedValue(undefined),
  }),
  { virtual: true }
);
