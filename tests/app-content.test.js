'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the actual pure renderer without starting the app or replacing its implementation.
const appSource = fs.readFileSync(path.join(__dirname, '../assets/app.js'), 'utf8');
const context = vm.createContext({ window: {} });
for (const name of ['esc', 'overviewHtml']) {
  const start = appSource.indexOf('\n    function ' + name + '(');
  assert.notEqual(start, -1, name + ' renderer exists');
  const end = appSource.indexOf('\n    function ', start + 1);
  vm.runInContext(appSource.slice(start, end), context);
}
vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/data.js'), 'utf8'), context);
const presentations = vm.runInContext('CP_DATA', context);

test('overview paragraphs preserve every presentation’s clinical text, including parentheses and closing quotes', () => {
  for (const cp of presentations) {
    const html = context.overviewHtml(cp);
    const prose = html.match(/<div class="ov-prose">([\s\S]*?)<\/div>/)[1];
    const rendered = prose.replace(/<\/p>/g, ' ').replace(/<p>/g, '')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const normalize = text => text.replace(/\s+/g, ' ').trim();
    assert.equal(normalize(rendered), normalize(cp.overview), cp.id);
  }
});

function bootWithTopics(topics, errors) {
  const ctx = vm.createContext({ window: { CP_DATA: topics }, console: { error: m => errors.push(m), warn() {} } });
  const dataBlock = appSource.slice(appSource.indexOf('    const REQUIRED_ARRAY_FIELDS'),
    appSource.indexOf('    /* ══════════ Phase 1'));
  const registry = appSource.slice(appSource.indexOf('    /* ══════════ Phase 1'),
    appSource.indexOf('    function announce('));
  vm.runInContext(dataBlock + registry +
    '\nreportBootContracts(); this.boot = window.EM_BOOT; this.kept = DATA.map(c => c.id);', ctx);
  return ctx;
}

test('a structurally invalid topic is named in EM_BOOT instead of vanishing silently', () => {
  const valid = presentations[0];
  const broken = { ...valid, id: 'broken-topic', dontMiss: 'not-an-array' };
  const errors = [];
  const ctx = bootWithTopics([valid, broken], errors);
  assert.deepEqual([...ctx.kept], [valid.id], 'the invalid topic stays excluded');
  assert.deepEqual([...ctx.boot.rejectedTopics], ['broken-topic'], 'the rejection is named');
  assert.equal(ctx.boot.ok, false, 'boot health reports the rejection');
  assert.ok(errors.some(m => m.includes('broken-topic')), 'the rejection is logged as an error');
});
test('the shipped topic data passes structural validation with no rejections', () => {
  const ctx = bootWithTopics(presentations, []);
  assert.equal(ctx.kept.length, presentations.length);
  assert.deepEqual([...ctx.boot.rejectedTopics], []);
});
