const fs = require('fs');
const path = require('path');

const packageInfo = require('../package.json');
const appInfo = require('../app.json').expo;

if (packageInfo.version !== appInfo.version) {
  throw new Error(`Version mismatch: package.json is ${packageInfo.version}, app.json is ${appInfo.version}.`);
}

const buildId = process.env.GITHUB_SHA || 'local';
const outputPath = path.join(__dirname, '..', 'dist', 'version.json');
fs.writeFileSync(outputPath, `${JSON.stringify({ version: packageInfo.version, buildId }, null, 2)}\n`);
console.log(`Wrote ${outputPath} for version ${packageInfo.version} (${buildId.slice(0, 7)}).`);
