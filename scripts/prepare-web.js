const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'www');
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
fs.copyFileSync(path.join(root, 'index.html'), path.join(output, 'index.html'));
for (const entry of ['native-browser', 'native-llm']) {
  require('esbuild').buildSync({
    entryPoints: [path.join(__dirname, `${entry}.js`)],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: ['es2020'],
    outfile: path.join(output, `${entry}.js`),
  });
}
console.log('Prepared bundled Mini Sohbet YZ web assets in www/.');
