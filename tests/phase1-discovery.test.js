'use strict';
/* Phase 1: honest offline download, start/continue discovery, ECG teaching
   order, search examples + unified review names, early local-progress notice. */
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const read = f => fs.readFileSync(f, 'utf8');

test('1.1 offline extras are an explicit download with per-section state, progress, cancel and retry', () => {
    const app = read('assets/app.js'), design = read('assets/design.js'), sw = read('sw.js');
    // Every LAZY_ASSETS file is covered by exactly one download section.
    const lazy = [...sw.matchAll(/const LAZY_ASSETS = \[([\s\S]*?)\];/g)][0][1];
    const lazyAssets = [...lazy.matchAll(/'(\.\/assets\/[^']+)'/g)].map(m => m[1]);
    const sections = app.slice(app.indexOf('const OFFLINE_SECTIONS'), app.indexOf('const OFFLINE_CACHE_VERSION'));
    const sectionAssets = [...sections.matchAll(/'(\.\/assets\/[^']+)'/g)].map(m => m[1]);
    assert.deepEqual(sectionAssets.slice().sort(), lazyAssets.slice().sort());
    for (const label of ['Recorded ECGs', 'Cardiac 3D atlas', 'Cardiac Vector & POCUS Lab']) assert.match(sections, new RegExp(label.replace(/[&]/g, '&')));
    // Cache name mirror cannot drift from the worker version.
    const cacheVersion = sw.match(/const CACHE_VERSION = '([^']+)'/)[1];
    assert.match(app, new RegExp("OFFLINE_CACHE_VERSION = '" + cacheVersion + "'"));
    // Panel in Library and Settings, honest states and controls.
    assert.match(app, /data-offline-panel/);
    assert.match(design, /data-offline-panel/);
    for (const text of ['Download all for offline', 'Retry download', 'Cancel download', 'Ready offline', 'Not downloaded',
        'Core ready offline', 'Ready for offline use — including recordings, atlas and lab',
        'partial download keeps what finished', 'Download cancelled', 'Download incomplete']) {
        assert.ok(app.includes(text), text);
    }
    assert.match(app, /offline-progress/);
    assert.match(app, /AbortController/);
    // Not-downloaded sections explain the next step instead of breaking.
    assert.match(read('assets/em-learning.js'), /Download all for offline in Settings, then reload/);
    assert.match(read('assets/ecg-culprit.js'), /3D Cardiac Anatomy could not load[\s\S]*Download all for offline in Settings/);
    assert.match(app, /the studio may not be downloaded yet\. Reconnect, use Download all for offline in Settings/);
    // Docs match reality.
    assert.match(read('README.md'), /not precached/);
    assert.match(read('docs/PERF.md'), /lazy asset, not part of the service-worker/);
    assert.doesNotMatch(read('README.md') + read('docs/PERF.md'), /staying in the worker precache|stays in the service-worker precache/);
});

function loadStudent(extra = {}) {
    const saved = {};
    const context = { window: { ...extra }, document: { readyState: 'loading', addEventListener() {} },
        localStorage: { getItem: k => saved[k] || null, setItem: (k, v) => { saved[k] = v; } } };
    vm.createContext(context);
    vm.runInContext(read('assets/student-learning.js'), context);
    return context.window.STUDENT_LEARNING;
}

test('1.2 Library start card serves new users and shrinks to continue after a real completion', () => {
    const fresh = loadStudent({ CP_DATA: [{ id: 'shock', name: 'Shock' }] });
    const start = fresh.starterHtml();
    assert.match(start, /START HERE/);
    for (const href of ['#ecg', '#study~case-chest-pain', '#shock', '#shift']) assert.ok(start.includes('href="' + href + '"'), href);
    assert.match(start, /ECG from scratch/);
    assert.match(start, /5-minute case/);
    assert.match(start, /high-risk topic/);
    assert.match(start, /Quick tour/);

    const returning = loadStudent({
        CP_DATA: [{ id: 'chest-pain', name: 'Chest Pain' }],
        EM_POCKET_UI: { dueIds: () => ['a', 'b', 'c'], reviewedIds: () => [], savedIds: () => ['chest-pain'] }
    });
    returning.remember('chest-pain');
    returning.rate('topic:chest-pain', 'again');
    const cont = returning.starterHtml();
    assert.match(cont, /is-compact/);
    assert.match(cont, /Continue: Chest Pain/);
    assert.match(cont, /Due today · 3/);
    assert.match(cont, /Weak spots: Chest Pain/);
    assert.doesNotMatch(cont, /START HERE/);
});

test('1.3 ECG hub and local nav reflect the 4 unified Studio pillars without passcode copy', () => {
    const design = read('assets/design.js');
    const ecg = design.slice(design.indexOf('function ecg()'), design.indexOf('function search(query)'));
    const order = ['Live 3D & Echo Studio', 'Cases & Real Recordings', '7-Step ECG Guide', 'Practice & OSCE Drills']
        .map(title => ecg.indexOf(title));
    assert.ok(order.every((pos, i) => pos >= 0 && (i === 0 || pos > order[i - 1])), 'unified ECG hub order ' + order);
    const nav = design.slice(design.indexOf('ecg-local-nav'));
    const navOrder = ["'Live Studio'", "'Cases & Recordings'", "'7-Step Guide'", "'Practice'"].map(x => nav.indexOf(x));
    assert.ok(navOrder.every((pos, i) => pos >= 0 && (i === 0 || pos > navOrder[i - 1])));
    assert.doesNotMatch(read('assets/app.js') + design, /needs a session access code|Session access code required|1252/);
});

test('1.4 empty search offers examples and review names are unified', () => {
    const app = read('assets/app.js'), design = read('assets/design.js'), em = read('assets/em-learning.js');
    for (const example of ['blue lips', 'Wellens', 'adrenaline dose', '12 kg', 'cannot breathe', 'HEART']) {
        assert.ok(app.includes("'" + example + "'"), example);
    }
    assert.match(app, /data-search-example/);
    assert.match(app, /if \(!value\) \{ runSearch\(''\); return; \}/);
    const ui = app + design + em;
    for (const term of ['Due today', 'Saved', 'Weak spots', 'Progress']) assert.ok(ui.includes(term), term);
    for (const stale of ['Review queue', 'Saved topics', 'Progress & backup', 'Progress &amp; backup', 'Review your decisions', 'Scheduled topic reviews', 'PERSONAL STUDY SPACE']) {
        assert.ok(!ui.includes(stale), 'stale label remains: ' + stale);
    }
});

test('1.5 first save or completion warns progress is local, with export route and dismissible periodic reminder', () => {
    const app = read('assets/app.js');
    assert.match(app, /Your progress is on this device only/);
    assert.match(app, /href="#learn~progress">Export a backup</);
    assert.match(app, /data-backup-dismiss/);
    assert.match(app, /count < state\.lastShownAt \+ 10/);
    assert.match(app, /em-cps-backup-reminder-v1/);
    assert.doesNotMatch(app, /em-p-/);
    // Wired into save, review, note, self-rating and evolving-case completion.
    assert.ok((app.match(/maybeShowBackupReminder\(\)/g) || []).length >= 4);
    assert.match(read('assets/student-learning.js'), /maybeShowBackupReminder/);
    assert.match(read('assets/em-learning.js'), /maybeShowBackupReminder/);
    // Reminder state is not exported in the backup key list.
    assert.doesNotMatch(read('assets/em-learning.js'), /backupKeys = \[[^\]]*backup-reminder/);
});
