'use strict';
// Node marks skipped tests as successful. A production gate must not do so.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const tests = fs.readdirSync(path.join(root, 'tests')).filter(name => name.endsWith('.test.js')).sort();
const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...tests.map(name => `tests/${name}`)], {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit']
});
process.stdout.write(result.stdout || '');
if (result.error) throw result.error;
const summary = result.stdout || '';
if (result.status !== 0 || !/^# tests [1-9]\d*$/m.test(summary) || !/^# skipped 0$/m.test(summary) || !/^# cancelled 0$/m.test(summary) || !/^# todo 0$/m.test(summary)) {
    console.error('EMPocket release validation failed: tests must complete with zero skips, cancellations, or TODOs.');
    process.exitCode = 1;
}
