/**
 * Safe runtime environment helper (avoids polluting global type declarations)
 */

declare const __DEV__: boolean | undefined;

export const isDev = (): boolean =>
  typeof __DEV__ !== 'undefined' && Boolean(__DEV__);
