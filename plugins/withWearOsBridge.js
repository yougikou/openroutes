const fs = require('fs');
const path = require('path');
const {
  withAppBuildGradle,
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');

const WEARABLE_DEP = 'com.google.android.gms:play-services-wearable:18.2.0';
const BRIDGE_PACKAGE = 'com.yougikou.openroutes.wearbridge';
const BRIDGE_IMPORT = `import ${BRIDGE_PACKAGE}.OpenRoutesWearPackage`;
const BRIDGE_FILES = ['OpenRoutesWearModule.kt', 'OpenRoutesWearPackage.kt'];

function addWearableDependency(contents, language) {
  if (contents.includes('play-services-wearable')) {
    return contents;
  }
  const line = language === 'groovy'
    ? `    implementation '${WEARABLE_DEP}'`
    : `    implementation("${WEARABLE_DEP}")`;
  const match = contents.match(/dependencies\s*\{/);
  if (!match || match.index === undefined) {
    throw new Error('withWearOsBridge: could not find dependencies { block in android/app/build.gradle');
  }
  const insertAt = match.index + match[0].length;
  return `${contents.slice(0, insertAt)}\n${line}${contents.slice(insertAt)}`;
}

function registerWearPackageInMainApplication(contents, language) {
  let updated = contents;

  if (language === 'kt') {
    if (!updated.includes(BRIDGE_IMPORT)) {
      const packageMatch = updated.match(/^package\s+[^\n]+\n/m);
      if (!packageMatch || packageMatch.index === undefined) {
        throw new Error('withWearOsBridge: could not find package declaration in MainApplication.kt');
      }
      const insertAt = packageMatch.index + packageMatch[0].length;
      updated = `${updated.slice(0, insertAt)}\n${BRIDGE_IMPORT}\n${updated.slice(insertAt)}`;
    }

    if (!updated.includes('OpenRoutesWearPackage()')) {
      const applyPattern = /(PackageList\(this\)\.packages\.apply\s*\{)/;
      const listPattern = /(val\s+packages\s*=\s*PackageList\(this\)\.packages[^\n]*\n)/;
      if (applyPattern.test(updated)) {
        updated = updated.replace(applyPattern, '$1\n              add(OpenRoutesWearPackage())');
      } else if (listPattern.test(updated)) {
        updated = updated.replace(listPattern, '$1              packages.add(OpenRoutesWearPackage())\n');
      } else {
        throw new Error('withWearOsBridge: could not locate PackageList(this).packages in MainApplication.kt');
      }
    }
    return updated;
  }

  // Java fallback
  if (!updated.includes(BRIDGE_IMPORT)) {
    const packageMatch = updated.match(/^package\s+[^;]+;\s*\n/m);
    if (!packageMatch || packageMatch.index === undefined) {
      throw new Error('withWearOsBridge: could not find package declaration in MainApplication.java');
    }
    const insertAt = packageMatch.index + packageMatch[0].length;
    updated = `${updated.slice(0, insertAt)}\n${BRIDGE_IMPORT};\n${updated.slice(insertAt)}`;
  }

  if (!updated.includes('new OpenRoutesWearPackage()')) {
    const javaPattern = /(List<ReactPackage>\s+packages\s*=\s*new\s+PackageList\(this\)\.getPackages\(\);\s*\n)/;
    if (!javaPattern.test(updated)) {
      throw new Error('withWearOsBridge: could not locate PackageList(this).getPackages() in MainApplication.java');
    }
    updated = updated.replace(javaPattern, '$1      packages.add(new OpenRoutesWearPackage());\n');
  }
  return updated;
}

const withWearOsBridge = (config) => {
  config = withAppBuildGradle(config, (modConfig) => {
    modConfig.modResults.contents = addWearableDependency(
      modConfig.modResults.contents,
      modConfig.modResults.language,
    );
    return modConfig;
  });

  config = withMainApplication(config, (modConfig) => {
    modConfig.modResults.contents = registerWearPackageInMainApplication(
      modConfig.modResults.contents,
      modConfig.modResults.language,
    );
    return modConfig;
  });

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const platformRoot = modConfig.modRequest.platformProjectRoot;
      const sourceDir = path.join(projectRoot, 'wear', 'wearos', 'androidBridge');
      const targetDir = path.join(
        platformRoot,
        'app',
        'src',
        'main',
        'java',
        ...BRIDGE_PACKAGE.split('.'),
      );

      fs.mkdirSync(targetDir, { recursive: true });
      for (const fileName of BRIDGE_FILES) {
        const src = path.join(sourceDir, fileName);
        if (!fs.existsSync(src)) {
          throw new Error(`withWearOsBridge: missing bridge source file ${src}`);
        }
        fs.copyFileSync(src, path.join(targetDir, fileName));
      }
      return modConfig;
    },
  ]);

  return config;
};

module.exports = withWearOsBridge;
