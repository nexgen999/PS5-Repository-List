'use strict';

// node scripts/zip-packages.test.js
const assert = require('assert');
const { classify, parseDirectory, findDirectory } = require('./zip-packages');

const f = (name, size = 10) => ({ name, size });

const app = classify([f('PPSA99575/'), f('PPSA99575/eboot.bin', 1000), f('PPSA99575/sce_sys/param.json'), f('PPSA99575/payloads/ps5-exporter.elf', 100)]);
assert.deepStrictEqual(app, { kind: 'app', title_id: 'PPSA99575', installed_size: 1110, elfs: ['PPSA99575/payloads/ps5-exporter.elf'] }, 'a homebrew app');
assert.strictEqual(classify([f('PPSA99575/eboot.bin'), f('PPSA99575/readme.txt')]), null, 'no param.json: no app');
assert.strictEqual(classify([f('app/eboot.bin'), f('app/sce_sys/param.json')]), null, 'the folder must be a title ID');
assert.strictEqual(classify([f('PPSA00001/eboot.bin'), f('PPSA00001/sce_sys/param.json'), f('PPSA00002/eboot.bin'), f('PPSA00002/sce_sys/param.json')]), null, 'two apps in one zip are left alone');
assert.deepStrictEqual(classify([f('bin/kstuff.elf', 5), f('README.md', 1)]), { kind: 'payloads', installed_size: 6, elfs: ['bin/kstuff.elf'] }, 'payloads inside');
assert.strictEqual(classify([f('tool.exe'), f('README.md')]), null, 'a PC tool is nothing');

// A zip made by hand: one central directory entry for "a/b.elf" (uncompressed size 7), then the end record.
const name = Buffer.from('a/b.elf');
const entry = Buffer.alloc(46 + name.length);
entry.writeUInt32LE(0x02014b50, 0);
entry.writeUInt32LE(7, 24);
entry.writeUInt16LE(name.length, 28);
name.copy(entry, 46);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(1, 10);
end.writeUInt32LE(entry.length, 12);
end.writeUInt32LE(100, 16);
assert.deepStrictEqual(findDirectory(Buffer.concat([Buffer.alloc(30), end])), { count: 1, size: entry.length, offset: 100 }, 'end record');
assert.deepStrictEqual(parseDirectory(entry, 1), [{ name: 'a/b.elf', size: 7 }], 'directory entry');
assert.strictEqual(findDirectory(Buffer.alloc(64)), null, 'no zip');
console.log('zip-packages: ok');
