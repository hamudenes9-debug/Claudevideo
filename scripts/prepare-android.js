const fs = require('node:fs');
const path = require('node:path');

const variablesFile = path.resolve(__dirname, '..', 'android', 'variables.gradle');
if (!fs.existsSync(variablesFile)) {
  throw new Error('Android platform missing. Run `npx cap add android` first.');
}
let contents = fs.readFileSync(variablesFile, 'utf8');
contents = contents.replace(/compileSdkVersion\s*=\s*\d+/, 'compileSdkVersion = 37');
contents = contents.replace(/targetSdkVersion\s*=\s*\d+/, 'targetSdkVersion = 36');
fs.writeFileSync(variablesFile, contents);
console.log('Configured Android compile SDK 37 and target SDK 36.');
