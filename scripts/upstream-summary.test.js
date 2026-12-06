'use strict';

// node scripts/upstream-summary.test.js
const assert = require('assert');
const { message } = require('./upstream-summary');

const before = { categories: [{ name: 'Tools' }], repos: [{ url: 'https://github.com/a/one', categoryId: 'x' }, { url: 'https://github.com/a/gone', categoryId: 'x' }] };
const after = { categories: [{ name: 'Tools' }, { name: 'Games' }], repos: [{ url: 'https://github.com/a/one', categoryId: 'y' }, { url: 'https://github.com/b/new', categoryId: 'x' }] };

assert.strictEqual(message('57f23ccabc', 2, [{ status: 'M', path: 'json/repos-database.json' }], before, before), null,
  'statistics alone are nothing to take');

const text = message('57f23ccabc', 3, [
  { status: 'M', path: 'json/repos-database.json' }, { status: 'M', path: 'json/repos-config.json' },
  { status: 'A', path: 'assets/new.png' }, { status: 'M', path: 'index.html' }, { status: 'D', path: 'old.txt' },
], before, after);
assert.ok(text.startsWith('Sync with upstream nexgen999/main 57f23cc [skip ci]\n'), 'subject');
assert.ok(text.includes('3 upstream commits'), 'count');
assert.ok(text.includes('Repositories added (1): b/new'), 'added repository');
assert.ok(text.includes('Repositories removed (1): a/gone'), 'removed repository');
assert.ok(text.includes('Categories added: Games'), 'added category');
assert.ok(text.includes('moved to another category: a/one'), 'moved repository');
assert.ok(text.includes('Added: assets/new.png') && text.includes('Changed: index.html') && text.includes('Removed: old.txt'), 'files');
assert.ok(!text.includes('repos-database'), 'the generated file is not listed');
console.log('upstream-summary: ok');
