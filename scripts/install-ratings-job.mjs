// Installs the ratings job on this Mac: copies the scripts to ~/Library/Application Support/CoFilm and runs them every 3 hours
// (and after login) with launchd. Run again after changing the scripts. Remove with --remove.
//   node scripts/install-ratings-job.mjs <rclone path> <remote:Apps/folder>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const LABEL = 'com.cofilm.ratings', root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const home = path.join(os.homedir(), 'Library/Application Support/CoFilm'), plist = path.join(os.homedir(), 'Library/LaunchAgents', LABEL + '.plist');
const domain = 'gui/' + process.getuid(), launchctl = (...a) => spawnSync('launchctl', a, { encoding: 'utf8' });
launchctl('bootout', `${domain}/${LABEL}`);
if (process.argv[2] === '--remove') { fs.rmSync(plist, { force: true }); fs.rmSync(home, { recursive: true, force: true }); console.log('Removed.'); process.exit(0); }
const [rclone, dir] = process.argv.slice(2);
if (!rclone || !fs.existsSync(rclone) || !/^[^:]+:.+/.test(dir || '')) { console.error('Usage: node scripts/install-ratings-job.mjs <rclone path> <remote:Apps/folder>'); process.exit(1); }
const node = ['/opt/homebrew/bin/node', '/usr/local/bin/node', process.execPath].find(f => fs.existsSync(f));
for (const f of ['scripts/ratings.mjs', 'scripts/ratings-store.mjs', 'scripts/rating-match.mjs', 'lib/catalog.mjs']) {
  fs.mkdirSync(path.join(home, path.dirname(f)), { recursive: true }); fs.copyFileSync(path.join(root, f), path.join(home, f));
}
const x = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;'), str = s => `<string>${x(s)}</string>`, log = path.join(home, 'ratings.log');
fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${str(LABEL)}
<key>ProgramArguments</key><array>${str(node)}${str(path.join(home, 'scripts/ratings.mjs'))}</array>
<key>EnvironmentVariables</key><dict><key>COFILM_RCLONE</key>${str(path.resolve(rclone))}<key>COFILM_DIR</key>${str(dir)}</dict>
<key>RunAtLoad</key><true/><key>StartInterval</key><integer>10800</integer><key>ProcessType</key>${str('Background')}
<key>StandardOutPath</key>${str(log)}<key>StandardErrorPath</key>${str(log)}
</dict></plist>
`);
const r = launchctl('bootstrap', domain, plist);
if (r.status) { console.log(`Files are in place, but launchd would not start the job from here. It starts at the next login, or now with:\n  launchctl bootstrap ${domain} "${plist}"`); process.exit(0); }
console.log(`Installed ${LABEL}. Log: ${log}`);
