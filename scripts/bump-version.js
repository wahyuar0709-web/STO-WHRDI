#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const write = (rel, content) => fs.writeFileSync(path.join(ROOT, rel), content, 'utf8');

function extractVersions() {
  const pkg = JSON.parse(read('package.json'));
  const cfg = read('js/core/config.js');
  const sw = read('sw.js');
  const html = read('index.html');
  const gs = read('Code.gs');

  return {
    packageJson: pkg.version || '',
    configAppVersion: (cfg.match(/const APP_VERSION = '([^']+)'/) || [])[1] || '',
    swCacheVersion: (sw.match(/const CACHE_NAME = 'sto-app-v([^']+)'/) || [])[1] || '',
    htmlAboutVersion: (html.match(/id="about-app-version">([^<]+)</) || [])[1] || '',
    htmlDashboardQuery: (html.match(/src="js\/features\/dashboard\.js\?v=([^"]+)"/) || [])[1] || '',
    codeGsHeader: (gs.match(/Backend Google Apps Script v([0-9]+\.[0-9]+(?:\.[0-9]+)?)/) || [])[1] || '',
    codeGsConst: (gs.match(/const BACKEND_VERSION = '([^']+)'/) || [])[1] || ''
  };
}

function checkVersions() {
  const v = extractVersions();
  const feTarget = v.packageJson;
  const errors = [];

  if (!feTarget) errors.push('package.json version is missing');
  if (v.configAppVersion !== feTarget) errors.push(`js/core/config.js APP_VERSION (${v.configAppVersion}) != package.json (${feTarget})`);
  if (v.swCacheVersion !== feTarget) errors.push(`sw.js CACHE_NAME version (${v.swCacheVersion}) != package.json (${feTarget})`);
  if (v.htmlAboutVersion !== feTarget) errors.push(`index.html #about-app-version (${v.htmlAboutVersion}) != package.json (${feTarget})`);
  if (!v.htmlDashboardQuery.startsWith(feTarget + '-')) errors.push(`index.html dashboard.js?v=${v.htmlDashboardQuery} does not start with ${feTarget}-`);
  if (v.codeGsHeader !== v.codeGsConst) errors.push(`Code.gs header (v${v.codeGsHeader}) != BACKEND_VERSION ('${v.codeGsConst}')`);

  if (errors.length) {
    console.error('VERSION CHECK FAILED:');
    errors.forEach(e => console.error(' - ' + e));
    process.exit(1);
  }
  console.log(`VERSION CHECK OK: frontend=${feTarget}, backend=v${v.codeGsConst}`);
}

function bumpVersion(nextVer) {
  if (!/^\d+\.\d+\.\d+$/.test(nextVer)) {
    console.error('Usage: node scripts/bump-version.js <x.y.z> | --check');
    process.exit(1);
  }

  const pkg = JSON.parse(read('package.json'));
  pkg.version = nextVer;
  write('package.json', JSON.stringify(pkg, null, 2) + '\n');

  const cfg = read('js/core/config.js').replace(
    /const APP_VERSION = '[^']+';/,
    `const APP_VERSION = '${nextVer}';`
  );
  write('js/core/config.js', cfg);

  const sw = read('sw.js').replace(
    /const CACHE_NAME = 'sto-app-v[^']+';/,
    `const CACHE_NAME = 'sto-app-v${nextVer}';`
  );
  write('sw.js', sw);

  const html = read('index.html')
    .replace(/(id="about-app-version">)[^<]+(<)/, `$1${nextVer}$2`)
    .replace(/(src="js\/features\/dashboard\.js\?v=)[^"]+(")/, `$1${nextVer}-r1$2`);
  write('index.html', html);

  checkVersions();
}

const arg = process.argv[2];
if (!arg || arg === '--check') {
  checkVersions();
} else {
  bumpVersion(arg);
}
