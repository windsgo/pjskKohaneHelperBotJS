import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { statusText } from '../src/bot/status.js';

test('status matches original detailed protocol and uptime fields', () => {
  assert.equal(statusText({ online: true, good: false, uptime: 3600 }, { app_name: 'NapCat', app_version: '4.18.42', platform: 'linux', arch: '64-bit', protocol_version: 'v11' }, 5, '', 3661),
    'khn_bot v1.0.0\nBot 运行时间：1小时 1分钟\nNapCat 信息（协议 v11）\n版本：4.18.42\n平台：linux (64-bit)\nNapCat 运行时间：1小时 0分钟\n在线：是｜运行正常：否');
});
test('status identifies protocol from WebSocket user agent when version API is unavailable', () => {
  assert.match(statusText({ online: true }, {}, 121, 'OpenQQ/0.5.0', 60), /^khn_bot v1.0.0\nBot 运行时间：0小时 1分钟\nOpenQQ 信息\n版本：未知\nBot 平台：[\s\S]*Bot 与 OpenQQ 连续连接：0小时 2分钟/);
});
