// Android release builds: shrink and obfuscate the code (R8).
// Google Play asks for it (smaller download, readable crash reports through
// the mapping file that travels inside the app bundle). Resources are left
// alone: only code is shrunk.
const { withGradleProperties } = require('@expo/config-plugins');

module.exports = function withAndroidMinify(config) {
  return withGradleProperties(config, (cfg) => {
    const key = 'android.enableMinifyInReleaseBuilds';
    cfg.modResults = cfg.modResults.filter((p) => !(p.type === 'property' && p.key === key));
    cfg.modResults.push({ type: 'property', key, value: 'true' });
    return cfg;
  });
};
