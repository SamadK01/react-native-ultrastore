/**
 * Logger Middleware
 * Logs storage operations in development mode
 */

import type { Middleware } from '../types';
import { isDev } from '../utils/env';

const sanitize = (s: string) =>
  String(s)
    .replace(/[\r\n\t]/g, ' ')
    .slice(0, 200);

export function createLoggerMiddleware(options?: {
  collapsed?: boolean;
  colors?: boolean;
}): Middleware {
  const { collapsed = false, colors = true } = options || {};

  return {
    onBeforeSet: (key, value, oldValue) => {
      if (isDev()) {
        const safeKey = sanitize(key);
        const groupFn = collapsed ? console.groupCollapsed : console.group;
        groupFn(
          `%c[UltraStore] SET ${safeKey}`,
          colors ? 'color: #4CAF50; font-weight: bold' : ''
        );
        console.log('Old Value:', oldValue);
        console.log('New Value:', value);
        console.groupEnd();
      }
    },
    onAfterGet: (key, value) => {
      if (isDev()) {
        console.log(
          `%c[UltraStore] GET ${sanitize(key)}`,
          colors ? 'color: #2196F3; font-weight: bold' : '',
          value
        );
      }
    },
    onDelete: (key) => {
      if (isDev()) {
        console.log(
          `%c[UltraStore] DELETE ${sanitize(key)}`,
          colors ? 'color: #F44336; font-weight: bold' : ''
        );
      }
    },
  };
}
