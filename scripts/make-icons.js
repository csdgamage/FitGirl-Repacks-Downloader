// Generates every app icon from one vector design.
//   npm run icons
// Output:
//   build/icon.svg          source artwork (macOS grid, with margin)
//   build/icon.png          1024 px (macOS grid)
//   build/icon.icns         macOS
//   build/icon.ico          Windows (16-256 px)
//   build/icons/NxN.png     Linux (16-1024 px)
//   src/assets/icon.png     256 px window icon used at runtime
//   src/assets/tray-16.png, tray-32.png              tray icon (Windows, Linux)
//   src/assets/trayTemplate.png, trayTemplate@2x.png  menu bar icon (macOS, black glyph only)
//
// Runs inside Electron so Chromium can render the SVG; no other tools needed.

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, nativeImage } = require('electron');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build');

// inset: empty space around the tile, in px of a 1024 canvas.
// macOS icons use Apple's grid (100 px margin, the OS adds no padding);
// Windows/Linux icons fill more of the canvas so they don't look small in taskbars.
function iconSvg(inset) {
  const size = 1024 - inset * 2;
  const r = Math.round(size * 0.23);
  // Symbol drawn on a 24-unit grid: bolt dropping into a download tray.
  const s = (size * 0.68) / 24;
  const tx = 512 - 12 * s;
  const ty = 512 - 10.75 * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8B5CF6"/>
      <stop offset="0.5" stop-color="#5B6DFF"/>
      <stop offset="1" stop-color="#22B8EE"/>
    </linearGradient>
    <radialGradient id="shine" cx="0.25" cy="0.1" r="0.9">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.32"/>
      <stop offset="0.55" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="depth" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.55" stop-color="#0b1030" stop-opacity="0"/>
      <stop offset="1" stop-color="#0b1030" stop-opacity="0.28"/>
    </linearGradient>
    <filter id="tileShadow" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="${inset ? 16 : 0}" stdDeviation="${inset ? 22 : 0}" flood-color="#0b1030" flood-opacity="${inset ? 0.45 : 0}"/>
    </filter>
    <filter id="glyphShadow" x="-30%" y="-30%" width="160%" height="170%">
      <feDropShadow dx="0" dy="${size * 0.02}" stdDeviation="${size * 0.025}" flood-color="#1e1b4b" flood-opacity="0.45"/>
    </filter>
  </defs>
  <g filter="url(#tileShadow)">
    <rect x="${inset}" y="${inset}" width="${size}" height="${size}" rx="${r}" fill="url(#bg)"/>
  </g>
  <rect x="${inset}" y="${inset}" width="${size}" height="${size}" rx="${r}" fill="url(#depth)"/>
  <rect x="${inset}" y="${inset}" width="${size}" height="${size}" rx="${r}" fill="url(#shine)"/>
  <rect x="${inset + 2}" y="${inset + 2}" width="${size - 4}" height="${size - 4}" rx="${r - 2}" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="4"/>
  <g filter="url(#glyphShadow)">
    <g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${s.toFixed(4)})">
      <polygon points="12.65,1.5 6.15,9.3 12,9.3 11.35,14.5 17.85,6.7 12,6.7" fill="#ffffff" stroke="#ffffff" stroke-width="0.6" stroke-linejoin="round"/>
      <path d="M3.5 14.5v3.5a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-3.5" fill="none" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  </g>
</svg>`;
}

// macOS menu bar icon: the glyph alone in black; macOS recolours "Template" images for light/dark bars.
function trayTemplateSvg() {
  const s = 1024 / 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <g transform="translate(0 ${(1.25 * s).toFixed(2)}) scale(${s.toFixed(4)})">
    <polygon points="12.65,1.5 6.15,9.3 12,9.3 11.35,14.5 17.85,6.7 12,6.7" fill="#000" stroke="#000" stroke-width="0.6" stroke-linejoin="round"/>
    <path d="M3.5 14.5v3.5a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-3.5" fill="none" stroke="#000" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`;
}

async function render(svg) {
  // Render from temp files (Chromium refuses large data: URLs for top-level pages).
  const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'fr-icons-'));
  fs.writeFileSync(path.join(dir, 'icon.svg'), svg);
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    '<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">' +
      '<img width="1024" height="1024" src="icon.svg" style="display:block"></body></html>'
  );
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    transparent: true,
    frame: false,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: true },
  });
  const frame = new Promise((resolve) => {
    let timer;
    win.webContents.on('paint', (_e, _dirty, image) => {
      clearTimeout(timer);
      timer = setTimeout(() => resolve(image), 400); // wait for the final frame
    });
  });
  await win.loadFile(path.join(dir, 'index.html'));
  win.webContents.invalidate();
  const image = await frame;
  win.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
  const size = image.getSize();
  return size.width === 1024 ? image : image.resize({ width: 1024, height: 1024, quality: 'best' });
}

const png = (img, n) => (n === 1024 ? img : img.resize({ width: n, height: n, quality: 'best' })).toPNG();

function ico(img, sizes) {
  const pngs = sizes.map((n) => png(img, n));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((n, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(n >= 256 ? 0 : n, e);
    header.writeUInt8(n >= 256 ? 0 : n, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4); // planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(pngs[i].length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += pngs[i].length;
  });
  return Buffer.concat([header, ...pngs]);
}

function icns(img) {
  const types = [
    ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
    ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512],
  ];
  const chunks = types.map(([type, n]) => {
    const data = png(img, n);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {}); // keep running between renders
app.whenReady().then(async () => {
  try {
    fs.mkdirSync(path.join(BUILD, 'icons'), { recursive: true });
    fs.mkdirSync(path.join(ROOT, 'src', 'assets'), { recursive: true });

    const macSvg = iconSvg(100);
    const fullSvg = iconSvg(40);
    fs.writeFileSync(path.join(BUILD, 'icon.svg'), macSvg);

    const mac = await render(macSvg);
    const full = await render(fullSvg);
    const tile = await render(iconSvg(0)); // tray: no margin, so it isn't tiny in the tray
    const glyph = await render(trayTemplateSvg());

    fs.writeFileSync(path.join(BUILD, 'icon.png'), png(mac, 1024));
    fs.writeFileSync(path.join(BUILD, 'icon.icns'), icns(mac));
    fs.writeFileSync(path.join(BUILD, 'icon.ico'), ico(full, [16, 24, 32, 48, 64, 128, 256]));
    for (const n of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
      fs.writeFileSync(path.join(BUILD, 'icons', `${n}x${n}.png`), png(full, n));
    }
    fs.writeFileSync(path.join(ROOT, 'src', 'assets', 'icon.png'), png(full, 256));
    fs.writeFileSync(path.join(ROOT, 'src', 'assets', 'tray-16.png'), png(tile, 16));
    fs.writeFileSync(path.join(ROOT, 'src', 'assets', 'tray-32.png'), png(tile, 32));
    fs.writeFileSync(path.join(ROOT, 'src', 'assets', 'trayTemplate.png'), png(glyph, 16));
    fs.writeFileSync(path.join(ROOT, 'src', 'assets', 'trayTemplate@2x.png'), png(glyph, 32));
    console.log('Icons written to build/ and src/assets/');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  }
  app.quit();
});
