import * as fs from 'fs';
import * as path from 'path';

const files = [
  path.resolve(__dirname, '../../storage/captive-portals/RTR-230a61aeaabe413b/v5-CPB-a1fc939c13144dc8/login.html'),
  path.resolve(__dirname, '../../storage/captive-portals/RTR-230a61aeaabe413b/draft/login.html'),
];

for (const file of files) {
  if (fs.existsSync(file)) {
    console.log('\n--- Checking:', path.basename(path.dirname(file)), '---');
    const content = fs.readFileSync(file, 'utf-8');
    const regex = /href=["']([^"']*)["']/g;
    let m;
    while ((m = regex.exec(content)) !== null) {
      if (m[1].includes('buy') || m[1].includes('points') || m[1].includes('http') || m[1].includes('thola')) {
        console.log('Found link in HTML:', m[1]);
      }
    }
  }
}

