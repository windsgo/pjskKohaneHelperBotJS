import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { decodeFile } from '../src/core/decode/index.js';
import { buildReportModel } from '../src/core/report/model.js';
import { renderReport } from '../src/core/report/render.js';

const capture = process.env.SEKAI_TEST_CAPTURE ?? join(process.cwd(), 'private/runtime/fixtures/demo.bin');
test('independent assets render five report images at expected sizes', { skip: !existsSync(capture) }, async () => {
  const root = process.cwd();
  const decoded = await decodeFile(capture);
  const model = buildReportModel(decoded.data, root);
  const output = await mkdtemp(join(tmpdir(), 'sekai-render-'));
  try {
    const result = await renderReport(model, root, output, { mode: '1+4', format: 'png', dpi: 144 });
    assert.deepEqual(result.outputs, ['overview.png', 'site_5.png', 'site_6.png', 'site_7.png', 'site_8.png']);
    assert.deepEqual(result.totals, { 5: 194, 6: 167, 7: 226, 8: 74 });
    const overview = await sharp(join(output, 'overview.png')).metadata();
    assert.deepEqual([overview.width, overview.height], [1400, 1734]);
    for (const id of [5, 6, 7, 8]) {
      const map = await sharp(join(output, `site_${id}.png`)).metadata();
      assert.deepEqual([map.width, map.height], [1280, 1080]);
    }
    const combined = await renderReport(model, root, output, { mode: '1+1', format: 'webp' });
    assert.deepEqual(combined.outputs, ['overview.webp', 'maps.webp']);
    const maps = await sharp(join(output, 'maps.webp')).metadata();
    assert.deepEqual([maps.width, maps.height], [2560, 2160]);
    const stitched = await renderReport(model, root, output, { mode: 'stitched', format: 'jpg' });
    assert.deepEqual(stitched.outputs, ['report.jpg']);
    const full = await sharp(join(output, 'report.jpg')).metadata();
    assert.equal(full.width, 1280);
    assert(full.height! > 4320);
    const identified = await renderReport(model, root, output, { mode: '1+1', format: 'png', source: { senderQq: 123456789, senderName: '测试发送者', filename: '[428] response_mkcn.com_mysekai' } });
    assert.equal(identified.height, 1804);
    assert.equal((await sharp(join(output, 'overview.png')).metadata()).height, 1804);
  } finally { await rm(output, { recursive: true, force: true }); }
});
