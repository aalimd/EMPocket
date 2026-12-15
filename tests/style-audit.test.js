'use strict';
/* Computed-style audit. Everything else in this suite asserts on source text,
   which cannot see what the cascade actually resolves to. These tests render the
   real page in a phone viewport and read getComputedStyle, so a rule that is
   overridden, shadowed or unprintable fails here instead of on a device.

   Dependency-free by design: this project has no package.json, no build step and
   no node_modules, so the browser is driven over Chrome's --remote-debugging-pipe
   (file descriptors 3/4) rather than through a WebSocket library. If no Chrome
   build is available every test here skips, so the suite still passes elsewhere. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');

const CHROME_CANDIDATES = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const chromePath = CHROME_CANDIDATES.find(p => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch (e) { return false; } });
const VIEWPORT = { width: 393, height: 852 };

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ttf': 'font/ttf',
    '.txt': 'text/plain; charset=utf-8'
};

const wait = ms => new Promise(r => setTimeout(r, ms));
let server = null;
let chrome = null;
let cdp = null;
let baseUrl = null;
let startup = null;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-style-audit-'));

function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
        promise.finally(() => clearTimeout(timer)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + ' timed out after ' + ms + 'ms')), ms); })
    ]);
}

function startServer() {
    return new Promise((resolve, reject) => {
        server = http.createServer((req, res) => {
            const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
            const file = path.join(root, rel);
            if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
            fs.readFile(file, (err, buf) => {
                if (err) { res.writeHead(404).end('not found'); return; }
                /* A style audit must never read a cached stylesheet: a stale
                   asset silently invalidates every measurement below. */
                res.writeHead(200, {
                    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
                    'Cache-Control': 'no-store, no-cache, must-revalidate'
                });
                res.end(buf);
            });
        });
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
}

/* Chrome over the debugging pipe: no WebSocket library needed. CDP attaches to
   the browser endpoint, so page domains require a flattened target session. */
function openPipe() {
    return new Promise((resolve, reject) => {
        const proc = spawn(chromePath, [
            '--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
            '--disable-background-networking', '--disable-sync', '--disable-extensions',
            '--user-data-dir=' + userDataDir, 'about:blank'
        ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
        const toBrowser = proc.stdio[3];
        const fromBrowser = proc.stdio[4];
        let buf = Buffer.alloc(0);
        const pend = new Map();
        let seq = 0;
        let sessionId = null;
        const rejectAll = err => { pend.forEach(p => p({ error: { message: err } })); pend.clear(); };

        fromBrowser.on('data', chunk => {
            buf = Buffer.concat([buf, chunk]);
            for (;;) {
                const end = buf.indexOf(0);
                if (end === -1) break;
                const line = buf.slice(0, end).toString();
                buf = buf.slice(end + 1);
                try {
                    const msg = JSON.parse(line);
                    if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg); pend.delete(msg.id); }
                } catch (e) { /* not a CDP frame */ }
            }
        });
        proc.on('error', err => rejectAll(err.message));
        proc.on('exit', code => rejectAll('Chrome exited with code ' + code));
        chrome = proc;

        const send = (method, params = {}, useSession) => new Promise((res, rej) => {
            const id = ++seq;
            const timer = setTimeout(() => { pend.delete(id); rej(new Error(method + ' timed out')); }, 20000);
            pend.set(id, msg => { clearTimeout(timer); res(msg); });
            const frame = { id, method, params };
            if (useSession && sessionId) frame.sessionId = sessionId;
            try { toBrowser.write(JSON.stringify(frame) + '\0'); } catch (e) { clearTimeout(timer); rej(e); }
        });
        send.setSession = value => { sessionId = value; };
        resolve(send);
    });
}

async function ensureBrowser() {
    if (startup) return startup;
    startup = (async () => {
        if (!chromePath) return { skip: 'no Chrome build found on this machine' };
        const port = await startServer();
        baseUrl = 'http://127.0.0.1:' + port + '/index.html';
        cdp = await openPipe();
        const targets = await cdp('Target.getTargets');
        const page = targets.result.targetInfos.find(t => t.type === 'page');
        const attached = await cdp('Target.attachToTarget', { targetId: page.targetId, flatten: true });
        const session = attached.result.sessionId;
        /* Page domains only exist on the attached target, so route every later
           call through the flattened session. */
        cdp.setSession(session);
        const pipe = cdp;
        cdp = (method, params = {}) => pipe(method, params, true);
        await cdp('Page.enable');
        await cdp('Runtime.enable');
        await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
        await cdp('Network.setCacheDisabled', { cacheDisabled: true });
        /* The app precaches its own shell, so without this the worker keeps
           serving a previous release and every measurement below is fiction. */
        await cdp('Network.setBypassServiceWorker', { bypass: true });
        await cdp('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: 2, mobile: true });
        return { skip: null };
    })();
    return startup;
}

async function evaluate(expression) {
    const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    /* Surface the real exception instead of returning a {__error} object that
       callers then dereference, which turns any in-page throw into a confusing
       "Cannot read properties of undefined" one frame later. */
    if (r.error) throw new Error('Runtime.evaluate failed: ' + r.error.message + '\n' + expression.slice(0, 200));
    if (r.result && r.result.exceptionDetails) {
        const d = r.result.exceptionDetails;
        const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'exception';
        throw new Error('in-page exception: ' + String(text) + '\n' + expression.slice(0, 200));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
}

// Wait for the actual reader boot, not only an elapsed navigation delay.
async function appReady() {
    const deadline=Date.now()+5000;
    while(!await evaluate(`document.readyState==='complete' && !!window.EM_POCKET_UI && !!window.POCKET_DESIGN && !!document.querySelector('#stage h1')`)) {
        assert.ok(Date.now()<deadline,'app did not finish booting');
        await wait(25);
    }
}
/* Forces a real document replacement and waits for the app to boot in it.
   CDP Page.reload does not create a new document in this pipe harness — an
   in-page performance.timeOrigin marker survives it — so a distinct URL is
   used instead. Tests that verify persistence across a reload depend on this;
   without it they silently read the same live document and prove nothing. */
async function reloadPage(hash) {
    await cdp('Page.navigate', { url: baseUrl + '?reload=' + Date.now() + (hash || '') });
    const deadline=Date.now()+5000;
    while(!await evaluate(`document.readyState==='complete' && !!window.EM_POCKET_UI && !!window.POCKET_DESIGN && !!document.querySelector('#stage h1')`)) {
        assert.ok(Date.now()<deadline,'app did not reboot after reload');
        await wait(25);
    }
    return acceptTestNotice();
}
async function acceptTestNotice() {
    await appReady();
    return evaluate(`(function () {
        const d=document.getElementById('disclaimerOverlay');
        if(d && !d.hidden) {
            const check=document.getElementById('disclaimerCheck');
            check.checked=true;check.dispatchEvent(new Event('change',{bubbles:true}));
            document.getElementById('disclaimerAcceptBtn').click();
        }
        return d ? (d.hidden ? 'accepted' : 'open') : 'absent';
    })()`);
}

/* Loads the app with a clean storage state: a worker left over from a previous
   release would serve stale assets and invalidate every measurement. */
async function load(hash, settle = 450) {
    await cdp('Page.navigate', { url: baseUrl + (hash || '') });
    await wait(settle);
    await appReady();
    await evaluate(`(function () {
        if (!navigator.serviceWorker) return 'no sw';
        return Promise.all([
            navigator.serviceWorker.getRegistrations().then(function (rs) {
                return Promise.all(rs.map(function (r) { return r.unregister(); }));
            }),
            window.caches ? caches.keys().then(function (ks) {
                return Promise.all(ks.map(function (k) { return caches.delete(k); }));
            }) : Promise.resolve()
        ]).then(function () { return 'cleared'; });
    })()`);
    await evaluate(`localStorage.clear(); sessionStorage.clear();`);
    await cdp('Page.navigate', { url: baseUrl + (hash || '') });
    await wait(settle);
    return acceptTestNotice();
}

function alphaOf(rgb) {
    const m = String(rgb).match(/rgba?\([^)]*?,\s*([\d.]+)\s*\)/);
    return m ? Number(m[1]) : 1;
}
function asNumber(v, what) {
    assert.equal(typeof v, 'number', what + ' should be a number, got ' + JSON.stringify(v));
    return v;
}

/* Every test shares one browser; each opts in via this so a missing Chrome
   skips instead of failing or hanging. */
async function ready(t) {
    const state = await withTimeout(ensureBrowser(), 40000, 'browser setup');
    if (state.skip) { t.skip(state.skip); return false; }
    return true;
}

test.afterEach(async()=>{
    if(!cdp)return;
    await evaluate(`(()=>{window.restoreNoteStorage?.();if(window.POCKET_DESIGN?.dirty())window.EM_POCKET_UI?.saveCurrentNote();})()`);
});

test.after(() => {
    try { if (chrome) chrome.kill(); } catch (e) { /* already gone */ }
    try { if (server) server.close(); } catch (e) { /* already closed */ }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) { /* best effort */ }
});


test('the heading outline descends without skipping a level', async t => {
    if (!await ready(t)) return;
    /* A presentation used to run h1 -> h4: section titles were spans inside the
       accordion button, so a screen reader saw the topic and then a level four.
       The heading now wraps the button and section items are h3. */
    await load('#chest-pain');
    const res = await evaluate(`(function () {
        var hs = [].slice.call(document.querySelectorAll('h1,h2,h3,h4,h5,h6'));
        var jumps = [];
        for (var i = 1; i < hs.length; i++) {
            var a = +hs[i - 1].tagName[1], b = +hs[i].tagName[1];
            if (b - a > 1) jumps.push(hs[i - 1].tagName + ' -> ' + hs[i].tagName);
        }
        return {
            jumps: jumps,
            first: hs.length ? hs[0].tagName : null,
            hasSectionHeading: !!document.querySelector('.section-card > h2.sec-heading > .sec-head'),
            headingInsideButton: !!document.querySelector('.sec-head h2, .sec-head h3')
        };
    })()`);
    assert.deepEqual(res.jumps, [], 'heading levels skip a level: ' + res.jumps.join(', '));
    assert.equal(res.first, 'H1', 'a topic view should start at h1');
    assert.ok(res.hasSectionHeading,
        'each section should expose a level-2 heading wrapping the accordion button');
    assert.ok(!res.headingInsideButton,
        'a heading inside the button is invalid ARIA and is not reliably exposed');
});

test('practice case stems are never truncated', async t => {
    if (!await ready(t)) return;
    /* These were clamped to two lines, which cut all six stems mid-sentence and
       hid the decisive part: "BP is 84/48 and pulse is 124/min". */
    await load('#learn~practice');
    const res = await evaluate(`(function () {
        var stems = [].slice.call(document.querySelectorAll('.practice-stem'));
        var cut = stems.filter(function (s) { return s.scrollHeight > s.getBoundingClientRect().height + 1; });
        return {
            total: stems.length,
            cut: cut.length,
            clamp: stems.length ? getComputedStyle(stems[0]).webkitLineClamp : null,
            first: stems.length ? stems[0].textContent.trim() : null
        };
    })()`);
    assert.ok(res.total >= 5, 'expected the practice board to render its cases, saw ' + res.total);
    assert.equal(res.cut, 0, res.cut + ' of ' + res.total + ' case stems are clipped mid-sentence');
    assert.notEqual(res.clamp, '2', 'the stem must not be line-clamped');
});

test('practice filters show how many cases each one yields', async t => {
    if (!await ready(t)) return;
    await load('#learn~practice');
    const res = await evaluate(`(function () {
        var chips = [].slice.call(document.querySelectorAll('[data-case-filter]'));
        var row = document.querySelector('.practice-filter-chips');
        return {
            chips: chips.length,
            withCount: chips.filter(function (c) { return c.querySelector('.chip-count'); }).length,
            counts: chips.map(function (c) { return (c.querySelector('.chip-count') || {}).textContent; }),
            rowFits: row ? row.scrollWidth <= row.clientWidth + 1 : null,
            activeBg: (function () {
                var a = document.querySelector('.practice-chip.active');
                return a ? getComputedStyle(a).backgroundColor : null;
            })(),
            announced: chips.every(function (c) { return /cases?$/.test(c.textContent.trim()); })
        };
    })()`);
    assert.ok(res.chips >= 4, 'expected four filters, saw ' + res.chips);
    assert.equal(res.withCount, res.chips, 'every filter chip must carry a count');
    assert.ok(res.rowFits, 'the filter row must fit without horizontal scrolling');
    assert.notEqual(res.activeBg, 'rgb(12, 31, 25)',
        'the active filter must use the accent, not the near-black it had before');
    assert.ok(res.announced, 'each chip must expose its count to a screen reader');
});

test('an empty filter explains itself and offers a way out', async t => {
    if (!await ready(t)) return;
    await load('#learn~practice');
    const res = await evaluate(`(function () {
        var chip = document.querySelector('[data-case-filter="review"]');
        if (!chip) return { missing: true };
        chip.click();
        return new Promise(function (r) {
            setTimeout(function () {
                var box = document.querySelector('.practice-empty');
                r({
                    empty: !!box,
                    hasHeading: box ? !!box.querySelector('strong') : false,
                    hasReason: box ? !!box.querySelector('p') : false,
                    hasReset: box ? !!box.querySelector('[data-case-filter-reset]') : false
                });
            }, 700);
        });
    })()`);
    if (res.missing) { t.skip('no review filter on this build'); return; }
    assert.ok(res.empty, 'the review filter is empty for a new learner, so an empty state is expected');
    assert.ok(res.hasHeading && res.hasReason, 'the empty state must say what is empty and why');
    assert.ok(res.hasReset, 'the empty state must offer a way back to all cases');
    const after = await evaluate(`(function () {
        var b = document.querySelector('[data-case-filter-reset]');
        if (b) b.click();
        return new Promise(function (r) {
            setTimeout(function () {
                r({ cards: document.querySelectorAll('.practice-case-card').length });
            }, 700);
        });
    })()`);
    assert.ok(after.cards > 0, 'the reset button must return the learner to the full board');
});

test('the practice case badge meets contrast for small text', async t => {
    if (!await ready(t)) return;
    await load('#learn~practice');
    const res = await evaluate(`(function () {
        function lum(rgb) {
            var m = String(rgb).match(/[\\d.]+/g).map(Number).slice(0, 3);
            return m.map(function (c) { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); })
                .reduce(function (a, c, i) { return a + c * [0.2126, 0.7152, 0.0722][i]; }, 0);
        }
        function alpha(rgb) { var m = String(rgb).match(/[\\d.]+/g); return m && m.length > 3 ? Number(m[3]) : 1; }
        function over(fg, bg) { // composite fg (with alpha) onto an opaque bg
            var f = String(fg).match(/[\\d.]+/g).map(Number), b = String(bg).match(/[\\d.]+/g).map(Number);
            var a = f.length > 3 ? f[3] : 1;
            return [0, 1, 2].map(function (i) { return f[i] * a + b[i] * (1 - a); });
        }
        var badge = document.querySelector('.case-badge');
        if (!badge) return { missing: true };
        var card = badge.closest('.practice-case-card');
        var page = getComputedStyle(card).backgroundColor;
        var eff = over(getComputedStyle(badge).color, page);
        var l1 = lum('rgb(' + eff.map(Math.round).join(',') + ')'), l2 = lum(page);
        return {
            ratio: +(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2)),
            fontSize: getComputedStyle(badge).fontSize
        };
    })()`);
    if (res.missing) { t.skip('no case badge rendered'); return; }
    assert.ok(res.ratio >= 4.5,
        'the case badge measures ' + res.ratio + ':1 at ' + res.fontSize + ', under the 4.5:1 that small text needs');
});

test('practice cards keep category labels readable and use vector affordances', async t => {
    if (!await ready(t)) return;
    /* The domain label was one raw Apple system hue printed straight onto the
       card: Trauma measured 2.06:1, Toxicology 2.02:1, Pediatric 2.57:1,
       Resuscitation 3.41:1 and Obstetric 3.52:1 against an 11.8px label — colour
       was carrying both the category and the text and could do neither legibly.
       Hue is now a token mixed against the theme ink, and the card affordance is
       the shared chevron rather than a typed arrow glyph. */
    await load('#learn~practice', 3000);
    /* color-mix resolves to color(srgb r g b) with 0-1 components while plain
       colours come back as rgb(); treating the first as 0-255 reads every value
       as near-black, so the format has to pick the scale. */
    const script = `(function () {
        function parse(v) {
            var str = String(v).trim();
            var nums = str.match(/-?[0-9.]+/g) || [];
            var srgb = str.indexOf('srgb') >= 0;
            var a = nums.length > 3 ? Number(nums[3]) : 1;
            return srgb
                ? { c: [Number(nums[0]) * 255, Number(nums[1]) * 255, Number(nums[2]) * 255], a: a }
                : { c: [Number(nums[0]), Number(nums[1]), Number(nums[2])], a: a };
        }
        function lum(v) {
            return [0, 1, 2].reduce(function (acc, i) {
                var x = v[i] / 255;
                x = x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
                return acc + x * [0.2126, 0.7152, 0.0722][i];
            }, 0);
        }
        /* Composite translucent surfaces up the chain: the dark card is a
           75%-alpha panel, so measuring against its own rgba is meaningless. */
        function bgOf(el) {
            var stack = [], n = el;
            while (n && n.nodeType === 1) {
                var b = parse(getComputedStyle(n).backgroundColor);
                if (b.a > 0) stack.push(b);
                if (b.a >= 1) break;
                n = n.parentElement;
            }
            var acc = [255, 255, 255];
            for (var i = stack.length - 1; i >= 0; i--) {
                var s = stack[i];
                acc = [0, 1, 2].map(function (k) { return s.c[k] * s.a + acc[k] * (1 - s.a); });
                if (s.a >= 1) break;
            }
            return { c: acc, a: 1 };
        }
        function ratio(el, bg) {
            var F = parse(getComputedStyle(el).color), B = bgOf(bg);
            var comp = [0, 1, 2].map(function (i) { return F.c[i] * F.a + B.c[i] * (1 - F.a); });
            var l1 = lum(comp), l2 = lum(B.c);
            return +(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
        }
        function scan() {
            var out = [];
            document.querySelectorAll('.practice-case-card').forEach(function (card) {
                var domain = card.querySelector('.workspace-card-kind');
                var arrow = card.querySelector('.cta-arrow');
                out.push({
                    domain: card.dataset.domain,
                    ratio: domain ? ratio(domain, card) : null,
                    size: domain ? getComputedStyle(domain).fontSize : null,
                    arrowIsVector: !!arrow && !!arrow.querySelector('svg'),
                    arrowGlyph: arrow ? arrow.textContent.trim() : ''
                });
            });
            return out;
        }
        return { rows: scan() };
    })()`;
    const collect = async () => (await evaluate(script)).rows;

    const dark = await collect();
    assert.ok(dark.length >= 5, 'expected the practice board to render its cases, saw ' + dark.length);
    for (const row of dark) {
        assert.ok(asNumber(row.ratio, 'domain ratio') >= 4.5,
            'dark: the ' + row.domain + ' category label measures ' + row.ratio + ':1 at ' + row.size +
            ', under the 4.5:1 that small text needs');
        assert.ok(row.arrowIsVector,
            'the ' + row.domain + ' card affordance is a "' + row.arrowGlyph + '" text glyph, not a vector icon');
    }

    await evaluate(`document.documentElement.setAttribute('data-theme', 'light'); 'ok'`);
    await wait(400);
    const light = await collect();
    assert.equal(light.length, dark.length, 'the same cards should be present in light mode');
    for (const row of light) {
        assert.ok(asNumber(row.ratio, 'domain ratio') >= 4.5,
            'light: the ' + row.domain + ' category label measures ' + row.ratio + ':1 at ' + row.size);
        assert.ok(row.arrowIsVector, 'the ' + row.domain + ' card affordance must stay a vector in light mode');
    }
    await evaluate(`document.documentElement.setAttribute('data-theme', 'dark'); 'ok'`);
});

test('ECG finding regions are attached to the tracing and match authored coordinates in every case', async t => {
    if (!await ready(t)) return;
    await load('#ecg-explorer', 1800);
    const result = await evaluate(`(() => {
        const X = window.ECG_EXPLORER, root = document.querySelector('#stage .ecg-explorer');
        const errors = [];
        for (const record of X.cases) {
            X.mount(root, {id: record.id});
            const item = X.build(record.id, false);
            for (let index = 0; index < item.findings.length; index++) {
                root.querySelector('[data-finding="' + index + '"]').click();
                const marks = [...root.querySelectorAll('.explorer-canvas svg .ecg-finding-marks ellipse')];
                const expected = item.findings[index].targets;
                if (marks.length !== expected.length) errors.push(record.id + ':' + index + ' missing marks on ECG');
                if (root.querySelector('.ui-icon .ecg-finding-marks')) errors.push(record.id + ' marked a toolbar icon');
                marks.forEach((mark, i) => {
                    const [x,y,w,h] = expected[i];
                    if (+mark.getAttribute('cx') !== x+w/2 || +mark.getAttribute('cy') !== y+h/2 ||
                        +mark.getAttribute('rx') !== w/2 || +mark.getAttribute('ry') !== h/2)
                        errors.push(record.id + ':' + index + ' incorrect target geometry');
                });
            }
        }
        return {count:X.cases.length, errors};
    })()`);
    assert.equal(result.count, 73);
    assert.deepEqual(result.errors, []);
});

test('the phone header has search and display options without clipped or duplicated navigation', async t => {
    if(!await ready(t))return; await load('#library');
    const r=await evaluate(`(()=>{const bar=document.querySelector('.topbar');return {clipped:bar.scrollHeight>bar.clientHeight+1,search:document.querySelector('.searchwrap input').getBoundingClientRect().height,settings:document.getElementById('toolsToggle').getBoundingClientRect().height,visible:[...document.querySelectorAll('[data-nav]')].filter(e=>e.getClientRects().length).map(e=>e.dataset.nav),parked:document.getElementById('readingPanel').contains(document.getElementById('topbarTools'))};})()`);
    assert.equal(r.clipped,false);assert.equal(r.search,48);assert.equal(r.settings,44);assert.deepEqual(r.visible,['home','study','ecg','shift']);assert.equal(r.parked,true);
});

test('Library contains every presentation and no unrelated home dashboard',async t=>{
    if(!await ready(t))return;await load('#library');
    const r=await evaluate(`({cards:[...document.querySelectorAll('.cp-card')].map(c=>c.dataset.id),ids:window.CP_DATA.map(c=>c.id),extra:!!document.querySelector('.workspace-entry,.student-starter,.study-dashboard'),h:document.querySelector('h1').textContent})`);
    assert.equal(r.h,'Library');assert.deepEqual(r.cards.slice().sort(),r.ids.slice().sort());assert.equal(r.extra,false);
});

test('four destinations have coherent active states including legacy ECG and recorded routes',async t=>{
    if(!await ready(t))return;
    for(const [route,key] of [['#library','home'],['#chest-pain','home'],['#library~saved','home'],['#learn~home','study'],['#study~saved','study'],['#learn~skills','study'],['#ecg-hub','ecg'],['#ecg','ecg'],['#ecg-explorer','ecg'],['#ecg-culprit','ecg'],['#learn~visual-recordings','ecg'],['#shift','shift']]){
        await load(route);assert.equal(await evaluate(`document.querySelector('.ios-tabbar [aria-current="page"]')?.dataset.nav`),key,route);
    }
});

test('all learning hubs expose their complete local collections and valid reading tracks',async t=>{
    if(!await ready(t))return;await load('#learn~home');
    assert.equal(await evaluate(`document.querySelectorAll('.design-grid .design-card').length`),6);
    await load('#learn~short');assert.equal(await evaluate(`document.querySelectorAll('.design-card').length`),18);
    await load('#learn~tracks');assert.equal(await evaluate(`document.querySelectorAll('.design-card').length`),6);
    const errors=await evaluate(`(async()=>{const out=[];for(const link of [...document.querySelectorAll('.design-card a')]){location.hash=link.hash;await new Promise(r=>setTimeout(r,50));if(!document.querySelector('.design-track-list a'))out.push(link.hash);for(const a of document.querySelectorAll('.design-track-list a')){const id=a.hash.slice(1).split('~')[0];if(!['ecg','ecg-explorer','learn'].includes(id)&&!window.CP_DATA.some(c=>c.id===id))out.push(a.hash);}}return out;})()`);assert.deepEqual(errors,[]);
});

test('responsive layouts and enlarged text keep document content inside the viewport',async t=>{
    if(!await ready(t))return;
    for(const width of [320,390,768,1280]){
        await cdp('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<921});
        for(const route of ['#library','#learn~home','#learn~practice','#learn~skills','#learn~progress','#ecg-hub','#ecg-explorer','#ecg-culprit','#settings','#chest-pain','#shift~chest-pain']){
            await load(route,180);
            const r=await evaluate(`({width:innerWidth,page:document.documentElement.scrollWidth,header:!!document.querySelector('h1'),nav:[...document.querySelectorAll('[data-nav]')].filter(e=>e.getClientRects().length).length})`);
            assert.ok(r.header,route+' heading missing');assert.ok(r.page<=r.width+1,width+' '+route+' overflow '+r.page);assert.equal(r.nav,4);
        }
    }
    await cdp('Emulation.setDeviceMetricsOverride',{...VIEWPORT,deviceScaleFactor:2,mobile:true});
    await load('#settings');await evaluate(`document.documentElement.style.setProperty('--type-scale','1.4')`);
    assert.ok(await evaluate(`document.documentElement.scrollWidth<=innerWidth+1`));
});

test('severity filter and patient context popovers fit narrow screens',async t=>{
    if(!await ready(t))return;await load('#library');
    for(const selector of ['.context-filters','.library-filters']){
        const r=await evaluate(`(()=>{const d=document.querySelector('${selector}');d.open=true;const trigger=d.querySelector('summary').getBoundingClientRect();const p=d.querySelector('${selector==='.context-filters'?'.chips':'.patient-filter'}').getBoundingClientRect();return {height:trigger.height,left:p.left,right:p.right,width:innerWidth};})()`);
        assert.ok(r.height>=44);assert.ok(r.left>=-1&&r.right<=r.width+1,selector+' exceeds viewport');await evaluate(`document.querySelector('${selector}').open=false`);
    }
});

test('the seven-step ECG rail scrolls, signals its extent and reveals the selected step',async t=>{
    if(!await ready(t))return;await load('#ecg');
    const r=await evaluate(`(()=>{const n=document.querySelector('.ecg-step-nav');return {count:n.querySelectorAll('.ecg-step-chip').length,scroll:n.scrollWidth>n.clientWidth,mask:getComputedStyle(n).maskImage,meter:getComputedStyle(document.querySelector('.step-rail-meter')).display,heights:[...n.children].map(x=>x.getBoundingClientRect().height)};})()`);
    assert.equal(r.count,8);assert.ok(r.scroll);assert.notEqual(r.mask,'none');assert.notEqual(r.meter,'none');assert.ok(r.heights.every(h=>h>=44));
    await evaluate(`location.hash='ecg~toxic-metabolic-mimics'`);await wait(400);
    assert.ok(await evaluate(`(()=>{const n=document.querySelector('.ecg-step-nav'),c=n.querySelector('.active');if(!c)return false;const a=n.getBoundingClientRect(),b=c.getBoundingClientRect();return b.left>=a.left-2&&b.right<=a.right+2;})()`));
});

test('clinical notice uses the native modal top layer and cannot be dismissed without initial agreement',async t=>{
    if(!await ready(t))return;await load('#library');
    const r=await evaluate(`(()=>{localStorage.removeItem('em-cps-disclaimer-agreed');window.EM_POCKET_UI.showDisclaimer(false);const d=document.getElementById('disclaimerOverlay');const c=document.getElementById('disclaimerCheck');const b=document.getElementById('disclaimerAcceptBtn');const rect=document.querySelector('.ios-tabbar').getBoundingClientRect();return {native:d.tagName,modal:d.matches(':modal'),checked:c.checked,disabled:b.disabled,hit:document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)?.closest('#disclaimerOverlay')?.id,inert:document.querySelector('.main').inert};})()`);
    assert.equal(r.native,'DIALOG');assert.ok(r.modal&&r.disabled&&r.inert);assert.equal(r.checked,false);assert.equal(r.hit,'disclaimerOverlay');
    await evaluate(`(()=>{const c=document.getElementById('disclaimerCheck');c.checked=true;c.dispatchEvent(new Event('change'));document.getElementById('disclaimerAcceptBtn').click();})()`);
    assert.equal(await evaluate(`document.querySelector('.main').inert`),false);
});

test('cardiac atlas switches verified reference anatomy and teaching scenarios without losing ECG controls',async t=>{
    if(!await ready(t))return;await load('#ecg');
    await evaluate(`document.getElementById('openCardiacAtlas').click()`);
    // The atlas is passcode-gated, so satisfy the gate before asserting on the atlas.
    const deadline=Date.now()+10000;while(!await evaluate(`!!document.querySelector('.ca-gate')`)){assert.ok(Date.now()<deadline,'the atlas gate did not appear');await wait(100);}
    await evaluate(`(()=>{document.getElementById('ca-gate-input').value='1252';document.querySelector('.ca-gate-submit').click();})()`);
    const openDeadline=Date.now()+10000;while(!await evaluate(`!!document.querySelector('.ca-atlas[open] #ca-reference')`)){assert.ok(Date.now()<openDeadline,'atlas did not open');await wait(100);}
    const r=await evaluate(`(()=>{const q=s=>document.querySelector(s),press=s=>q(s).getAttribute('aria-pressed'),name=()=>q('#ca-structure-name').textContent;const out={initial:press('#ca-reference'),wall:name()};q('#ca-cavities').click();out.cavity=name();out.cavityCoronariesDisabled=q('#ca-coronaries').disabled;q('#ca-cavities').click();q('[data-mode="electrical"]').click();q('[data-phase="qrs"]').click();out.phase=q('#ca-phase-name').value;out.qrsWall=name();q('#ca-teaching').click();out.teaching=press('#ca-teaching');out.path=name();q('[data-mode="ischemia"]').click();q('#ca-reference').click();q('#ca-occlude').click();out.injuryReference=press('#ca-reference');out.tree=name();out.siteDisabled=q('#ca-site').disabled;out.lead=q('#ca-focus-caption').textContent;q('#ca-teaching').click();out.siteRestored=!q('#ca-site').disabled;out.namedArtery=name();q('.ca-close').click();return out;})()`);
    assert.equal(r.initial,'true');assert.equal(r.wall,'Combined ventricular wall');assert.equal(r.cavity,'Left ventricular cavity');assert.equal(r.cavityCoronariesDisabled,true);assert.equal(r.phase,'QRS');assert.equal(r.qrsWall,'Combined ventricular wall');assert.equal(r.teaching,'true');assert.equal(r.path,'Purkinje network');assert.equal(r.injuryReference,'true');assert.equal(r.tree,'Left coronary arterial tree');assert.equal(r.siteDisabled,true);assert.match(r.lead,/V3/);assert.equal(r.siteRestored,true);assert.match(r.namedArtery,/LAD/);
});

test('unsaved notes retain their text and support stay, save and discard during navigation',async t=>{
    if(!await ready(t))return;await load('#chest-pain');
    await evaluate(`(()=>{const n=document.getElementById('studyNote');n.value='My learning note';n.dispatchEvent(new Event('input',{bubbles:true}));location.hash='settings';})()`);await wait(100);
    assert.ok(await evaluate(`document.getElementById('unsavedNoteDialog').matches(':modal')`));
    await evaluate(`document.querySelector('[data-note-stay]').click()`);
    assert.equal(await evaluate(`document.getElementById('studyNote').value`),'My learning note');
    await evaluate(`location.hash='settings'`);await wait(100);await evaluate(`document.querySelector('[data-note-save]').click()`);await wait(100);
    assert.equal(await evaluate(`document.querySelector('h1').textContent`),'Settings');
    await evaluate(`location.hash='chest-pain'`);await wait(100);assert.equal(await evaluate(`document.getElementById('studyNote').value`),'My learning note');
    await evaluate(`(()=>{const n=document.getElementById('studyNote');n.value='Discard this change';n.dispatchEvent(new Event('input',{bubbles:true}));location.hash='library';})()`);await wait(100);await evaluate(`document.querySelector('[data-note-discard]').click()`);await wait(100);
    await evaluate(`location.hash='chest-pain'`);await wait(100);assert.equal(await evaluate(`document.getElementById('studyNote').value`),'My learning note');
});

test('failed note saves keep the draft guarded and cannot continue or replace the saved note',async t=>{
    if(!await ready(t))return;
    for(const route of ['#chest-pain','#ecg']){
        await load(route);
        await reloadPage(route);
        await evaluate(`(()=>{const n=document.getElementById('studyNote');n.value='Previously saved note';n.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('saveNote').click();})()`);
        assert.equal(await evaluate(`JSON.parse(localStorage.getItem('em-cps-learning')).notes[${JSON.stringify(route.slice(1))}]`),'Previously saved note',route+' baseline is persisted');
        await evaluate(`(()=>{const n=document.getElementById('studyNote');
            const original=Storage.prototype.setItem;window.restoreNoteStorage=()=>{Storage.prototype.setItem=original;};Storage.prototype.setItem=function(key,value){if(key==='em-cps-learning')throw new DOMException('Storage full','QuotaExceededError');return original.call(this,key,value);};
            n.value='Draft that must survive a failed save';n.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('saveNote').click();})()`);
        assert.equal(await evaluate(`window.POCKET_DESIGN.dirty()`),true,'failed manual save must remain unsaved');
        assert.match(await evaluate(`document.getElementById('noteStatus').textContent`),/could not|couldn.t|unable/i);
        assert.equal(await evaluate(`(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;})()`),true);
        await evaluate(`location.hash='settings'`);await wait(100);
        await evaluate(`document.querySelector('[data-note-save]').click()`);await wait(100);
        const r=await evaluate(`({hash:location.hash,modal:document.getElementById('unsavedNoteDialog').matches(':modal'),draft:document.getElementById('studyNote')?.value,dirty:window.POCKET_DESIGN.dirty(),error:document.querySelector('#unsavedNoteDialog [role="alert"]')?.textContent})`);
        assert.equal(r.hash,route);assert.equal(r.modal,true);assert.equal(r.draft,'Draft that must survive a failed save');assert.equal(r.dirty,true);assert.match(r.error,/could not|couldn.t|unable/i);
        await evaluate(`document.querySelector('[data-note-stay]').click()`);
        const focusState=await evaluate(`({focus:document.activeElement.id,noticeHidden:document.getElementById('disclaimerOverlay').hidden,noticeOpen:document.getElementById('disclaimerOverlay').open,inert:document.querySelector('.main').inert,agreed:localStorage.getItem('em-cps-disclaimer-agreed'),hash:location.hash,note:!!document.getElementById('studyNote')})`);
        assert.equal(focusState.focus,'studyNote',route+' '+JSON.stringify(focusState));
        await evaluate(`location.hash='settings'`);await wait(100);await evaluate(`document.querySelector('[data-note-discard]').click()`);await wait(100);
        assert.equal(await evaluate(`location.hash`),'#settings');
        await evaluate(`window.restoreNoteStorage();location.hash=${JSON.stringify(route.slice(1))}`);await wait(100);
        assert.equal(await evaluate(`document.getElementById('studyNote').value`),'Previously saved note',route+' discard must restore the previous note in this session too');
        await reloadPage(route);
        assert.equal(await evaluate(`document.getElementById('studyNote').value`),'Previously saved note','failed save must not change persistent data');
        await evaluate(`(()=>{const original=Storage.prototype.setItem;window.restoreNoteStorage=()=>{Storage.prototype.setItem=original;};Storage.prototype.setItem=function(key,value){if(key==='em-cps-learning')throw new DOMException('Storage full','QuotaExceededError');return original.call(this,key,value);};const n=document.getElementById('studyNote');n.value='Saved after storage recovered';n.dispatchEvent(new Event('input',{bubbles:true}));location.hash='settings';})()`);await wait(100);
        await evaluate(`document.querySelector('[data-note-save]').click()`);
        assert.equal(await evaluate(`document.getElementById('unsavedNoteDialog').open`),true);
        await evaluate(`window.restoreNoteStorage();document.querySelector('[data-note-save]').click()`);await wait(100);
        assert.equal(await evaluate(`location.hash`),'#settings','retry must continue the original requested navigation');
        assert.equal(await evaluate(`JSON.parse(localStorage.getItem('em-cps-learning')).notes[${JSON.stringify(route.slice(1))}]`),'Saved after storage recovered');
    }
});

test('reading settings preserve their event bindings across repeated route changes',async t=>{
    if(!await ready(t))return;await load('#settings');
    await evaluate(`document.getElementById('toolsToggle').click();document.getElementById('fontUp').click();document.getElementById('themeBtn').click();document.querySelector('[data-accent="ocean"].accent-dot').click();`);
    const initial=await evaluate(`JSON.parse(localStorage.getItem('em-cps-prefs'))`);assert.equal(initial.scale,1.12);assert.equal(initial.accent,'ocean');assert.equal(initial.theme,'dark');
    for(const route of ['library','settings','learn~home','settings']){await evaluate(`location.hash='${route}'`);await wait(60);}
    await evaluate(`document.getElementById('toolsToggle').click();document.getElementById('fontDown').click()`);assert.equal(await evaluate(`JSON.parse(localStorage.getItem('em-cps-prefs')).scale`),1);
    assert.equal(await evaluate(`document.querySelectorAll('#topbarTools').length`),1);
});

test('bold preference changes rendered fonts across routes and survives reload and reversal',async t=>{
    if(!await ready(t))return;await load('#settings');
    const weight=selector=>evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).fontWeight`);
    assert.equal(await weight('.settings-section p'),'400');
    await evaluate(`document.getElementById('toolsToggle').click();document.getElementById('boldBtn').click()`);
    assert.equal(await weight('.settings-section p'),'700');
    assert.equal(await evaluate(`document.getElementById('boldBtn').getAttribute('aria-pressed')`),'true');
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('em-cps-prefs')).bold`),true);
    for(const [route,selector] of [['library','.cp-desc'],['learn~home','.design-header p'],['learn~practice','.practice-stem'],['study~case-chest-pain','.case-practice>.case-prompt'],['chest-pain','.sec-body li'],['ecg','.tag'],['shift~chest-pain','.shift-grid li'],['search~chest','.search-result-card p']]){
        await evaluate(`location.hash=${JSON.stringify(route)}`);await wait(100);
        assert.ok(Number(await weight(selector))>=700,route+' reading text remains regular');
        assert.ok(await evaluate(`document.documentElement.scrollWidth<=innerWidth+1`),route+' overflows with bold text');
    }
    await cdp('Page.navigate',{url:baseUrl+'#settings'});await wait(450);
    assert.equal(await weight('.settings-section p'),'700');
    assert.equal(await evaluate(`document.getElementById('boldBtn').getAttribute('aria-pressed')`),'true');
    await evaluate(`document.getElementById('toolsToggle').click();document.getElementById('boldBtn').click()`);
    assert.equal(await weight('.settings-section p'),'400');
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem('em-cps-prefs')).bold`),false);
    await evaluate(`location.hash='chest-pain'`);await wait(100);
    assert.equal(await weight('.sec-body li'),'400');
    await cdp('Page.navigate',{url:baseUrl+'#settings'});await wait(450);
    assert.equal(await weight('.settings-section p'),'400');
    assert.equal(await evaluate(`document.getElementById('boldBtn').getAttribute('aria-pressed')`),'false');
});

test('short cases present one question at a time and retain answer feedback when navigating back',async t=>{
    if(!await ready(t))return;await load('#study~case-chest-pain');
    assert.equal(await evaluate(`document.querySelectorAll('[data-question]:not([hidden])').length`),1);
    assert.equal(await evaluate(`document.querySelector('[data-short-next]').disabled`),true);
    await evaluate(`document.querySelector('[data-question="0"] [data-choice]').click()`);
    assert.equal(await evaluate(`document.querySelector('[data-short-next]').disabled`),false);
    await evaluate(`document.querySelector('[data-short-next]').click()`);assert.equal(await evaluate(`document.querySelector('[data-question]:not([hidden])').dataset.question`),'1');
    await evaluate(`document.querySelector('[data-short-prev]').click()`);assert.equal(await evaluate(`document.querySelector('[data-question="0"]').dataset.answered`),'true');
});

test('Quick preserves all authored approach, red-flag, workup, differential and disposition items',async t=>{
    if(!await ready(t))return;await load('#shift~chest-pain');
    const missing=await evaluate(`(async()=>{const out=[];for(const cp of window.CP_DATA){location.hash='shift~'+cp.id;await new Promise(r=>setTimeout(r,20));const text=document.querySelector('.shift-sheet').textContent;const items=[...cp.approach,...cp.redFlags,...cp.workup.flatMap(w=>w[1]),...cp.dontMiss.flatMap(d=>[d[0],d[2]]),...cp.disposition.flat()];for(const item of items)if(!text.includes(item))out.push(cp.id+': '+item);}return out;})()`);assert.deepEqual(missing,[]);
});

test('light and dark accents meet text contrast and retain independent clinical urgency colours',async t=>{
    if(!await ready(t))return;await load('#library');
    const r=await evaluate(`(()=>{function lum(v){return v.match(/[\\d.]+/g).slice(0,3).map(Number).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((a,x,i)=>a+x*[.2126,.7152,.0722][i],0);}function ratio(a,b){const x=lum(a),y=lum(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05);}const root=document.documentElement,errors=[],p=document.createElement('span');document.body.append(p);function color(t){p.style.color='var('+t+')';return getComputedStyle(p).color;}for(const theme of ['light','dark'])for(const accent of ['emerald','ocean','violet','rose','amber','teal']){root.dataset.theme=theme;root.dataset.accent=accent;for(const [a,b] of [['--ink','--card'],['--ink','--bg'],['--ink-soft','--bg'],['--accent','--card'],['--accent','--accent-light'],['--on-fill','--accent'],['--critical','--critical-bg'],['--critical','--card'],['--ink-soft','--critical-bg'],['--emergent','--emergent-bg'],['--common','--common-bg']]){const n=ratio(color(a),color(b));if(n<4.5)errors.push(theme+'/'+accent+' '+a+' '+n);}}p.remove();root.dataset.theme='dark';root.dataset.accent='emerald';return errors;})()`);assert.deepEqual(r,[]);
});

test('opaque mobile navigation and print rules prevent ECG paper from interfering with controls',async t=>{
    if(!await ready(t))return;await load('#ecg');
    for(const theme of ['light','dark']){await evaluate(`document.documentElement.dataset.theme='${theme}'`);const bg=await evaluate(`getComputedStyle(document.querySelector('.ios-tabbar')).backgroundColor`);assert.ok(alphaOf(bg)>=.99);}
    await cdp('Emulation.setEmulatedMedia',{media:'print'});
    const r=await evaluate(`Object.fromEntries(['.topbar','.sidebar','.ios-tabbar','.ecg-local-nav','.ecg-step-nav','.step-rail-meter','.disclaimer-overlay'].map(s=>[s,getComputedStyle(document.querySelector(s)).display]))`);
    await cdp('Emulation.setEmulatedMedia',{media:''});assert.ok(Object.values(r).every(d=>d==='none'));assert.equal(await evaluate(`document.querySelectorAll('.read-progress').length`),0);
});

test('unknown links explain the error and give working library and search routes',async t=>{
    if(!await ready(t))return;await load('#missing-page');assert.equal(await evaluate(`document.querySelector('h1').textContent`),'This page is unavailable');assert.equal(await evaluate(`document.querySelector('#stage a').hash`),'#library');assert.equal(await evaluate(`document.querySelectorAll('#stage a')[1].hash`),'#search');assert.equal(await evaluate(`document.activeElement === document.querySelector('#stage h1')`),true);
});

test('Back returns to the destination that opened the topic and refocuses its card',async t=>{
    if(!await ready(t))return;await load('#library');
    await evaluate(`document.querySelector('.cp-card[data-id="chest-pain"]').click()`);await wait(150);
    assert.equal(await evaluate(`location.hash`),'#chest-pain');
    assert.equal(await evaluate(`document.querySelector('#backBtn').textContent.trim()`),'Back to Library');
    await evaluate(`document.querySelector('#backBtn').click()`);await wait(250);
    assert.equal(await evaluate(`location.hash`),'#library');
    assert.equal(await evaluate(`document.activeElement?.dataset?.id || ''`),'chest-pain','the card that opened the topic is focused again');
});

test('Back from a search result returns to the same query and refocuses that result',async t=>{
    if(!await ready(t))return;await load('#search~chest');
    const pick=`(function(){const ids=window.CP_DATA.map(c=>c.id).concat(['ecg']);return [...document.querySelectorAll('.search-result-card')].find(a=>ids.indexOf(a.getAttribute('href').slice(1).split('~')[0])>=0)||null;})()`;
    const first=await evaluate(pick+'&&'+pick+'.getAttribute("href")');assert.ok(first);
    await evaluate(`(`+pick+`).click()`);await wait(150);
    assert.notEqual(await evaluate(`location.hash`),'#search~chest');
    assert.equal(await evaluate(`document.querySelector('#backBtn').textContent.trim()`),'Back to Search');
    await evaluate(`document.querySelector('#backBtn').click()`);await wait(300);
    assert.equal(await evaluate(`location.hash`),'#search~chest');
    assert.equal(await evaluate(`document.activeElement?.getAttribute('href') || ''`),first,'the result card that opened the topic is focused again');
});

test('an unknown section inside a real topic keeps the topic and explains the link',async t=>{
    if(!await ready(t))return;await load('#chest-pain~no-such-section');
    assert.equal(await evaluate(`document.querySelector('#presentationTitle').textContent`),'Chest Pain');
    const notice=await evaluate(`document.querySelector('.route-notice')?.textContent || ''`);
    assert.ok(notice.includes('This section is unavailable in this topic.'),notice);
    assert.equal(await evaluate(`!!document.querySelector('.route-notice a[href="#chest-pain"]')`),true);
    assert.equal(await evaluate(`!!document.querySelector('.route-notice a[href="#search"]')`),true);
    assert.equal(await evaluate(`document.activeElement === document.querySelector('#presentationTitle')`),true);
});

test('a body weight in the header search opens the dose card preloaded with that weight',async t=>{
    if(!await ready(t))return;await load('#library');
    /* The row is offered first, so Enter and a click both land on the doses. */
    const offered=await evaluate(`(async()=>{const i=document.getElementById('searchInput');i.value='12 kg';i.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,260));const first=document.querySelector('.results-pop .res-item[data-id]');return {title:first&&first.querySelector('.r-title').textContent,sub:first&&first.querySelector('.r-sub').textContent,id:first&&first.dataset.id,target:first&&first.dataset.target,kind:first&&first.querySelector('.r-tag').textContent};})()`);
    assert.deepEqual(offered,{title:'Pediatric weight-based doses',sub:'Preloaded with 12 kg — calculated doses, fluids and airway sizes',id:'calc',target:'12kg',kind:'Bedside calculator'});
    await evaluate(`document.querySelector('.results-pop .res-item[data-id]').click()`);await wait(300);
    assert.equal(await evaluate(`location.hash`),'#calc~12kg');
    const card=await evaluate(`(()=>{const w=document.querySelector('[data-st-peds-weight]');const out=document.querySelector('[data-st-peds-result]');return {weight:w&&w.value,filter:document.getElementById('stCalcFilter').value,rows:out?out.querySelectorAll('.st-peds-table tbody tr').length:0,first:out?out.querySelector('.st-peds-table tbody tr .dose-amount').textContent:null,firstCard:document.querySelector('.st-scores').firstElementChild.className};})()`);
    assert.equal(card.weight,'12','the weight is carried into the dose card');
    assert.equal(card.filter,'12kg','the filter box keeps what was searched');
    assert.ok(card.rows>0,'the dose table is rendered for that weight');
    assert.equal(card.first,'0.12 mg','the adrenaline dose shown is the one for 12 kg');
    assert.ok(card.firstCard.indexOf('st-peds')>=0,'the card that answers the query is first in the grid');
});

test('a weight is understood in the filter box too, and score digits are not weights',async t=>{
    if(!await ready(t))return;await load('#calc');
    await evaluate(`(()=>{const i=document.getElementById('stCalcFilter');i.value='12kg';i.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);await wait(120);
    assert.equal(await evaluate(`document.querySelector('[data-st-peds-weight]').value`),'12');
    /* Text still filters scores, and "curb-65" stays a score name. */
    await evaluate(`(()=>{const i=document.getElementById('stCalcFilter');i.value='curb-65';i.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);await wait(120);
    const text=await evaluate(`({box:!!document.querySelector('[data-st-peds-weight]'),scores:[...document.querySelectorAll('.st-score-head h2')].map(h=>h.textContent)})`);
    assert.equal(text.box,false,'the dose card is hidden again for a text filter');
    assert.deepEqual(text.scores,['CURB-65'],'the score the text names is still shown');
    /* Digits inside a phrase are ordinary text, so nothing is dosed as 65 kg. */
    await evaluate(`(()=>{const i=document.getElementById('stCalcFilter');i.value='curb 65';i.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);await wait(120);
    const digits=await evaluate(`({box:!!document.querySelector('[data-st-peds-weight]'),status:(document.querySelector('.empty-filter')||{}).textContent||''})`);
    assert.equal(digits.box,false,'"curb 65" must not be read as a 65 kg patient');
    assert.ok(digits.status.indexOf('No calculator matches "curb 65"')>=0,digits.status);
});

test('the hero crisis bar names only authored critical diagnoses and each chip opens its own card',async t=>{
    if(!await ready(t))return;await load('#chest-pain');
    const authored=await evaluate(`(()=>{const cp=window.CP_DATA.find(c=>c.id==='chest-pain');return cp.dontMiss.map((d,i)=>({i,name:d[0],sev:d[1]})).filter(d=>d.sev==='critical');})()`);
    assert.ok(authored.length>0);
    const bar=await evaluate(`(()=>{const b=document.querySelector('.crisis-bar');if(!b)return null;const hero=document.querySelector('.cp-hero'),sec=document.getElementById('section-how-to-think'),toc=document.querySelector('.presentation-toc');return {chips:[...b.querySelectorAll('.crisis-chip[data-crisis]')].map(c=>({i:+c.dataset.crisis,name:c.textContent})),count:b.querySelector('.crisis-bar-count').textContent,label:b.querySelector('#crisisBarTitle').textContent,more:b.querySelector('.crisis-more')?b.querySelector('.crisis-more').textContent:null,aboveSec:b.getBoundingClientRect().top<sec.getBoundingClientRect().top,aboveToc:b.getBoundingClientRect().top<toc.getBoundingClientRect().top,onScreen:b.getBoundingClientRect().top<innerHeight,afterHero:b.getBoundingClientRect().top>hero.getBoundingClientRect().top};})()`);
    assert.ok(bar,'the bar renders for a topic that has critical diagnoses');
    /* Labels and their order come from the data, so the bar cannot drift. */
    assert.deepEqual(bar.chips.map(c=>c.name),authored.slice(0,4).map(d=>d.name));
    assert.deepEqual(bar.chips.map(c=>c.i),authored.slice(0,4).map(d=>d.i));
    assert.equal(bar.count,authored.length+' critical');
    assert.equal(bar.label,'Don’t miss');
    assert.equal(bar.more,'+'+(authored.length-4)+' more','chest-pain has six killers, so two stay behind the counter chip');
    assert.deepEqual([bar.afterHero,bar.aboveToc,bar.aboveSec,bar.onScreen],[true,true,true,true],'the bar sits under the title and above the fold');
    /* Tapping a chip opens the Don't-Miss section and lifts that exact card. */
    const targetIndex=authored[1].i;
    await evaluate(`document.querySelectorAll('.crisis-chip[data-crisis]')[1].click()`);await wait(600);
    assert.ok(await evaluate(`!document.getElementById('section-dont-miss').classList.contains('closed')`),'the section is open');
    assert.equal(await evaluate(`document.querySelector('.crisis-more')&&true`),true);
    // Compare the same fractional CSS-pixel measurement used by the wait loop.
    // Rounding 99.5..99.99 to 100 would otherwise fail the unchanged <100 limit.
    const lifted=await evaluate(`(async()=>{const card=document.querySelector('[data-dx="${targetIndex}"]');const want=document.querySelector('.topbar').offsetHeight+12;let delta=999;for(let i=0;i<30;i++){delta=Math.abs(card.getBoundingClientRect().top-want);if(delta<100)break;await new Promise(r=>setTimeout(r,40));}return {focused:document.activeElement===card,ring:card.classList.contains('section-focus'),delta,text:card.querySelector('h3').textContent};})()`);
    assert.equal(lifted.focused,true,'the named card takes focus');
    assert.equal(lifted.ring,true,'and keeps the jump outline');
    assert.ok(lifted.delta<100,'and is scrolled into view (delta '+lifted.delta+'px)');
    assert.ok(lifted.text.indexOf(authored[1].name)>=0);
    /* A severity filter can hide the named card. The chip must still take the
       clinician to the Don't-Miss section instead of doing nothing. */
    await evaluate(`document.querySelector('#filterChips .chip[data-sev="common"]').click()`);await wait(400);
    assert.equal(await evaluate(`!!document.querySelector('.dx-card[data-dx="${targetIndex}"]')`),false,'the filter hides that card');
    assert.equal(await evaluate(`!!document.querySelector('.crisis-chip[data-crisis]')`),true,'the bar still names the critical tier');
    await evaluate(`document.querySelectorAll('.crisis-chip[data-crisis]')[1].click()`);await wait(500);
    const fallback=await evaluate(`(()=>{const sec=document.getElementById('section-dont-miss');return {hash:location.hash,ring:sec.classList.contains('section-focus'),open:!sec.classList.contains('closed')};})()`);
    assert.equal(fallback.hash,'#chest-pain','the chip does not navigate away');
    assert.equal(fallback.open,true);
    assert.equal(fallback.ring,true,'the section takes the jump outline when the card itself is filtered out');
    await evaluate(`document.querySelector('#filterChips .chip[data-sev="all"]').click()`);await wait(200);
});

test('every topic builds its crisis bar from its own data and invents nothing',async t=>{
    if(!await ready(t))return;await load('#library');
    const problems=await evaluate(`(async()=>{const out=[];for(const cp of window.CP_DATA){location.hash=cp.id;await new Promise(r=>setTimeout(r,25));const critical=cp.dontMiss.map((d,i)=>({i,name:d[0],sev:d[1]})).filter(d=>d.sev==='critical');const bar=document.querySelector('.crisis-bar');if(!critical.length){if(bar)out.push(cp.id+': bar with no critical items');continue;}if(!bar){out.push(cp.id+': no bar');continue;}const chips=[...bar.querySelectorAll('.crisis-chip[data-crisis]')].map(c=>({i:+c.dataset.crisis,name:c.textContent}));const names=critical.slice(0,4).map(d=>d.name),idx=critical.slice(0,4).map(d=>d.i);if(JSON.stringify(chips.map(c=>c.name))!==JSON.stringify(names))out.push(cp.id+': chip labels');if(JSON.stringify(chips.map(c=>c.i))!==JSON.stringify(idx))out.push(cp.id+': chip targets');if(bar.querySelector('.crisis-bar-count').textContent!==critical.length+' critical')out.push(cp.id+': count');if(!!bar.querySelector('.crisis-more')!==(critical.length>4))out.push(cp.id+': counter chip');for(const c of chips)if(!cp.dontMiss[c.i]||cp.dontMiss[c.i][0]!==c.name)out.push(cp.id+': chip '+c.name+' names no authored card');}return out;})()`);
    assert.deepEqual(problems,[]);
});

test('the Quick screen lists the bedside action rows with a route colour, above its other sections',async t=>{
    if(!await ready(t))return;await load('#shift');
    const shape=await evaluate(`(()=>{const sec=document.querySelector('.bedside-section');if(!sec)return null;const rows=[...sec.querySelectorAll('.bedside-row')];const chooser=document.getElementById('quickPresentation');return {firstSection:document.querySelectorAll('#stage > section.settings-section')[0]===sec,aboveChooser:!chooser||sec.getBoundingClientRect().top<chooser.getBoundingClientRect().top,chips:[...sec.querySelectorAll('.bedside-chips .chip')].map(a=>a.getAttribute('href')),tag:rows[0].tagName,count:rows.length,doses:rows.map(r=>({cls:[...r.classList].filter(x=>['push','im','infusion'].includes(x))[0],border:getComputedStyle(r).borderInlineStartColor,size:parseFloat(getComputedStyle(r.querySelector('.bedside-dose')).fontSize),mono:/mono/i.test(getComputedStyle(r.querySelector('.bedside-dose')).fontFamily),h:Math.round(r.getBoundingClientRect().height),href:r.getAttribute('href'),badge:r.querySelector('.route-badge').className}))};})()`);
    assert.ok(shape,'the bedside section renders on the Quick screen');
    assert.deepEqual([shape.firstSection,shape.aboveChooser],[true,true],'it opens the Quick screen, before the presentation chooser');
    assert.deepEqual(shape.chips,['#calc','#cardiac-arrest','#ecg','#shift'],'the chip row opens real screens');
    assert.equal(shape.tag,'A','each row is a real link, not a div');
    assert.equal(shape.count,6);
    assert.ok(shape.doses.every(d=>d.mono&&d.size>=16),'the dose is mono and larger than body text');
    assert.ok(shape.doses.every(d=>d.h>=44),'each row is a real touch target');
    /* Three distinct route colours, and the badge carries the same class. */
    assert.equal(new Set(shape.doses.map(d=>d.cls)).size,3);
    assert.equal(new Set(shape.doses.map(d=>d.border)).size,3);
    assert.ok(shape.doses.every(d=>d.badge.indexOf(d.cls)>=0));
    assert.ok(shape.doses.every(d=>/^#(shift|chest-pain|calc|cardiac-arrest|ecg)/.test(d.href)));
    /* A row that points at a collapsed reference block on this same screen
       must reveal it in place, so the dose it advertises actually becomes
       visible to the clinician who taps it. */
    const reveal=await evaluate(`(()=>{const opens=[];const rows=[...document.querySelectorAll('.bedside-row[data-owner]')];for(const r of rows){const el=document.getElementById(r.dataset.owner);if(!el)return {error:'missing '+r.dataset.owner};if(el.tagName==='DETAILS')el.open=false;r.click();opens.push({id:r.dataset.owner,open:el.tagName==='DETAILS'?el.open:!el.classList.contains('closed'),hash:location.hash,focused:document.activeElement===el});}return {count:rows.length,opens};})()`);
    assert.equal(reveal.error,undefined,reveal.error||'');
    assert.equal(reveal.count,5,'five rows reveal an on-screen reference block');
    assert.ok(reveal.opens.every(o=>o.open),'a tapped row expands the block that carries its dose');
    assert.ok(reveal.opens.every(o=>o.hash==='#shift'),'revealing keeps the clinician on the Quick screen');
    assert.ok(reveal.opens.every(o=>o.focused),'focus moves to the revealed block for keyboard users');
    /* The library home no longer carries the cards. */
    await load('#library');await wait(300);
    assert.equal(await evaluate(`!!document.querySelector('.home-bedside, .bedside-section')`),false,'the home is back to the library alone');
});

test('every bedside action row quotes a dose the app already documents, and links to where it lives',async t=>{
    if(!await ready(t))return;await load('#shift');
    const problems=await evaluate(`(async()=>{const norm=s=>s.replace(/\\s+/g,' ').trim();const rows=[...document.querySelectorAll('.bedside-row')].map(c=>({dose:norm(c.querySelector('.bedside-dose').textContent),src:c.dataset.src,owner:c.dataset.owner||'',href:c.getAttribute('href')}));const text={};for(const h of ['#shift','#chest-pain']){location.hash=h.slice(1);await new Promise(r=>setTimeout(r,150));text[h]=norm(document.body.textContent);}const out=[];for(const c of rows){const route='#'+c.src;if(!text[route])out.push('unknown source screen '+c.src);else if(!text[route].includes(c.dose))out.push('dose not present on '+route+': '+c.dose);if(c.href!==route)out.push('row links to '+c.href+' but its dose lives on '+route);}location.hash='shift';await new Promise(r=>setTimeout(r,200));for(const c of rows){if(!c.owner)continue;const el=document.getElementById(c.owner);if(!el)out.push('missing reference block '+c.owner);else if(!norm(el.textContent).includes(c.dose))out.push('reference block '+c.owner+' does not carry '+c.dose);}return out;})()`);
    assert.deepEqual(problems,[],'a row may not state a dose the screen it opens does not already carry');
});

test('Back on the saved topics screen returns to the library home',async t=>{
    if(!await ready(t))return;await load('#library~saved');
    assert.equal(await evaluate(`document.querySelector('.ios-tabbar [aria-current="page"]')?.dataset.nav`),'home');
    assert.equal(await evaluate(`document.querySelector('#stage [data-home]').textContent.trim()`),'Back to Library');
    await evaluate(`document.querySelector('#stage [data-home]').click()`);await wait(250);
    assert.equal(await evaluate(`location.hash`),'#library');
    assert.equal(await evaluate(`!!document.querySelector('#presentationLibraryTitle')`),true);
});

test('search exposes all matches beyond the preview and filters by collection without losing result links',async t=>{
    if(!await ready(t))return;await load('#search~chest');
    const count=await evaluate(`window.EM_POCKET_UI.findSearchHits('chest').length`);assert.ok(count>12);
    const visible=await evaluate(`document.querySelectorAll('.search-result-card').length`);assert.equal(visible,Math.min(count,40));
    await evaluate(`document.querySelector('[data-search-type="ecg"]').click()`);
    const links=await evaluate(`[...document.querySelectorAll('.search-result-card')].map(a=>a.hash)`);assert.ok(links.length);assert.ok(links.every(h=>/^#ecg(?:~|-explorer~)/.test(h)));
    await evaluate(`document.querySelector('[data-search-type="all"]').click();document.getElementById('fullSearch').value='<img src=x>';document.querySelector('.design-search-form').requestSubmit();`);await wait(80);
    assert.equal(await evaluate(`!!document.querySelector('#stage img[src="x"]')`),false);
    assert.equal(await evaluate(`document.querySelector('.design-search-results h2').textContent`),'No matching results');
});

test('diagnosis severity uses explicit labels and correct foreground/background pairs',async t=>{
    if(!await ready(t))return;await load('#chest-pain');
    const r=await evaluate(`[...document.querySelectorAll('.dx-card')].map(e=>({tag:e.querySelector('.sev-tag')?.textContent.trim(),bg:getComputedStyle(e).backgroundColor,keyInHeading:!!e.querySelector('.dx-key')?.closest('h3')}))`);
    assert.ok(r.length>5);assert.ok(r.every(x=>x.tag&&!x.keyInHeading));assert.ok(new Set(r.map(x=>x.bg)).size>=2);
});

test('module reading remains saved when the marked button contains an icon',async t=>{
    if(!await ready(t))return;await load('#learn~skills');await evaluate(`document.querySelector('.workspace-card').click()`);await wait(100);
    await evaluate(`document.querySelector('[data-module-read]').click()`);
    const before=await evaluate(`window.EM_LEARNING.progress().viewed`);assert.equal(before.length,1);
    await evaluate(`document.querySelector('[data-module-read] svg').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
    assert.deepEqual(await evaluate(`window.EM_LEARNING.progress().viewed`),before);
});

test('the teaching viewer shows and hides normal-reference paths without altering the model',async t=>{
    if(!await ready(t))return;await load('#ecg');
    const r=await evaluate(`(()=>{const id=Object.keys(window.ECG_SVG).find(k=>window.ECG_SVG[k].hasReference);window.ECG_INTERACTIVE.open(id);const b=document.querySelector('#ecgWorkbench [data-view="reference"]'),p=document.querySelector('#ecgWorkbench .ecg-reference');if(!b||!p)return {missing:id};const d=p.getAttribute('d'),hidden=getComputedStyle(p).display;b.click();const shown=getComputedStyle(document.querySelector('#ecgWorkbench .ecg-reference')).display;const unchanged=d===document.querySelector('#ecgWorkbench .ecg-reference').getAttribute('d');window.ECG_INTERACTIVE.close();return {hidden,shown,unchanged};})()`);
    assert.ok(!r.missing,JSON.stringify(r));assert.equal(r.hidden,'none');assert.notEqual(r.shown,'none');assert.ok(r.unchanged);
});

test('Quick starts with an explicit choice when no topic is selected',async t=>{
    if(!await ready(t))return;await load('#shift');assert.equal(await evaluate(`document.querySelector('h1').textContent`),'Quick');assert.equal(await evaluate(`document.getElementById('quickPresentation').value`),'');const options = await evaluate(`({
        actual: Array.from(document.getElementById('quickPresentation').options).slice(1).map(option => option.value).sort(),
        expected: window.CP_DATA.map(topic => topic.id).sort()
    })`);
    assert.deepEqual(options.actual, options.expected);
});

test('saved topics are reachable directly from the phone library',async t=>{
    if(!await ready(t))return;await load('#library');
    assert.equal(await evaluate(`!!document.querySelector('.library-head a[href="#library~saved"]')`),true);
    await evaluate(`document.querySelector('.library-head a').click()`);await wait(100);
    assert.equal(await evaluate(`document.querySelector('.ios-tabbar [aria-current="page"]').dataset.nav`),'home');
});

test('preparation and recorded ECG headings match their navigation destinations',async t=>{
    if(!await ready(t))return;await load('#learn~skills');
    assert.equal(await evaluate(`document.querySelector('h1').textContent`),'Preparation');
    await load('#learn~visual-recordings');
    assert.equal(await evaluate(`document.querySelector('h1').textContent`),'Recorded ECGs');
    assert.equal(await evaluate(`document.title`),'Recorded ECGs · The EM Pocket');
    assert.equal(await evaluate(`!!document.querySelector('.workspace-tabs')`),false);
    assert.equal(await evaluate(`document.querySelector('.ecg-local-nav [aria-current="page"]').textContent`),'Recordings');
});

test('severity changes wait for the note decision and cancellation preserves the filter',async t=>{
    if(!await ready(t))return;await load('#chest-pain');
    await evaluate(`const n=document.getElementById('studyNote');n.value='Keep this draft';n.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-sev="critical"]').click()`);
    assert.equal(await evaluate(`document.getElementById('unsavedNoteDialog').open`),true);
    await evaluate(`document.querySelector('[data-note-stay]').click()`);
    assert.equal(await evaluate(`document.querySelector('#filterChips [aria-pressed="true"]').dataset.sev`),'all');
    assert.equal(await evaluate(`document.getElementById('studyNote').value`),'Keep this draft');
    await evaluate(`document.getElementById('saveNote').click()`);
});

test('search closes when tabbing away and does not submit during input composition',async t=>{
    if(!await ready(t))return;await load('#library');
    await evaluate(`const input=document.getElementById('searchInput');input.focus();input.value='chest';input.dispatchEvent(new Event('input',{bubbles:true}))`);await wait(180);
    await evaluate(`document.getElementById('searchInput').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}))`);await wait(80);
    assert.equal(await evaluate(`location.hash`),'#library');
    await evaluate(`document.getElementById('toolsToggle').focus()`);await wait(80);
    const state=await evaluate(`({expanded:document.getElementById('searchInput').getAttribute('aria-expanded'),focus:document.activeElement.id,contained:document.querySelector('.searchwrap').contains(document.getElementById('toolsToggle'))})`);
    assert.equal(state.expanded,'false',JSON.stringify(state));
});

test('returning to a retained search query reopens current results without editing or navigation',async t=>{
    if(!await ready(t))return;await load('#library');
    await evaluate(`(()=>{const input=document.getElementById('searchInput');input.focus();input.value='chest';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await evaluate(`(async()=>{const deadline=Date.now()+1500;while(document.getElementById('searchInput').getAttribute('aria-expanded')!=='true'&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));})()`);
    assert.equal(await evaluate(`document.getElementById('searchInput').getAttribute('aria-expanded')`),'true');
    await evaluate(`document.getElementById('toolsToggle').focus()`);
    assert.equal(await evaluate(`document.getElementById('searchInput').getAttribute('aria-expanded')`),'false');
    await evaluate(`document.getElementById('searchInput').focus()`);await wait(180);
    const r=await evaluate(`({query:document.getElementById('searchInput').value,expanded:document.getElementById('searchInput').getAttribute('aria-expanded'),results:document.querySelectorAll('.results-pop .res-item[data-id]').length,active:document.getElementById('searchInput').getAttribute('aria-activedescendant'),hash:location.hash})`);
    assert.equal(r.query,'chest');assert.equal(r.expanded,'true');assert.ok(r.results>0);assert.equal(r.active,null);assert.equal(r.hash,'#library');
    await evaluate(`document.getElementById('searchClearBtn').click();document.getElementById('toolsToggle').focus();document.getElementById('searchInput').focus()`);await wait(180);
    assert.equal(await evaluate(`document.getElementById('searchInput').getAttribute('aria-expanded')`),'true');
    assert.match(await evaluate(`document.querySelector('.results-pop').textContent`),/blue lips[\s\S]*HEART/);
});

test('reading size limits are announced through disabled controls',async t=>{
    if(!await ready(t))return;await load('#settings');
    await evaluate(`document.getElementById('toolsToggle').click();for(let i=0;i<5;i++)document.getElementById('fontUp').click()`);
    assert.equal(await evaluate(`document.getElementById('fontUp').disabled`),true);
    await evaluate(`for(let i=0;i<5;i++)document.getElementById('fontDown').click()`);
    assert.equal(await evaluate(`document.getElementById('fontDown').disabled`),true);
});

test('display changes keep the current reader, history and unsaved learning note intact',async t=>{
    if(!await ready(t))return;await load('#chest-pain');
    const result=await evaluate(`(()=>{
        const note=document.getElementById('studyNote'),page=document.querySelector('#stage h1'),url=location.href,length=history.length;
        note.value='Draft retained while adjusting display';note.dispatchEvent(new Event('input',{bubbles:true}));
        document.getElementById('toolsToggle').click();
        document.getElementById('fontUp').click();document.getElementById('boldBtn').click();document.getElementById('themeBtn').click();document.querySelector('.accent-dot[data-accent="ocean"]').click();
        return {same:page===document.querySelector('#stage h1')&&note===document.getElementById('studyNote'),draft:note.value,url:location.href===url,history:history.length===length,modal:document.getElementById('readingPanel').matches(':modal'),guard:!!document.querySelector('#unsavedNoteDialog[open]'),theme:document.documentElement.dataset.theme,accent:document.documentElement.dataset.accent,bold:document.documentElement.dataset.weight,scale:document.getElementById('fontLabel').textContent,status:document.getElementById('readingStatus').textContent};
    })()`);
    assert.equal(result.same,true);assert.equal(result.draft,'Draft retained while adjusting display');assert.equal(result.url,true);assert.equal(result.history,true);assert.equal(result.modal,true);assert.equal(result.guard,false);assert.equal(result.theme,'dark');assert.equal(result.accent,'ocean');assert.equal(result.bold,'bold');assert.equal(result.scale,'112%');assert.match(result.status,/Saved on this device/);
    // A history/navigation request must release this modal before the note guard opens.
    await evaluate(`location.hash='settings'`);await wait(100);
    assert.deepEqual(await evaluate(`({display:document.getElementById('readingPanel').open,lock:document.body.classList.contains('reading-panel-open'),guard:document.getElementById('unsavedNoteDialog').matches(':modal')})`),{display:false,lock:false,guard:true});
    await evaluate(`document.querySelector('[data-note-stay]').click()`);
    assert.equal(await evaluate(`document.getElementById('studyNote').value`),'Draft retained while adjusting display');
    await evaluate(`const note=document.getElementById('studyNote');note.value='';note.dispatchEvent(new Event('input',{bubbles:true}))`);
});

test('display panel preserves the visible reading line as text size and weight reflow',async t=>{
    if(!await ready(t))return;
    try {
        for(const width of [390,1280]){
            await cdp('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<921});
            await load('#chest-pain');
            await evaluate(`(()=>{const p=[...document.querySelectorAll('#stage p')].find(e=>e.textContent.startsWith('The task is'));window.scrollTo({top:p.getBoundingClientRect().top+scrollY-document.querySelector('.topbar').getBoundingClientRect().bottom-5,behavior:'instant'});})()`);
            await wait(80);
            const result=await evaluate(`(()=>{
                const p=[...document.querySelectorAll('#stage p')].find(e=>e.textContent.startsWith('The task is')),node=p.firstChild,range=document.createRange();range.setStart(node,0);range.setEnd(node,1);
                const top=()=>range.getBoundingClientRect().top-document.querySelector('.topbar').getBoundingClientRect().bottom;
                const before=top(),y=scrollY;document.getElementById('toolsToggle').click();const opened=scrollY;
                document.getElementById('fontUp').click();const enlarged=top();document.getElementById('boldBtn').click();
                return {before,enlarged,bold:top(),openingShift:opened-y,hash:location.hash};
            })()`);
            assert.ok(Math.abs(result.openingShift)<2,JSON.stringify(result));assert.ok(Math.abs(result.enlarged-result.before)<2,width+' '+JSON.stringify(result));assert.ok(Math.abs(result.bold-result.before)<2,width+' '+JSON.stringify(result));assert.equal(result.hash,'#chest-pain');
            await evaluate(`document.getElementById('readingDone').click()`);await wait(40);
            assert.equal(await evaluate(`document.activeElement.id`),'toolsToggle');
        }
    } finally {await cdp('Emulation.setDeviceMetricsOverride',{...VIEWPORT,deviceScaleFactor:2,mobile:true});}
});

test('display panel contains keyboard focus and dismisses with Escape, close and backdrop',async t=>{
    if(!await ready(t))return;await load('#library');
    await evaluate(`document.getElementById('toolsToggle').click();document.getElementById('readingDone').focus();document.getElementById('readingDone').dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}))`);
    assert.equal(await evaluate(`document.activeElement.id`),'readingClose');
    await evaluate(`document.getElementById('readingClose').dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}))`);
    assert.equal(await evaluate(`document.activeElement.id`),'readingDone');
    await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
    await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await wait(40);
    assert.deepEqual(await evaluate(`({open:document.getElementById('readingPanel').open,lock:document.body.classList.contains('reading-panel-open'),focus:document.activeElement.id})`),{open:false,lock:false,focus:'toolsToggle'});
    await evaluate(`document.getElementById('toolsToggle').click();document.getElementById('readingClose').click()`);await wait(40);
    assert.equal(await evaluate(`document.getElementById('readingPanel').open`),false);
    await evaluate(`document.getElementById('toolsToggle').click()`);
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:10,y:10,button:'left',clickCount:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:10,y:10,button:'left',clickCount:1});await wait(40);
    assert.equal(await evaluate(`document.getElementById('readingPanel').open`),false);
});

test('display options fit short and narrow screens with every control reachable at maximum text size',async t=>{
    if(!await ready(t))return;
    try {
        for(const [width,height] of [[320,568],[390,844],[844,390],[1280,720]]){
            await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<921});await load('#chest-pain',200);
            const r=await evaluate(`(()=>{document.getElementById('toolsToggle').click();for(let i=0;i<5;i++)document.getElementById('fontUp').click();const p=document.getElementById('readingPanel'),box=p.getBoundingClientRect(),controls=[...p.querySelectorAll('button,a')],bad=controls.filter(e=>{const b=e.getBoundingClientRect();return b.width<43||b.height<43||b.left<box.left||b.right>box.right+1}).map(e=>e.id||e.textContent);document.getElementById('readingDone').scrollIntoView({block:'nearest'});const done=document.getElementById('readingDone').getBoundingClientRect();return {top:box.top,bottom:box.bottom,left:box.left,right:box.right,done:done.top>=box.top&&done.bottom<=box.bottom+1,scroll:getComputedStyle(p).overflowY,bad,selected:[...p.querySelectorAll('.accent-dot[aria-pressed="true"]')].map(e=>e.textContent.trim())};})()`);
            assert.ok(r.top>=-1&&r.bottom<=height+1&&r.left>=-1&&r.right<=width+1,JSON.stringify(r));assert.equal(r.done,true,JSON.stringify(r));assert.equal(r.scroll,'auto');assert.deepEqual(r.bad,[]);assert.deepEqual(r.selected,['Emerald']);
        }
    } finally {await cdp('Emulation.setDeviceMetricsOverride',{...VIEWPORT,deviceScaleFactor:2,mobile:true});}
});

test('general settings return to the previous reading route and scroll position',async t=>{
    if(!await ready(t))return;await load('#chest-pain~workup');
    const previousBack=await evaluate(`document.querySelector('#stage .back-btn').textContent`);
    await evaluate(`window.scrollBy({top:85,behavior:'instant'})`);await wait(80);const y=await evaluate(`scrollY`);
    await evaluate(`document.getElementById('toolsToggle').click();document.getElementById('readingSettings').click()`);await wait(100);
    assert.equal(await evaluate(`document.querySelector('.settings-return').textContent`),'Back to Chest Pain');
    assert.equal(await evaluate(`document.getElementById('readingPanel').open`),false);
    await evaluate(`document.querySelector('.settings-return').click()`);await wait(150);
    assert.equal(await evaluate(`location.hash`),'#chest-pain~workup');assert.ok(Math.abs(await evaluate(`scrollY`)-y)<2);
    assert.equal(await evaluate(`document.querySelector('#stage .back-btn').textContent`),previousBack);
});

test('reader severity menus dismiss with Escape and short phone popups remain reachable',async t=>{
    if(!await ready(t))return;await load('#chest-pain');
    await evaluate(`const menu=document.querySelector('.context-filters');menu.open=true;menu.querySelector('summary').focus();menu.querySelector('summary').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    assert.equal(await evaluate(`document.querySelector('.context-filters').open`),false);
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:568,deviceScaleFactor:1,mobile:true});
    try {
        await load('#library');await evaluate(`document.querySelector('.library-filters').querySelector('summary').scrollIntoView({block:'center'});document.querySelector('.library-filters').open=true`);await wait(80);
        const r=await evaluate(`(()=>{const p=document.querySelector('.patient-filter'),b=p.getBoundingClientRect();return {top:b.top,bottom:b.bottom,header:document.querySelector('.topbar').getBoundingClientRect().bottom,nav:document.querySelector('.ios-tabbar').getBoundingClientRect().top,scroll:getComputedStyle(p).overflowY}})()`);
        assert.ok(r.top>=r.header-1&&r.bottom<=r.nav+1,JSON.stringify(r));assert.equal(r.scroll,'auto');
    } finally {await cdp('Emulation.setDeviceMetricsOverride',{...VIEWPORT,deviceScaleFactor:2,mobile:true});}
});

test('dark appearance prints with dark ink on light clinical surfaces',async t=>{
    if(!await ready(t))return;await load('#chest-pain');
    await evaluate(`document.documentElement.setAttribute('data-theme','dark')`);
    await cdp('Emulation.setEmulatedMedia',{media:'print'});
    try {
        const colors=await evaluate(`['.sec-head','.dx-card','.personal-plan'].map(s=>{const c=getComputedStyle(document.querySelector(s));return {ink:c.color,bg:c.backgroundColor}})`);
        assert.ok(colors.every(c=>c.ink==='rgb(23, 43, 40)'),JSON.stringify(colors));
        assert.ok(colors.every(c=>c.bg!=='rgb(58, 31, 36)'),JSON.stringify(colors));
    } finally {await cdp('Emulation.setEmulatedMedia',{media:''});}
});

test('enlarged bold text fits the complete reading and learning flows at 320px',async t=>{
    if(!await ready(t))return;
    await cdp('Emulation.setDeviceMetricsOverride',{width:320,height:740,deviceScaleFactor:1,mobile:true});
    try {
        for(const route of ['#library','#learn~home','#learn~practice','#learn~case-resus','#learn~skills','#learn~progress','#ecg','#ecg-explorer','#ecg-culprit','#study~case-chest-pain','#search~chest','#shift~chest-pain','#chest-pain']){
            await load(route,200);await evaluate(`document.documentElement.style.setProperty('--type-scale','1.4');document.documentElement.setAttribute('data-weight','bold')`);
            const r=await evaluate(`({width:innerWidth,page:document.documentElement.scrollWidth,overs:[...document.querySelectorAll('#stage *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&getComputedStyle(e).position!=='absolute').slice(0,5).map(e=>e.className)})`);
            assert.ok(r.page<=r.width+1,route+' overflow: '+JSON.stringify(r));
        }
    } finally {await cdp('Emulation.setDeviceMetricsOverride',{...VIEWPORT,deviceScaleFactor:2,mobile:true});}
});

test('every route names itself in the document title',async t=>{
    if(!await ready(t))return;
    for(const [route,title] of [['#library','Library · The EM Pocket'],['#learn~home','Learn · The EM Pocket'],['#ecg-hub','ECG · The EM Pocket'],['#ecg-culprit','Cardiac Vector & POCUS Lab · The EM Pocket'],['#shift','Quick · The EM Pocket'],['#settings','Settings · The EM Pocket'],['#chest-pain','Chest Pain · The EM Pocket']]){
        await load(route,300);
        assert.equal(await evaluate(`document.title`),title,route);
    }
});

test('active library filters report one count and a reset that keeps progress',async t=>{
    if(!await ready(t))return;await load('#library');
    assert.equal(await evaluate(`!!document.querySelector('.library-filter-status')`),false);
    await evaluate(`document.querySelector('.chip[data-sev="critical"]').click()`);await wait(250);
    const r=await evaluate(`(function(){var s=document.querySelector('.library-filter-status');return {text:s.querySelector('span').textContent.replace(/\\s+/g,' ').trim(),reset:s.querySelector('[data-reset-library]').textContent.trim(),cards:document.querySelectorAll('.cp-card').length};})()`);
    assert.match(r.text,/^Filters · 1 active · \d+ topics$/);
    assert.equal(r.reset,'Reset filters');
    assert.ok(r.cards>=1);
    await evaluate(`document.querySelector('[data-reset-library]').click()`);await wait(300);
    assert.equal(await evaluate(`!!document.querySelector('.library-filter-status')`),false);
    assert.equal(await evaluate(`document.querySelector('.chip[data-sev="all"]').classList.contains('active')`),true);
});

test('search with no results keeps two clear paths out of the dead end',async t=>{
    if(!await ready(t))return;await load('#library');
    await evaluate(`(function(){var i=document.getElementById('searchInput');i.value='zzzzq';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(500);
    const r=await evaluate(`(function(){var p=document.querySelector('.results-pop');return {text:p.textContent,actions:[...p.querySelectorAll('[data-search-action]')].map(b=>b.textContent.trim())};})()`);
    assert.match(r.text,/No results for/);
    assert.deepEqual(r.actions,['Clear search','Browse library']);
    await evaluate(`document.querySelector('[data-search-action="clear"]').click()`);await wait(200);
    assert.equal(await evaluate(`document.getElementById('searchInput').value`),'');
    assert.match(await evaluate(`document.querySelector('.results-pop').textContent`),/blue lips[\s\S]*Wellens[\s\S]*HEART/);
});

test('answer feedback names the scenario rather than a bare verdict',async t=>{
    if(!await ready(t))return;await load('#learn~case-resus');
    await evaluate(`(function(){var c=window.EM_LEARNING_DATA.cases.filter(c=>c.id==='resus')[0];var id=c.steps[0].options.filter(o=>o.correct)[0].id;document.querySelector('[data-evolving-choice="'+id+'"]').click();})()`);await wait(400);
    const r=await evaluate(`(function(){var f=document.querySelector('.workspace-feedback');return {heading:f.querySelector('h3').textContent.trim(),padding:getComputedStyle(f).padding};})()`);
    assert.equal(r.heading,'Correct for this scenario');
    assert.ok(parseFloat(r.padding)>=16,'feedback padding '+r.padding);
});

test('offline state and print actions use the shared reference wording',async t=>{
    if(!await ready(t))return;await load('#settings');
    assert.match(await evaluate(`document.getElementById('offlineStatus').textContent.trim()`),/^(Core ready offline|Ready for offline use)/);
    assert.match(await evaluate(`document.querySelector('[data-offline-panel]').textContent`),/Recorded ECGs[\s\S]*(Ready offline|Not downloaded)/);
    assert.equal(await evaluate(`document.getElementById('searchInput').placeholder`),'Search topics, findings or ECGs');
    const print=await evaluate(`(function(){var b=[...document.querySelectorAll('[data-print]')].pop();return b?b.textContent.trim():'none';})()`);
    assert.equal(print,'Print / Save as PDF');
});

test('primary hover reads the tested token in both themes and every accent',async t=>{
    if(!await ready(t))return;await load('#library');
    for(const mode of ['light','dark'])for(const accent of ['emerald','ocean','violet','rose','amber','teal']){
        await evaluate(`document.documentElement.dataset.theme=${JSON.stringify(mode)};document.documentElement.dataset.accent=${JSON.stringify(accent)}`);
        const r=await evaluate(`(function(){
            var b=document.createElement('button');b.className='design-action primary';b.textContent='probe';
            b.setAttribute('style','position:fixed;top:60px;left:20px;z-index:2147483647');
            document.body.appendChild(b);
            var token=getComputedStyle(document.documentElement).getPropertyValue('--primary-hover').trim();
            var active=getComputedStyle(document.documentElement).getPropertyValue('--primary-active').trim();
            var on=getComputedStyle(document.documentElement).getPropertyValue('--on-fill').trim();
            /* @imported modules are not listed in document.styleSheets, so the
               cascade has to be walked through CSSImportRule as well. */
            var rule='';
            function walk(rules){
                for(var j=0;j<rules.length;j++){
                    var s=rules[j];
                    if(s.type===3&&s.styleSheet)walk(s.styleSheet.cssRules);
                    else if(s.cssRules)walk(s.cssRules);
                    if(s.selectorText&&/\\.design-action\\.primary:active/.test(s.selectorText)&&/var\\(--primary-active\\)/.test(s.cssText))rule='yes';
                }
            }
            for(var i=0;i<document.styleSheets.length;i++){try{walk(document.styleSheets[i].cssRules);}catch(e){}}
            var out={token:token,active:active,on:on,rule:rule};
            b.remove();return out;})()`);
        assert.match(r.token,/^#[0-9a-f]{6}$/,mode+'/'+accent+' hover token');
        assert.match(r.active,/^#[0-9a-f]{6}$/,mode+'/'+accent+' active token');
        assert.equal(r.rule,'yes',mode+'/'+accent+' active rule resolves to its token');
    }
});

test('Show more search results moves keyboard focus into the newly revealed results', async t => {
    if (!await ready(t)) return;
    await load('#search~pain');
    const result = await evaluate(`(()=>{const button=document.querySelector('[data-search-more]');const before=document.querySelectorAll('.search-result-card').length;if(button.hidden)return {before,available:false};button.focus();button.click();const cards=[...document.querySelectorAll('.search-result-card')];return {before,available:true,after:cards.length,focused:cards.indexOf(document.activeElement)};})()`);
    assert.ok(result.available, 'pain must produce enough real results for pagination');
    assert.ok(result.after > result.before);
    assert.equal(result.focused, result.before);
});

test('opening a case can be resumed before answering and while session storage is blocked', async t => {
    if (!await ready(t)) return;
    await load('#learn~home');
    const result=await evaluate(`(()=>{
        const original=Storage.prototype.setItem;
        Storage.prototype.setItem=function(key,value){if(key==='em-workspace-session-v1')throw Error('blocked');return original.call(this,key,value);};
        try{
            const c=window.EM_LEARNING_DATA.cases[0],stage=document.getElementById('stage');
            window.EM_LEARNING.mount(stage,'case-'+c.id);
            const session=window.EM_LEARNING.activeCase();
            window.POCKET_DESIGN.learn('home');
            const card=stage.querySelector('.design-continue');
            return {session,expected:c.id,text:card?.textContent,href:card?.querySelector('a').getAttribute('href')};
        }finally{Storage.prototype.setItem=original;}
    })()`);
    assert.equal(result.session.id,result.expected);
    assert.equal(result.session.index,0);
    assert.match(result.text,/Continue at decision 1 of/);
    assert.equal(result.href,'#learn~case-'+result.expected);
});

test('opening an unanswered case persists a valid resume session for reload', async t => {
    if (!await ready(t)) return;
    await load('#learn~home');
    /* Mark the current document so the reload can be proven to have happened:
       a no-op reload would silently test the same live document instead of
       persisted state, which is exactly the bug this test exists to catch. */
    await evaluate(`window.__t0=performance.timeOrigin`);
    const beforeT0=await evaluate(`window.__t0`);
    await reloadPage('#learn~home');
    const result=await evaluate(`(async()=>{
        const deadline=Date.now()+8000;
        while(!(window.EM_LEARNING_DATA && window.EM_LEARNING && document.getElementById('stage'))){
            if(Date.now()>=deadline)throw new Error('learning workspace did not publish within 8s');
            await new Promise(r=>setTimeout(r,25));
        }
        const c=window.EM_LEARNING_DATA.cases[0];
        window.EM_LEARNING.mount(document.getElementById('stage'),'case-'+c.id);
        return {id:c.id,reloaded:performance.timeOrigin!==${JSON.stringify(beforeT0)},stored:JSON.parse(sessionStorage.getItem('em-workspace-session-v1'))};
    })()`);
    assert.equal(result.reloaded,true,'the document must actually reload, not stay in place');
    assert.ok(result.stored, 'the session must be persisted before asserting on it');
    assert.equal(result.stored[result.id].index,0);
    assert.deepEqual(result.stored[result.id].answers,[]);
    await reloadPage('#learn~home');
    const resumed=await evaluate(`(async()=>{
        const deadline=Date.now()+8000;
        while(!(window.EM_LEARNING && window.EM_LEARNING_DATA)){
            if(Date.now()>=deadline)throw new Error('learning workspace did not resume within 8s');
            await new Promise(r=>setTimeout(r,25));
        }
        return window.EM_LEARNING.activeCase();
    })()`);
    assert.equal(resumed.id,result.id);
    assert.equal(resumed.index,0);
});

test('connection changes update Library and Settings without changing offline readiness', async t => {
    if (!await ready(t)) return;
    await load('#library');
    const result=await evaluate(`(()=>{
        const readiness=document.getElementById('offlineStatus').textContent;
        const original=Object.getOwnPropertyDescriptor(navigator,'onLine');
        try{
            Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
            window.dispatchEvent(new Event('offline'));
            const library=document.querySelector('[data-connection-status]').textContent;
            window.POCKET_DESIGN.settings();
            const settings=document.querySelector('[data-connection-status]').textContent;
            const offlineReadiness=document.getElementById('offlineStatus').textContent;
            Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>true});
            window.dispatchEvent(new Event('online'));
            return {readiness,library,settings,offlineReadiness,online:document.querySelector('[data-connection-status]').textContent};
        }finally{if(original)Object.defineProperty(navigator,'onLine',original);else delete navigator.onLine;}
    })()`);
    assert.match(result.library,/^Offline/);
    assert.match(result.settings,/^Offline/);
    assert.match(result.online,/^Online/);
    assert.equal(result.offlineReadiness,result.readiness);
});

test('startup performance exposes a usable library and defers recorded ECG evaluation', async t => {
    if (!await ready(t)) return;
    await load('#library');
    await cdp('Page.navigate', { url: baseUrl + '?perf=' + Date.now() + '#library' });
    const deadline=Date.now()+5000;
    while(!await evaluate(`!!document.querySelector('#presentationLibrary') && document.readyState==='complete'`)){
        assert.ok(Date.now()<deadline,'library becomes ready within five seconds');await wait(25);
    }
    const metrics=await evaluate(`(()=>{
        const nav=performance.getEntriesByType('navigation')[0];
        return {topics:document.querySelectorAll('#presentationLibrary button[data-id]').length,recordingsEvaluated:!!window.EM_ECG_RECORDINGS,
        domContentLoadedMs:Math.round(nav.domContentLoadedEventEnd),loadMs:Math.round(nav.loadEventEnd),
        scripts:performance.getEntriesByType('resource').filter(e=>e.initiatorType==='script').length};
    })()`);
    assert.equal(metrics.topics,100);
    assert.equal(metrics.recordingsEvaluated,false);
    t.diagnostic('Local unthrottled Chrome baseline (not physical-device timing): '+JSON.stringify(metrics));
});

test('recording download failure recovers after a user reload when the file is available',async t=>{
    if(!await ready(t))return;
    await load('#library');
    async function until(expression){
        const deadline=Date.now()+5000;
        while(!await evaluate(expression)){
            if(Date.now()>=deadline)assert.fail('recording view did not settle: '+await evaluate(`location.href+' '+document.getElementById('stage')?.textContent.slice(0,700)`));await wait(25);
        }
    }
    try{
        // Start with a fresh document so a previously evaluated module cannot mask failure.
        await cdp('Page.navigate', { url: baseUrl + '?fresh=' + Date.now() + '#library' });
        await until(`document.readyState==='complete' && !!document.querySelector('#presentationLibrary')`);
        await cdp('Network.enable');
        await cdp('Network.setBlockedURLs',{urls:['*ecg-recordings.js*']});
        await evaluate(`location.hash='learn~visual-recordings'`);
        await until(`!!document.querySelector('[data-recordings-reload]')`);
        assert.equal(await evaluate(`document.querySelector('[data-recordings-reload]').closest('[role="alert"]')!==null`),true);
        await cdp('Network.setBlockedURLs',{urls:[]});
        await evaluate(`document.querySelector('[data-recordings-reload]').click()`);
        await until(`!!document.querySelector('[data-recording-plot] svg')`);
        assert.equal(await evaluate(`!!document.querySelector('[data-recordings-reload]')`),false);
    }finally{await cdp('Network.setBlockedURLs',{urls:[]});}
});

test('pointer selection preserves header search focus and opens the selected result',async t=>{
 if(!await ready(t))return;
 await load('#library');
 await evaluate(`(()=>{const i=document.getElementById('searchInput');i.focus();i.value='chest pain';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 const deadline=Date.now()+5000;
 while(!await evaluate(`!!document.querySelector('.results-pop [data-id="chest-pain"]') && document.querySelector('.results-pop').style.display==='block'`)){
  if(Date.now()>=deadline)assert.fail(await evaluate(`location.hash+' '+document.getElementById('stage').textContent.slice(0,350)`));await wait(25);
 }
 const r=await evaluate(`(()=>{const b=document.querySelector('.results-pop [data-id="chest-pain"]');const e=new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerType:'touch'});b.querySelector('.r-title').dispatchEvent(e);const result={prevented:e.defaultPrevented,focused:document.activeElement.id};b.click();return result;})()`);
 assert.ok(r.prevented);assert.equal(r.focused,'searchInput');
 while(!await evaluate(`location.hash.split('~')[0]==='#chest-pain' && document.querySelector('#presentationTitle')?.textContent.includes('Chest Pain')`)){
  if(Date.now()>=deadline)assert.fail(await evaluate(`location.hash+' '+document.getElementById('stage').textContent.slice(0,350)`));await wait(25);
 }
});

test('repeated search reuses cached matches without exposing the cached result array',async t=>{
 if(!await ready(t))return;
 await load('#library');
 const r=await evaluate(`(()=>{const core=window.SEARCH_CORE,original=core.matches;let calls=0;core.matches=(...args)=>{calls++;return original(...args);};try{const first=window.EM_POCKET_UI.findSearchHits(' chest pressure '),count=first.length,initial=calls;first.length=0;const second=window.EM_POCKET_UI.findSearchHits('CHEST PRESSURE');return {count,initial,repeated:calls-initial,second:second.length};}finally{core.matches=original;}})()`);
 assert.ok(r.count>0);assert.equal(r.repeated,0);assert.equal(r.second,r.count);
});

test('topic journeys expose real practice and focused review links to the recorded activity',async t=>{
 if(!await ready(t))return;
 await load('#chest-pain');
 const links=await evaluate(`[...document.querySelectorAll('.topic-journey a')].map(a=>a.getAttribute('href'))`);
 assert.ok(links.includes('#study~case-chest-pain'));assert.ok(links.some(h=>h.startsWith('#ecg-explorer~')));
 await evaluate(`(()=>{const p=window.EM_LEARNING.progress();p.cases.resus={correct:1,total:3,runs:1,last:Date.now()};window.EM_LEARNING.saveProgress(p);window.STUDENT_LEARNING.rate('case:chest-pain','partly');location.hash='learn~review';})()`);
 const deadline=Date.now()+5000;
 while(!await evaluate(`document.querySelector('#stage h1')?.textContent==='Weak spots'`)){assert.ok(Date.now()<deadline);await wait(25);}
 const text=await evaluate(`document.getElementById('stage').textContent`);
 assert.match(text,/Self-rated: partly confident/);assert.match(text,/Latest completed attempt: 1 \/ 3/);
 assert.equal(await evaluate(`!!document.querySelector('#stage a[href="#learn~case-resus"]')`),true);
});

test('a touch tap on a header result navigates after the on-screen search focus transition',async t=>{
 if(!await ready(t))return;
 await load('#library');
 await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
 try{
  await evaluate(`(()=>{const i=document.getElementById('searchInput');i.focus();i.value='chest pain';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const deadline=Date.now()+5000;
  while(!await evaluate(`document.querySelector('.results-pop')?.style.display==='block'`)){assert.ok(Date.now()<deadline);await wait(25);}
  const point=await evaluate(`(()=>{const b=document.querySelector('.results-pop .res-item[data-id="chest-pain"]'),r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  while(!await evaluate(`location.hash.startsWith('#chest-pain') && !!document.querySelector('#presentationTitle')`)){assert.ok(Date.now()<deadline);await wait(25);}
 }finally{await cdp('Emulation.setTouchEmulationEnabled',{enabled:false});}
});

test('every presentation binds More, section shortcuts, accordions and recall controls',async t=>{
 if(!await ready(t))return;
 await load('#library');
 const problems=await evaluate(`(async()=>{
  const problems=[];let moreCount=0;
  for(const cp of window.CP_DATA){
   location.hash=cp.id;
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const stage=document.getElementById('stage');
   if(stage.querySelector('#presentationTitle')?.textContent!==cp.name){problems.push(cp.id+': route not rendered');continue;}
   if(cp.doseScope && stage.querySelector('[data-dose-scope]')?.textContent!==cp.doseScope)problems.push(cp.id+': missing dose scope');
   for(const button of stage.querySelectorAll('.sec-head')){
    const card=button.closest('.section-card');if(!card)continue;
    const before=card.classList.contains('closed');button.click();
    if(card.classList.contains('closed')===before)problems.push(cp.id+': accordion '+card.id);
    button.click();
   }
   for(const button of stage.querySelectorAll('.guided-levels [data-learning-focus]')){
    button.click();
    if(button.getAttribute('aria-pressed')!=='true' || !stage.querySelector('[data-focus-body]')?.textContent.trim())problems.push(cp.id+': learning depth '+button.dataset.learningFocus);
   }
   stage.querySelector('[data-learning-focus="core"]')?.click();
   for(const button of stage.querySelectorAll('[data-jump]')){
    const target=document.getElementById('section-'+button.dataset.jump);
    if(!target){problems.push(cp.id+': missing target '+button.dataset.jump);continue;}
    if(target.classList.contains('section-card'))target.classList.add('closed');button.click();
    if(target.classList.contains('closed') || !target.classList.contains('section-focus'))problems.push(cp.id+': inert shortcut '+button.className+' '+button.dataset.jump+' connected='+target.isConnected+' duplicates='+document.querySelectorAll('[id="'+target.id+'"]').length);
    if(button.classList.contains('crisis-more'))moreCount++;
   }
   for(const button of stage.querySelectorAll('.reveal-btn')){
    const answer=document.getElementById('recall-'+button.dataset.reveal);const before=answer.hidden;
    button.click();if(answer.hidden===before)problems.push(cp.id+': recall '+button.dataset.reveal);
   }
  }
  return {problems,moreCount,count:window.CP_DATA.length};
 })()`);
 assert.equal(problems.count,100);assert.ok(problems.moreCount>0);
 assert.deepEqual(problems.problems,[]);
});

test('main destinations and authored learning detail pages render without browser errors',async t=>{
 if(!await ready(t))return;
 await load('#library');
 const result=await evaluate(`(async()=>{
  const errors=[];const capture=e=>errors.push(e.message);window.addEventListener('error',capture);
  const routes=['library','learn~home','learn~tracks','learn~short','learn~practice','learn~visuals','learn~skills','learn~progress','learn~review','settings','ecg-hub','ecg','ecg-explorer','ecg-culprit','shift','calc',
   ...window.EM_LEARNING_DATA.modules.map(m=>'learn~module-'+m.id),...window.EM_LEARNING_DATA.cases.map(c=>'learn~case-'+c.id),
   'learn~visual-abg','learn~visual-lung','learn~visual-chest','learn~visual-ecg-pairs'];
  const failures=[];
  try{for(const route of routes){location.hash=route;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const stage=document.getElementById('stage'),h=stage.querySelector('h1');if(!h||!h.textContent.trim()||/This page is unavailable|could not open/.test(stage.textContent))failures.push(route);}}
  finally{window.removeEventListener('error',capture);}
  return {failures,errors,routes:routes.length};
 })()`);
 assert.ok(result.routes>=30);assert.deepEqual(result.failures,[]);assert.deepEqual(result.errors,[]);
});

test('More in Dont miss opens its section through a touch tap',async t=>{
 if(!await ready(t))return;
 await load('#chest-pain');
 await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
 try{
  const point=await evaluate(`(()=>{const s=document.getElementById('section-dont-miss');if(!s.classList.contains('closed'))s.querySelector('.sec-head').click();const b=document.querySelector('.crisis-more');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  const deadline=Date.now()+3000;
  while(!await evaluate(`!document.getElementById('section-dont-miss').classList.contains('closed')`)){assert.ok(Date.now()<deadline);await wait(25);}
  assert.equal(await evaluate(`document.getElementById('section-dont-miss').querySelector('.sec-head').getAttribute('aria-expanded')`),'true');
 }finally{await cdp('Emulation.setTouchEmulationEnabled',{enabled:false});}
});

test('search reaches newly indexed doses and formatted clinical notation at real sections',async t=>{
 if(!await ready(t))return;
 await load('#library');
 const r=await evaluate(`(()=>{const ui=window.EM_POCKET_UI;return {doses:ui.findSearchHits('nicardipine').filter(h=>h.target==='doses').map(h=>({id:h.cpId,scope:h.sub})),notation:ui.findSearchHits('spo2').length};})()`);
 assert.ok(r.doses.length>0);assert.ok(r.notation>0);
 const scoped=r.doses.find(h=>h.id==='chest-pain');assert.match(scoped.scope,/aortic dissection only/);
 await evaluate(`location.hash='chest-pain~doses'`);
 const deadline=Date.now()+5000;
 while(!await evaluate(`!!document.querySelector('#section-doses.section-focus')`)){assert.ok(Date.now()<deadline);await wait(25);}
 assert.equal(await evaluate(`document.querySelector('#section-doses .sec-head').getAttribute('aria-expanded')`),'true');
});

test('home review activities survive a missing optional ECG module without empty entries',async t=>{
 if(!await ready(t))return;
 await load('#learn~home');
 const r=await evaluate(`(async()=>{
  const saved=window.ECG_EXPLORER,errors=[];const capture=e=>errors.push(e.message);
  window.addEventListener('error',capture);
  try{
   window.STUDENT_LEARNING.rate('ecg:normal','again');window.STUDENT_LEARNING.rate('topic:chest-pain','partly');window.STUDENT_LEARNING.rate('topic:missing-topic','again');
   window.ECG_EXPLORER=undefined;location.hash='library';
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const section=document.querySelector('.weak-areas');return {errors,count:section?.querySelectorAll('li').length,text:section?.textContent};
  }finally{window.ECG_EXPLORER=saved;window.removeEventListener('error',capture);}
 })()`);
 assert.deepEqual(r.errors,[]);assert.equal(r.count,1);assert.match(r.text,/Chest Pain/);assert.match(r.text,/Activities to revisit \(1\)/);
});

test('weight calculator suggestions and View all search results have unique option IDs',async t=>{
 if(!await ready(t))return;
 await load('#library');
 await evaluate(`(()=>{const i=document.getElementById('searchInput');i.focus();i.value='5 kg';i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 const deadline=Date.now()+5000;
 while(!await evaluate(`!!document.querySelector('.results-pop .search-all') && document.querySelector('.results-pop')?.style.display==='block'`)){assert.ok(Date.now()<deadline);await wait(25);}
 const r=await evaluate(`(()=>{const options=[...document.querySelectorAll('.results-pop [role="option"]')];return {ids:options.map(o=>o.id),calculator:options[0].dataset.id};})()`);
 assert.equal(r.calculator,'calc');assert.equal(new Set(r.ids).size,r.ids.length);
});

test('expanded presentations render their teaching and scoped source dates on a phone viewport',async t=>{
 if(!await ready(t))return;
 await load('#library');
 const result=await evaluate(`(async()=>{
  const problems=[];
  for(const [id,review] of Object.entries(window.CLINICAL_EVIDENCE.topicReviews)){
   location.hash=id+'~references';
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const stage=document.getElementById('stage'),refs=document.getElementById('section-references');
   if(!stage.textContent.includes('Selected additions checked '+review.checked))problems.push(id+': review date');
   if(!stage.textContent.includes(review.scope))problems.push(id+': review scope');
   for(const key of review.sources){const url=window.CLINICAL_EVIDENCE.sources[key][1];if(![...refs.querySelectorAll('a')].some(a=>a.href===url))problems.push(id+': missing source '+key);}
   if(refs.classList.contains('closed'))problems.push(id+': closed reference destination');
   if(document.documentElement.scrollWidth>innerWidth+1)problems.push(id+': horizontal overflow');
   const cp=window.CP_DATA.find(c=>c.id===id);
   // History/exam split an authored label at the colon into a heading and paragraph.
   for(const field of ['history','exam']){
    const rows=[...stage.querySelectorAll('#section-'+field+' .cluster')].map(el=>{
     const h=el.querySelector('h3'),p=el.querySelector('p');return (h?h.textContent+': ':'')+(p?.textContent||'');
    });
    for(const line of cp[field])if(!rows.includes(line))problems.push(id+': missing '+field+': '+line);
   }
   for(const line of cp.pearls)if(!stage.textContent.includes(line))problems.push(id+': missing pearl');
   for(const group of cp.workup)for(const line of group[1])if(!stage.textContent.includes(line))problems.push(id+': missing workup');
  }
  return problems;
 })()`);
 assert.deepEqual(result,[]);
});

test('Oncology Emergencies is discoverable through the library filter and clinical search', async t => {
    if (!await ready(t)) return;
    await load('#library');
    const library = await evaluate(`(() => {
        const filter = Array.from(document.querySelectorAll('#stage select'))
            .find(select => Array.from(select.options).some(option => option.value === 'Oncology Emergencies'));
        filter.value = 'Oncology Emergencies';
        filter.dispatchEvent(new Event('change', { bubbles: true }));
        return Array.from(document.querySelectorAll('#stage .home-group .cp-card'), card => card.dataset.id);
    })()`);
    assert.deepEqual(library, [
        'neutropenic-sepsis', 'tumor-lysis-syndrome', 'metastatic-spinal-cord-compression',
        'hypercalcemia-of-malignancy', 'superior-vena-cava-syndrome', 'cancer-immunotherapy-toxicity'
    ]);
    const searchResult = await evaluate(`(() => {
        const hit = window.EM_POCKET_UI.findSearchHits('CAR-T fever')
            .find(hit => hit.cpId === 'cancer-immunotherapy-toxicity');
        return hit?.title;
    })()`);
    assert.equal(searchResult, 'CAR-T fever');
    await evaluate(`location.hash = 'metastatic-spinal-cord-compression~doses'`);
    const deadline = Date.now() + 5000;
    while (!await evaluate(`!!document.querySelector('#section-doses.section-focus')`)) {
        assert.ok(Date.now() < deadline, 'MSCC dose section did not open');
        await wait(25);
    }
    assert.match(await evaluate(`document.querySelector('#section-doses').textContent`), /16 mg daily/);
});

test('diagnosis guides open from differential cards in Full and Quick, and appear in search', async t => {
    if (!await ready(t)) return;
    const waitForTitle = async title => {
        const deadline = Date.now() + 5000;
        while (!await evaluate(`document.querySelector('#stage h1')?.textContent === ${JSON.stringify(title)}`)) {
            assert.ok(Date.now() < deadline, 'topic opens: ' + title);
            await wait(25);
        }
    };
    await load('#chest-pain~dont-miss');
    assert.equal(await evaluate(`document.querySelectorAll('#section-dont-miss .diagnosis-links a').length`), 6);
    await evaluate(`document.querySelector('#section-dont-miss a[href="#acute-coronary-syndrome"]').click()`);
    await waitForTitle('Acute Coronary Syndrome (ACS)');
    assert.ok(await evaluate(`!!document.querySelector('#section-see-also [data-id="chest-pain"]')`));
    await evaluate('history.back()');
    await waitForTitle('Chest Pain');
    assert.equal(await evaluate('location.hash'), '#chest-pain~dont-miss');
    await load('#shift~abdominal-pain');
    await evaluate(`document.querySelector('.shift-crit a[href="#acute-mesenteric-ischemia"]').click()`);
    await waitForTitle('Acute Mesenteric Ischemia');
    for (const [query, id] of [['ACS', 'acute-coronary-syndrome'], ['mesenteric ischemia', 'acute-mesenteric-ischemia']]) {
        assert.ok(await evaluate(`window.EM_POCKET_UI.findSearchHits(${JSON.stringify(query)})[0]?.cpId === ${JSON.stringify(id)}`), query);
    }
});

test('second-batch guides are discoverable from the diagnosis filter, differential and search', async t => {
    if (!await ready(t)) return;
    await load('#library');
    await evaluate(`(() => {
        const filter = document.getElementById('librarySystem');
        filter.value = 'Diagnosis guides';
        filter.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    assert.equal(await evaluate(`document.querySelectorAll('#presentationLibrary .cp-card').length`), 42);
    await load('#pelvic-pain~dont-miss');
    await evaluate(`document.querySelector('#section-dont-miss a[href="#ectopic-pregnancy"]').click()`);
    const deadline = Date.now() + 5000;
    while (await evaluate(`document.querySelector('#stage h1')?.textContent`) !== 'Ectopic Pregnancy') {
        assert.ok(Date.now() < deadline, 'ectopic pregnancy opens from pelvic pain');
        await wait(25);
    }
    for (const [query, id] of [['cholangitis', 'acute-cholangitis'], ['ovarian torsion', 'ovarian-torsion'], ['testicular torsion', 'testicular-torsion'], ['diverticulitis', 'acute-diverticulitis']]) {
        assert.equal(await evaluate(`window.EM_POCKET_UI.findSearchHits(${JSON.stringify(query)})[0]?.cpId`), id);
    }
});

test('dyspnea and shock differential guides open in Full and Quick and rank in search', async t => {
    if (!await ready(t)) return;
    for (const [route, selector, id, name] of [
        ['#dyspnea~dont-miss', '#section-dont-miss', 'copd-exacerbation', 'COPD Exacerbation'],
        ['#shift~shock', '.shift-crit', 'sepsis-and-septic-shock', 'Sepsis and Septic Shock']
    ]) {
        await load(route);
        await evaluate(`document.querySelector('${selector} a[href="#${id}"]').click()`);
        const deadline = Date.now() + 5000;
        while (await evaluate(`document.querySelector('#stage h1')?.textContent`) !== name) {
            assert.ok(Date.now() < deadline, name + ' opens from its differential');
            await wait(25);
        }
    }
    for (const [query, id] of [['acute asthma', 'acute-asthma-exacerbation'], ['septic shock', 'sepsis-and-septic-shock'], ['adrenal crisis', 'adrenal-crisis']]) {
        assert.equal(await evaluate(`window.EM_POCKET_UI.findSearchHits(${JSON.stringify(query)})[0]?.cpId`), id);
    }
});

test('neurologic diagnosis guides open from Headache and Seizures and rank in search', async t => {
    if (!await ready(t)) return;
    for (const [route, selector, id, name] of [
        ['#headache~dont-miss', '#section-dont-miss', 'aneurysmal-subarachnoid-hemorrhage', 'Aneurysmal Subarachnoid Hemorrhage (SAH)'],
        ['#shift~seizures', '.shift-crit', 'convulsive-status-epilepticus', 'Convulsive Status Epilepticus']
    ]) {
        await load(route);
        await evaluate(`document.querySelector('${selector} a[href="#${id}"]').click()`);
        const deadline = Date.now() + 5000;
        while (await evaluate(`document.querySelector('#stage h1')?.textContent`) !== name) {
            assert.ok(Date.now() < deadline, name + ' opens from its differential');
            await wait(25);
        }
    }
    for (const [query, id] of [['TIA', 'transient-ischemic-attack'], ['CVST', 'cerebral-venous-thrombosis'], ['bacterial meningitis', 'acute-bacterial-meningitis']]) {
        assert.equal(await evaluate(`window.EM_POCKET_UI.findSearchHits(${JSON.stringify(query)})[0]?.cpId`), id);
    }
});

test('spinal and urinary diagnosis guides open from differentials and rank in search', async t => {
    if (!await ready(t)) return;
    for (const [route, selector, id, name] of [
        ['#back-pain~dont-miss', '#section-dont-miss', 'cauda-equina-syndrome', 'Cauda Equina Syndrome (CES)'],
        ['#shift~flank-pain', '.shift-crit', 'infected-obstructed-kidney', 'Infected Obstructed Kidney (Obstructive Pyelonephritis)']
    ]) {
        await load(route);
        await evaluate(`document.querySelector('${selector} a[href="#${id}"]').click()`);
        const deadline = Date.now() + 5000;
        while (await evaluate(`document.querySelector('#stage h1')?.textContent`) !== name) {
            assert.ok(Date.now() < deadline, name + ' opens from its differential');
            await wait(25);
        }
    }
    for (const [query, id] of [['GBS', 'guillain-barre-syndrome'], ['myasthenic crisis', 'myasthenic-crisis'], ['spinal epidural abscess', 'spinal-epidural-abscess']]) {
        assert.equal(await evaluate(`window.EM_POCKET_UI.findSearchHits(${JSON.stringify(query)})[0]?.cpId`), id);
    }
});

test('reviewed metabolic and bleeding diagnosis guides open from relevant differential cards', async t => {
    if (!await ready(t)) return;
    for (const [route, selector, id, name] of [
        ['#hyperglycemia~dont-miss', '#section-dont-miss', 'diabetic-ketoacidosis', 'Diabetic Ketoacidosis (DKA)'],
        ['#shift~gib', '.shift-crit', 'acute-variceal-hemorrhage', 'Acute Variceal Hemorrhage']
    ]) {
        await load(route);
        await evaluate(`document.querySelector('${selector} a[href="#${id}"]').click()`);
        const deadline = Date.now() + 5000;
        while (await evaluate(`document.querySelector('#stage h1')?.textContent`) !== name) {
            assert.ok(Date.now() < deadline, name + ' opens from its differential');
            await wait(25);
        }
    }
    for (const [query, id] of [['HHS', 'hyperosmolar-hyperglycemic-state'], ['bleeding peptic ulcer', 'bleeding-peptic-ulcer']]) {
        assert.equal(await evaluate(`window.EM_POCKET_UI.findSearchHits(${JSON.stringify(query)})[0]?.cpId`), id);
    }
});
