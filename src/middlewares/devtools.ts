/**
 * DevTools Middleware for UltraStore
 */

import type { Middleware } from '../types';
import { isDev } from '../utils/env';

let devTools: any = null;
const stateCache: Record<string, any> = {};

/**
 * Built-in middleware for state inspection, Redux DevTools bridge, and Metro global exposure.
 */
export function createDevToolsMiddleware(): Middleware {
  const g = globalThis as Record<string, any>;

  if (
    isDev() &&
    typeof g.window !== 'undefined' &&
    g.window.__REDUX_DEVTOOLS_EXTENSION__
  ) {
    devTools = g.window.__REDUX_DEVTOOLS_EXTENSION__.connect({
      name: 'UltraStore',
    });
    devTools.init(stateCache);
  }

  return {
    onAfterSet: (key, value) => {
      if (isDev()) {
        stateCache[key] = value;
        const timestamp = new Date().toLocaleTimeString();

        console.log(`[UltraStore:DevTools] ${timestamp} | KEY: ${key}`, {
          value,
        });

        if (devTools) {
          devTools.send(
            { type: `SET_${key.toUpperCase()}`, payload: value },
            stateCache
          );
        }

        if (!g.__ULTRASTORE_STATE__) {
          g.__ULTRASTORE_STATE__ = {};
        }
        g.__ULTRASTORE_STATE__[key] = value;
      }
    },
    onDelete: (key) => {
      if (isDev()) {
        delete stateCache[key];

        if (devTools) {
          devTools.send({ type: `DELETE_${key.toUpperCase()}` }, stateCache);
        }

        if (g.__ULTRASTORE_STATE__) {
          delete g.__ULTRASTORE_STATE__[key];
        }
      }
    },
  };
}
