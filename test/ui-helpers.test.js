const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'ui.js'), 'utf8');
const context = { window: {}, document: {} };
vm.runInNewContext(source, context);
const UI = context.window.OpenPOSUI;

test('CSV parsing handles quotes, embedded commas, newlines and a BOM', () => {
  const rows = UI.parseCsv('﻿name,price\r\n"Cheese, aged",4.5\n"Say ""hi""",1\n"Two\nlines",2\n\n');
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [
    ['name', 'price'],
    ['Cheese, aged', '4.5'],
    ['Say "hi"', '1'],
    ['Two\nlines', '2']
  ]);
  const objects = UI.csvToObjects('Name , Price\nTea,1.75');
  assert.equal(objects[0].name, 'Tea');
  assert.equal(objects[0].price, '1.75');
});

test('CSV output quotes special characters and neutralises spreadsheet formulas', () => {
  const csv = UI.toCsv([['name', 'note'], ['Cheese, aged', '=HYPERLINK("x")'], ['Refund', -5], ['Plain', '@cmd']]);
  assert.equal(csv, 'name,note\r\n"Cheese, aged","\'=HYPERLINK(""x"")"\r\nRefund,-5\r\nPlain,\'@cmd');
  assert.deepEqual(JSON.parse(JSON.stringify(UI.parseCsv(csv)[1])), ['Cheese, aged', '\'=HYPERLINK("x")']);
});

test('totals clamp discount and tax and round to cents', () => {
  const items = [{ price: 0.1, qty: 3 }, { price: 19.99, qty: 1 }];
  const totals = UI.computeTotals(items, '10', '7.5');
  assert.equal(totals.subtotal, 20.29);
  assert.equal(totals.discountAmount, 2.03);
  assert.equal(totals.taxAmount, 1.37);
  assert.equal(totals.total, 19.63);
  assert.equal(UI.computeTotals(items, '150', 0).total, 0, 'discount above 100% is clamped');
  assert.equal(UI.computeTotals(items, '-50', 0).total, 20.29, 'negative discount is ignored');
});

test('report dates are parsed as local calendar days', () => {
  const start = UI.parseLocalDate('2026-03-05');
  const end = UI.parseLocalDate('2026-03-05', true);
  assert.equal(start.getDate(), 5);
  assert.equal(start.getHours(), 0);
  assert.equal(end.getHours(), 23);
  assert.equal(UI.parseLocalDate('not a date'), null);
});
