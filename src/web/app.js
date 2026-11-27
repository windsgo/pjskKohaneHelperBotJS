const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const stamp = seconds => seconds == null ? '—' : new Date(seconds * 1000).toLocaleString('zh-CN', { hour12: false });
const converterRemaining = dueAt => {
  if (dueAt == null) return '未记录';
  const minutes = Math.ceil((dueAt * 1000 - Date.now()) / 60000);
  if (minutes <= 0) return '已到时间';
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
const converterCell = dueAt => dueAt == null ? tag('未记录') : `<span class="tag amber" data-converter-due="${dueAt}">${converterRemaining(dueAt)}</span>`;
const number = value => value == null ? '—' : value;
const tag = (label, tone = 'gray') => `<span class="tag ${tone}">${escape(label)}</span>`;
const panel = (title, content, subtitle = '') => `<section class="panel">${title ? `<div class="panel-head"><div><h2>${title}</h2>${subtitle ? `<div class="panel-sub">${subtitle}</div>` : ''}</div></div>` : ''}<div class="panel-body">${content}</div></section>`;
const line = (label, value) => `<div class="stat-line"><span>${label}</span><span>${value}</span></div>`;
const avatar = (name, kind = '') => `<div class="avatar ${kind}">${escape((name || '?').slice(0, 1))}</div>`;
const titles = { overview: ['运行概览', '连接状态、任务队列与快捷入口'], users: ['用户数据', '按 QQ 查看体力、转换器与未来新增的数据'], people: ['人员日志', '按用户查看已处理的指令、抓包和提醒'], groups: ['群聊设置', '每个群独立管理解析回复与自动撤回'], jobs: ['解析任务', '查看任务过程与缓存的输出图片'], settings: ['全局设置', '功能开关、在线报告和权限拥有者'], logs: ['运行日志', '结构化事件与等级筛选'], debug: ['OneBot 调试', '向已连接的协议端发送动作'] };
let health = { connected: false, uptimeSeconds: 0 };
let liveRefresh = null;
let autoRefreshing = false;

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
const post = (path, payload) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
const route = () => {
  const [page = 'overview', id] = location.hash.replace(/^#\/?/, '').split('/');
  return { page: Object.hasOwn(titles, page) ? page : 'overview', id: /^\d+$/.test(id || '') || /^[a-f0-9]{32}$/.test(id || '') ? id : null };
};
function notify(message, error = false) {
  const node = $('notice');
  if (node) node.innerHTML = `<div class="notice ${error ? 'error' : ''}">${escape(message)}</div>`;
}
async function refreshHealth() {
  try { health = await api('/api/health'); } catch { health = { connected: false, uptimeSeconds: 0 }; }
  $('connection').textContent = health.connected ? 'OneBot 已连接' : 'OneBot 未连接';
  $('connection').className = `connection ${health.connected ? 'ok' : 'bad'}`;
  $('sidebar-dot').className = `status-dot ${health.connected ? 'ok' : ''}`;
  $('sidebar-status').textContent = health.connected ? '协议端已连接' : '等待协议端连接';
}
async function render() {
  liveRefresh = null;
  await refreshHealth();
  const { page, id } = route(), [title, subtitle] = titles[page];
  $('nav').querySelectorAll('a').forEach(item => item.classList.toggle('active', item.dataset.page === page));
  $('title').textContent = title;
  $('subtitle').textContent = subtitle;
  $('crumb').textContent = id ? `${title} / 详情` : title;
  $('page-actions').innerHTML = id ? `<a class="button ghost" href="#/${page}">返回列表</a>` : '';
  try {
    const views = { overview, users: id ? () => userDetail(id) : userList, people: id ? () => personDetail(id) : peopleList, groups: id ? () => groupDetail(id) : groupList, jobs: id ? () => jobDetail(id) : jobList, settings, logs, debug };
    await views[page]();
  } catch (error) { $('content').innerHTML = `<div class="notice error">${escape(error.message)}</div>`; }
}

async function overview() {
  const [users, groups, jobs, settings] = await Promise.all([api('/api/users'), api('/api/groups'), api('/api/jobs'), api('/api/settings')]);
  const active = jobs.filter(job => !['completed', 'failed'].includes(job.state)).length;
  $('content').innerHTML = `<div class="metrics">
    <div class="metric-card ${health.connected ? 'green' : 'amber'}"><div class="metric-label">OneBot 连接</div><div class="metric-value">${health.connected ? '在线' : '离线'}</div><div class="metric-foot">反向 WebSocket /onebot/v11/ws</div></div>
    <div class="metric-card blue"><div class="metric-label">用户记录</div><div class="metric-value">${users.length}</div><div class="metric-foot">体力与转换器</div></div>
    <div class="metric-card"><div class="metric-label">已记录群聊</div><div class="metric-value">${groups.length}</div><div class="metric-foot">独立回复设置</div></div>
    <div class="metric-card ${active ? 'amber' : ''}"><div class="metric-label">进行中任务</div><div class="metric-value">${active}</div><div class="metric-foot">队列 ${health.queueLength ?? 0} · 历史 ${jobs.length}</div></div>
  </div><div class="split">${panel('服务状态', `${line('运行时间', `${Math.floor(health.uptimeSeconds / 3600)} 小时 ${Math.floor(health.uptimeSeconds % 3600 / 60)} 分钟`)}${line('群聊抓包解析', tag(settings.groupDecode ? '开启' : '关闭', settings.groupDecode ? 'green' : 'gray'))}${line('定时在线报告', tag(settings.heartbeat ? '开启' : '关闭', settings.heartbeat ? 'green' : 'gray'))}${line('报告目标群', escape(settings.heartbeatGroup || '未设置'))}<p class="section-note">本地页面与反向 WebSocket 共用端口。Node 版仍需在真实协议端完成最终验收。</p>`)}${panel('快捷入口', `<div class="quick-list"><a class="quick-link" href="#/users">用户数据 <span>→</span></a><a class="quick-link" href="#/people">人员日志 <span>→</span></a><a class="quick-link" href="#/groups">群聊设置 <span>→</span></a><a class="quick-link" href="#/jobs">解析任务 <span>→</span></a><a class="quick-link" href="#/logs">运行日志 <span>→</span></a></div>`)}</div>`;
}

async function userList() {
  const rows = await api('/api/users');
  const sorts = ['recent:desc', 'recent:asc', 'name:asc', 'name:desc', 'qq:asc', 'qq:desc', 'first:desc', 'first:asc'];
  const savedSort = localStorage.getItem('sekai-user-sort');
  $('content').innerHTML = `<section class="panel"><div class="panel-head"><div><h2>用户列表</h2><div class="panel-sub">${rows.length} 条记录 · 点击用户进入详情</div></div><div class="toolbar"><input class="search" id="search" placeholder="搜索昵称或 QQ 号"><select id="user-sort" aria-label="用户排序"><option value="recent:desc">最近交互 · 最新优先</option><option value="recent:asc">最近交互 · 最早优先</option><option value="name:asc">名称 · 升序</option><option value="name:desc">名称 · 降序</option><option value="qq:asc">QQ 号 · 从小到大</option><option value="qq:desc">QQ 号 · 从大到小</option><option value="first:desc">首次进入 · 最新优先</option><option value="first:asc">首次进入 · 最早优先</option></select><button class="button ghost" id="reload">刷新</button></div></div><div class="table-wrap" id="list"></div></section><div id="notice"></div>`;
  $('user-sort').value = sorts.includes(savedSort) ? savedSort : 'recent:desc';
  const draw = () => {
    const [key, direction] = $('user-sort').value.split(':');
    const filtered = rows.filter(row => `${row.qq} ${row.name || ''}`.toLowerCase().includes($('search').value.toLowerCase())).sort((a, b) => {
      if (key === 'name') {
        if (!a.name || !b.name) return a.name ? -1 : b.name ? 1 : a.qq - b.qq;
        const order = a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
        return (direction === 'asc' ? order : -order) || a.qq - b.qq;
      }
      const av = key === 'qq' ? a.qq : key === 'first' ? a.firstSeenAt : a.lastInteractionAt;
      const bv = key === 'qq' ? b.qq : key === 'first' ? b.firstSeenAt : b.lastInteractionAt;
      if (av == null || bv == null) return av == null ? (bv == null ? a.qq - b.qq : 1) : -1;
      return (direction === 'asc' ? av - bv : bv - av) || a.qq - b.qq;
    });
    $('list').innerHTML = filtered.length ? `<table><thead><tr><th>用户</th><th>体力</th><th>转换器剩余（小时:分钟）</th><th>最近有效交互</th><th>首次进入</th><th></th></tr></thead><tbody>${filtered.map(row => `<tr class="row-link" data-id="${row.qq}"><td><div class="identity">${avatar(row.name || String(row.qq))}<div><strong>${escape(row.name || '未获取名称')}</strong><small>QQ ${row.qq}</small></div></div></td><td>${row.estimated == null ? tag('未记录') : tag(`${row.estimated} / ${row.capacity}`, 'green')}</td><td>${converterCell(row.converterDueAt)}</td><td class="muted">${stamp(row.lastInteractionAt)}</td><td class="muted">${stamp(row.firstSeenAt)}</td><td class="arrow">›</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><strong>没有匹配的用户</strong>试试其他昵称或 QQ 号</div>';
    $('list').querySelectorAll('[data-id]').forEach(tr => tr.onclick = () => { location.hash = `#/users/${tr.dataset.id}`; });
  };
  $('search').oninput = draw; $('user-sort').onchange = () => { localStorage.setItem('sekai-user-sort', $('user-sort').value); draw(); }; $('reload').onclick = render; draw();
}

async function userDetail(id) {
  const user = (await api('/api/users')).find(row => String(row.qq) === id);
  if (!user) throw new Error('未找到此用户。');
  $('title').textContent = user.name || `QQ ${id}`;
  $('content').innerHTML = `<a class="back" href="#/users">← 返回用户列表</a>${panel('', `<div class="detail-hero">${avatar(user.name || id)}<div><h2>${escape(user.name || '未获取名称')}</h2><p>QQ ${id} · 名称更新 ${stamp(user.nameUpdatedAt)}</p></div><button class="button ghost" id="refresh-name">刷新名称</button></div>`)}<div class="detail-grid">
    ${panel('体力提醒', `${line('体力上限', number(user.capacity))}${line('当前估算', user.estimated == null ? '未记录' : `${user.estimated} / ${user.capacity}`)}${line('预计回满', stamp(user.fullAt))}${line('提醒回退群', number(user.staminaGroupId))}${line('半小时前提醒', user.halfSent ? '已发送' : '未发送')}${line('满体提醒', user.fullSent ? '已发送' : '未发送')}<form id="stamina-form" class="form-grid"><label class="field">上限<input name="capacity" type="number" min="1" max="999" required value="${user.capacity ?? ''}"></label><label class="field">当前体力<input name="current" type="number" min="0" value="${user.estimated ?? ''}"></label><label class="field">距下一点分钟<input name="minutes" type="number" min="1" max="30" placeholder="1–30"></label><label class="field">提醒回退群<input name="groupId" type="number" min="1" value="${user.staminaGroupId ?? ''}"></label><button class="button primary full">保存体力</button></form><p class="section-note">只设置上限时，当前体力与分钟都留空。修改当前体力时需填写距下一点恢复的分钟数。</p>`)}
    ${panel('转换器计时', `${line('剩余（小时:分钟）', user.converterDueAt == null ? '未记录' : `<span data-converter-due="${user.converterDueAt}">${converterRemaining(user.converterDueAt)}</span>`)}${line('完成时间', stamp(user.converterDueAt))}${line('提醒回退群', number(user.converterGroupId))}${line('半小时前提醒', user.converterHalfSent ? '已发送' : '未发送')}${line('完成提醒', user.converterDoneSent ? '已发送' : '未发送')}<form id="converter-form" class="form-grid"><label class="field">距完成小时<input name="hours" type="number" min="0.01" max="720" step="0.01" required placeholder="例如 22"></label><label class="field">提醒回退群<input name="groupId" type="number" min="1" value="${user.converterGroupId ?? ''}"></label><button class="button primary full">保存计时</button></form><p class="section-note">保存新计时会覆盖该用户之前的转换器时间。</p>`)}
  </div>${panel('更多用户数据', '<p class="subtle">未来新增的用户功能可在这里增加独立模块。</p>')}<div id="notice"></div>`;
  $('refresh-name').onclick = async () => { try { await post(`/api/users/${id}/refresh-name`, {}); await render(); } catch (error) { notify(error.message, true); } };
  for (const kind of ['stamina', 'converter']) $(`${kind}-form`).onsubmit = async event => {
    event.preventDefault(); const form = new FormData(event.target), groupId = form.get('groupId') === '' ? null : Number(form.get('groupId'));
    const payload = kind === 'stamina' ? { capacity: Number(form.get('capacity')), current: form.get('current') === '' ? null : Number(form.get('current')), minutes: form.get('minutes') === '' ? null : Number(form.get('minutes')), groupId } : { hours: Number(form.get('hours')), groupId };
    try { await post(`/api/users/${id}/${kind}`, payload); await render(); notify('已保存。'); } catch (error) { notify(error.message, true); }
  };
}

async function groupList() {
  const rows = await api('/api/groups');
  $('content').innerHTML = `<section class="panel"><div class="panel-head"><div><h2>群聊列表</h2><div class="panel-sub">${rows.length} 个群 · 每个群的设置独立保存</div></div><div class="toolbar"><input class="search" id="search" placeholder="搜索群名或群号"><button class="button ghost" id="reload">刷新</button></div></div><div class="table-wrap" id="list"></div></section>${panel('添加群聊', '<form id="new-group" class="form-grid"><label class="field">群号<input name="groupId" type="number" min="1" required placeholder="输入群号"></label><button class="button primary">添加并设置</button></form>')}<div id="notice"></div>`;
  const draw = () => {
    const filtered = rows.filter(row => `${row.group_id} ${row.name || ''}`.toLowerCase().includes($('search').value.toLowerCase()));
    $('list').innerHTML = filtered.length ? `<table><thead><tr><th>群聊</th><th>图片回复</th><th>自动撤回</th><th>名称更新时间</th><th></th></tr></thead><tbody>${filtered.map(row => `<tr class="row-link" data-id="${row.group_id}"><td><div class="identity">${avatar(row.name || String(row.group_id), 'group')}<div><strong>${escape(row.name || '未获取群名')}</strong><small>群 ${row.group_id}</small></div></div></td><td>${tag(row.reply === 'private' ? '私聊上传者' : '群聊', 'green')}</td><td>${tag(row.auto_recall ? '开启' : '关闭', row.auto_recall ? 'green' : 'gray')}</td><td class="muted">${stamp(row.name_updated_at)}</td><td class="arrow">›</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><strong>没有匹配的群聊</strong>可在下方输入群号添加</div>';
    $('list').querySelectorAll('[data-id]').forEach(tr => tr.onclick = () => { location.hash = `#/groups/${tr.dataset.id}`; });
  };
  $('search').oninput = draw; $('reload').onclick = render; draw();
  $('new-group').onsubmit = async event => { event.preventDefault(); const id = new FormData(event.target).get('groupId'); try { await post(`/api/settings/groups/${id}`, { reply: 'group', autoRecall: true }); location.hash = `#/groups/${id}`; } catch (error) { notify(error.message, true); } };
}

async function groupDetail(id) {
  const group = (await api('/api/groups')).find(row => String(row.group_id) === id);
  if (!group) throw new Error('未找到此群聊。');
  $('title').textContent = group.name || `群 ${id}`;
  $('content').innerHTML = `<a class="back" href="#/groups">← 返回群聊列表</a>${panel('', `<div class="detail-hero">${avatar(group.name || id, 'group')}<div><h2>${escape(group.name || '未获取群名')}</h2><p>群 ${id} · 名称更新 ${stamp(group.name_updated_at)}</p></div><button class="button ghost" id="refresh-name">刷新群名</button></div>`)}${panel('本群设置', `<form id="group-form"><div class="setting-row"><div><strong>图片回复方式</strong><p>解析后的五张图片发送到群里，或私聊上传者。</p></div><select name="reply"><option value="group" ${group.reply === 'group' ? 'selected' : ''}>群聊</option><option value="private" ${group.reply === 'private' ? 'selected' : ''}>私聊上传者</option></select></div><div class="setting-row"><div><strong>自动撤回抓包消息</strong><p>机器人有管理权限时，解析后撤回原群文件消息。</p></div><select name="autoRecall"><option value="true" ${group.auto_recall ? 'selected' : ''}>开启</option><option value="false" ${!group.auto_recall ? 'selected' : ''}>关闭</option></select></div><p style="margin-top:18px"><button class="button primary">保存本群设置</button></p></form>`)}<div id="notice"></div>`;
  $('refresh-name').onclick = async () => { try { await post(`/api/groups/${id}/refresh-name`, {}); await render(); } catch (error) { notify(error.message, true); } };
  $('group-form').onsubmit = async event => { event.preventDefault(); const form = new FormData(event.target); try { await post(`/api/settings/groups/${id}`, { reply: form.get('reply'), autoRecall: form.get('autoRecall') === 'true' }); await render(); notify('本群设置已保存。'); } catch (error) { notify(error.message, true); } };
}

async function jobList() {
  $('content').innerHTML = `<section class="panel"><div class="panel-head"><div><h2>解析任务</h2><div class="panel-sub" id="job-count">加载中…</div></div><div class="toolbar"><input class="search" id="job-search" placeholder="搜索任务号或文件名" aria-label="搜索任务号或文件名"><input class="search" id="job-qq" inputmode="numeric" placeholder="筛选 QQ 号" aria-label="筛选 QQ 号"><button class="button ghost" id="reload">刷新</button></div></div><div class="table-wrap" id="job-list"></div></section>`;
  let requestNumber = 0;
  const draw = async () => {
    const current = ++requestNumber;
    const task = $('job-search').value.trim(), qq = $('job-qq').value.trim();
    if (qq && !/^\d+$/.test(qq)) { $('job-count').textContent = 'QQ 号只能输入数字'; $('job-list').innerHTML = '<div class="empty">请输入有效的 QQ 号</div>'; return; }
    const query = new URLSearchParams();
    if (task) query.set('task', task);
    if (qq) query.set('qq', qq);
    try {
      const rows = await api(`/api/jobs${query.size ? `?${query}` : ''}`);
      if (current !== requestNumber) return;
      $('job-count').textContent = `显示 ${rows.length} 条任务${task || qq ? ' · 可组合筛选' : ' · 默认最近 100 条'}，点击查看详情`;
      $('job-list').innerHTML = rows.length ? `<table><thead><tr><th>文件 / 任务号</th><th>状态</th><th>上传者</th><th>来源</th><th>更新时间</th><th></th></tr></thead><tbody>${rows.map(row => `<tr class="row-link" data-id="${escape(row.id)}"><td><strong>${escape(row.filename || '未命名文件')}</strong><div class="subtle mono">${escape(row.id)}</div></td><td>${tag(row.state, row.state === 'completed' ? 'green' : row.state === 'failed' ? 'red' : 'amber')}</td><td><strong>${escape(row.user_name || '未获取名称')}</strong><div class="subtle">QQ ${escape(row.qq)}</div></td><td>${row.group_id ? `群 ${escape(row.group_id)}${row.group_name ? ` · ${escape(row.group_name)}` : ''}` : '私聊'}</td><td class="muted">${stamp(row.updated_at)}</td><td class="arrow">›</td></tr>`).join('')}</tbody></table>` : `<div class="empty"><strong>${task || qq ? '没有匹配的任务' : '暂无任务'}</strong>${task || qq ? '试试其他任务号、文件名或 QQ 号' : '收到抓包文件后会显示在这里'}</div>`;
      $('job-list').querySelectorAll('.row-link').forEach(tr => tr.onclick = () => { location.hash = `#/jobs/${tr.dataset.id}`; });
    } catch (error) { if (current === requestNumber) $('job-list').innerHTML = `<div class="notice error">${escape(error.message)}</div>`; }
  };
  let timer;
  $('job-search').oninput = $('job-qq').oninput = () => { clearTimeout(timer); timer = setTimeout(draw, 200); };
  $('reload').onclick = draw;
  liveRefresh = draw;
  await draw();
}

async function jobDetail(id) {
  const job = await api(`/api/jobs/${id}`);
  $('title').textContent = '任务详情';
  const names = [['overview', '总览'], ['site_5', '地图 5'], ['site_6', '地图 6'], ['site_7', '地图 7'], ['site_8', '地图 8']];
  $('content').innerHTML = `<a class="back" href="#/jobs">← 返回任务列表</a>${panel('任务信息', `${line('文件名', escape(job.filename))}${line('任务 ID', `<span class="mono">${escape(job.id)}</span>`)}${line('状态', tag(job.state, job.state === 'completed' ? 'green' : job.state === 'failed' ? 'red' : 'amber'))}${line('上传者', `${escape(job.user_name || '未获取名称')} · QQ ${escape(job.qq)}`)}${line('来源', job.group_id ? `群 ${escape(job.group_id)}${job.group_name ? ` · ${escape(job.group_name)}` : ''}` : '私聊')}${line('创建时间', stamp(job.created_at))}${line('更新时间', stamp(job.updated_at))}${job.error ? line('错误', escape(job.error)) : ''}`)}${panel('输出图片', `<div class="gallery" id="gallery"></div><p class="section-note" id="cache-note">检查图片缓存中…</p>`)}<div id="notice"></div>`;
  const gallery = $('gallery'); let count = 0;
  await Promise.all(names.map(async ([name, label]) => {
    const src = `/api/jobs/${id}/images/${name}.png`;
    try { const response = await fetch(src, { method: 'HEAD' }); if (!response.ok) return; count++; gallery.insertAdjacentHTML('beforeend', `<a href="${src}" target="_blank" rel="noopener"><figure><img src="${src}" alt="${label}" loading="lazy"><figcaption>${label} ↗</figcaption></figure></a>`); } catch { /* cache absent */ }
  }));
  $('cache-note').textContent = count ? `缓存中找到 ${count} 张图片，点击可查看原图。` : '图片缓存已清理，当前仅保留任务记录。';
}

async function settings() {
  const data = await api('/api/settings');
  const switchRow = (title, description, key, on) => `<div class="setting-row"><div><strong>${title}</strong><p>${description}</p></div><button class="switch ${on ? 'on' : ''}" data-key="${key}" data-enabled="${!on}" role="switch" aria-checked="${on}" aria-label="${title}"></button></div>`;
  $('content').innerHTML = `${panel('功能开关', `${switchRow('群聊烤森抓包解析', '关闭后不接收新的群文件解析任务。', 'group_decode', data.groupDecode)}${switchRow('定时在线报告', '定期向指定群发送协议端在线状态。', 'heartbeat_enabled', data.heartbeat)}`)}${panel('报告与权限', `<form id="config"><div class="form-grid"><label class="field">在线报告群号<input name="heartbeatGroup" type="number" min="0" required value="${data.heartbeatGroup}"></label><label class="field">报告间隔 · 分钟<input name="heartbeatMinutes" type="number" min="1" max="1440" required value="${data.heartbeatMinutes}"></label><label class="field full">全局设置权限拥有者 QQ 号<textarea name="owners" spellcheck="false">${data.owners.join('\n')}</textarea></label><button class="button primary full">保存设置</button></div></form><p class="section-note">群号填 0 可停止发送；权限拥有者每行填一个 QQ 号，至少保留一人。该列表决定谁能在 QQ 中修改全局开关。</p>`)}<div id="notice"></div>`;
  document.querySelectorAll('[data-key]').forEach(button => button.onclick = async () => { try { await post('/api/settings/global', { key: button.dataset.key, enabled: button.dataset.enabled === 'true' }); await render(); notify('设置已更新。'); } catch (error) { notify(error.message, true); } });
  $('config').onsubmit = async event => { event.preventDefault(); const form = new FormData(event.target); try { await post('/api/settings/config', { heartbeatGroup: Number(form.get('heartbeatGroup')), heartbeatMinutes: Number(form.get('heartbeatMinutes')), owners: String(form.get('owners')).split(/[\s,，]+/).filter(Boolean).map(Number) }); await render(); notify('全局设置已保存。'); } catch (error) { notify(error.message, true); } };
}

async function peopleList() {
  const rows = await api('/api/people');
  $('content').innerHTML = `<section class="panel"><div class="panel-head"><div><h2>人员操作记录</h2><div class="panel-sub">${rows.length} 位用户 · 指令、抓包任务与提醒</div></div><div class="toolbar"><input class="search" id="search" placeholder="搜索昵称或 QQ 号"><button class="button ghost" id="reload">刷新</button></div></div><div class="table-wrap" id="list"></div></section>`;
  const draw = () => {
    const filtered = rows.filter(row => `${row.qq} ${row.name || ''}`.toLowerCase().includes($('search').value.toLowerCase()));
    $('list').innerHTML = filtered.length ? `<table><thead><tr><th>人员</th><th>有效操作</th><th>最近时间</th><th></th></tr></thead><tbody>${filtered.map(row => `<tr class="row-link" data-id="${row.qq}"><td><div class="identity">${avatar(row.name || String(row.qq))}<div><strong>${escape(row.name || '未获取名称')}</strong><small>QQ ${row.qq}</small></div></div></td><td>${tag(`${row.actions} 条`, 'blue')}</td><td class="muted">${stamp(row.latest_at)}</td><td class="arrow">›</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><strong>暂无人员操作记录</strong>识别到有效指令或抓包任务后会显示</div>';
    $('list').querySelectorAll('[data-id]').forEach(tr => tr.onclick = () => { location.hash = `#/people/${tr.dataset.id}`; });
  };
  $('search').oninput = draw; $('reload').onclick = render; draw();
}

async function personDetail(id) {
  const rows = await api(`/api/people/${id}/actions`);
  const name = rows[0]?.user_name || `QQ ${id}`;
  $('title').textContent = name;
  const labels = { command: '指令', job_queued: '抓包已接收', job_completed: '解析完成', job_failed: '解析失败', stamina_reminder: '体力提醒', converter_reminder: '转换器提醒' };
  $('content').innerHTML = `<a class="back" href="#/people">← 返回人员列表</a>${panel('', `<div class="detail-hero">${avatar(name)}<div><h2>${escape(name)}</h2><p>QQ ${id} · 共 ${rows.length} 条记录</p></div></div>`)}<section class="panel"><div class="panel-head"><h2>操作时间线</h2></div><div class="panel-body"><div class="activity-list">${rows.length ? rows.map(row => `<div class="activity-item"><div class="activity-time">${stamp(row.created_at)}</div><div class="activity-body"><strong>${escape(labels[row.action] || row.action)}</strong><p>${escape(row.detail)}</p><div class="activity-meta">${row.group_id ? `群 ${row.group_id}${row.group_name ? ` · ${escape(row.group_name)}` : ''}` : '私聊'}${row.job_id ? ` · 任务 ${escape(row.job_id.slice(0, 8))}` : ''}</div></div></div>`).join('') : '<div class="empty">暂无操作记录</div>'}</div></div></section>`;
}

async function logs() {
  $('content').innerHTML = `<section class="panel"><div class="panel-head"><div><h2>今天的运行日志</h2><div class="panel-sub">最近 150 条事件，可按等级筛选</div></div><div class="toolbar"><select id="level" aria-label="日志等级"><option value="">全部等级</option><option value="debug">DEBUG</option><option value="info">INFO</option><option value="warn">WARN</option><option value="error">ERROR</option></select><button class="button ghost" id="reload">刷新</button></div></div><div class="panel-body"><div class="log-list" id="entries"></div></div></section>`;
  const draw = async () => { const level = $('level').value, rows = await api(`/api/logs${level ? `?level=${level}` : ''}`); $('entries').innerHTML = rows.length ? rows.reverse().map(row => `<div class="log-row ${escape(row.level)}"><span>${escape(row.time)}</span><span class="level">${escape(row.level)}</span><span>${escape(row.component)}</span><span class="message">${escape(row.message)}${row.qq || row.groupId ? `<small class="log-identity">${row.qq ? `QQ ${escape(row.qq)}${row.userName ? ` · ${escape(row.userName)}` : ''}` : ''}${row.groupId ? `　群 ${escape(row.groupId)}${row.groupName ? ` · ${escape(row.groupName)}` : ''}` : ''}</small>` : ''}</span></div>`).join('') : '<div class="empty"><strong>暂无匹配日志</strong>切换等级或稍后刷新</div>'; };
  $('level').onchange = draw; $('reload').onclick = draw; liveRefresh = draw; await draw();
}

async function debug() {
  $('content').innerHTML = `<div class="notice">调试动作会真实发送到当前连接的 OneBot 协议端。发送、撤回等动作可能改变 QQ 状态。</div>${panel('快捷动作', `<div class="toolbar"><button class="button ghost preset" data-action="get_status">查询状态</button><button class="button ghost preset" data-action="get_version_info">查询版本</button><button class="button ghost preset" data-action="get_login_info">查询账号</button><button class="button ghost preset" data-action="get_group_list">查询群列表</button></div>`)}${panel('发送动作', `<form id="debug-form" class="form-grid"><label class="field">Action<input id="action" required value="get_status"></label><label class="field full">Params JSON<textarea id="params" spellcheck="false">{}</textarea></label><button class="button primary full">发送 OneBot 请求</button></form><pre class="output" id="result">等待请求…</pre>`)}<div id="notice"></div>`;
  document.querySelectorAll('.preset').forEach(button => button.onclick = () => { $('action').value = button.dataset.action; $('params').value = '{}'; });
  $('debug-form').onsubmit = async event => { event.preventDefault(); try { $('result').textContent = '请求中…'; const result = await post('/api/onebot/action', { action: $('action').value, params: JSON.parse($('params').value) }); $('result').textContent = JSON.stringify(result, null, 2); } catch (error) { $('result').textContent = error.message; } };
}

window.addEventListener('hashchange', render);
async function refreshVisible(kind = 'timer') {
  if (document.hidden || autoRefreshing) return;
  const { page, id } = route();
  if (page === 'debug') return;
  if (document.querySelector('form[data-dirty="true"]')) return;
  if (kind === 'log' && page !== 'logs') return;
  if (kind === 'jobs' && !['jobs', 'overview'].includes(page)) return;
  if (kind === 'data' && !['overview', 'users', 'people', 'groups', 'settings'].includes(page)) return;
  if (id && document.activeElement?.matches('input, select, textarea')) return;
  if (page === 'settings' && document.activeElement?.matches('input, select, textarea')) return;
  autoRefreshing = true;
  try {
    if (liveRefresh && ((page === 'jobs' && !id) || page === 'logs')) { await liveRefresh(); return; }
    const saved = ['search', 'user-sort'].map(key => [key, $(key)?.value]);
    const focus = document.activeElement?.id;
    await render();
    for (const [key, value] of saved) if (value !== undefined && $(key)) { $(key).value = value; $(key).dispatchEvent(new Event(key === 'user-sort' ? 'change' : 'input')); }
    if (focus && $(focus)) $(focus).focus();
  } finally { autoRefreshing = false; }
}
let eventTimer;
const pendingEvents = new Set();
const events = new EventSource('/api/events');
events.onmessage = event => {
  let kind;
  try { kind = JSON.parse(event.data).kind; } catch { return; }
  pendingEvents.add(kind);
  clearTimeout(eventTimer);
  eventTimer = setTimeout(() => {
    const { page } = route();
    const relevant = page === 'jobs' ? pendingEvents.has('jobs') : page === 'logs' ? pendingEvents.has('log') : pendingEvents.has('data') || page === 'overview' && pendingEvents.has('jobs');
    pendingEvents.clear();
    if (relevant) void refreshVisible('timer');
  }, 300);
};
$('clock').textContent = new Date().toLocaleString('zh-CN', { hour12: false });
setInterval(() => { $('clock').textContent = new Date().toLocaleString('zh-CN', { hour12: false }); document.querySelectorAll('[data-converter-due]').forEach(item => { item.textContent = converterRemaining(Number(item.dataset.converterDue)); }); void refreshHealth(); }, 5000);
setInterval(() => { void refreshVisible(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshVisible(); });
document.addEventListener('input', event => { if (event.target.closest?.('form')) event.target.closest('form').dataset.dirty = 'true'; });
document.addEventListener('change', event => { if (event.target.closest?.('form')) event.target.closest('form').dataset.dirty = 'true'; });
await render();
