'use strict';

// Build only the independent free app. Never use the repository root as assets.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const outputRoot = path.join(root, '.wrangler');
const output = path.join(outputRoot, 'em-pocket-workers');
const topFiles = ['index.html', 'sw.js', 'manifest.json', 'robots.txt', '404.html', '_headers'];
const textAssets = new Set(['assets/ecg/README.txt', 'assets/ptb-xl-LICENSE.txt', 'assets/material-symbols-LICENSE.txt']);

function fail(message) { throw new Error(`EMPocket release: ${message}`); }
function safeAsset(file) {
    return /^assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:js|css|png|svg|webp|jpg|jpeg|gif|ico|ttf|woff2?)$/.test(file) || textAssets.has(file);
}
function regularFile(file) {
    const parts = file.split('/');
    let target = root;
    for (let i = 0; i < parts.length; i++) {
        target = path.join(target, parts[i]);
        const stat = fs.lstatSync(target);
        if (stat.isSymbolicLink() || !(i === parts.length - 1 ? stat.isFile() : stat.isDirectory())) {
            fail(`not a regular runtime file: ${file}`);
        }
    }
    return target;
}

function packageRelease() {
    execFileSync('sh', ['scripts/verify-project.sh', '--content'], { cwd: root, stdio: 'inherit' });
    const tracked = execFileSync('git', ['ls-files', '-z', '--', ...topFiles, 'assets/'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
    const files = new Set(tracked);
    for (const file of topFiles) if (!files.has(file)) fail(`untracked required runtime file: ${file}`);
    for (const file of files) {
        if (!topFiles.includes(file) && !safeAsset(file)) fail(`unexpected tracked runtime path: ${file}`);
        regularFile(file);
    }
    // Every shell/worker/manifest reference must be present in the tracked payload,
    // including in clean GitHub and Cloudflare builds.
    const read = file => fs.readFileSync(path.join(root, file), 'utf8');
    const manifest = JSON.parse(read('manifest.json'));
    const references = [
        ...[...read('index.html').matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]),
        ...[...read('sw.js').matchAll(/'\.\/([^']*)'/g)].map(m => './' + m[1]),
        ...manifest.icons.map(i => i.src),
        ...manifest.shortcuts.flatMap(s => s.icons.map(i => i.src))
    ];
    const base = new URL('https://empocket.invalid/');
    for (const ref of references) {
        if (ref.startsWith('#') || ref.startsWith('mailto:')) continue;
        const url = new URL(ref, base);
        if (url.origin !== base.origin || ref.startsWith('/')) fail(`non-relative runtime reference: ${ref}`);
        const file = decodeURIComponent(url.pathname.slice(1)) || 'index.html';
        if (!files.has(file)) fail(`runtime reference is missing from Git payload: ${file}`);
    }

    if (!fs.existsSync(outputRoot)) fs.mkdirSync(outputRoot);
    if (!fs.lstatSync(outputRoot).isDirectory() || fs.lstatSync(outputRoot).isSymbolicLink()) fail('invalid build directory');
    if (fs.existsSync(output) && (!fs.lstatSync(output).isDirectory() || fs.lstatSync(output).isSymbolicLink())) fail('invalid release output directory');
    const stage = fs.mkdtempSync(path.join(outputRoot, 'em-pocket-workers-stage-'));
    const previous = path.join(stage, 'previous');
    const site = path.join(stage, 'site');
    let moved = false;
    try {
        fs.mkdirSync(site);
        for (const file of files) {
            const dest = path.join(site, file);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(regularFile(file), dest, fs.constants.COPYFILE_EXCL);
        }
        // Public build fingerprint, generated only in the isolated release output.
        const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
        const dirty = Boolean(execFileSync('git', ['status', '--porcelain', '--untracked-files=no', '--', ...topFiles, 'assets/'], { cwd: root, encoding: 'utf8' }).trim());
        if (dirty && process.env.CI) fail('CI runtime payload differs from the checked-out commit');
        const hashes = Object.fromEntries([...files].sort().map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(site, file))).digest('hex')]));
        fs.writeFileSync(path.join(site, 'release.json'), JSON.stringify({ project: 'aalimd/EMPocket', commit: dirty ? null : sha, files: hashes }) + '\n', { flag: 'wx' });
        if (fs.existsSync(output)) { fs.renameSync(output, previous); moved = true; }
        try { fs.renameSync(site, output); }
        catch (error) {
            if (moved) { fs.renameSync(previous, output); moved = false; }
            throw error;
        }
        console.log(`EMPocket release: ${files.size} runtime files → .wrangler/em-pocket-workers`);
    } finally {
        // Only the uniquely created staging directory (and its old generated payload).
        // If restoration itself failed, preserve the backup for manual recovery.
        if (!moved || fs.existsSync(output)) fs.rmSync(stage, { recursive: true, force: true });
    }
}

if (require.main === module) packageRelease();
module.exports = { safeAsset };
