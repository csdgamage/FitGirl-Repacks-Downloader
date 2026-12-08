// Builds the app into out/: compiles the TypeScript, then copies the page, styles and icons.
//   npm run build
// out/ mirrors src/: out/main/*.js, out/preload.js, out/renderer/{index.html,app.js,styles.css}, out/assets/.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'out');

function tsc(project) {
  // npm puts node_modules/.bin on PATH; the shell finds tsc (tsc.cmd on Windows).
  const r = spawnSync('tsc', ['-p', project], { cwd: ROOT, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status || 1);
}

fs.rmSync(OUT, { recursive: true, force: true }); // no stale files from renamed sources
tsc('.');
tsc('src/renderer');

for (const f of ['index.html', 'styles.css']) {
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', f), path.join(OUT, 'renderer', f));
}
fs.cpSync(path.join(ROOT, 'src', 'assets'), path.join(OUT, 'assets'), { recursive: true });
console.log('Built into out/');
