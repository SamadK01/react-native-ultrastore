#!/usr/bin/env node
/**
 * Post-build optimizer & cleanup script:
 * - Removes *.map files from lib/
 * - Strips orphaned //# sourceMappingURL=... comments
 * - Minifies lib/commonjs/*.js and lib/module/*.js cleanly (keeping class/function names & ESM exports)
 *   while leaving full JSDoc comments intact inside lib/typescript/*.d.ts
 */
const fs = require('fs');
const path = require('path');

const libDir = path.join(__dirname, '..', 'lib');

let terser = null;
try {
  terser = require('terser');
} catch {
  terser = null;
}

let babel = null;
if (!terser) {
  try {
    babel = require('@babel/core');
  } catch {
    babel = null;
  }
}

async function optimizeJs(fullPath, code, isESM) {
  if (terser && typeof terser.minify === 'function') {
    const result = await terser.minify(code, {
      ecma: 2020,
      module: isESM,
      compress: {
        ecma: 2020,
        passes: 3,
        dead_code: true,
        unused: true,
        booleans_as_integers: false,
      },
      mangle: {
        keep_classnames: true,
      },
      format: {
        ecma: 2020,
        comments: false,
      },
    });
    if (result && typeof result.code === 'string') {
      return result.code;
    }
  }

  if (babel && typeof babel.transformSync === 'function') {
    const result = babel.transformSync(code, {
      filename: fullPath,
      configFile: false,
      babelrc: false,
      comments: false,
      compact: true,
      minified: true,
    });
    if (result && typeof result.code === 'string') {
      return result.code;
    }
  }

  return code.replace(/\r?\n?\/\/# sourceMappingURL=.*$/gm, '');
}

async function walk(dir) {
  if (!fs.existsSync(dir)) {
    return;
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full);
    } else if (entry.name.endsWith('.map')) {
      fs.unlinkSync(full);
    } else if (entry.name === 'types.js') {
      fs.unlinkSync(full);
    } else if (entry.name.endsWith('.js')) {
      const content = fs.readFileSync(full, 'utf8');
      const isESM = full.includes(`${path.sep}module${path.sep}`);
      const optimized = await optimizeJs(full, content, isESM);
      fs.writeFileSync(full, optimized, 'utf8');
    }
  }
}

walk(libDir).catch((err) => {
  console.error('[clean-build] Failed:', err);
  process.exit(1);
});
