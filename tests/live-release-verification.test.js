'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { verify, domains } = require('../scripts/verify-live-release.cjs');
const hash = text => createHash('sha256').update(text).digest('hex');
const assets = { 'sw.js': 'sw', 'assets/app.js': 'app', 'assets/app.css': 'css', 'manifest.json': '{}' };
const expected = { project: 'aalimd/EMPocket', commit: 'a'.repeat(40), files: Object.fromEntries(Object.entries(assets).map(([file, body]) => [file, hash(body)])) };
function mock(overrides = {}) {
    return async (_domain, file) => {
        if (file in overrides) return overrides[file];
        if (file === 'release.json') return Response.json(expected);
        if (file === '') return new Response('<title>The EM Pocket</title>', { headers: { 'content-type': 'text/html' } });
        if (file in assets) return new Response(assets[file], { headers: { 'content-type': file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'application/manifest+json', 'cache-control': 'no-store' } });
        return new Response('Not found', { status: 404 });
    };
}
test('production verification uses only the owner-approved domain', () => {
    assert.deepEqual(domains, ['pocket.theem.org']);
    assert.ok(Object.isFrozen(domains));
});
test('live release verification accepts exact commit and asset bytes', async () => {
    await verify('example.test', expected, mock());
});
test('live release verification rejects stale releases, wrong bytes and unexpected development content', async () => {
    await assert.rejects(verify('example.test', expected, mock({ 'release.json': Response.json({ ...expected, commit: 'b'.repeat(40) }) })), /waiting for commit/);
    await assert.rejects(verify('example.test', expected, mock({ 'assets/app.js': new Response('stale', { headers: { 'content-type': 'text/javascript' } }) })), /asset bytes differ/);
    await assert.rejects(verify('example.test', expected, mock({ 'README.md': new Response('unexpected') })), /unexpected HTTP/);
    await assert.rejects(verify('example.test', expected, mock({ 'sw.js': new Response('sw', { headers: { 'content-type': 'text/javascript' } }) })), /cache policy mismatch/);
    await assert.rejects(verify('example.test', { ...expected, commit: null }, mock()), /Invalid expected release fingerprint/);
});
