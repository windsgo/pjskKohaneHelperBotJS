import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { placeMapLabels, shouldAvoidMapLabelOverlap } from '../src/core/report/layout.js';

test('collision avoidance applies only to the fourth map bottom corners', () => {
  for (const site of [5, 6, 7]) assert.equal(shouldAvoidMapLabelOverlap(site, 30, 950, 1280, 1080), false);
  assert.equal(shouldAvoidMapLabelOverlap(8, 30, 950, 1280, 1080), true);
  assert.equal(shouldAvoidMapLabelOverlap(8, 1240, 950, 1280, 1080), true);
  assert.equal(shouldAvoidMapLabelOverlap(8, 640, 950, 1280, 1080), false);
  assert.equal(shouldAvoidMapLabelOverlap(8, 30, 500, 1280, 1080), false);
});

test('dense labels at both bottom corners avoid each other without moving their map anchors', () => {
  const labels = [
    { x: 28, y: 930, width: 46, height: 48 }, { x: 42, y: 938, width: 46, height: 48 },
    { x: 58, y: 946, width: 46, height: 48 }, { x: 70, y: 950, width: 46, height: 48 },
    { x: 1195, y: 930, width: 46, height: 48 }, { x: 1210, y: 938, width: 46, height: 48 },
    { x: 1224, y: 946, width: 46, height: 48 }, { x: 1240, y: 950, width: 46, height: 48 },
  ];
  const placed = placeMapLabels(labels, 1280, 1080);
  assert(placed.some(item => item.displaced));
  for (const [index, item] of placed.entries()) {
    assert.equal(item.x, labels[index]!.x);
    assert.equal(item.y, labels[index]!.y);
    assert(item.left >= 4 && item.left + item.width <= 1276);
    for (const other of placed.slice(index + 1)) {
      const horizontal = Math.min(item.left + item.width, other.left + other.width) - Math.max(item.left, other.left);
      const vertical = Math.min(item.top + item.height, other.top + other.height) - Math.max(item.top, other.top);
      assert(horizontal <= 0 || vertical <= 0, 'labels must not overlap');
    }
  }
});

test('fixed labels keep their original above-point layout while nearby movable labels avoid them', () => {
  const labels = [
    { x: 42, y: 930, width: 46, height: 48, movable: false },
    { x: 50, y: 935, width: 46, height: 48, movable: true },
  ];
  const placed = placeMapLabels(labels, 1280, 1080);
  assert.equal(placed[0]!.left, 19);
  assert.equal(placed[0]!.top, 881);
  assert.equal(placed[0]!.displaced, false);
  assert.equal(placed[1]!.displaced, true);
});
