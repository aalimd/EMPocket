'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { safeAsset } = require('../scripts/package-workers.cjs');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.wrangler/em-pocket-workers');
const top = ['index.html', 'sw.js', 'manifest.json', 'robots.txt', '404.html', '_headers'];

function walk(dir, prefix = '') {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const rel = prefix + entry.name;
        assert.ok(!entry.isSymbolicLink(), rel);
        return entry.isDirectory() ? walk(path.join(dir, entry.name), rel + '/') : [rel];
    });
}

test('Worker configuration uses the isolated EMPocket runtime output, never the repo root', () => {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8'));
    assert.equal(config.name, 'empocket');
    assert.equal(config.assets.directory, './.wrangler/em-pocket-workers');
    assert.equal(config.assets.not_found_handling, '404-page');
    assert.equal(config.build.command, 'node scripts/package-workers.cjs');
    assert.deepEqual(config.previews, {}, 'Previews have no production bindings or routes');
    for (const key of ['main', 'routes', 'route', 'account_id', 'vars', 'env', 'kv_namespaces', 'd1_databases', 'r2_buckets']) assert.ok(!(key in config), key);
});

test('runtime asset path policy rejects unrelated files and unsafe paths', () => {
    for (const name of ['assets/app.js', 'assets/css/base.css', 'assets/fonts/PlusJakartaSans-Variable.ttf', 'assets/ptb-xl-LICENSE.txt']) assert.ok(safeAsset(name), name);
    for (const name of ['README.md', 'assets/notes.md', 'assets/.env.js', 'assets/credentials.json', 'assets/secret.pem', 'assets/../index.html', 'assets/.private/test.js', 'dev/mock.js', 'tests/a.js']) assert.ok(!safeAsset(name), name);
});

test('release package contains exactly the tracked runtime files with identical contents', () => {
    execFileSync(process.execPath, ['scripts/package-workers.cjs'], { cwd: root, stdio: 'pipe' });
    const assets = execFileSync('git', ['ls-files', '-z', '--', 'assets/'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
    const expected = [...top, ...assets].sort();
    assert.deepEqual(walk(output).sort(), [...expected, 'release.json'].sort());
    for (const file of expected) assert.deepEqual(fs.readFileSync(path.join(output, file)), fs.readFileSync(path.join(root, file)), file);
    const release = JSON.parse(fs.readFileSync(path.join(output, 'release.json'), 'utf8'));
    assert.equal(release.project, 'aalimd/EMPocket');
    assert.equal(release.commit, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim());
    assert.deepEqual(Object.keys(release.files).sort(), expected);
    for (const file of expected) assert.equal(release.files[file], createHash('sha256').update(fs.readFileSync(path.join(output, file))).digest('hex'));
    for (const file of ['.git', '.github', '.htaccess', '.project-identity', 'AGENTS.md', 'README.md', 'dev', 'tests', 'docs', 'scripts', 'wrangler.jsonc']) assert.ok(!fs.existsSync(path.join(output, file)), file);
});
