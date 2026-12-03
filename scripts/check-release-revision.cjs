'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const base = process.argv[2];
if (!base || !/^[a-f0-9]{40}$/.test(base)) throw new Error('Expected exact base commit SHA');
const files = git('diff', '--name-only', '-z', base, 'HEAD', '--', 'index.html', 'sw.js', 'manifest.json', 'assets/').split('\0').filter(Boolean);
if (files.length) {
    const previous = git('show', `${base}:sw.js`);
    const current = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    const revision = s => Number(s.match(/const CACHE_VERSION = 'v(\d+)'/)?.[1]);
    const token = s => s.match(/assets\/app.js\?v=([a-zA-Z0-9-]+)/)?.[1];
    if (!Number.isSafeInteger(revision(current)) || !(revision(current) > revision(previous)) || !token(current) || token(current) === token(previous)) {
        throw new Error('Runtime changed: increase CACHE_VERSION and update the shared asset release token together.');
    }
}
console.log('EMPocket release revision: PASS');
