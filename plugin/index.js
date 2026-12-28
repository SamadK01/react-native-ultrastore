const {
  withPlugins,
  withPodfileProperties,
  withGradleProperties,
  withEntitlementsPlist,
} = require('@expo/config-plugins');

const withUltraStoreIOS = (config) => {
  return withPodfileProperties(config, (mod) => {
    mod.modResults['ios.newArchEnabled'] = 'true';
    return mod;
  });
};

const withUltraStoreAndroid = (config) => {
  return withGradleProperties(config, (mod) => {
    const existing = mod.modResults.find(
      (item) => item.type === 'property' && item.key === 'newArchEnabled'
    );
    if (existing) {
      existing.value = 'true';
    } else {
      mod.modResults.push({
        type: 'property',
        key: 'newArchEnabled',
        value: 'true',
      });
    }
    return mod;
  });
};

const withUltraStoreAppGroup = (config, appGroup) => {
  if (!appGroup) {
    return config;
  }
  return withEntitlementsPlist(config, (mod) => {
    const key = 'com.apple.security.application-groups';
    const existing = Array.isArray(mod.modResults[key])
      ? mod.modResults[key]
      : [];
    if (!existing.includes(appGroup)) {
      mod.modResults[key] = [...existing, appGroup];
    }
    return mod;
  });
};

/**
 * Expo Config Plugin for react-native-ultrastore v4
 *
 * @param {import('@expo/config-plugins').ExpoConfig} config
 * @param {{ enableNewArchitecture?: boolean; iosAppGroup?: string }} options
 */
const withUltraStore = (config, options = {}) => {
  const { enableNewArchitecture = true, iosAppGroup } = options;
  const plugins = [];

  if (enableNewArchitecture) {
    plugins.push(withUltraStoreIOS, withUltraStoreAndroid);
  }

  if (iosAppGroup) {
    plugins.push((cfg) => withUltraStoreAppGroup(cfg, iosAppGroup));
  }

  return plugins.length > 0 ? withPlugins(config, plugins) : config;
};

module.exports = withUltraStore;
