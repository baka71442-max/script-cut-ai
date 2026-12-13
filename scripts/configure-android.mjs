import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');

function run(command) {
  console.log(`\n> ${command}`);
  execSync(command, { stdio: 'inherit', cwd: rootDir });
}

if (!fs.existsSync(path.join(rootDir, 'dist'))) {
  console.error('Error: dist/ folder not found. Run "npm run build" first.');
  process.exit(1);
}

// 1. Add Android platform if not already created
if (!fs.existsSync(androidDir)) {
  run('npx cap add android');
}

// 2. Patch AndroidManifest.xml for largeHeap (critical for in-browser Whisper & FFmpeg WASM)
//    and hardware acceleration inside Android WebView.
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  if (!manifest.includes('android:largeHeap=')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:largeHeap="true"\n        android:hardwareAccelerated="true"'
    );
  }

  // Ensure internet permission (for first-time open-source Whisper model download) exists
  if (!manifest.includes('android.permission.INTERNET')) {
    manifest = manifest.replace(
      '</manifest>',
      '    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>'
    );
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Patched AndroidManifest.xml with largeHeap=true & hardwareAccelerated=true.');
}

// 3. Patch styles.xml so initial Android window background matches ScriptCut AI dark theme (#0B0C0E)
const colorsPath = path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'colors.xml');
if (fs.existsSync(colorsPath)) {
  let colors = fs.readFileSync(colorsPath, 'utf8');
  if (!colors.includes('scriptcut_bg')) {
    colors = colors.replace(
      '</resources>',
      '    <color name="scriptcut_bg">#0B0C0E</color>\n</resources>'
    );
    fs.writeFileSync(colorsPath, colors, 'utf8');
  }
}

// 4. Sync built web assets + Capacitor plugins into the Android project
run('npx cap sync android');

console.log('\nAndroid project is ready in ./android');
