import fs from 'node:fs';
const cli = new URL('../dist/cli.js', import.meta.url);
fs.chmodSync(cli, 0o755);
