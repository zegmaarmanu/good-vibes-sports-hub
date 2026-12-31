import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, WATCH_COLOURS, usableAccent, contrastOnBlack, normalizeLook, cleanFont, watchFont, DEFAULT_LOOK } from '../src/look.js';

test('64 watch colours, every preset usable', () => {
  assert.equal(WATCH_COLOURS.length, 64);
  for (const [hex] of PRESETS) assert.ok(usableAccent(hex), hex);
  assert.ok(contrastOnBlack('#AAFF00') > 15);
});

test('dark or non-watch colours are refused', () => {
  assert.equal(usableAccent('#0000AA'), false);    // dark blue: too little contrast
  assert.equal(usableAccent('#123456'), false);    // not a watch colour
  assert.equal(usableAccent('#FF0000'), true);     // plain red just makes it
  assert.deepEqual(normalizeLook({ accent: '#000055', font: 'x' }), { accent: DEFAULT_LOOK.accent, font: 'x', font2: 'x' });   // saved before font2: one font for all
  assert.deepEqual(normalizeLook({ accent: '#FF5555', font: 'Oswald', font2: '' }), { accent: '#FF5555', font: 'Oswald', font2: '' });
  assert.equal(normalizeLook({ font: 'Oswald', font2: 'Inter<x>' }).font2, 'Interx');
  assert.equal(normalizeLook({ accent: '#ff5555' }).accent, '#FF5555');
});

test('font names are cleaned', () => {
  assert.equal(cleanFont(' Roboto  Slab"; } body{x '), 'Roboto Slab bodyx');
  assert.equal(cleanFont(null), '');
});

test('closest watch font per category', () => {
  assert.equal(watchFont('', null), 0);
  assert.equal(watchFont('Oswald', 'sans-serif'), 3);
  assert.equal(watchFont('Merriweather', 'serif'), 1);
  assert.equal(watchFont('JetBrains Mono', 'monospace'), 2);
  assert.equal(watchFont('Bebas Neue', 'sans-serif'), 3);
  assert.equal(watchFont('Barlow Condensed', 'sans-serif'), 3);
  assert.equal(watchFont('Inter', 'sans-serif'), 0);
});
