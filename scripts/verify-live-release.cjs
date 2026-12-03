'use strict';
// Read-only production verification. Never deploys, rolls back, or writes data.
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const domains = ['em.zahrani.net', 'em.aamd.sa', 'empocket.aamd.sa'];
const checks = {
    'sw.js': /javascript/,
    'assets/app.js': /javascript/,
    'assets/app.css': /text\/css/,
    'manifest.json': /application\/(manifest\+json|json)/
};
async function request(domain, file) {
    return fetch(`https://${domain}/${file}`, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000), headers: { 'Cache-Control': 'no-cache' } });
}
async function verify(domain, expected, get = request) {
    if (expected.project !== 'aalimd/EMPocket' || !/^[a-f0-9]{40}$/.test(expected.commit || '')) throw new Error('Invalid expected release fingerprint');
    const metadata = await get(domain, 'release.json');
    if (!metadata.ok) throw new Error(`${domain}: release metadata HTTP ${metadata.status}`);
    const actual = await metadata.json();
    if (actual.project !== expected.project || actual.commit !== expected.commit) throw new Error(`${domain}: waiting for commit ${expected.commit}`);
    for (const [file, hash] of Object.entries(expected.files)) if (actual.files?.[file] !== hash) throw new Error(`${domain}: mismatched release manifest for ${file}`);
    const shell = await get(domain, '');
    if (!shell.ok || !/text\/html/.test(shell.headers.get('content-type') || '') || !(await shell.text()).includes('<title>The EM Pocket')) throw new Error(`${domain}: wrong app shell`);
    for (const [file, mime] of Object.entries(checks)) {
        const response = await get(domain, file);
        if (!response.ok || !mime.test(response.headers.get('content-type') || '')) throw new Error(`${domain}: invalid response for ${file}`);
        if (file === 'sw.js' && !/no-store/i.test(response.headers.get('cache-control') || '')) throw new Error(`${domain}: service worker cache policy mismatch`);
        const hash = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
        if (hash !== expected.files[file]) throw new Error(`${domain}: asset bytes differ for ${file}`);
    }
    for (const file of ['README.md', 'tests/style-audit.test.js', 'dev/audit.html']) {
        const response = await get(domain, file);
        if (response.status !== 404) throw new Error(`${domain}: unexpected HTTP ${response.status} for ${file}`);
    }
    console.log(`${domain}: release ${expected.commit} PASS`);
}
async function main() {
    const expected = JSON.parse(readFileSync('.wrangler/em-pocket-workers/release.json', 'utf8'));
    const deadline = Date.now() + 12 * 60 * 1000;
    do {
        const results = await Promise.allSettled(domains.map(domain => verify(domain, expected)));
        const failures = results.filter(result => result.status === 'rejected');
        if (!failures.length) return;
        for (const failure of failures) console.warn(failure.reason.message);
        if (Date.now() >= deadline) break;
        await delay(20000);
    } while (Date.now() < deadline);
    throw new Error('EMPocket production verification failed; inspect Cloudflare Builds and the deployed release before proceeding.');
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { verify };
