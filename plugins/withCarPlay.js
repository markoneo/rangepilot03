// CarPlay (driving task app) on iOS.
//   1. The entitlement Apple granted to the developer account.
//   2. The scene manifest: CarPlay only works in apps that use scenes, so the
//      phone screen and the car screen each get one. Both scene delegates live
//      in modules/range-pilot-car/ios and are found by their Objective-C names.
const { withEntitlementsPlist, withInfoPlist } = require('@expo/config-plugins');

module.exports = function withCarPlay(config) {
  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults['com.apple.developer.carplay-driving-task'] = true;
    return cfg;
  });

  return withInfoPlist(config, (cfg) => {
    cfg.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: true,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneClassName: 'UIWindowScene',
            UISceneConfigurationName: 'Phone',
            UISceneDelegateClassName: 'RPPhoneSceneDelegate',
          },
        ],
        CPTemplateApplicationSceneSessionRoleApplication: [
          {
            UISceneClassName: 'CPTemplateApplicationScene',
            UISceneConfigurationName: 'CarPlay',
            UISceneDelegateClassName: 'RPCarSceneDelegate',
          },
        ],
      },
    };
    return cfg;
  });
};
