import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { decodeFile } from '../src/core/decode/index.js';
import { buildReportModel } from '../src/core/report/model.js';

const root = process.env.SEKAI_REFERENCE_ROOT ?? process.cwd();
const capture = process.env.SEKAI_TEST_CAPTURE ?? `${root}/private/runtime/fixtures/demo.bin`;
test('sample capture decoding and report model', { skip: !existsSync(capture) }, async () => {
  const decoded = await decodeFile(capture);
  assert.equal(decoded.keyset, 'cn');
  assert.equal(decoded.inputBytes, 324656);
  assert.equal(Object.keys(decoded.data).length, 10);
  const model = buildReportModel(decoded.data, root);
  assert.deepEqual(model.sites.map(site => [site.id, site.total, site.counts.length]), [[5, 194, 15], [6, 167, 15], [7, 226, 12], [8, 74, 18]]);
  assert.equal(model.specialTotals['电池'], 5);
  assert.equal(model.specialTotals['钻石'], 1);
  assert.equal(model.weather.length, 4);
  assert.equal(model.visitors.length, 5);
});
