// Lists other apps on an iOS simulator that register the same URL scheme as the app under test.
// iOS hands a deep link to any of them, so a stale side build can swallow the dApp flows.
import { execFileSync } from 'node:child_process';

const [udid, appId, scheme = 'adena'] = process.argv.slice(2);

if (!udid || !appId) {
  console.error('usage: node e2e/scripts/find-scheme-conflicts.mjs <udid|booted> <app id> [scheme]');
  process.exit(1);
}

const plistToJson = input => JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input }));

let apps;

try {
  apps = plistToJson(execFileSync('xcrun', ['simctl', 'listapps', udid], { stdio: ['ignore', 'pipe', 'ignore'] }));
}
catch {
  // No booted simulator or no Xcode tools; Maestro reports that itself.
  process.exit(0);
}

for (const [id, app] of Object.entries(apps)) {
  if (id === appId || app.ApplicationType !== 'User' || !app.Path) {
    continue;
  }

  try {
    const urlTypes = JSON.parse(execFileSync('plutil', ['-extract', 'CFBundleURLTypes', 'json', '-o', '-', `${app.Path}/Info.plist`], { stdio: ['ignore', 'pipe', 'ignore'] }));
    const schemes = urlTypes.flatMap(type => type.CFBundleURLSchemes ?? []);

    if (schemes.includes(scheme)) {
      console.log(id);
    }
  }
  catch {
    // Unreadable bundle; nothing to report.
  }
}
