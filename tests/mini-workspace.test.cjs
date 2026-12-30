// node --test tests/mini-workspace.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { compileFunction } = require('node:vm');

// Native mini-program files use CommonJS even though the parent Vite project uses ESM.
function runtime(recorder) {
  const requirePlugin = () => ({ getRecordRecognitionManager: () => recorder });
  const modules = new Map();
  const routes = [];
  const requests = [];
  const storage = new Map();
  const effects = [];
  const navigate = ({ url, success }) => { routes.push(url); success?.(); };
  const wx = {
    setNavigationBarTitle() {},
    getRandomValues({ length, success }) { success({ randomValues: Uint8Array.from(randomBytes(length)).buffer }); },
    showModal: async () => ({ confirm: true }),
    reLaunch: navigate, redirectTo: navigate, switchTab: navigate, navigateTo: navigate,
    navigateBack: () => routes.push('back'), showToast() {},
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    request(options) {
      requests.push(options);
      let data = { id: 42 };
      if (options.url.endsWith('/auth/wecom-login/')) {
        data = options.method === 'GET' ? { enabled: true } : {
          token: 'test-session', subject: 'advisor:1', store_id: 1, auth_version: 1, user: { role: 'advisor' },
        };
      }
      options.success({ statusCode: 200, data });
    },
    scanCode({ success }) { effects.push('camera'); success({ result: 'sample' }); },
    qy: {
      login({ success }) { effects.push('qy.login'); success({ code: 'sample' }); },
      openEnterpriseChat() { effects.push('chat'); },
    },
    showActionSheet({ success }) { success({ tapIndex: 0 }); },
  };
  function load(file) {
    if (!modules.has(file)) {
      const def = { exports: {} };
      const run = compileFunction(readFileSync(file + '.js', 'utf8'), ['module', 'require', 'wx', 'Page', 'requirePlugin']);
      run(def, ref => load(path.resolve(path.dirname(file), ref)), wx, page => { def.exports = page; }, requirePlugin);
      modules.set(file, def.exports);
    }
    return modules.get(file);
  }
  const root = path.resolve(__dirname, '../miniprogram');
  async function page(name, query = {}, entry = 'index') {
    const def = load(path.join(root, 'pages', name, entry));
    const p = { ...def, data: structuredClone(def.data), setData(data) { Object.assign(this.data, data); } };
    await p.onLoad?.(query);
    await p.onShow?.();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!p.data.error, p.data.error);
    return p;
  }
  async function signIn() {
    const requestStart = requests.length;
    const effectStart = effects.length;
    const routeStart = routes.length;
    const login = await page('login');
    login.changeConsent({ detail: { value: ['accepted'] } });
    await login.retry();
    requests.splice(requestStart);
    effects.splice(effectStart);
    routes.splice(routeStart);
  }
  return { wx, page, signIn, routes, requests, storage, effects, events: load(path.join(root, 'lib/event-navigation')), crm: load(path.join(root, 'lib/crm')) };
}

test('免登录体验可建档、筛选、跟进、签到，退出即重置，全程不连接 CRM、企微或相机', async () => {
  const { page, routes, requests, storage, effects, crm } = runtime();
  await page('workbench');
  assert.equal(routes.pop(), '/pages/login/index');
  (await page('login')).startDemo();
  assert.equal(routes.pop(), '/pages/workbench/index');
  const home = await page('workbench');
  assert.equal(home.data.stats, null);
  home.openPerformance();
  assert.deepEqual(routes, []);
  const member = await page('customer', { id: '1' });
  assert.deepEqual(member.data.tabs.map(tab => tab.label), ['概览', '消费', '服务', '活动', '礼物']);
  assert.deepEqual(member.data.profile.events, []);
  await assert.rejects(home.api('unsupported/'));
  await assert.rejects(crm.api('customers/'));
  const form = await page('new-customer');
  form.toggleIntent({ currentTarget: { dataset: { intent: '婚戒' } } });
  await form.save({ detail: { value: { name: form.data.sampleName, phone: form.data.samplePhone } } });
  assert.equal(routes.pop(), '/pages/customer/index?id=4');
  const list = await page('customers');
  assert.equal(list.data.count, 4);
  list.setData({ filter: 'prospect', term: '顾' });
  await list.load();
  assert.deepEqual(list.data.rows.map(row => row.id), [4]);
  const profile = await page('customer', { id: '4' });
  assert.equal(profile.data.profile.tags[0].name, '婚戒');
  await profile.chat();
  const archive = readFileSync(path.join(__dirname, '../miniprogram/pages/customer/index.wxml'), 'utf8');
  const route = archive.match(/url="([^"]+)">记录跟进<\/navigator>/)?.[1];
  assert.ok(route, '客户档案底部应有记录跟进入口');
  const target = new URL(route.replace('{{id}}', profile.data.id), 'https://example.test');
  assert.equal(target.pathname, '/pages/contact/index');
  const contact = await page('contact', Object.fromEntries(target.searchParams));
  assert.equal(contact.data.recordOnly, true);
  assert.equal(contact.data.canChat, false);
  await contact.chat();
  contact.editNote({ detail: { value: '已约到店' } });
  await contact.save();
  await profile.load();
  assert.equal(profile.data.profile.timeline[0].title, '已约到店');
  const events = await page('events');
  await events.scanAndRedeem();
  assert.equal(events.data.selected.counts.attended, 1);
  await member.load();
  assert.deepEqual(member.data.profile.events.map(event => event.status), ['attended']);
  assert.match(member.data.profile.events[0].date, /^活动时间 \d{4}-\d{2}-\d{2}/);
  const account = await page('account');
  assert.equal(account.data.stats.prospects, 2);
  await account.logout();
  assert.equal(crm.isDemo(), false);
  assert.equal(storage.size, 0);
  (await page('login')).startDemo();
  assert.equal((await page('customers')).data.count, 3);
  assert.equal((await page('events')).data.selected.counts.confirmed, 1);
  assert.deepEqual(requests, []);
  assert.deepEqual(effects, []);
});

test('退出后员工登录仍需授权，建档需要同意并以 POST 提交', async () => {
  const { page, requests, crm, signIn } = runtime();
  (await page('login')).startDemo();
  const demo = await page('customers');
  await crm.signOut();
  await signIn();
  await demo.load();
  const form = await page('new-customer');
  const event = { detail: { value: { name: '示例', phone: '00000000000', salutation: '先生', notes: '到店咨询' } } };
  await form.save(event);
  assert.equal(requests.length, 0);
  form.changeConsent({ detail: { value: ['agreed'] } });
  form.setData({ source: 1, budget: 2, chosen: { 珍珠: true } });
  await form.save(event);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].header.Authorization, 'Bearer test-session');
  assert.equal(requests[0].method, 'POST');
  assert.ok(requests[0].url.endsWith('/api/ba/mini/customers/'));
  assert.deepEqual(requests[0].data, {
    phone: '00000000000', surname: '示例', salutation: 'mr', note: '到店咨询',
    source: 'walk_in', budget: '50k_100k', intents: ['pearl'],
  });
  assert.equal(form.data.customerId, 42);
});

test('SA 代客签到、预约、编辑备注，体验数据只在本次会话生效', async () => {
  const { page, requests } = runtime();
  (await page('login')).startDemo();
  const events = await page('events');
  const detail = await page('event-guest', { eventId: 1, guestId: 1 });
  detail.openConfirmation({ currentTarget: { dataset: { action: 'check-in' } } });
  detail.confirmConsent({ detail: { value: ['yes'] } });
  await detail.submitConfirmation();
  await events.onShow();
  assert.equal(events.data.visible[0].status, 'attended');
  const customer = await page('customer', { id: '1' });
  await customer.toggleBooking();
  customer.pickSlot({ detail: { value: '0' } });
  await customer.book();
  assert.match(customer.data.bookingMessage, /预约成功/);
  assert.match(customer.data.profile.timeline[0].title, /到店鉴赏/);
  assert.equal(customer.data.savedNote, '偏好简约款式。');
  customer.startNoteEdit();
  customer.editNote({ detail: { value: '优先电话联系' } });
  await customer.saveNote();
  await customer.load();
  assert.match(customer.data.noteHeader, / · 体验顾问$/);
  assert.equal(customer.data.draft, '优先电话联系');
  assert.equal(requests.length, 0);
});

test('语音转写追加到草稿，失败或离开页面时不覆盖原文', async () => {
  const recorder = { start() {}, stop() {} };
  const { page } = runtime(recorder);
  (await page('login')).startDemo();
  const customer = await page('customer', { id: '2' });
  customer.startNoteEdit();
  assert.equal(customer.data.draft, '');
  customer.editNote({ detail: { value: '周末' } });
  customer.dictate();
  recorder.onError();
  assert.equal(customer.data.draft, '周末');
  customer.dictate();
  customer.dictate();
  recorder.onStop({ result: '到店' });
  assert.equal(customer.data.draft, '周末到店');
  assert.equal(customer.data.customer.notes, undefined);
  customer.dictate();
  customer.onHide();
  const other = await page('customer', { id: '1' });
  other.startNoteEdit();
  other.dictate();
  recorder.onStop({ result: '延迟返回' });
  assert.equal(customer.data.draft, '周末到店');
  assert.equal(other.data.draft, '偏好简约款式。');
});

test('客户备注默认只读，编辑回填正文，支持取消、刷新及失败重试', async () => {
  const { page, wx } = await advisorRuntime();
  const submitted = [];
  let notes = '2026-12-26 13:00 · zongji\n好搞笑啊\n\n第二段';
  let failSave = true;
  wx.request = ({ url, data, success }) => {
    const route = new URL(url).pathname;
    if (route.endsWith('/notes/')) {
      submitted.push(data);
      if (failSave) return success({ statusCode: 500, data: {} });
      notes = '2026-12-26 13:10 · zongji\n' + data.note;
      return success({ statusCode: 200, data: { notes } });
    }
    const responses = {
      '/api/customers/42/': { id: 42, name: '示例客户', notes },
      '/api/customers/42/profile/': { summary: {}, tags: [], purchases: [], services: [], timeline: [] },
      '/api/ba/mini/customers/42/portrait/': {},
    };
    assert.ok(Object.hasOwn(responses, route), '意外的档案请求 ' + route);
    success({ statusCode: 200, data: responses[route] });
  };
  const customer = await page('customer', { id: '42' });
  assert.equal(customer.data.noteHeader, '2026-12-26 13:00 · zongji');
  assert.equal(customer.data.editingNote, false);
  customer.editNote({ detail: { value: '只读时的输入' } });
  assert.equal(customer.data.draft, '好搞笑啊\n\n第二段');
  customer.startNoteEdit();
  assert.equal(customer.data.editingNote, true);
  assert.equal(customer.data.draft, '好搞笑啊\n\n第二段');
  await customer.saveNote();
  assert.deepEqual(submitted, []);

  customer.editNote({ detail: { value: '未保存的修改' } });
  customer.cancelNoteEdit();
  assert.equal(customer.data.editingNote, false);
  assert.equal(customer.data.draft, '好搞笑啊\n\n第二段');
  assert.deepEqual(submitted, []);

  customer.startNoteEdit();
  customer.editNote({ detail: { value: '更新后的正文' } });
  await customer.load();
  await customer.saveNote();
  assert.notEqual(customer.data.feedback, '备注已保存。');
  assert.equal(customer.data.editingNote, true);
  assert.equal(customer.data.draft, '更新后的正文');
  assert.equal(customer.data.savedNote, '好搞笑啊\n\n第二段');

  failSave = false;
  await customer.saveNote();
  assert.deepEqual(submitted, [{ note: '更新后的正文' }, { note: '更新后的正文' }]);
  assert.equal(customer.data.noteHeader, '2026-12-26 13:10 · zongji');
  assert.equal(customer.data.draft, '更新后的正文');
  assert.equal(customer.data.savedNote, customer.data.draft);
  assert.equal(customer.data.editingNote, false);
  assert.equal(customer.data.feedback, '备注已保存。');
});

test('按场次开放报名和签到，旧活动保持只读，办理页不会切换到其他活动', async () => {
  const { page, crm, routes } = runtime();
  crm.startDemo();
  routes.length = 0;
  const now = Date.now();
  const today = Date.parse(new Date(now + 8 * 3600000).toISOString().slice(0, 10) + 'T00:00:00+08:00');
  const activities = [
    { id: 40, name: '明天的活动', starts_at: new Date(today + 86400000).toISOString(), status: 'open', closed: true },
    { id: 41, name: '今天的活动', starts_at: new Date(today).toISOString(), status: 'open' },
    { id: 42, name: '昨天的活动', starts_at: new Date(today - 86400000).toISOString(), status: 'open' },
    { id: 43, name: '关闭的活动', starts_at: new Date(today).toISOString(), status: 'closed' },
  ].map(row => ({ ...row, guests: [] }));
  const events = await page('events');
  events.api = async () => activities;
  const action = (name) => ({ currentTarget: { dataset: { mode: name } } });
  const select = value => events.selectEvent({ detail: { value } });
  await events.load();
  assert.equal(events.data.selected.id, 41);
  assert.deepEqual(events.data.activityChoices.map(label => label.split(' · ')[0]), activities.map(row => row.name));
  select(activities.length);
  assert.equal(events.data.selected.id, 41);
  assert.equal(events.data.operations, '');
  select(0);
  events.showOperations('current');
  assert.equal(events.data.selected.statusLabel, '回执已截止');
  await events.openAssistance(action('walk'));
  assert.equal(routes.length, 0);
  await events.openAssistance(action('register'));
  assert.equal(routes.length, 0);
  await select(1);
  events.showOperations('current');
  assert.equal(events.data.selected.statusLabel, '活动当天');
  await events.openAssistance(action('register'));
  assert.equal(routes.length, 0);
  await events.openAssistance(action('walk'));
  assert.match(routes.pop(), /mode=walk&eventId=41&eventName=/);
  for (const index of [2, 3]) {
    await select(index);
    events.showOperations('current');
    assert.equal(events.data.selected.statusLabel, '已结束');
    await events.openAssistance(action('walk'));
    assert.equal(routes.length, 0);
  }
  events.api = async () => activities.slice(0, 1);
  await events.load();
  assert.equal(events.data.activityChoices.length, 1);
  events.api = async () => [];
  await events.load();
  assert.equal(events.data.activityChoices.length, 0);
  assert.equal(events.data.selected, null);
  events.openOtherOperations();
  await events.openAssistance(action('walk'));
  assert.equal(routes.pop(), '/pages/event-assistance/index?mode=walk');
  const assistance = await page('event-assistance', { mode: 'register', eventId: '40' });
  assistance.api = async () => [
    { id: 39, name: '其他场次', remaining: 3 },
    { id: 40, name: '明天的活动', remaining: 3, late: true, starts_at: activities[0].starts_at },
  ];
  await assistance.selectCustomer({ currentTarget: { dataset: { id: assistance.data.rows[0].id } } });
  assert.deepEqual(assistance.data.events.map(event => event.id), [40]);
  assert.equal(assistance.data.chosenEvent.id, 40);
  assert.equal(assistance.data.chosenEvent.late, true);
});

test('来宾详情补报名要求填写原因，余位冲突后重新确认才可提交', async () => {
  const { page, crm, routes } = runtime();
  crm.startDemo();
  const activity = await page('event-guest', { eventId: 1, guestId: 2 });
  activity.eventId = 7;
  const guest = { id: 2, name: '方先生', status: 'invited' };
  const event = { id: 7, name: '珠宝鉴赏', status: 'open', closed: true,
    starts_at: new Date(Date.now() + 3600000).toISOString(), guests: [guest] };
  const writes = [];
  let remaining = 3;
  activity.api = async (path, options) => {
    if (path === 'campaigns/advisor-events/') return [event];
    assert.equal(path, 'ba/mini/customers/2/event-registration/');
    if (!options) return [{ id: 6, remaining: 4 }, { id: 7, remaining, companion_limit: 2, late: true }];
    writes.push(options.data);
    if (writes.length === 1) {
      remaining = 1;
      throw Object.assign(new Error('席位不足'), { code: 'capacity_reached' });
    }
    guest.status = 'confirmed';
    return { event: 7, status: 'confirmed', late: true };
  };
  routes.length = 0;
  await activity.load();
  assert.equal(activity.data.guest.canRegister, true);
  assert.equal(activity.data.activity.registrationLabel, '代客报名');
  await activity.openRegistration();
  assert.equal(activity.data.options.id, 7);
  activity.confirmConsent({ detail: { value: ['yes'] } });
  await activity.saveRegistration();
  assert.equal(writes.length, 0);
  assert.match(activity.data.error, /补报名原因/);
  activity.editReason({ detail: { value: '客户已确认出席' } });
  activity.pickCount({ detail: { value: 0 } });
  await activity.saveRegistration();
  assert.deepEqual(activity.data.options.counts, ['0 位']);
  assert.equal(activity.data.consent, false);
  await activity.saveRegistration();
  assert.equal(writes.length, 1);
  activity.confirmConsent({ detail: { value: ['yes'] } });
  await activity.saveRegistration();
  assert.deepEqual(writes, [
    { event_id: 7, consent: true, companion_count: 0, reason: '客户已确认出席' },
    { event_id: 7, consent: true, companion_count: 0, reason: '客户已确认出席' },
  ]);
  assert.equal(activity.data.form, '');
  assert.deepEqual(routes, ['back']);
});

test('婉拒来宾只有重新确认并填写原因才能报名，截止前也记录原因', async () => {
  const { page, crm, routes } = runtime();
  crm.startDemo();
  const detail = await page('event-guest', { eventId: 1, guestId: 2 });
  const guest = { id: 2, name: '方先生', status: 'declined' };
  const event = { id: 1, name: '珠宝鉴赏', status: 'open', starts_at: new Date(Date.now() + 3600000).toISOString(), guests: [guest] };
  const writes = [];
  detail.api = async (path, options) => {
    if (path === 'campaigns/advisor-events/') return [event];
    assert.equal(path, 'ba/mini/customers/2/event-registration/');
    if (!options) return [{ id: 1, remaining: 3, companion_limit: 2, status: 'declined' }];
    writes.push(options.data);
    return { event: 1, status: 'confirmed' };
  };
  await detail.load();
  assert.equal(detail.data.guest.status, 'declined');
  await detail.openRegistration();
  assert.equal(detail.data.options.changedMind, true);
  detail.confirmConsent({ detail: { value: ['yes'] } });
  await detail.saveRegistration();
  assert.equal(writes.length, 0);
  assert.match(detail.data.error, /改意的原因/);
  detail.editReason({ detail: { value: '客户本人重新确认出席' } });
  detail.confirmConsent({ detail: { value: [] } });
  await detail.saveRegistration();
  assert.equal(writes.length, 0);
  detail.confirmConsent({ detail: { value: ['yes'] } });
  await detail.saveRegistration();
  assert.deepEqual(writes, [{ event_id: 1, consent: true, companion_count: 0, reason: '客户本人重新确认出席' }]);
  assert.equal(routes.pop(), 'back');
});

test('从活动页选客代报名并刷新活动，礼品选客、释放和送出均在体验会话内完成', async () => {
  const { page, crm, requests, routes } = runtime();
  crm.startDemo();
  const tap = (id, action) => ({ currentTarget: { dataset: { id, action } } });
  const events = await page('events');
  const selected = events.data.selected;
  if (selected.canCheckIn) {
    events.showOperations('current');
    assert.equal(events.data.operations, 'current');
    await events.openAssistance({ currentTarget: { dataset: { mode: 'walk' } } });
    assert.equal(routes.pop(), '/pages/event-assistance/index?mode=walk&eventId=1&eventName=' + encodeURIComponent(selected.name));
  }
  const profile = await page('customer', { id: 2 });
  assert.equal(profile.registerEvent, undefined);
  await events.openGuest(tap(2));
  assert.equal(routes.pop(), '/pages/event-guest/index?eventId=1&guestId=2');
  const detail = await page('event-guest', { eventId: 1, guestId: 2 });
  await detail.openRegistration();
  assert.equal(detail.data.options.id, selected.id);
  await detail.saveRegistration();
  assert.equal(detail.data.guest.status, 'invited');
  detail.confirmConsent({ detail: { value: ['yes'] } });
  await detail.saveRegistration();
  assert.equal(routes.pop(), 'back');
  await events.onShow();
  assert.equal(events.data.visible.find(g => g.id === 2).status, 'confirmed');
  const gifts = await page('gifts', { id: 1, focus: 'pick' });
  const selectGiftTab = tab => gifts.selectTab({ currentTarget: { dataset: { tab } } });
  assert.equal(gifts.data.tab, 'pick');
  assert.equal(gifts.data.showTabs, true);
  gifts.togglePick(tap(1));
  selectGiftTab('giving');
  selectGiftTab('pick');
  assert.deepEqual(gifts.data.selected, [1]);
  await gifts.chooseMany();
  assert.equal(gifts.data.tab, 'giving');
  assert.equal(gifts.data.detail.remaining, 1);
  gifts.openGiving(tap(1));
  gifts.startGivingAction(tap(1, 'cancel'));
  await gifts.submitGiving(tap(1));
  assert.equal(gifts.data.detail.remaining, 2);
  selectGiftTab('pick');
  gifts.togglePick(tap(1));
  gifts.togglePick(tap(2));
  await gifts.chooseMany();
  assert.equal(gifts.data.givings.length, 2);
  assert.equal(gifts.data.detail.remaining, 0);
  assert.equal(gifts.data.showTabs, true);
  assert.equal(gifts.data.pick, false);
  gifts.openGiving(tap(2));
  await gifts.submitGiving(tap(2, 'deliver'));
  assert.equal((await page('gift-tasks')).data.tasks[0].delivered, 1);
  assert.equal(requests.length, 0);
});

test('礼品名单一键发放，更新进度与客户档案，搜索已发放客户并返回原筛选', async () => {
  const { page, crm, requests, routes } = runtime();
  crm.startDemo();
  const taskPage = await page('gift-tasks');
  const profile = await page('customer', { id: 1, giftTask: 1 });
  assert.equal(profile.applyProfileGift, undefined);
  assert.deepEqual(profile.data.profile.gifts, []);
  const tap = (id, action) => ({ currentTarget: { dataset: { id, action } } });
  const filter = id => taskPage.selectFilter(tap(id));

  assert.deepEqual(taskPage.data.filters.map(item => item.title), ['未发放(3)', '已发放(0)', '全部(3)']);
  assert.equal(taskPage.data.filter, 'pending');
  await taskPage.openGiving(tap(1));
  assert.equal(taskPage.data.contact, null);
  assert.equal(taskPage.data.task.delivered, 0);
  await Promise.all([taskPage.issue(tap(1)), taskPage.issue(tap(1))]);
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [2, 3]);
  assert.deepEqual(taskPage.data.filters.map(item => item.title), ['未发放(2)', '已发放(1)', '全部(3)']);
  taskPage.editQuery({ detail: { value: '00000001001' } });
  await taskPage.search();
  assert.match(taskPage.data.issued, /该客户已发放（林女士）/);
  assert.equal(taskPage.data.rows.length, 0);
  assert.deepEqual(taskPage.data.filters.map(item => item.title), ['未发放(0)', '已发放(1)', '全部(1)']);
  await profile.onShow();
  assert.equal(profile.data.profile.gifts[0].gift, '珠宝收纳袋');
  assert.equal(profile.data.profile.gifts[0].staff, '体验顾问');
  await filter('sent');
  assert.equal(taskPage.data.task.progress, 50);
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [1]);
  assert.equal(taskPage.data.rows[0].recordTitle, '赠礼凭证');
  taskPage.openGiving(tap(1));
  assert.equal(taskPage.data.contact.status, '已发放');
  assert.equal(taskPage.data.giftSheet, null);
  assert.match(taskPage.data.contact.time, /\d{4}-\d{2}-\d{2}/);
  taskPage.closeContact();
  taskPage.openLog();
  assert.equal(routes.pop(), '/pages/gift-log/index?id=1');
  const log = await page('gift-log', { id: 1 });
  assert.equal(log.data.rows.length, 1);
  const previousRows = taskPage.data.rows;
  await taskPage.onShow();
  assert.equal(taskPage.data.filter, 'sent');
  assert.equal(taskPage.data.rows, previousRows);
  assert.equal(requests.length, 0);
});

test('临时发放遇到登记失败，只补登记；响应丢失后按记录核对，避免重复预留', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const request = home.api;
  const writes = [];
  home.api = async (path, options) => {
    if (options?.data) writes.push(path);
    if (path.endsWith('/delivered/')) {
      if (writes.length === 2) throw new Error('模拟提交失败');
      await request(path, options);
      throw new Error('模拟响应超时');
    }
    return request(path, options);
  };
  const tap = { currentTarget: { dataset: { id: 1 } } };
  await home.issue(tap);
  assert.match(home.data.rows[0].failure, /已预留/);
  assert.equal(home.data.task.remaining, 1);
  await home.issue(tap);
  assert.deepEqual(writes, ['ba/mini/gifts/1/givings/', 'ba/mini/gifts/1/givings/1/delivered/', 'ba/mini/gifts/1/givings/1/delivered/']);
  assert.equal(home.data.task.delivered, 1);
  assert.equal(home.data.rows.some(row => row.id === 1), false);
  assert.equal(home.data.busy, false);
});

test('指定名单只允许发放本人已分配且有实物的记录，搜索不扩展名单', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 2, selection: 'named', state: 'active', quantity: 3, remaining: 0, delivered: 0 };
  const givings = [1, 2, 3].map(id => ({
    id: 20 + id, customer_id: id, customer_name: '客户' + id, state: 'chosen', pending: id === 2, reserved: id !== 3,
  }));
  const writes = [];
  home.api = async (path, options) => {
    if (path === 'ba/mini/gifts/') return { tasks: [task] };
    if (path === 'ba/mini/gifts/2/') return { ...task, givings };
    if (path.includes('customers/')) {
      assert.match(path, /q=138/);
      return { customers: [{ id: 1 }, { id: 99, name: '未指定' }], has_more: false };
    }
    writes.push(path);
    assert.deepEqual(options.data, {});
    givings[0].state = 'observing';
    task.delivered++;
  };
  await home.load();
  const tap = id => ({ currentTarget: { dataset: { id } } });
  assert.deepEqual(home.data.rows.map(row => row.reason), ['', '待复核', '待到货']);
  await home.issue(tap(2));
  await home.issue(tap(3));
  home.editQuery({ detail: { value: '138' } });
  await home.search();
  assert.deepEqual(home.data.rows.map(row => row.id), [1]);
  await home.issue(tap(1));
  assert.deepEqual(writes, ['ba/mini/gifts/2/givings/21/delivered/']);
  assert.match(home.data.issued, /该客户已发放/);
  await home.clearSearch();
  assert.equal(home.data.rows.length, 2);
});

test('礼品剩余可发按个人额度和门店库存取小值，单独计入可发预留，不受批量上限影响', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 1, selection: 'open', state: 'active', quantity: 210, remaining: 205, stock: { available: 150 },
    delivered: 2, givings: [1, 2, 3].map(id => ({ id, customer_id: id, customer_name: '顾客' + id,
      state: 'chosen', reserved: id !== 2, pending: id === 3 })) };
  home.api = async path => path.includes('customers/') ? { customers: [] } : task;
  for (const [stock, expected] of [[150, 151], [300, 206], [0, 1], [-1, 1]]) {
    task.stock.available = stock;
    await home.refreshGivings();
    assert.equal(home.data.task.available, expected);
  }
  task.selection = 'named';
  task.stock.available = 12;
  await home.refreshGivings();
  assert.equal(home.data.task.available, 1);
  task.selection = '';
  delete task.stock;
  task.givings = [];
  await home.refreshGivings();
  assert.equal(home.data.task.available, 205);
});

test('已结束礼品默认查看发放记录，按后台状态筛选，消费金额不决定转化', async () => {
  const { page, crm, routes } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 2, name: '秋日答谢', state: 'ended', quantity: 6, delivered: 5 };
  const givings = ['converted', 'observing', 'not_converted', 'converted', 'observing', 'chosen'].map((state, i) => ({
    id: 21 + i, customer_id: i + 1, customer_name: '客户' + (i + 1), state,
    delivered_at: i < 5 ? '2026-12-02T02:18:00Z' : null,
    first_purchase_at: i === 2 ? null : '2026-12-16T05:20:00Z',
    window_ends_at: '2027-01-01T02:18:00Z', sales: i === 2 ? '0' : '12800.50',
  }));
  const tap = id => ({ currentTarget: { dataset: { id } } });
  const writes = [];
  home.api = async (path, options) => {
    if (options) writes.push(path);
    if (path === 'ba/mini/gifts/') return { tasks: [task] };
    if (path.includes('customers/')) return { customers: [{ id: 2 }, { id: 99 }], has_more: false };
    return { ...task, givings };
  };
  await home.load();
  assert.equal(home.data.filter, 'sent');
  assert.deepEqual(home.data.filters.map(f => f.title), ['已发放', '已转化', '观察中', '未转化']);
  assert.equal(home.data.task.observing, 2);
  assert.equal(home.data.task.converted, 2);
  assert.equal(home.data.rows.length, 4);
  await home.nextPage();
  assert.equal(home.data.rows.length, 5);
  await home.issue(tap(1));
  await home.issue(tap(6));
  assert.deepEqual(writes, []);
  await home.selectFilter(tap('converted'));
  assert.deepEqual(home.data.rows.map(r => r.id), [1, 4]);
  await home.selectFilter(tap('observing'));
  assert.deepEqual(home.data.rows.map(r => r.id), [2, 5]);
  home.editQuery({ detail: { value: '1025' } });
  await home.search();
  assert.deepEqual(home.data.rows.map(r => r.id), [2]);
  home.openGiving(tap(2));
  assert.equal(home.data.contact.status, '观察中');
  assert.equal(home.data.contact.endsAt, '2027 年 01 月 01 日 10:18');
  assert.equal(home.data.contact.firstPurchase, '12 月 16 日 13:20');
  assert.equal(home.data.contact.sales, '¥12,800.50');
  home.closeContact();
  home.openLog();
  assert.equal(routes.pop(), '/pages/gift-log/index?id=2');
  await home.onShow();
  assert.equal(home.data.filter, 'observing');
  assert.equal(home.data.query, '1025');
  await home.clearSearch();
  await home.selectFilter(tap('not_converted'));
  home.openGiving(tap(3));
  assert.equal(home.data.contact.firstPurchase, '—');
  assert.equal(home.data.contact.sales, '¥0.00');
  home.closeContact();
  task.state = 'active';
  task.selection = 'named';
  await home.load();
  assert.equal(home.data.filter, 'pending');
  task.state = 'ended';
  await home.refreshGivings();
  assert.equal(home.data.filter, 'sent');
  assert.equal(home.data.task.history, true);
});

test('SA 礼品姓名无交互，未发放不弹窗，仅凭证内的联系按钮打开企微', async () => {
  const markup = readFileSync(path.join(__dirname, '../miniprogram/pages/gift-tasks/index.wxml'), 'utf8');
  const customer = markup.split(' issue-row">')[1].split('<button')[0];
  assert.match(customer, /{{item.name}}/);
  assert.doesNotMatch(customer, /bindtap|catchtap|role="button"/);
  assert.match(markup, /class="button primary [^"]+"[^>]*bindtap="issue"/);
  const { page, wx, signIn, routes, effects } = runtime();
  await signIn();
  let externalId = 'wm_gift_friend';
  let feedback;
  wx.request = ({ url, data, success }) => {
    if (url.endsWith('/gifts/')) return success({ statusCode: 200, data: { tasks: [] } });
    assert.match(url, /\/auth\/wecom\/$/);
    assert.deepEqual(data, { code: 'sample', customer_id: 42 });
    success({ statusCode: 200, data: { external_user_id: externalId } });
  };
  wx.qy.openEnterpriseChat = options => {
    effects.push(options.externalUserIds);
    options.success({});
  };
  wx.qy.selectExternalContact = () => assert.fail('礼赠入口不应让 SA 代选企微好友');
  wx.showModal = options => { feedback = options; };
  const taskPage = await page('gift-tasks');
  const rows = [{ id: 42, name: '陈女士', sent: false }];
  taskPage.setData({ rows });
  const event = { currentTarget: { dataset: { id: 42, customerId: 42, customerName: '陈女士' } } };
  await taskPage.openGiving(event);
  assert.equal(taskPage.data.contact, null);
  assert.equal(taskPage.data.giftSheet, null);
  assert.deepEqual(effects, []);
  assert.equal(feedback, undefined);
  rows[0].sent = true;
  taskPage.openGiving(event);
  assert.equal(taskPage.data.contact, rows[0]);
  await taskPage.contactCustomer(event);
  assert.equal(taskPage.data.contact, null);
  assert.deepEqual(effects, ['qy.login', 'wm_gift_friend']);
  assert.deepEqual(routes, []);
  assert.equal(feedback, undefined);
  await taskPage.onShow();
  assert.equal(taskPage.data.rows, rows);

  externalId = null;
  taskPage.openGiving(event);
  await taskPage.contactCustomer(event);
  assert.equal(taskPage.data.contact, null);
  assert.deepEqual(effects, ['qy.login', 'wm_gift_friend', 'qy.login']);
  assert.match(feedback.content, /尚未关联企微好友/);
  assert.deepEqual(routes, []);
  assert.equal(taskPage.data.openingGivingChat, false);
});

test('店长发放名单只按姓名或手机号搜索，客户编号不能单独命中', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 1, unshared: 0, selection: 'open', state: 'active', quantity: 2, delivered: 0 };
  const givings = ['林女士', '陈女士'].map((name, i) => ({
    id: i + 1, customer_id: 1024 + i, customer_name: name, staff_id: 3, staff: 'SA',
    state: 'chosen', reserved: true,
  }));
  home.api = async url => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/1/')) return { ...task, givings, stock: { available: 0 } };
    assert.match(url, /\/customers\//);
    return { customers: url.endsWith('&q=1024') ? [{ id: 1025 }] : [], has_more: false };
  };
  await home.run(() => home.load());
  // 1024 是林女士的编号，但只有陈女士的手机号包含这四位数字。
  for (const [query, expected] of [['1024', [1025]], ['1025', []], ['林女士', [1024]]]) {
    home.editQuery({ detail: { value: query } });
    await home.search();
    assert.deepEqual(home.data.rows.map(row => row.id), expected);
  }
  const markup = readFileSync(path.join(__dirname, '../miniprogram/pages/gift-tasks/index.wxml'), 'utf8');
  assert.match(markup, /<input [^>]*placeholder="姓名或手机号"[^>]*bindconfirm="search"/);
});

test('历史按 SA 自选从通知和切换器进入均可代发，跨页筛选去重，失败不改走预留', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks', {}, 'detail');
  const task = { id: 8, mode: 'staff', selection: '', state: 'active', unshared: 0, quantity: 3, delivered: 0 };
  const staff = [{ id: 7, name: '甲', working: true, remaining: 2 }, { id: 9, name: '乙', working: true, remaining: 1 }];
  const customers = Array.from({ length: 21 }, (_, index) => index + 1).map(id => ({
    id, name: '客户' + id, staff_id: id === 21 ? 9 : 7, can_issue: true,
  }));
  const writes = [];
  home.api = async (url, options) => {
    if (options) {
      writes.push([url, options.data]);
      throw Error('网络中断');
    }
    if (url === 'ba/mini/gifts/') return { tasks: [{ ...task, id: 6, selection: 'named' }, task] };
    if (url.endsWith('/allocations/')) return { staff };
    if (url.includes('/customers/')) {
      if (url.includes('staff_id=9')) return { customers: customers.slice(20), has_more: false };
      if (url.includes('page=1')) return { customers: customers.slice(0, 20), has_more: true };
      return { customers: customers.slice(19), has_more: false };
    }
    return { ...task, id: url.endsWith('/6/') ? 6 : 8, selection: url.endsWith('/6/') ? 'named' : '', givings: [] };
  };
  home.onLoad({ id: '8' });
  await home.load();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(home.data.rows.map(r => r.id), [1, 2, 3, 4]);
  assert.deepEqual(home.data.filters.map(item => item.title), ['未发放', '已发放', '全部']);
  assert.equal(home.data.task.available, 3);
  await home.selectStaff({ detail: { value: 2 } });
  assert.deepEqual(home.data.rows.map(r => r.id), [21]);
  assert.deepEqual(home.data.filters.map(item => item.title), ['未发放(1)', '已发放(0)', '全部(1)']);
  await home.issue(tapData({ id: 21 }));
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], 'ba/mini/gifts/8/issue/');
  assert.equal(writes[0][1].expected_staff_id, 9);
  await home.selectTask({ detail: { value: 0 } });
  assert.equal(home.data.rows.length, 0);
  await home.selectTask({ detail: { value: 1 } });
  for (let i = 0; i < 5; i++) await home.nextPage();
  assert.deepEqual(home.data.rows.map(r => r.id), customers.map(r => r.id));
  assert.deepEqual(home.data.filters.map(item => item.title), ['未发放(21)', '已发放(0)', '全部(21)']);
});

test('测试5：店长筛选仅一位客户的 SA，未满四条也不补页或后台扫描，切换和搜索重置第一页', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 5, selection: 'open', mode: 'store', state: 'active', unshared: 0,
    quantity: 3, delivered: 0, stock: { available: 3 }, givings: [] };
  const calls = [];
  home.api = async url => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/allocations/')) return { staff: [{ id: 7, name: '甲', remaining: 3, working: true }] };
    if (!url.includes('/customers/')) return task;
    const params = new URL(url, 'https://example.test/').searchParams;
    calls.push(Object.fromEntries(params));
    if (params.get('page') !== '1') throw Error('不应自动翻页');
    return { customers: [{ id: 31, name: '客户', staff_id: 7, can_issue: true }],
      total: params.has('staff_id') ? 1 : 24606, has_more: !params.has('staff_id') };
  };
  await home.run(() => home.load());
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [{ page: '1' }]);
  await home.selectStaff({ detail: { value: 1 } });
  assert.deepEqual(calls.at(-1), { page: '1', staff_id: '7' });
  assert.equal(home.data.more, false);
  assert.equal(home.data.busy, false);
  assert.equal(home.data.rows[0].reason, '');
  home.editQuery({ detail: { value: '客户' } });
  await home.search();
  await home.selectStaff({ detail: { value: 0 } });
  assert.deepEqual(calls.slice(2), [{ page: '1', staff_id: '7', q: '客户' }, { page: '1', q: '客户' }]);
});

test('店长名单整页已发放时保留加载入口，换 SA 后忽略旧页，后续分页仍限定当前 SA', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 5, selection: 'open', mode: 'store', state: 'active', unshared: 0,
    quantity: 3, delivered: 1, stock: { available: 2 }, givings: [] };
  const calls = [];
  let finish;
  home.api = async url => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/allocations/')) return { staff: [{ id: 7, name: '甲' }] };
    if (!url.includes('/customers/')) return task;
    const query = url.split('?')[1];
    calls.push(query);
    if (query === 'page=2') return new Promise(resolve => { finish = resolve; });
    if (query === 'page=2&staff_id=7') return {
      customers: [{ id: 4, name: '客户', staff_id: 7, can_issue: true }], has_more: false,
    };
    return { customers: [{ id: 1, staff_id: 7, chosen: 'delivered' }], has_more: true };
  };
  await home.run(() => home.load());
  assert.equal(home.data.more, true);
  assert.deepEqual(home.data.rows, []);
  const pending = home.onReachBottom();
  await home.selectStaff({ detail: { value: 1 } });
  finish({ customers: [{ id: 3, name: '旧客户', staff_id: 7, can_issue: true }], has_more: false });
  await pending;
  assert.equal(home.data.loadingMore, false);
  assert.equal(home.data.more, true);
  await home.loadMore();
  assert.deepEqual(calls, ['page=1', 'page=2', 'page=1&staff_id=7', 'page=2&staff_id=7']);
  assert.deepEqual(home.data.rows.map(row => row.id), [4]);
});

test('礼品续页不锁代发，重复上滑与代发均去重，刷新后丢弃迟到的旧候选', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 5, selection: 'open', mode: 'store', state: 'active', unshared: 0,
    quantity: 3, delivered: 0, stock: { available: 3 }, givings: [] };
  const customer = { id: 31, name: '客户', staff_id: 7, can_issue: true };
  const writes = [];
  let resolvePage, pages = 0;
  home.api = async (url, options) => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/allocations/')) return { staff: [{ id: 7, name: '甲' }] };
    if (url.endsWith('/issue/')) {
      writes.push(options.data);
      task.givings = [{ id: 1, customer_id: 31, customer_name: '客户', staff_id: 7, state: 'observing' }];
      return {};
    }
    if (!url.includes('/customers/')) return task;
    if (url.includes('page=1')) return { customers: [customer], has_more: !writes.length };
    pages++;
    return new Promise(resolve => { resolvePage = resolve; });
  };
  await home.run(() => home.load());
  const pending = home.onReachBottom();
  home.onReachBottom();
  assert.equal(pages, 1);
  assert.equal(home.data.loadingMore, true);
  assert.equal(home.data.busy, false);
  await Promise.all([home.issue(tapData({ id: 31 })), home.issue(tapData({ id: 31 }))]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].expected_staff_id, 7);
  resolvePage({ customers: [{ ...customer, id: 32 }], has_more: true });
  await pending;
  assert.equal(home.data.loadingMore, false);
  assert.equal(home.data.more, false);
  assert.deepEqual(home.data.rows, []);
});

test('零库存仍可筛选 SA，待送出单与候选合并且不重复', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 8, selection: 'open', mode: 'staff', state: 'active', unshared: 0, quantity: 2, delivered: 0 };
  home.api = async url => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/allocations/')) return { staff: [{ id: 7, name: '甲', working: true, remaining: 1 }] };
    if (url.includes('/customers/')) return { customers: [1, 2, 3, 4].map(id => ({
      id, name: '客户' + id, staff_id: 7, can_issue: false, issue_reason: 'insufficient_stock',
    })), has_more: false };
    return { ...task, stock: { available: 0 }, givings: [
      { id: 10, customer_id: 1, customer_name: '客户1', staff_id: 7, staff: '甲', state: 'chosen', reserved: false },
    ] };
  };
  await home.load();
  assert.equal(home.data.task.available, 0);
  assert.equal(home.data.people[1].id, 7);
  assert.deepEqual(home.data.rows.map(r => r.reason), ['待到货', '库存不足', '库存不足', '库存不足']);
});

test('测试3：店长在个人未分配时直接用公共额度，不预留、不调拨，刷新名单与库存', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 3, name: '测试3', selection: 'open', mode: 'store', state: 'active', quantity: 3,
    delivered: 0, unshared: 3, store_quota_used: 0, direct_quota_remaining: 3, stock: { available: 3 }, givings: [] };
  const customers = [1, 2, 3, 4].map(id => ({ id, name: '客户' + id, staff_id: 7, staff_name: '甲',
    can_issue: true, quota_source: 'store' }));
  const writes = [];
  home.api = async (url, options) => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/allocations/')) return { ...task, staff: [{ id: 7, name: '甲', working: true, remaining: 0 }] };
    if (url.includes('/customers/')) return { customers, total: customers.length, has_more: false };
    if (!options) return task;
    writes.push([url, options.data]);
    task.delivered++;
    task.unshared--;
    task.direct_quota_remaining--;
    task.store_quota_used++;
    task.stock.available--;
    task.givings.push({ id: 12, customer_id: 1, customer_name: '客户1', state: 'observing', staff_id: 7,
      staff: '甲', actor_name: '店长', quota_source: 'store', delivered_at: '2026-12-29T10:00:00Z' });
    return { giving_id: 12, quota_source: 'store' };
  };
  await home.load();
  assert.equal(home.data.task.available, 3);
  assert.equal(home.data.rows.length, 4);
  assert.ok(home.data.rows.every(row => row.publicQuota && !row.reason));
  await home.issue({ currentTarget: { dataset: { id: 1 } } });
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], 'ba/mini/gifts/3/issue/');
  assert.deepEqual(Object.keys(writes[0][1]).sort(), ['customer_id', 'expected_staff_id', 'request_id']);
  assert.equal(home.data.task.available, 2);
  assert.match(home.data.task.quotaNote, /剩余 2 份/);
  assert.deepEqual(home.data.rows.map(row => row.id), [2,3,4]);
  await home.selectFilter({ currentTarget: { dataset: { id: 'sent' } } });
  assert.equal(home.data.rows[0].record.quota_source, 'store');
});

test('店长区分归属为空、公共额度耗尽、无实物和旧接口，不放开不合格客户', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 3, selection: 'open', mode: 'store', state: 'active', quantity: 3, delivered: 0,
    unshared: 3, stock: { available: 3 }, givings: [] };
  const balances = { unshared: 3, staff: [] };
  const customers = [];
  home.api = async url => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/allocations/')) return balances;
    if (url.includes('/customers/')) return { customers, total: customers.length, has_more: false };
    return task;
  };
  await home.load();
  assert.equal(home.data.task.available, 0);
  assert.match(home.data.emptyMessage, /归属本店在职 SA/);
  Object.assign(balances, { store_quota_used: 3, unshared: 0, direct_quota_remaining: 0 });
  customers.push({ id: 1, name: '顾客', staff_id: 7, can_issue: false, issue_reason: 'store_quota_unavailable' });
  await home.load();
  assert.match(home.data.rows[0].reason, /公共额度均已用完/);
  Object.assign(balances, { store_quota_used: 0, unshared: 3, direct_quota_remaining: 3 });
  task.stock.available = 0;
  task.givings.push({ id: 11, customer_id: 2, customer_name: '待送', state: 'chosen', reserved: true });
  customers[0].issue_reason = 'insufficient_stock';
  await home.load();
  assert.equal(home.data.task.available, 1);
  assert.match(home.data.task.quotaNote, /到货和预留/);
  assert.deepEqual(home.data.rows.map(row => row.reason), ['', '库存不足']);
});

test('店长交付已有记录，筛选和凭证区分所属顾问和操作人', async () => {
  const { page, crm, routes } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 1, unshared: 0, name: '节日礼赠', gift: '方巾', selection: 'open', state: 'active', quantity: 9, delivered: 0 };
  const rows = [1,2,3].map(i => ({
    id: 10+i, customer_id: i, customer_name: '客户'+i, staff_id: i, staff: 'SA'+i,
    state: 'chosen', reserved: i !== 2, pending: i === 3,
  }));
  const writes = [];
  home.api = async (url, options) => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/1/')) return { ...task, givings: rows, stock: { available: 0 } };
    if (url.endsWith('/allocations/')) return { staff: [] };
    if (url.includes('/customers/')) return { customers: [{ id: 1 }, { id: 88 }], has_more: false };
    if (url.endsWith('/stock/')) return { actions: [
      { kind: 'delivery', actor: '店长王', giving_id: 11 },
      { kind: 'delivery', actor: '旧操作人', giving_id: 11 },
    ] };
    writes.push(url);
    assert.deepEqual(options.data, {});
    if (writes.length === 1) throw Error('连接失败');
    rows[0] = { ...rows[0], delivered_at: '2026-12-24T00:00:00Z', state: 'observing' };
    task.delivered++;
    throw Error('回执丢失');
  };
  await home.run(() => home.load());
  assert.equal(home.data.task.available, 1);
  assert.equal(home.data.filter, 'pending');
  assert.deepEqual(home.data.rows.map(row => row.status), ['未发放', '未发放 · 待到货', '未发放 · 处理中']);
  await home.issue(tapData({ id: 2 }));
  await home.issue(tapData({ id: 3 }));
  await home.selectStaff({ detail: { value: 1 } });
  home.editQuery({ detail: { value: '1380000' } });
  await home.search();
  assert.deepEqual(home.data.rows.map(r=>r.id), [1]);
  await home.issue(tapData({ id: 1 }));
  assert.equal(home.data.rows[0].failure, '发放登记失败，请重试。');
  await Promise.all([home.issue(tapData({ id: 1 })), home.issue(tapData({ id: 1 }))]);
  assert.deepEqual(writes, Array(2).fill('ba/mini/gifts/1/givings/11/delivered/'));
  assert.equal(home.data.task.available, 0);
  await home.selectFilter(tapData({ id: 'sent' }));
  await home.openGiving(tapData({ id: 1 }));
  assert.equal(home.data.contact.actor, '店长王');
  assert.equal(home.data.contact.record.staff, 'SA1');
  home.startCorrection(tapData({ kind: 'undo' }));
  assert.equal(routes.pop(), '/pages/gift-admin/index?id=1&tab=sent&case=11&kind=undo');
  assert.equal(home.startGivingAction, undefined);
});

for (const manager of [false, true]) {
  test(`${manager ? '店长' : 'SA'} 按原单、新直发和历史任务选择发放接口`, async () => {
    const { page, crm } = runtime();
    crm.startDemo();
    const home = await page('gift-tasks');
    const tasks = ['open', 'segment', 'named', '', ''].map((selection, i) => ({
      id: i + 1, selection, state: i === 4 ? 'ended' : 'active', quantity: 4, remaining: 3, delivered: 0,
      ...(manager && { unshared: 0 }),
    }));
    const giving = (id, fields = {}) => ({
      id: 10 + id, customer_id: id, customer_name: '客户' + id, staff_id: 7, staff: '顾问吴', state: 'chosen', ...fields,
    });
    const detail = tasks.map((task, i) => ({
      ...task, ...(task.selection && { stock: { available: i === 0 ? 1 : 0 } }),
      givings: i === 0 || i === 3 ? [] : [giving(2, { reserved: true })],
    }));
    const writes = [];
    let directAttempts = 0;
    home.api = async (url, options) => {
      if (url === 'ba/mini/gifts/') return { tasks };
      const id = Number(url.split('/')[3]);
      const item = detail[id - 1];
      if (url.endsWith('/allocations/')) return { staff: [{ id: 7, name: '顾问吴', working: true, remaining: 1 }] };
      if (url.includes('/customers/')) {
        return { customers: id === 1 ? [{ id: 1, name: '客户1', staff_id: 7, staff_name: '顾问吴', can_issue: item.givings.length === 0 }]
          : [{ id: 3, name: '客户3' }], has_more: false };
      }
      if (!options) return item;
      writes.push({ url, data: options.data });
      if (url.endsWith('/issue/')) {
        if (++directAttempts === 1) throw new Error('提交超时');
        const record = giving(1, { state: 'observing', actor_name: manager ? '店长周' : '顾问吴' });
        item.givings.push(record);
        item.stock.available = 0;
        return { giving_id: record.id, status: 'delivered' };
      }
      if (url.endsWith('/givings/')) {
        item.givings.push(giving(options.data.customer_ids[0]));
        return {};
      }
      const record = item.givings.find(row => url.endsWith('/' + row.id + '/delivered/'));
      assert.ok(record);
      record.state = 'observing';
      return {};
    };
    await home.load();
    assert.equal(home.data.task.available, 1);
    assert.equal(home.data.rows[0].reason, '');
    await home.issue(tapData({ id: 1 }));
    assert.equal(home.data.rows[0].failure, '提交超时');
    await home.issue(tapData({ id: 1 }));
    assert.equal(home.data.rows.length, 0);
    await home.selectFilter(tapData({ id: 'sent' }));
    await home.openGiving(tapData({ id: 1 }));
    if (manager) assert.equal(home.data.contact.actor, '店长周');
    assert.equal(writes[0].url, 'ba/mini/gifts/1/issue/');
    assert.deepEqual(writes[0], writes[1]);
    assert.equal(writes[0].data.customer_id, 1);
    assert.equal(writes[0].data.expected_staff_id, 7);
    assert.match(writes[0].data.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    for (const index of [1, 2]) {
      await home.selectTask({ detail: { value: index } });
      await home.issue(tapData({ id: 2 }));
      assert.equal(writes.at(-1).url, `ba/mini/gifts/${index + 1}/givings/12/delivered/`);
    }
    await home.selectTask({ detail: { value: 3 } });
    await home.issue(tapData({ id: 3 }));
    if (manager) {
      assert.equal(home.data.rows.length, 0);
      assert.equal(writes.length, 4);
      detail[3].givings.push(giving(3));
      await home.refreshGivings();
      await home.issue(tapData({ id: 3 }));
    } else {
      assert.equal(writes.at(-2).url, 'ba/mini/gifts/4/givings/');
    }
    assert.equal(writes.at(-1).url, 'ba/mini/gifts/4/givings/13/delivered/');
    const count = writes.length;
    await home.selectTask({ detail: { value: 4 } });
    await home.issue(tapData({ id: 2 }));
    assert.equal(writes.length, count);
  });
}

test('从通知和待办打开礼品时定位正确任务，历史任务保留旧入口', async () => {
  const { page, crm, routes } = runtime();
  crm.startDemo();
  const detail = await page('gift-tasks', {}, 'detail');
  const tasks = [
    { id: 1, state: 'active', selection: 'named' },
    { id: 2, state: 'active', selection: 'open' },
    { id: 3, state: 'active', selection: '' },
  ];
  detail.api = async url => {
    if (url === 'ba/mini/gifts/') return { tasks };
    if (url.includes('/customers/')) return { customers: [], has_more: false };
    assert.equal(url, 'ba/mini/gifts/2/');
    return { ...tasks[1], givings: [] };
  };
  detail.onLoad({ id: '2' });
  await detail.load();
  assert.equal(detail.data.task.id, 2);
  detail.onLoad({ id: '3' });
  await detail.load();
  assert.equal(routes.at(-1), '/pages/gifts/index?id=3');
});

test('店长直发时客户换了所属 SA，刷新后由店长重新发放', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const home = await page('gift-tasks');
  const task = { id: 1, selection: 'segment', state: 'active', unshared: 0, quantity: 2, delivered: 0 };
  const customer = { id: 24, name: '林女士', staff_id: 7, staff_name: '吴顾问', can_issue: true };
  const writes = [];
  const givings = [];
  home.api = async (url, options) => {
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/allocations/')) return { staff: [] };
    if (url.includes('/customers/')) return { customers: [{ ...customer }], has_more: false };
    if (!options) return { ...task, givings, stock: { available: 2 } };
    assert.match(url, /\/issue\/$/);
    writes.push(options.data);
    if (writes.length === 1) {
      customer.staff_id = 8;
      customer.staff_name = '周顾问';
      throw Object.assign(new Error('归属已变'), { code: 'staff_changed', status: 409 });
    }
    givings.push({ id: 18, customer_id: 24, state: 'observing', staff_id: 8 });
    return { status: 'delivered' };
  };
  await home.load();
  await home.issue(tapData({ id: 24 }));
  assert.deepEqual(writes.map(row => row.expected_staff_id), [7]);
  assert.match(home.data.rows[0].failure, /归属已变更/);
  assert.equal(home.data.rows[0].candidate.staff_name, '周顾问');
  await home.issue(tapData({ id: 24 }));
  assert.deepEqual(writes.map(row => row.expected_staff_id), [7, 8]);
  assert.notEqual(writes[0].request_id, writes[1].request_id);
});

test('历史任务操作日志和已发放页显示实际代发人，缺失时不推断为归属 SA', async () => {
  const givings = ['店长甲', null, '  '].map((actor_name, index) => ({
    id: index + 1, customer_name: '客户' + index, staff: '顾问乙', actor_name,
    delivered_at: new Date(Date.UTC(2026, 11, 3 - index)).toISOString(),
  }));
  const calls = [];
  const task = { id: 2, name: '礼赠', selection: '', mode: 'staff', unshared: 0, state: 'active', givings };
  const { page } = await taskRuntime(path => { calls.push(path); return task; });
  const log = await page('gift-log', { id: 2 });
  const admin = await page('gift-admin', { id: 2, tab: 'sent' });
  const expected = ['店长甲', '未记录', '未记录'];
  assert.deepEqual(log.data.rows.map(row => row.operator), expected);
  assert.deepEqual(admin.data.rows.map(row => row.actor), expected);
  admin.openOptions(tapData({ id: 1 }));
  assert.equal(admin.data.options.actor, '店长甲');
  delete task.unshared;
  await log.load();
  assert.deepEqual(log.data.rows.map(row => row.operator), expected);
  assert.equal(givings[0].staff, '顾问乙');
  assert.deepEqual(calls, Array(3).fill('ba/mini/gifts/2/'));
});

test('库存任务日志保留逐笔操作人，已发放页优先取交付流水并保留详情中的操作人', async () => {
  const task = { id: 2, selection: 'open', unshared: 0, state: 'active', givings: [
    { id: 1, staff: '顾问乙', delivered_at: '2026-12-01T00:00:00Z' },
    { id: 2, staff: '顾问乙', delivered_at: '2026-12-02T00:00:00Z', actor_name: '店长丙' },
  ] };
  const actions = [
    { id: 12, kind: 'correct', giving_id: 1, actor: '纠错人', after: { customer_id: 8 } },
    { id: 11, kind: 'delivery', giving_id: 1, actor: '店长甲' },
  ];
  const { page } = await taskRuntime(path => path.endsWith('stock/') ? { actions, stores: [] } : task);
  const log = await page('gift-log', { id: 2 });
  const admin = await page('gift-admin', { id: 2, tab: 'sent' });
  assert.deepEqual(log.data.rows.map(row => row.operator), ['纠错人', '店长甲']);
  assert.deepEqual(admin.data.rows.map(row => row.actor), ['店长甲', '店长丙']);
});

test('库存任务店长逐笔读取操作人，SA 显示实际代发人，两端始终展示操作人标签', async () => {
  const giving = { id: 5, staff: '顾问乙', actor_name: ' 店长甲 ', delivered_at: '2026-12-01T00:00:00Z' };
  const task = { id: 2, name: '礼赠', selection: 'open', unshared: 0, givings: [giving] };
  const actions = [{ actor: '  店长甲 ' }, {}, { actor: null }, { actor: '  ' }]
    .map((fields, index) => ({ id: 10 - index, kind: 'delivery', giving_id: 5, ...fields }));
  const { page } = await taskRuntime(path => path.endsWith('stock/') ? { actions } : task);
  const log = await page('gift-log', { id: 2 });
  assert.equal(log.data.manager, true);
  assert.deepEqual(log.data.rows.map(row => row.operator), ['店长甲', '未记录', '未记录', '未记录']);
  delete task.unshared;
  await log.load();
  assert.equal(log.data.manager, false);
  assert.equal(log.data.rows[0].operator, '店长甲');
  assert.equal(giving.staff, '顾问乙');
  const markup = readFileSync(path.join(__dirname, '../miniprogram/pages/gift-log/index.wxml'), 'utf8');
  assert.match(markup, /<view class="muted row-meta">操作人 · {{item\.operator}}<\/view>/);
  assert.doesNotMatch(markup, /登记顾问/);
});

test('礼品操作日志按送出时间倒序，滚到底追加下一批，并支持失败后重试', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const log = await page('gift-log', { id: 1 });
  assert.deepEqual(log.data.rows, []);
  log.api = async () => { throw new Error('网络中断'); };
  await log.load();
  assert.match(log.data.error, /暂时无法读取/);
  log.api = async () => ({
    name: '节日礼赠',
    gift: '限定礼盒',
    givings: [
      { id: 100, state: 'chosen' },
      ...Array.from({ length: 32 }, (_, index) => ({
        id: index + 1, customer_name: '顾客 ' + (index + 1),
        delivered_at: new Date(Date.UTC(2026, 11, 1, index)).toISOString(),
      })),
    ],
  });
  await log.load();
  assert.equal(log.data.error, '');
  assert.equal(log.data.rows.length, 30);
  assert.equal(log.data.rows[0].id, 32);
  log.onReachBottom();
  assert.equal(log.data.rows.length, 32);
  assert.equal(log.data.rows.at(-1).id, 1);
});

test('礼品任务切换后不保留旧候选，候选分页失败后重试且不提前显示人数', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const taskPage = await page('gift-tasks');
  const tasks = [1, 2].map(id => ({ id, name: '礼品 ' + id, state: 'active', quantity: 6, delivered: 1 }));
  const giving = { id: 10, customer_id: 10, customer_name: '张女士', state: 'converted' };
  let retry = false;
  taskPage.api = async path => {
    if (path.includes('notices')) return { notices: [] };
    if (path === 'ba/mini/gifts/') return { tasks };
    if (path.endsWith('/1/')) return { ...tasks[0], givings: [giving] };
    if (path.endsWith('/2/')) return { ...tasks[1], givings: [] };
    if (path.includes('/1/customers/?page=1')) return {
      has_more: true, customers: [{ id: 10, name: '张女士', chosen: true }, { id: 11, name: '李女士' }],
    };
    if (!retry) throw new Error('网络中断');
    return { has_more: false, customers: [{ id: 12, name: '赵女士' }] };
  };
  await taskPage.run(() => taskPage.load());
  assert.equal(taskPage.data.task.progress, 16.7);
  assert.equal(taskPage.data.task.converted, 1);
  assert.equal(taskPage.data.filters[0].title, '未发放');
  await taskPage.selectFilter({ currentTarget: { dataset: { id: 'all' } } });
  await taskPage.nextPage();
  assert.equal(taskPage.data.visibleCandidateError, '网络中断');
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [10, 11]);
  retry = true;
  await taskPage.nextPage();
  assert.equal(taskPage.data.visibleCandidateError, '');
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [10, 11, 12]);
  assert.deepEqual(taskPage.data.filters.map(item => item.title), ['未发放(2)', '已发放(1)', '全部(3)']);

  await taskPage.selectTask({ detail: { value: '1' } });
  assert.equal(taskPage.data.task.id, 2);
  assert.equal(taskPage.data.filter, 'pending');
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [12]);
});

test('礼品首批不足一屏时上滑追加已有候选，横滑不触发', async () => {
  const { page, crm, wx } = runtime();
  crm.startDemo();
  const taskPage = await page('gift-tasks');
  const task = {
    id: 1, name: '节日礼赠', gift: '真丝方巾', selection: 'open', state: 'active',
    ends_on: '2026-12-24', quantity: 5, delivered: 2, remaining: 1,
  };
  const customers = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1, name: '客户' + (index + 1), staff_id: 9, can_issue: true,
  }));
  const calls = [];
  let availableStock = 1;
  taskPage.api = async path => {
    calls.push(path);
    if (path === 'ba/mini/gifts/') return { tasks: [task] };
    if (path === 'ba/mini/gifts/1/') return { ...task, stock: { available: availableStock }, givings: [] };
    assert.equal(path, 'ba/mini/gifts/1/customers/?page=1');
    return { customers, has_more: false };
  };
  await taskPage.load();
  assert.equal(taskPage.data.task.typeLabel, 'SA 自选');
  assert.equal(taskPage.data.task.canSelect, true);
  assert.equal(taskPage.data.task.endsLabel, '12 月 24 日');
  assert.equal(taskPage.data.task.progress, 40);
  assert.equal(taskPage.data.filters[0].title, '未发放(8)');
  assert.equal(taskPage.data.rows.length, 4);
  assert.equal(taskPage.data.more, true);
  wx.getWindowInfo = () => ({ windowHeight: 800 });
  wx.createSelectorQuery = () => ({
    in() { return this; }, selectViewport() { return this; }, scrollOffset() {},
    select() { return this; }, boundingClientRect() {},
    exec(done) { done([{ scrollTop: 0 }, { bottom: 720 }]); },
  });
  const swipe = (clientX, clientY) => {
    taskPage.startListSwipe({ touches: [{ clientX: 100, clientY: 600 }] });
    taskPage.endListSwipe({ changedTouches: [{ clientX, clientY }] });
  };
  swipe(210, 580);
  assert.equal(taskPage.data.rows.length, 4);
  swipe(102, 420);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(taskPage.data.rows.length, 8);
  assert.equal(taskPage.data.more, false);
  assert.equal(calls.length, 3);
  await taskPage.load();
  assert.equal(taskPage.data.rows.length, 8);
  availableStock = 0;
  await taskPage.load();
  assert.equal(taskPage.data.task.canSelect, false);
});

test('按 SA 直分的现行和历史任务仅展示分配明细，分配事件不能写入', async () => {
  for (const selection of ['open', '']) {
    const { page, writes } = await giftRuntime({ mode: 'staff', selection });
    const manager = await page('gifts', { id: 2 });
    assert.equal(manager.data.showShare, true);
    assert.equal(manager.data.canEditShare, false);
    const gifts = await page('gifts', { id: 2, focus: 'share' });
    assert.equal(gifts.data.sharePage, true);
    assert.equal(gifts.data.canEditShare, false);
    assert.equal(gifts.data.team[0].quantity, 4);
    gifts.step(tapData({ id: 7, delta: -1 }));
    gifts.amount({ ...tapData({ id: 7 }), detail: { value: '3' } });
    assert.equal(gifts.data.team[0].draft, '4');
    gifts.data.team[0].draft = '3';
    await gifts.allocate();
    assert.deepEqual(writes, []);
  }
});

test('店长分配礼品时不能挪用已选份额，也不能超过本店总量', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const gifts = await page('gifts', { id: 1 });
  gifts.sharePage = true;
  const changes = [];
  let quota = 2;
  gifts.api = async (url, options) => {
    if (options?.method === 'PUT') {
      changes.push(options.data.allocations);
      quota = changes[0][0].quantity;
    } else if (url.endsWith('allocations/')) {
      return { staff: [{ id: 5, name: 'SA', quantity: quota, working: true, chosen: 1, delivered: 1 }] };
    }
    return { mode: 'store', quantity: 3, unshared: 3-quota, givings: [], state: 'active' };
  };
  await gifts.load();
  const change = delta => gifts.step({ currentTarget: { dataset: { id: 5, delta } } });
  change(-1);
  await gifts.allocate();
  assert.match(gifts.data.error, /分配数量/);
  change(3);
  await gifts.allocate();
  assert.match(gifts.data.error, /超过门店额度/);
  change(-1);
  await gifts.allocate();
  assert.deepEqual(changes, [[{staff_id:5,quantity:3}]]);
  assert.equal(gifts.data.unshared, 0);
});

test('分配以最新公共余额为准，冲突后保留草稿，不能把已占用额度再分配', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const gifts = await page('gifts', { id: 1 });
  gifts.sharePage = true;
  const writes = [];
  gifts.api = async (url, options) => {
    if (options) {
      writes.push(options.data.allocations);
      throw Object.assign(new Error(), { code: 'over_allocated' });
    }
    if (url.endsWith('/allocations/')) return {
      unshared: 1 - writes.length, store_quota_used: 1 + writes.length,
      staff: [{ id: 1, working: true, name: '甲', quantity: 1, chosen: 0, delivered: 0 }],
    };
    return { mode: 'store', quantity: 3, state: 'active', unshared: 2, givings: [] };
  };
  await gifts.load();
  assert.equal(gifts.data.unshared, 1);
  gifts.amount({ currentTarget: { dataset: { id: 1 } }, detail: { value: '2' } });
  assert.equal(gifts.data.unshared, 0);
  await gifts.allocate();
  assert.deepEqual(writes, [[{ staff_id: 1, quantity: 2, expected_quantity: 1 }]]);
  assert.equal(gifts.data.detail.store_quota_used, 2);
  assert.equal(gifts.data.unshared, -1);
  assert.equal(gifts.data.team[0].draft, '2');
  assert.match(gifts.data.error, /保留草稿/);
  await gifts.allocate();
  assert.equal(writes.length, 1);
});

test('旧积分和礼遇链接回到客户档案或客户列表，打开时不发送请求', async () => {
  const { page, wx, requests } = await advisorRuntime();
  const initialRequests = requests.length;
  const redirects = [];
  const tabs = [];
  wx.redirectTo = ({ url }) => redirects.push(url);
  wx.switchTab = ({ url }) => tabs.push(url);
  for (const query of [{ id: '42', focus: 'ledger' }, { id: '42', focus: 'vouchers' }]) {
    await page('member-tools', query);
  }
  for (const query of [{}, { id: 'invalid' }]) {
    await page('member-tools', query);
  }
  assert.deepEqual(redirects, ['/pages/customer/index?id=42', '/pages/customer/index?id=42']);
  assert.deepEqual(tabs, ['/pages/customers/index', '/pages/customers/index']);
  assert.equal(requests.length, initialRequests);
});

test('会员档案直接显示入会资料，并能重置会员码', async () => {
  const { page, wx } = await advisorRuntime();
  const calls = [];
  let enrollmentMethod = 'manual';
  wx.request = ({ url, method, success }) => {
    const path = new URL(url).pathname;
    calls.push([method, path]);
    const responses = {
      '/api/customers/42/': { id: 42, name: '示例会员', status: 'member', level: 'gold' },
      '/api/customers/42/profile/': {
        enrollment: { method: enrollmentMethod, at: '2026-12-18T00:00:00Z' },
        permissions: { member_code: true },
        summary: { total_spend: 0, orders: 0 }, tags: [], purchases: [], services: [], timeline: [],
      },
      '/api/ba/mini/customers/42/portrait/': {},
      '/api/ba/mini/customers/42/journal/': { count: 0 },
      '/api/customers/42/member-code/reset/': { reset: true },
    };
    assert.ok(Object.hasOwn(responses, path), '意外的档案请求 ' + path);
    success({ statusCode: 200, data: responses[path] });
  };
  const profile = await page('customer', { id: '42' });
  assert.equal(profile.data.customer.tier, '金卡');
  assert.equal(profile.data.profile.method, '人工入会');
  assert.equal(profile.data.profile.joined, '2026-12-18 08:00');
  await profile.resetMemberCode();
  assert.deepEqual(calls.at(-1), ['POST', '/api/customers/42/member-code/reset/']);
  assert.equal(profile.data.resetMessage, '会员码已重置。');

  enrollmentMethod = 'wechat';
  const wechatProfile = await page('customer', { id: '42' });
  assert.equal(wechatProfile.data.profile.method, '微信注册入会');
  assert.equal(wechatProfile.data.profile.joined, '2026-12-18 08:00');
});

async function assignmentRuntime(canTransfer = true) {
  const { page, wx } = await advisorRuntime();
  const posts = [];
  const dialogs = [];
  const state = {
    advisor: null, confirm: true, team: [
      { id: 11, name: '店长', role: 'manager' },
      { id: 12, name: '李顾问', role: 'advisor' },
      { id: 13, name: '王顾问', role: 'advisor' },
    ],
  };
  wx.showModal = async dialog => {
    dialogs.push(dialog);
    return { confirm: state.confirm };
  };
  wx.request = ({ url, method, data, success, fail }) => {
    const route = new URL(url).pathname;
    if (route.endsWith('/assignment/') && method === 'POST') {
      posts.push(data);
      if (state.offline) return fail();
      if (state.error) return success(state.error);
      state.advisor = state.team.find(person => person.id === data.advisor_id);
    }
    if (route === '/api/my-store/' && state.teamOffline) return fail();
    const responses = {
      '/api/customers/42/': { id: 42, name: '陈女士', status: 'member', advisor: state.advisor?.name },
      '/api/customers/42/profile/': {
        permissions: { transfer: canTransfer }, summary: { total_spend: 0, orders: 0 },
        tags: [], purchases: [], services: [], timeline: [],
      },
      '/api/ba/mini/customers/42/portrait/': {},
      '/api/ba/mini/customers/42/assignment/': { customer_id: 42, advisor: state.advisor },
      '/api/my-store/': { store: { team: state.team } },
    };
    assert.ok(Object.hasOwn(responses, route), '意外的请求 ' + route);
    success({ statusCode: 200, data: responses[route] });
  };
  return { profile: await page('customer', { id: '42' }), posts, dialogs, state };
}

test('店长单客指定、更换，取消不提交，断网重试保留备注草稿', async () => {
  const { profile, posts, dialogs, state } = await assignmentRuntime();
  profile.startNoteEdit();
  profile.editNote({ detail: { value: '未保存备注' } });
  await profile.beginAssignment();
  assert.deepEqual(profile.data.assignmentOptions.map(person => person.id), [12, 13]);
  state.confirm = false;
  await profile.chooseAdvisor({ detail: { value: '0' } });
  assert.match(dialogs[0].content, /将陈女士的负责 SA 指定为李顾问/);
  assert.deepEqual(posts, []);
  assert.equal(profile.data.assignmentOptions.length, 0);

  state.confirm = true;
  await profile.beginAssignment();
  await profile.chooseAdvisor({ detail: { value: '0' } });
  assert.deepEqual(posts[0], { advisor_id: 12, expected_advisor_id: null });
  assert.equal(profile.data.customer.advisor, '李顾问');
  await profile.beginAssignment();
  assert.deepEqual(profile.data.assignmentOptions.map(person => person.id), [13]);
  state.offline = true;
  await profile.chooseAdvisor({ detail: { value: '0' } });
  assert.match(dialogs.at(-1).content, /从李顾问更换为王顾问/);
  assert.equal(profile.data.assignmentPending.advisor.name, '王顾问');
  state.offline = false;
  await Promise.all([profile.saveAssignment(), profile.saveAssignment()]);
  assert.deepEqual(posts.slice(1), Array(2).fill({ advisor_id: 13, expected_advisor_id: 12 }));
  assert.equal(profile.data.customer.advisor, '王顾问');
  assert.equal(profile.data.tab, 'overview');
  assert.equal(profile.data.draft, '未保存备注');
  assert.equal(profile.data.editingNote, true);
});

test('归属冲突刷新当前顾问，人员变更刷新候选，普通 SA 及体验模式不能写入', async () => {
  const { profile, posts, state } = await assignmentRuntime();
  state.teamOffline = true;
  await profile.beginAssignment();
  assert.match(profile.data.assignmentError, /网络/);
  state.teamOffline = false;
  await profile.beginAssignment();
  state.advisor = state.team[1];
  state.error = { statusCode: 409, data: { code: 'assignment_changed' } };
  await profile.chooseAdvisor({ detail: { value: '1' } });
  assert.equal(profile.data.customer.advisor, '李顾问');
  assert.equal(profile.data.assignmentPending, null);
  assert.match(profile.data.assignmentError, /请核对后重新操作/);

  await profile.beginAssignment();
  state.error = { statusCode: 400, data: { code: 'invalid_advisor' } };
  state.team.pop();
  await profile.chooseAdvisor({ detail: { value: '0' } });
  assert.deepEqual(profile.data.assignmentOptions, []);
  assert.equal(profile.data.assignmentError, '本店暂无可选 SA。');
  assert.equal(posts.length, 2);

  const readonly = await assignmentRuntime(false);
  readonly.profile.api = () => assert.fail('普通 SA 不应请求归属接口');
  await readonly.profile.beginAssignment();
  profile.demoSession = {};
  profile.api = () => assert.fail('体验模式不应请求归属接口');
  await profile.beginAssignment();
});

test('客户档案展示已有资料，业务标签可增删、取消及失败重试', async () => {
  const { page, wx } = await advisorRuntime();
  const submitted = [];
  const ruleTag = { id: 10, name: '系统标签', kind: 'rule' };
  const crmTag = { id: 11, name: '总部标签', kind: 'manual' };
  const pearl = { id: 12, name: '珍珠', kind: 'manual' };
  let failSave = true;
  const groups = selected => [{ name: '偏好', tags: [
    { id: 12, name: '珍珠', selected: selected === 12 },
    { id: 13, name: '钻石', selected: selected === 13 },
  ] }];
  wx.request = ({ url, method, data, success }) => {
    const route = new URL(url).pathname;
    if (route.endsWith('/portrait/') && method === 'PATCH') {
      submitted.push(data);
      return success(failSave ? { statusCode: 500, data: {} } : { statusCode: 200, data: { groups: groups(13) } });
    }
    const responses = {
      '/api/customers/42/': { id: 42, name: '陈佳怡', status: 'member', advisor: '小王', wechat: { bound: true } },
      '/api/customers/42/profile/': {
        summary: { total_spend: 2000, spend_12m: 1000, orders: 2 },
        tags: [ruleTag, crmTag, pearl], purchases: [], services: [],
        timeline: [
          { kind: 'follow_up', at: '2026-12-18T16:30:00Z', title: '到店后跟进' },
          { kind: 'event', at: '2026-12-18', title: '鉴赏会', meta: { status: 'attended' } },
          { kind: 'event', at: null, title: '历史活动', meta: { status: 'attended' } },
        ],
      },
      '/api/ba/mini/customers/42/portrait/': { groups: groups(12), source: 'walk_in' },
    };
    assert.ok(Object.hasOwn(responses, route), '意外的档案请求 ' + route);
    success({ statusCode: 200, data: responses[route] });
  };
  const profile = await page('customer', { id: '42' });
  assert.equal(profile.data.customer.advisor, '小王');
  assert.equal(profile.data.customer.bindingLabel, '已绑定');
  assert.equal(profile.data.customer.sourceLabel, '自然到店');
  assert.equal(profile.data.profile.spend12m, '¥1,000');
  assert.deepEqual(profile.data.profile.timeline.map(row => [row.title, row.date]), [
    ['到店后跟进', '2026-12-19'], ['鉴赏会 · 已签到', '2026-12-18'], ['历史活动 · 已签到', '—'],
  ]);

  const toggle = (tagIndex, remove = false) => profile.toggleTag({ currentTarget: { dataset: { groupIndex: 0, tagIndex, remove } } });
  await profile.editTags();
  assert.deepEqual(profile.data.tagPreview.filter(tag => tag.removable).map(tag => tag.id), [12]);
  toggle(0, true);
  assert.deepEqual(profile.data.tagPreview, [ruleTag, crmTag]);
  profile.cancelTags();
  assert.deepEqual(submitted, []);
  assert.deepEqual(profile.data.profile.tags, [ruleTag, crmTag, pearl]);

  await profile.editTags();
  toggle(0, true);
  toggle(1);
  assert.deepEqual(profile.data.tagPreview.filter(tag => tag.removable).map(tag => tag.id), [13]);
  await profile.saveTags();
  assert.ok(profile.data.tagError);
  assert.equal(profile.data.editingTags, true);
  assert.deepEqual(profile.data.profile.tags, [ruleTag, crmTag, pearl]);
  failSave = false;
  await profile.saveTags();
  assert.deepEqual(submitted, [{ tag_ids: [13] }, { tag_ids: [13] }]);
  assert.deepEqual(profile.data.profile.tags, [ruleTag, crmTag, { id: 13, name: '钻石', group: '偏好', kind: 'manual' }]);
  assert.equal(profile.data.tagMessage, '业务标签已保存。');
});

test('已编辑的话术可取消、追加或替换，超过字数上限时保留原文', async () => {
  const {page,wx} = runtime();
  (await page('login')).startDemo();
  const p = await page('contact',{id:'1'});

  for (const [i,draft,expected] of [[-1,'原文','原文'],[1,'原文','原文\n推荐'],[0,'原文','推荐'],[1,'长'.repeat(500),'长'.repeat(500)]]) {
    p.edited=true;
    p.setData({draft,scripts:[{text:'推荐'}]});
    p.useScript({currentTarget:{dataset:{i:0}}});
    assert.equal(p.data.proposed.text, '推荐');
    if (i>=0) p.acceptScript({currentTarget:{dataset:{mode:i?'append':'replace'}}});
    else p.cancelScript();
    assert.equal(p.data.proposed,null);
    assert.equal(p.data.draft,expected);
  }
  assert.match(p.data.contactError,/500/);
});

async function advisorRuntime() {
  const env = runtime();
  await env.signIn();
  env.wx.navigateTo = env.wx.redirectTo;
  return env;
}

test('活动已确认含已签到，已签到不能再次代客签到', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const p = await page('events');
  const guests = ['confirmed', 'attended', 'invited'].map((status, i) => ({ id: i + 1, name: '来宾', status }));
  p.api = async () => [{ id: 4, status: 'open', starts_at: new Date().toISOString(), guests }];
  await p.load();
  const select = id => p.selectTab({ currentTarget: { dataset: { id } } });
  select('confirmed');
  assert.equal(p.data.selected.counts.confirmed, 2);
  assert.deepEqual(p.data.visible.map(row => row.status), ['confirmed', 'attended']);
  select('attended');
  assert.deepEqual(p.data.visible.map(row => row.id), [2]);
  const detail = await page('event-guest', { eventId: 1, guestId: 2 });
  detail.eventId = 4;
  detail.api = p.api;
  await detail.load();
  assert.equal(detail.data.guest.status, 'attended');
  detail.api = async () => { throw Error('不应再次提交'); };
  detail.openConfirmation({ currentTarget: { dataset: { action: 'check-in' } } });
  detail.confirmConsent({ detail: { value: ['yes'] } });
  await detail.submitConfirmation();
  assert.equal(detail.data.form, '');
  assert.equal(detail.data.error, '');
});

test('话术延迟加载保留手写内容，切换后仍可再次选用总部话术', async () => {
  const { page, crm, wx } = runtime();
  crm.startDemo();
  const p = await page('contact', { id: '1' });
  const scripts = [{ id: 1, category: 'invitation', text: '活动邀请' }, { id: 2, text: '等级礼遇' }];
  p.api = async () => ({ scripts });
  p.setData({ activity: '鉴赏会' });
  const pending = p.loadScripts();
  p.editDraft({ detail: { value: '自定义话术' } });
  await pending;
  assert.equal(p.data.draft, '自定义话术');
  const select = i => p.useScript({ currentTarget: { dataset: { i } } });
  select(1);
  assert.equal(p.data.proposed.text, '等级礼遇');
  p.acceptScript({currentTarget:{dataset:{mode:'replace'}}});
  assert.equal(p.data.draft, '等级礼遇');
  select(0);
  assert.equal(p.data.draft, '活动邀请');
  assert.equal(p.data.scriptIndex, 0);
});

const monthlyFigures = { sales: { amount: '136180700.00', orders: 7 }, created: { count: 12 } };

test('业绩入口移至工作台，眼睛独立显隐，返回刷新保留隐藏状态', async () => {
  const read = (file) => readFileSync(path.resolve(__dirname, '../miniprogram/pages', file), 'utf8');
  const markup = read('workbench/index.wxml');
  assert.match(markup, /wx:if="{{!demo}}" class="panel workbench-stats"/);
  assert.match(markup, /class="section-head performance-head" bindtap="openPerformance"[^]*class="heading"[^]*门店业绩[^]*我的业绩[^]*catchtap="toggleAmount"[^]*class="text-link"[^]*查看详情 ›/);
  assert.match(markup, /<\/view>\s*<\/view>\s*<view class="panel shortcuts">[^]*扫码签到[^]*预约管理[^]*素材库[^]*<view class="panel today-panel"/);
  assert.doesNotMatch(read('workbench/index.wxss'), /performance-title|\.workbench-stats\s*{[^}]*margin-bottom:\s*0/);
  assert.match(markup, /aria-label="[^"]*amountHidden \? '已隐藏' : \(stats \? stats.fullAmount/);
  assert.match(markup, /amountHidden \? '\*\*\*\*' : stats.amount/);
  assert.doesNotMatch(read('account/index.wxml'), /performance|我的业绩|门店业绩|本月销售/);
  for (const role of ['advisor', 'manager']) {
    const paths = [];
    const { page, routes, wx } = await taskRuntime(path => {
      paths.push(path);
      if (path === 'ba/mini/auth/session/') return { user: { role, store: '上海' } };
      if (path === 'ba/mini/performance/?period=month') return monthlyFigures;
      if (path.startsWith('tasks/')) return taskResponse([]);
      if (path.startsWith('ba/mini/notices/')) return { unread: 2 };
      if (path === 'dashboard/') return { customers: 4 };
      if (path === 'my-store/') return { store: { name: '上海' } };
    });
    const account = await page('account');
    assert.equal(account.data.stats.customers, 4);
    assert.equal(account.data.store.name, '上海');
    assert.ok(!paths.some(path => path.includes('performance/')));
    const home = await page('workbench');
    assert.equal(home.data.amountHidden, false);
    const before = structuredClone(home.data.stats);
    home.toggleAmount();
    assert.equal(home.data.amountHidden, true);
    assert.deepEqual(home.data.stats, before);
    assert.deepEqual(routes, []);
    home.openPerformance();
    assert.equal(routes.pop(), '/pages/member-tools/index?view=performance');
    const detail = await page('member-tools', { view: 'performance' });
    assert.equal(detail.data.title, role === 'manager' ? '门店业绩' : '我的业绩');
    assert.equal(detail.data.result.amount, before.fullAmount);
    wx.navigateBack();
    assert.equal(routes.pop(), 'back');
    await home.onShow();
    assert.equal(home.data.amountHidden, true);
    assert.equal(paths.filter(path => path.includes('performance/')).length, 3);
    home.toggleAmount();
    assert.equal(home.data.amountHidden, false);
    assert.deepEqual(routes, []);
  }
});

test('首页两种身份与业绩详情共用月数据，刷新处理零值和失败，不再请求旧统计', async () => {
  const markup = readFileSync(path.resolve(__dirname, '../miniprogram/pages/workbench/index.wxml'), 'utf8');
  const panel = markup.slice(markup.indexOf('class="stats '), markup.indexOf('panel shortcuts'));
  assert.match(panel, /^class="stats {{!amountHidden && stats && stats.amount.length > 7 \? 'compact' : ''}}"/);
  assert.equal(panel.match(/class="metric"/g).length, 3);
  assert.match(panel, /本月销售额<[^]*订单数<[^]*新增建档</);
  assert.doesNotMatch(panel, /navigator|bindtap|邀约已回执/);
  let role = 'manager';
  let figures = monthlyFigures;
  const paths = [];
  const { page, wx } = await taskRuntime(path => {
    paths.push(path);
    if (path === 'ba/mini/auth/session/') return { user: { role, store: '上海' } };
    if (path === 'ba/mini/performance/?period=month') return figures;
    if (path.startsWith('tasks/')) return taskResponse([]);
    if (path.startsWith('ba/mini/notices/')) return { unread: 2 };
  });
  const home = await page('workbench');
  assert.equal(home.data.stats.amount, '¥13618.07万');
  let stopped = 0;
  wx.stopPullDownRefresh = () => stopped++;
  for (role of ['manager', 'advisor']) {
    if (role === 'advisor') {
      figures = { sales: { amount: '0.00', orders: 0 }, created: { count: 0 } };
      await home.onShow();
      assert.deepEqual(home.data.stats, { amount: '¥0', fullAmount: '¥0', orders: 0, created: 0 });
    }
    const detail = await page('member-tools', { view: 'performance' });
    assert.equal(home.data.user.role, role);
    assert.equal(detail.data.result.scope, role === 'manager' ? '本店客户' : '名下客户');
    assert.equal(home.data.stats.fullAmount, detail.data.result.amount);
    assert.equal(home.data.stats.orders, detail.data.result.sales.orders);
    assert.equal(home.data.stats.created, detail.data.result.created.count);
  }
  assert.equal(paths.filter(path => path === 'ba/mini/performance/?period=month').length, 4);
  assert.ok(!paths.some(path => /^(dashboard|campaigns)\//.test(path)));
  for (figures of [{ statusCode: 500 }, { sales: { amount: null } }]) {
    await home.onPullDownRefresh();
    assert.ok(home.data.error);
    assert.equal(home.data.stats, null);
    assert.equal(home.data.unread, 2);
    assert.equal(home.data.summary.total, 2);
  }
  assert.equal(stopped, 2);
  for (const [amount, display] of [[0, '¥0'], ['-12.50', '¥-12.5']]) {
    figures = { ...monthlyFigures, sales: { ...monthlyFigures.sales, amount: '   ' } };
    await home.load();
    assert.equal(home.data.error, '本月业绩数据不完整');
    assert.equal(home.data.stats, null);
    figures.sales.amount = amount;
    await home.load();
    assert.equal(home.data.error, '');
    assert.equal(home.data.stats.amount, display);
  }
  figures = monthlyFigures;
  await home.load();
  assert.equal(home.data.error, '');
  assert.equal(home.data.stats.created, 12);
});

test('切换身份后迟到的工作台响应不能覆盖新身份业绩', async () => {
  const { page } = await taskRuntime(path => {
    if (path.startsWith('tasks/')) return taskResponse([]);
    if (path.includes('performance/')) return monthlyFigures;
    return { user: { role: 'advisor' } };
  });
  const home = await page('workbench');
  let resolveOld;
  home.api = async path => path.includes('performance/') ? new Promise(resolve => { resolveOld = resolve; })
    : { user: { role: 'manager' } };
  const old = home.load();
  assert.equal(home.data.stats, null);
  await home.onShow();
  resolveOld({ sales: { amount: 50, orders: 1 }, created: { count: 1 } });
  await old;
  assert.equal(home.data.user.role, 'advisor');
  assert.equal(home.data.stats.orders, 7);
});

test('工作台铃铛显示全量未读，刷新通知不影响原待办', async () => {
  const { page, wx } = await advisorRuntime();
  const notices = [5, 4, 3, 2, 1].map(id => ({ id, kind: 'system', read: false }));
  wx.request = ({ url, success }) => {
    const data = url.endsWith('ba/mini/performance/?period=month') ? monthlyFigures
      : url.endsWith('ba/mini/notices/?page=1') ? { notices, unread: 5 } : {};
    success({ statusCode: 200, data });
  };
  const home = await page('workbench');
  assert.equal(home.data.unread, 5);
  assert.equal(home.data.stats.orders, 7);
  home.api = async () => { throw Error('暂时离线'); };
  await home.loadNotices();
  assert.equal(home.data.noticeError, '暂时离线');
  home.api = async () => ({ notices: [], unread: 0 });
  await home.loadNotices();
  assert.equal(home.data.noticeError, '');
  assert.equal(home.data.unread, 0);
  assert.equal(home.data.stats.orders, 7);
  const inbox = await page('notices');
  assert.equal(inbox.data.tabs[inbox.data.index], '全部');
  assert.equal(inbox.data.result.notices.length, 5);
});

test('活动摘要只加载单场首屏，未回执跨页预览，翻页失败重试和单人查询不拉全量', async () => {
  const { page, wx } = await advisorRuntime();
  const event = { id: 18, name: '鉴赏会', status: 'open', starts_at: '2099-01-01T10:00:00Z',
    guest_count: 52, counts: { invited: 52 }, reminder: { enabled: true } };
  const guests = Array.from({ length: 52 }, (_, i) => ({ id: i + 1, name: '陈' + i, status: 'invited' }));
  const hits = [];
  let failNext = true;
  wx.request = ({ url, data, success }) => {
    const route = url.split('/api/')[1];
    hits.push(route);
    const ok = value => success({ statusCode: 200, data: value });
    if (route === 'ba/mini/auth/session/') return ok({ user: {} });
    if (route === 'campaigns/advisor-events/?roster=summary') return ok([event]);
    if (route === 'ba/mini/events/18/reminders/plan/') {
      assert.deepEqual(data, { scope: 'invited', q: '陈' });
      return ok({ event_id: 18, candidates: guests, candidate_count: 52, eligible_count: 52,
        eligible_ids: guests.map(g => g.id), excluded: [], plan_id: 'preview', interval_hours: 24, content: '邀请' });
    }
    if (route === 'campaigns/advisor-events/?event_id=18&customer_id=52') {
      return ok({ ...event, event_id: 18, results: [{ ...guests[51], status: 'confirmed' }] });
    }
    assert.match(route, /^campaigns\/advisor-events\/\?event_id=18&page=[1-6]&page_size=(?:10|1)&/);
    if (route.includes('&page_size=1&')) {
      return ok({ count: route.includes('&status=') ? 0 : 52, results: [] });
    }
    const pageNumber = Number(new URLSearchParams(route.split('?')[1]).get('page'));
    const next = pageNumber > 1;
    if (next && failNext) {
      failNext = false;
      return success({ statusCode: 503, data: {} });
    }
    ok({ count: 52, remaining: 2, has_next: pageNumber < 6, results: guests.slice((pageNumber - 1) * 10, pageNumber * 10) });
  };
  const p = await page('events');
  assert.equal(p.data.visible.length, 10);
  assert.equal(p.data.selected.counts.all, 52);
  assert.deepEqual(p.data.tabCounts, { all: 52, invited: 52, confirmed: 0, tentative: 0, declined: 0 });
  assert.ok(hits.every(path => !path.includes('&page_size=1&')));
  assert.equal(hits.some(path => path.includes('page=2')), false);
  p.setData({ term: '陈' });
  await p.selectTab({ currentTarget: { dataset: { id: 'invited' } } });
  assert.ok(hits.some(path => path.endsWith('q=%E9%99%88&status=invited')));
  assert.ok(hits.some(path => path.includes('&page_size=1&q=%E9%99%88&status=confirmed_or_attended')));
  assert.deepEqual(p.data.tabCounts, { all: 52, invited: 52, confirmed: 0, tentative: 0, declined: 0 });
  assert.equal(p.data.reminderCount, 52);
  assert.equal(p.plan.candidates[51].id, 52);
  await p.onReachBottom();
  assert.ok(p.data.rosterError);
  await p.loadMore();
  for (let i = 3; i <= 6; i++) await p.onReachBottom();
  assert.equal(p.remoteMatches.length, 52);
  assert.equal(p.data['visible[51]'].id, 52);
  assert.equal(p.data.rosterError, '');
  const detail = await page('event-guest', { eventId: '18', guestId: '52' });
  assert.equal(detail.data.guest.id, 52);
  assert.ok(!hits.includes('campaigns/advisor-events/'));
});

test('携伴活动筛选人数使用报名名单的跨页总数，失败后可独立重试', async () => {
  const { page, wx } = await advisorRuntime();
  const event = { id: 8, name: '鉴赏会', status: 'open', starts_at: '2099-01-01T10:00:00Z',
    companion_mode: 'named', guest_count: 4, counts: { confirmed: 4 } };
  const totals = { all: 61, invited: 51, confirmed_or_attended: 10, tentative: 0, declined: 0 };
  let failOnce = true;
  wx.request = ({ url, success }) => {
    const request = new URL(url);
    const ok = data => success({ statusCode: 200, data });
    if (request.searchParams.get('roster') === 'summary') return ok([event]);
    if (!request.pathname.endsWith('/participants/')) return ok({ user: {} });
    assert.equal(request.searchParams.get('kind'), 'registration');
    const status = request.searchParams.get('status') || 'all';
    if (status === 'declined' && failOnce) {
      failOnce = false;
      return success({ statusCode: 503, data: {} });
    }
    const count = totals[status];
    return ok({ count, results: status === 'all'
      ? [{ id: 90, customer_id: 12, name: '林', status: 'confirmed' }] : [] });
  };
  const p = await page('events');
  assert.equal(p.data.visible[0].id, 12);
  assert.equal(p.data.total, 61);
  assert.equal(p.data.tabCountError, true);
  assert.deepEqual(p.data.tabCounts, {});
  await p.loadInviteCounts();
  assert.equal(p.data.tabCountError, false);
  assert.deepEqual(p.data.tabCounts, { all: 61, invited: 51, confirmed: 10, tentative: 0, declined: 0 });
});

test('新版携伴继续使用参与人接口，迟到的报名响应不覆盖临时到场', async () => {
  const { page, wx } = await advisorRuntime();
  const event = { id: 5, name: '现场', status: 'open', starts_at: new Date().toISOString(),
    companion_mode: 'named', guest_count: 1, counts: { confirmed: 1 } };
  wx.request = ({ url, success }) => success({ statusCode: 200, data:
    url.endsWith('?roster=summary') ? [event] : url.includes('participants/?kind=registration')
      ? { count: 1, results: [{ id: 90, customer_id: 12, name: '林', status: 'confirmed' }] } : {} });
  const p = await page('events');
  assert.equal(p.data.visible[0].id, 12);
  let finish;
  p.api = path => path.includes('kind=walk_in') ? Promise.resolve({ count: 1, results: [{ id: 14, count: 2 }] })
    : new Promise(resolve => { finish = resolve; });
  const old = p.loadRoster();
  await p.changeRosterKind({ currentTarget: { dataset: { kind: 'walk_in' } } });
  finish({ count: 0, results: [] });
  await old;
  assert.equal(p.data.visible[0].id, 14);
  assert.equal(p.data.rosterKind, 'walk_in');
});

test('活动导航切到对应活动并显示全部回执，活动已不可见时提示', async () => {
  const { page, wx, routes, events: navigation } = await advisorRuntime();
  const events = [
    { id: 3, name: '第一场', status: 'open', starts_at: '2026-12-18T09:00:00Z',
      guests: [{ id: 1, name: '林女士', status: 'invited' }] },
    { id: 8, name: '第二场', status: 'open', starts_at: '2026-12-19T09:00:00Z',
      guests: [{ id: 2, name: '陈女士', status: 'confirmed' }, { id: 6, name: '吴女士', status: 'invited' }] },
  ];
  let visibleEvents = events;
  wx.request = ({ url, success }) => {
    const data = url.endsWith('campaigns/advisor-events/?roster=summary') ? visibleEvents : {};
    success({ statusCode: 200, data });
  };
  const activities = await page('events');
  activities.selectTab({ currentTarget: { dataset: { id: 'invited' } } });
  assert.equal(activities.data.selected.id, 8);
  const pickSecond = () => navigation.openEventTab(events[1].id);
  pickSecond();
  assert.equal(routes.pop(), '/pages/events/index');
  await activities.onShow();
  assert.equal(activities.data.selected.id, 8);
  assert.equal(activities.data.tab, 'all');
  assert.deepEqual(activities.data.visible.map(guest => guest.status), ['confirmed', 'invited']);
  activities.selectEvent({ detail: { value: 0 } });
  await activities.onShow();
  assert.equal(activities.data.selected.id, 3);

  visibleEvents = events.slice(0, 1);
  pickSecond();
  await activities.onShow();
  assert.match(activities.data.notice, /该活动当前不可查看/);
});

test('通知打开相应页面后按单条标读，预约汇总打开详情', async () => {
  const { page, wx, routes } = await advisorRuntime();
  wx.request = ({ success }) => success({ statusCode: 200, data: { notices: [] } });
  const p = await page('notices');
  const ids = [];
  let expectedRoute;
  const markRead = async (url, {data}) => {
    assert.equal(url, 'ba/mini/notices/read/');
    assert.equal(routes.at(-1), expectedRoute);
    ids.push(data.ids);
    return {unread: 2};
  };
  for (const [fields, dest, profile] of [
    [{customer_id: 42, topic:'journey_contact'}, 'contact/index?id=42&channel=phone'],
    [{customer_id: 42, kind:'booking'}, 'service-tasks/index'],
    [{customer_id: 42, kind:'booking', topic:'appointment_cancelled'}, 'service-tasks/index?mode=past'],
    [{customer_id: 42, kind:'booking'}, 'customer/index?id=42', true],
    [{kind:'booking', topic:'appointment_overdue'}, 'notice-detail/index'],
    [{customer_id: 42, topic:'cross_store_purchase'}, 'customer/index?id=42&focus=purchases'],
    [{gift_task_id: 3}, 'gift-tasks/detail?id=3'],
    [{kind:'gift'}, 'gift-tasks/index'],
    [{topic:'event_phone'}, 'events/index'],
    [{customer_id: 42, topic:'event_phone', target: { event_id: 7, invitation_id: 12, round: 'manual' }},
      'contact/index?id=42&channel=phone&scene=event'],
  ]) {
    const item = {id: 55, ...fields};
    expectedRoute = '/pages/' + dest;
    p.api = markRead;
    p.setData({view: 'notices', page: 2, index: 2, result: {notices: [item]}});
    await p.openNotice({currentTarget:{dataset:{item, profile}}});
    assert.equal(routes.pop(), expectedRoute);
    assert.equal(p.data.result.notices[0].read, true);
    assert.equal(p.data.page, 2);
    assert.deepEqual(ids.pop(), [55]);
    if (fields.customer_id || fields.gift_task_id) {
      await p.onShow();
      assert.equal(p.data.result.notices[0].read, true);
      assert.equal(p.data.index, 2);
    }
  }
});

test('通知跳转失败保留未读，已读预约汇总可再次打开正文', async () => {
  const { page, wx } = await advisorRuntime();
  wx.request = ({ success }) => success({ statusCode: 200, data: { notices: [], unread: 1 } });
  const p = await page('notices');
  const item = { id: 55, kind: 'booking', title: '6 条预约待标记到店结果', body: '预约名单', read: false };
  const result = { notices: [item], unread: 1 };
  p.setData({ result });
  let readRequests = 0;
  let errorToast;
  p.api = async () => { readRequests++; return { unread: 0 }; };
  wx.showToast = ({ title }) => { errorToast = title; };
  wx.navigateTo = ({ fail }) => fail();
  await p.openNotice({ currentTarget: { dataset: { item } } });
  assert.equal(p.data.result, result);
  assert.equal(errorToast, '暂时无法打开，请重试');
  assert.equal(readRequests, 0);

  let detail;
  wx.navigateTo = ({ url, success }) => {
    assert.equal(url, '/pages/notice-detail/index');
    success({ eventChannel: { emit(type, data) { assert.equal(type, 'notice'); detail = data; } } });
  };
  await p.openNotice({ currentTarget: { dataset: { item } } });
  const readItem = p.data.result.notices[0];
  assert.equal(readItem.read, true);
  assert.equal(p.data.result.unread, 0);
  await p.openNotice({ currentTarget: { dataset: { item: readItem } } });
  assert.deepEqual(detail, { ...item, read: true });
  assert.equal(readRequests, 1);
});

test('客户档案互动时间线仍显示预约记录', async () => {
  const { page } = runtime();
  (await page('login')).startDemo();
  const p = await page('customer', { id: '1' });
  const profile = await p.api('customers/1/profile/');
  const original = p.api;
  const booking = { starts_at: '2026-12-20T06:00:00Z', store: '体验店', status: 'confirmed' };
  p.api = url => url.endsWith('/profile/') ? {
    ...profile, timeline: [{ kind: 'appointment', title: 'care', at: '2026-12-19', meta: booking }],
  } : original(url);
  await p.load();
  assert.match(p.data.profile.timeline[0].title, /保养清洁.*14:00.*体验店.*已确认/);
});

test('店长业绩标明本店范围，季度请求沿用原接口', async () => {
  const { page } = await advisorRuntime();
  const p = await page('member-tools', { view: 'performance' });
  p.session = null;
  p.setData({ index: 1 });
  p.api = async url => {
    if (url.endsWith('/session/')) return {user:{role:'manager'}};
    assert.equal(url, 'ba/mini/performance/?period=quarter');
    return {sales:{amount:72000}};
  };
  await p.load();
  assert.equal(p.data.title, '门店业绩');
  assert.equal(p.data.result.scope, '本店客户');
  assert.equal(p.data.result.amount, '¥72,000');
});

test('切换业绩周期只提交变化字段，保留卡片和画像，重复点击不请求', async () => {
  const { page } = await advisorRuntime();
  const p = await page('member-tools', { view: 'performance' });
  const pick = i => p.pick({currentTarget:{dataset:{i}}});
  const figures = {sales:{amount:10, orders:1}, created:{count:1}, events:{attended:0, converted:0},
    portrait:{average_percent:20, missing_anniversaries:1}, top_customers:[{id:1, name:'陈女士', amount:10}]};
  p.api = async () => figures;
  await p.load();
  const patches = [];
  p.setData = patch => patches.push(patch);
  let calls = 0, finish;
  p.api = url => {
    calls++;
    assert.equal(url, 'ba/mini/performance/?period=quarter');
    return new Promise(resolve => { finish = resolve; });
  };
  await pick(0);
  const pending = pick(1);
  await pick(1);
  assert.equal(calls, 1);
  assert.deepEqual(patches, []);
  finish({...figures, sales:{amount:30, orders:2}, portrait:{average_percent:80}});
  await pending;
  assert.deepEqual(patches, [{index:1, 'result.amount':'¥30', 'result.sales':{orders:2}}]);
});

test('业绩快速切换只接受最近的选择，失败保留原周期，可重试', async () => {
  const { page, wx } = await advisorRuntime();
  const p = await page('member-tools', { view: 'performance' });
  p.setData = patch => {
    for (const [path, value] of Object.entries(patch)) {
      const [key, field] = path.split('.');
      if (field) p.data[key][field] = value;
      else p.data[key] = value;
    }
  };
  const pick = i => p.pick({currentTarget:{dataset:{i}}});
  const pending = [];
  p.api = () => new Promise((resolve, reject) => pending.push({resolve, reject}));
  const notices = [];
  wx.showToast = ({title}) => notices.push(title);
  const quarter = pick(1), year = pick(2);
  pending[1].resolve({sales:{amount:88},top_customers:[{id:2,name:'周女士',amount:88}]});
  await year;
  pending[0].resolve({sales:{amount:55}});
  await quarter;
  assert.equal(p.data.index, 2);
  assert.equal(p.data.result.amount, '¥88');
  assert.equal(p.data.result.top_customers[0].initial, '周');
  const cancelled = pick(0);
  await pick(2);
  pending[2].reject(new Error('已过期'));
  await cancelled;
  assert.deepEqual(notices, []);
  const failed = pick(1);
  pending[3].reject(new Error('断网'));
  await failed;
  assert.equal(notices.length, 1);
  assert.equal(p.data.index, 2);
  assert.ok(p.data.result);
  const retry = pick(1);
  pending[4].resolve({sales:{amount:55}});
  await retry;
  assert.equal(p.data.index, 1);
  assert.deepEqual(p.data.result.top_customers, []);
});

test('店长转会员须填写原因，拒绝二次确认不提交，失败保留内容，成功返回档案', async () => {
  const { wx, signIn, page } = runtime();
  await signIn();
  const submits = [];
  let guarded = false, returned = false;
  wx.enableAlertBeforeUnload = () => { guarded = true; };
  wx.disableAlertBeforeUnload = () => { guarded = false; };
  wx.navigateBack = () => { returned = true; };
  wx.request = ({ url, data, method, success }) => {
    if (method === 'GET') {
      success({ statusCode: 200, data: url.endsWith('profile/') ? { can_enroll: true }
        : { status: 'prospect', name: '谢女士', store: '上海', phone: '13800000001', points_enabled: true } });
      return;
    }
    assert.ok(url.endsWith('/api/ba/mini/customers/42/enroll/'));
    submits.push(data.reason);
    success({ statusCode: submits.length === 1 ? 503 : 200, data: {} });
  };
  const p = await page('enroll', { id: '42' });
  await p.submit();
  assert.match(p.data.error, /原因/);
  p.change({ detail: { value: '  核实资料  ' } });
  assert.ok(guarded);
  wx.showModal = async ({ content }) => {
    assert.equal(content, '谢女士 · 上海。将成为银卡会员。');
    return { confirm: false };
  };
  await p.submit();
  assert.equal(submits.length, 0);
  wx.showModal = async () => ({ confirm: true });
  await p.submit();
  assert.ok(p.data.error && guarded && !returned);
  assert.equal(p.data.reason, '  核实资料  ');
  await Promise.all([p.submit(), p.submit()]);
  assert.deepEqual(submits, ['核实资料', '核实资料']);
  assert.ok(p.data.saved && returned && !guarded);
});

test('话术按入口选择，客户档案和跟进草稿切换栏目时不弹确认', async () => {
  const {page,crm,wx,routes} = runtime();
  crm.startDemo();
  wx.showModal = () => assert.fail('切换栏目无需弹窗');
  wx.enableAlertBeforeUnload = () => assert.fail('跟进草稿无需拦截返回');
  const event = { currentTarget: { dataset: { id: 'account' } } };
  const customer = await page('customer', { id: '1' });
  const { tabBar } = JSON.parse(readFileSync(path.join(__dirname, '../miniprogram/app.json'), 'utf8'));
  assert.deepEqual(customer.data.sections.map(({ id, name }) => [`pages/${id}/index`, name]),
    tabBar.list.map(({ pagePath, text }) => [pagePath, text]));
  customer.switchSection(event);
  assert.equal(routes.pop(), '/pages/account/index');
  customer.startNoteEdit();
  customer.editNote({ detail: { value: '备注草稿' } });
  customer.switchSection({ currentTarget: { dataset: { id: 'gift-tasks' } } });
  assert.equal(routes.pop(), '/pages/gift-tasks/index');

  const scripts = ['活动邀约','等级礼遇','预约确认'].map((scene,id)=>({id,scene,text:scene+'正文'}));
  for (const [index,scene] of ['event','level','booking'].entries()) {
    const p = await page('contact',{id:'1',scene});
    p.api = async () => ({scripts});
    await p.loadScripts();
    assert.equal(p.data.scriptIndex,index);
    assert.equal(p.data.draft,scripts[index].text);
    p.editNote({detail:{value:'保留草稿'}});
    p.switchSection(event);
    assert.equal(routes.pop(),'/pages/account/index');
  }
});

test('客户查找限定姓名和尾号，按页追加并保留搜索词，服务异常时可重试', async () => {
  const {page,crm} = runtime();
  crm.startDemo();
  const p=await page('customers');
  // 模拟微信 setData 的数组路径追加行为。
  p.setData = function (patch) {
    for (const [key, value] of Object.entries(patch)) {
      const index = /^rows\[(\d+)\]$/.exec(key);
      if (index) this.data.rows[Number(index[1])] = value;
      else this.data[key] = value;
    }
  };
  const calls = [];
  p.setData({term:'2716'});
  const first = {id:1,name:'甲',status:'member'};
  const second = {id:2,name:'乙',status:'member'};
  p.api=async u=>{
    calls.push(u);
    if (u.includes('page=1')) return {count:12,pages:2,scope:'store',next:true,results:[first]};
    throw Error('连接失败');
  };
  await p.load();
  assert.match(calls[0],/page=1&lookup=name_or_tail&q=2716$/);
  await p.onReachBottom();
  assert.match(calls[1],/page=2&lookup=name_or_tail&q=2716$/);
  assert.match(p.data.moreError,/连接失败/);
  assert.deepEqual(p.data.rows.map(row=>row.id),[1]);
  assert.equal(p.data.page,1);
  await p.onReachBottom();
  assert.equal(calls.length,2);
  let finish;
  p.api=u=>{
    calls.push(u);
    return new Promise(resolve=>{finish=resolve;});
  };
  const retry=p.loadMore();
  await p.loadMore();
  assert.equal(calls.length,3);
  finish({count:12,pages:2,scope:'store',next:false,results:[first,second]});
  await retry;
  assert.deepEqual(p.data.rows.map(row=>row.id),[1,2]);
  assert.equal(p.data.page,2);
  assert.equal(p.data.moreError,'');
  assert.equal(p.data.scope,'store');
  assert.equal(p.data.pages,2);
  await p.onReachBottom();
  assert.equal(calls.length,3);
  p.markCustomerOpened();
  p.onHide();
  await p.onShow();
  assert.deepEqual(p.data.rows.map(row=>row.id),[1,2]);
  assert.equal(p.data.page,2);
});

test('活动名单输入不查询，点击搜索或键盘确认才提交', async () => {
  const { page } = runtime();
  const p = await page('events');
  const submitted = [];
  p.setData({ loading: false });
  p.showEvent = () => submitted.push(p.data.term);
  p.editSearch({ detail: { value: ' 陈 ' } });
  assert.deepEqual(submitted, []);
  assert.equal(p.data.term, '');
  p.search({ detail: { x: 1 } });
  p.search({ detail: { value: ' 张 ' } });
  p.editSearch({ detail: { value: '' } });
  p.search();
  assert.deepEqual(submitted, ['陈', '张', '']);

  for (const path of ['events', 'gift-tasks']) {
    const markup = readFileSync(require('node:path').join(__dirname, '../miniprogram/pages', path, 'index.wxml'), 'utf8');
    assert.match(markup, /confirm-type="search"[^>]*bindconfirm="search"|bindconfirm="search"[^>]*confirm-type="search"/);
    assert.match(markup, /class="text-link search-action"[^>]*bindtap="search">搜索</);
  }
});

test('客户滚动加载中更换搜索词，旧请求不能覆盖新结果', async () => {
  const {page,crm} = runtime();
  crm.startDemo();
  const p=await page('customers');
  p.api=async ()=>({count:20,next:true,results:[{id:1,name:'甲'}]});
  await p.load();
  let finish;
  p.api=u=>{
    if (u.includes('page=2')) return new Promise(resolve=>{finish=resolve;});
    return Promise.resolve({count:1,next:false,results:[{id:3,name:'丙'}]});
  };
  const pending=p.loadMore();
  p.search({detail:{value:'丙'}});
  await p.load();
  finish({count:20,next:true,results:[{id:2,name:'乙'}]});
  await pending;
  assert.deepEqual(p.data.rows.map(row=>row.id),[3]);
  assert.equal(p.data.page,1);
  assert.equal(p.data.next,false);
  assert.equal(p.data.loadingMore,false);
});

test('企微话术预览可取消，复制失败可重试，成功后仅打开会话', async () => {
  const { page, signIn, wx, effects } = runtime();
  await signIn();
  wx.request = o => o.success({ statusCode: 200, data: { name: '陈女士', scripts: [], history: [], external_user_id: 'qa_friend' } });
  const contact = await page('contact', { id: '42' });
  contact.setData({ id: 42, customer: { name: '陈女士' }, draft: '确认过的话术', canChat: true });
  contact.chat();
  assert.equal(contact.data.chatPreview, '确认过的话术');
  contact.cancelChat();
  await contact.confirmChat();
  assert.deepEqual(effects, []);
  wx.setClipboardData = o => o.fail();
  contact.chat();
  await contact.confirmChat();
  assert.match(contact.data.contactError, /复制失败/);
  assert.deepEqual(effects, []);
  wx.setClipboardData = o => { effects.push(o.data); o.success(); };
  wx.qy.openEnterpriseChat = o => { effects.push(o.externalUserIds); o.success({}); };
  contact.chat();
  await contact.confirmChat();
  assert.deepEqual(effects, ['确认过的话术', 'qy.login', 'qa_friend']);
});

async function sharingRuntime() {
  const env = runtime();
  const { wx } = env;
  await env.signIn();
  const item = {
    id: 3, version: 'a', request_id: 'attempt', format: 'album', kind: 'product',
    title: '珍珠图册', summary: '六页', view_url: 'https://example.com/notebook/3',
    image_url: 'https://example.com/cover', pages: [{ url: 'https://example.com/page' }],
  };
  const customer = { id: 8, name: '示例客户', phone: '•••• 1200' };
  const state = { item, messages: [], copies: [], records: [], chats: [], entry: 'single_chat_tools', external: 'wm_a' };
  wx.request = ({ url, data, success }) => {
    const ok = data => success({ data, statusCode: 200 });
    if (url.endsWith('/sent/')) {
      state.records.push(data);
      return state.fail ? success({ statusCode: 503, data: {} }) : ok(item);
    }
    if (url.endsWith('/chat/') || url.endsWith('/customers/8/')) return ok(customer);
    if (url.endsWith('/auth/wecom/')) return ok({ external_user_id: state.external });
    if (url.includes('/materials/recipients/?')) return ok({ results: [customer], count: 1, page: 1, pages: 1 });
    if (url.includes('/materials/?')) return ok({ materials: [item], count: 1, page: 1, pages: 1 });
    if (url.endsWith('/materials/3/')) return state.off ? success({statusCode:404,data:{code:'material_inactive'}}) : ok({ ...item });
    throw Error(url);
  };
  wx.qy.getContext = o => o.success({ entry: state.entry });
  wx.qy.getCurExternalContact = o => o.success({ userId: state.external });
  wx.qy.sendChatMessage = o => { state.messages.push(o.news); state.cancel ? o.fail({ errMsg:'cancel' }) : o.success({}); };
  wx.qy.openEnterpriseChat = o => { state.chats.push(o.externalUserIds); o.success({}); };
  wx.setClipboardData = o => { state.copies.push(o.data); o.success(); };
  wx.pageScrollTo = () => {};
  return { ...env, state };
}

test('工作台素材从 CRM 客户列表选人，查看收件人后才发起企微操作', async () => {
  const { page, state, wx } = await sharingRuntime();
  const list = await page('materials');
  const routes = [];
  wx.navigateTo = options => { routes.push(options); options.complete?.(); };
  list.choose({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(routes[0].url, '/pages/material-preview/index?id=3');

  const preview = await page('material-preview', { id: '3' });
  preview.proceed();
  assert.equal(routes[1].url, '/pages/materials/index?pick=3');
  routes[1].events.selected({ id: 8, name: '示例客户', label: '示例客户 · 尾号 1200' });
  assert.equal(preview.data.confirm, true);
  assert.equal(preview.data.customer.label, '示例客户 · 尾号 1200');
  assert.deepEqual([...state.copies, ...state.chats, ...state.records], []);
});

test('素材卡片发送直达选客，选定后仍须确认，完成返回素材库', async () => {
  const { page, state, wx } = await sharingRuntime();
  const routes = [];
  wx.navigateTo = options => {
    routes.push(options.url);
    options.success?.();
    options.complete?.();
  };
  const tap = { currentTarget: { dataset: { index: 0 } } };
  const list = await page('materials');
  list.sendMaterial(tap);
  assert.equal(routes[0], '/pages/materials/index?pick=3&entry=send');
  const picker = await page('materials', { pick: '3', entry: 'send' });
  assert.equal(picker.data.item.id, 3);
  picker.choose(tap);
  assert.equal(routes[1], '/pages/material-preview/index?id=3&customer=8&entry=picker');
  const preview = await page('material-preview', { id: '3', customer: '8', entry: 'picker' });
  assert.equal(preview.data.confirm, true);
  assert.equal(preview.data.customer.id, 8);
  assert.equal(preview.data.fixed, false);
  assert.deepEqual([...state.copies, ...state.chats, ...state.records], []);
  let back;
  wx.navigateBack = options => { back = options; };
  preview.finish();
  assert.equal(back.delta, 2);
});

test('素材群发多选保留搜索前勾选，跳过未关联好友，体验模式不拉起企微或创建任务', async () => {
  const { page, requests, effects } = runtime();
  (await page('login')).startDemo();
  const picker = await page('materials', { pick: '1' });
  const tap = dataset => ({ currentTarget: { dataset } });
  const toggle = (index, checked = true) => picker.toggleRecipient({
    ...tap({ index }), detail: { value: checked ? ['selected'] : [] },
  });
  assert.equal(picker.data.multi, false);
  picker.toggleMulti();
  toggle(0);
  toggle(1);
  assert.equal(picker.data.selectedCount, 2);
  assert.equal(picker.data.unlinkedCount, 1);
  picker.search({ detail: { value: '1003' } });
  await picker.load();
  assert.deepEqual(picker.data.rows.map(row => row.id), [3]);
  toggle(0);
  assert.equal(picker.data.selectedCount, 3);
  await picker.confirmSelection();
  assert.deepEqual(picker.data.plan.eligible.map(row => row.id), [1, 3]);
  assert.deepEqual(picker.data.plan.skipped.map(row => row.id), [2]);
  await picker.submitBroadcast();
  assert.match(picker.data.broadcastError, /体验模式/);
  assert.equal(picker.data.selectedCount, 3);
  assert.deepEqual(requests, []);
  assert.deepEqual(effects, []);
});

async function directPicker() {
  const { wx, page, state } = await sharingRuntime();
  const picker = await page('materials', { pick: '3' });
  const contacts = [{ id: 8, external_user_id: 'wm_a' }, { id: 9, external_user_id: 'wm_b' }];
  const calls = [], shares = [];
  const control = { version: '4.1.10', platform: 'ios', preselect: true, contacts };
  wx.getSystemInfoSync = () => ({ environment: 'wxwork', platform: control.platform });
  wx.qy.getSystemInfo = o => o.success({ version: control.version });
  wx.qy.canIUse = schema => schema === 'shareToExternalContact.object.externalUserIds' && control.preselect;
  wx.qy.shareToExternalContact = o => {
    shares.push(o);
    if (control.error) o.fail({ errMsg: control.error });
    else o.success({});
  };
  wx.request = ({ url, data, success }) => {
    calls.push({ url, data });
    if (url.endsWith('/broadcasts/plan/')) return success({ statusCode: 200, data: {
      selection_digest: 'snapshot', eligible: [{ id: 8 }, { id: 9 }], skipped: [{ id: 10, reason: 'no_wecom' }],
    } });
    if (url.endsWith('/broadcasts/direct/')) return success(control.response || {
      statusCode: 200, data: { contacts: control.contacts, material: state.item },
    });
    throw Error(url);
  };
  picker.toggleMulti();
  picker.setData({ selected: { 8: { id: 8 }, 9: { id: 9 }, 10: { id: 10 } }, selectedCount: 3 });
  await picker.confirmSelection();
  return { picker, control, calls, shares, state };
}

test('预选群发只传复核通过的企微客户和图册链接，双击和返回不重发或写送达', async () => {
  const { picker, calls, shares, state } = await directPicker();
  assert.equal(picker.data.plan.skipped[0].reasonLabel, '未关联企微');
  await Promise.all([picker.submitBroadcast(), picker.submitBroadcast()]);
  await picker.onShow();
  await picker.submitBroadcast();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].data, { code: 'sample', version: 'a', selection_digest: 'snapshot', customer_ids: [8, 9, 10] });
  assert.equal(shares.length, 1);
  assert.deepEqual(shares[0].externalUserIds, ['wm_a', 'wm_b']);
  assert.deepEqual(shares[0].attachments, [{ msgtype: 'link', link: {
    title: state.item.title, url: state.item.view_url, desc: state.item.summary, imgUrl: state.item.image_url,
  } }]);
  assert.equal(picker.data.selectedCount, 0);
  assert.deepEqual(state.records, []);
});

test('企微群发拦截不支持预选、未知版本、异常名单和权限变化，取消失败保留选择', async () => {
  for (const change of [{ version: '4.1.9' }, { version: '' }, { platform: 'mac' }, { preselect: false },
    { contacts: [] }, { contacts: [{ id: 8, external_user_id: 'a' }, { id: 9, external_user_id: 'a' }] },
    { contacts: [{ id: 9, external_user_id: 'a' }, { id: 8, external_user_id: 'b' }] },
    { response: { statusCode: 403, data: { code: 'wecom_user_mismatch' } } },
    { response: { statusCode: 409, data: { code: 'material_broadcast_changed' } } },
    { error: 'cancel' }, { error: 'no permission' }, { error: 'fail' }]) {
    const { picker, control, shares, calls } = await directPicker();
    Object.assign(control, change);
    await picker.submitBroadcast();
    assert.ok(picker.data.broadcastError);
    assert.equal(picker.data.selectedCount, 3);
    assert.equal(picker.data.submitting, false);
    assert.equal(shares.length, change.error ? 1 : 0);
    assert.equal(calls.every(c => /broadcasts\/(plan|direct)\/$/.test(c.url)), true);
    if (change.response?.statusCode === 409) assert.equal(picker.data.plan, null);
    if (change.error === 'fail') {
      await picker.submitBroadcast();
      picker.closeBroadcastReview();
      await picker.confirmSelection();
      assert.equal(shares.length, 1);
      assert.equal(picker.data.review, false);
    }
    if (change.error === 'cancel') {
      delete control.error;
      await picker.submitBroadcast();
      assert.equal(shares.length, 2);
    }
  }
});

test('素材旧群发记录仍可查看和刷新，不调用新群发或旧创建入口', async () => {
  const { page, wx, state } = await sharingRuntime();
  const batch = '00000000-0000-4000-8000-000000000001';
  const urls = [];
  wx.request = ({ url, method, success }) => {
    assert.equal(method, 'GET');
    urls.push(url);
    success({ statusCode: 200, data: { batch, material: state.item, status: 'sent', counts: { sent: 1 } } });
  };
  const history = await page('material-preview', { id: '3', entry: 'broadcasts', batch });
  await history.refreshBroadcast();
  assert.equal(history.data.task.sent, 1);
  assert.equal(urls.length, 2);
  assert.ok(urls[0].endsWith('/broadcasts/' + batch + '/'));
  assert.equal(urls[1], urls[0] + '?refresh=1');
});

test('从档案分享仅在确认后计数，重复点击和只打开会话均不计数', async () => {
  const { page, state } = await sharingRuntime();
  const p = await page('material-preview', { id: '3', customer: '8' });
  p.proceed();
  p.cancel();
  await p.send();
  assert.equal(state.chats.length, 0);
  p.proceed();
  await Promise.all([p.send(), p.send()]);
  assert.equal(p.data.state, 'pending');
  assert.deepEqual(state.chats, ['wm_a']);
  assert.deepEqual(state.copies, ['珍珠图册\nhttps://example.com/notebook/3']);
  p.notSent();
  await p.save();
  assert.equal(state.records.length, 0);
  p.proceed();
  await p.send();
  await Promise.all([p.save(), p.save()]);
  assert.deepEqual(state.records, [{ customer_id: 8, channel: 'manual', request_id: 'attempt' }]);
  assert.equal(state.messages.length, 0);
});

test('单聊工具栏只发一次卡片，记录重试复用同一 ID', async () => {
  const { page, state } = await sharingRuntime();
  const p = await page('material-preview', { id: '3', customer: '8', entry:'toolbar' });
  state.fail = true;
  p.proceed();
  await p.send();
  assert.equal(p.data.state, 'failed');
  state.fail = false;
  await p.send();
  await p.save();
  assert.equal(p.data.state, 'saved');
  assert.deepEqual(state.messages, [{ title:'珍珠图册', desc:'六页', imgUrl:state.item.image_url, link:state.item.view_url }]);
  assert.equal(state.records.length, 2);
  assert.equal(state.records[0].channel, 'toolbar');
  assert.deepEqual(state.records[1], state.records[0]);
  assert.equal(state.copies.length, 0);
});

test('群聊、切换会话、取消、素材更新和停用均不计数', async () => {
  const { page, state } = await sharingRuntime();
  state.entry = 'group_chat_tools';
  assert.match((await page('materials', { entry: 'toolbar' })).data.blocked, /单聊/);
  state.entry = 'single_chat_tools';
  const p = await page('material-preview', { id: '3', customer: '8', entry:'toolbar' });
  state.external = 'wm_b';
  p.proceed(); await p.send();
  assert.match(p.data.warning,/切换/);
  assert.equal(state.messages.length, 0);
  state.external = 'wm_a';
  state.cancel = true;
  p.proceed(); await p.send();
  assert.match(p.data.warning,/取消/);
  state.item.version = 'b';
  p.proceed(); await p.send();
  assert.match(p.data.warning,/更新/);
  state.off = true;
  p.proceed(); await p.send();
  assert.match(p.data.error,/停用/);
  assert.equal(state.messages.length, 1);
  assert.equal(state.records.length, 0);
});

test('体验模式下组合筛选、翻页、尾号选客、预览和模拟发送不访问线上服务', async () => {
  const { page, wx, requests, effects } = runtime();
  wx.pageScrollTo = () => {};
  (await page('login')).startDemo();
  const lib = await page('materials');
  const evt = dataset => ({ currentTarget:{dataset} });
  assert.deepEqual(lib.data.rows.map(r => r.kind), ['product', 'product', 'product']);
  await lib.filter(evt({field:'kind',id:''}));
  await lib.onReachBottom();
  assert.equal(lib.data.rows[4].id, 5);
  await lib.filter(evt({field:'kind',id:'story'}));
  await lib.filter(evt({field:'format',id:'pdf'}));
  assert.equal(lib.data.page,1);
  assert.deepEqual(lib.data.rows.map(r=>r.title),['珍珠养护指南']);
  await lib.filter(evt({field:'kind',id:'script'}));
  assert.equal(lib.data.rows.length, 0);
  assert.equal(lib.data.pages, 1);
  await lib.reset();
  const preview = await page('material-preview', {id:'1'});
  preview.turn(evt({delta:1}));
  assert.equal(preview.data.index,1);
  const pick = await page('materials',{pick:'1'});
  pick.search({ detail:{ value:'1002' } });
  await pick.load();
  assert.equal(pick.data.count,1);
  wx.navigateTo = opts => opts.events.selected(pick.data.rows[0]);
  preview.proceed();
  assert.equal(preview.data.customer.id,2);
  await preview.send();
  await preview.save();
  assert.equal(preview.data.state,'saved');
  assert.deepEqual(requests,[]);
  assert.deepEqual(effects,[]);
});

test('SA 代客补报名随请求提交携伴人数与截止后原因，人数受剩余席位限制', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const customer = await page('event-assistance', { mode: 'register' });
  const requests = [];
  customer.api = async (path, options) => {
    assert.equal(path, 'ba/mini/customers/2/event-registration/');
    if (!options) return [{ id: 7, name: '补报名场次', starts_at: new Date().toISOString(), remaining: 3, companion_limit: 3, late: true }];
    requests.push(options.data);
    return { event: 7, status: 'confirmed', created: true, companion_count: 0 };
  };
  await customer.selectCustomer({ currentTarget: { dataset: { id: 2 } } });
  await customer.pickEvent({ currentTarget: { dataset: { id: 7 } } });
  assert.deepEqual(customer.data.chosenEvent.countOptions, ['0 位']);
  customer.consentEvent({ detail: { value: ['yes'] } });
  customer.pickEventCount({ detail: { value: 0 } });
  await customer.registerEvent();
  assert.equal(requests.length, 0);
  assert.match(customer.data.eventError, /原因/);
  customer.editEventReason({ detail: { value: '客户电话确认' } });
  await customer.registerEvent();
  assert.deepEqual(requests, [{ event_id: 7, consent: true, companion_count: 0, reason: '客户电话确认' }]);
  assert.match(customer.data.eventMessage, /报名成功/);
});

test('修改携伴使用现有预留数，无活动容量字段时只允许减少并保持原筛选', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const activity = await page('events');
  const detail = await page('event-guest', { eventId: 1, guestId: 1 });
  detail.eventId = 7;
  const guest = { id: 1, name: '林女士', status: 'confirmed', reserved: 2,
    companions: [{ name: '王女士', status: 'confirmed' }], brought_by: null };
  const event = { id: 7, name: '活动', starts_at: new Date(Date.now() + 3600000).toISOString(), status: 'open', closed: false, guests: [guest] };
  const requests = [];
  activity.api = detail.api = async (path, options) => {
    if (path === 'campaigns/advisor-events/') return [event];
    assert.equal(path, 'ba/mini/customers/1/event-registration/');
    requests.push(options.data);
    guest.reserved = options.data.companion_count;
    return { event: 7, status: 'confirmed', created: false, companion_count: guest.reserved };
  };
  await activity.load();
  await activity.selectTab({ currentTarget: { dataset: { id: 'confirmed' } } });
  await detail.load();
  detail.openCompanions();
  assert.equal(detail.data.count, 2);
  assert.equal(detail.data.options.hasLimits, false);
  assert.equal(detail.data.options.joined, 1);
  assert.deepEqual(detail.data.options.options, ['0 位', '1 位', '2 位']);
  detail.confirmConsent({ detail: { value: ['yes'] } });
  detail.pickCount({ detail: { value: 3 } });
  await detail.saveCompanions();
  assert.equal(requests.length, 0);
  detail.pickCount({ detail: { value: 0 } });
  await detail.saveCompanions();
  assert.deepEqual(requests, [{ event_id: 7, consent: true, companion_count: 0 }]);
  await activity.load();
  assert.equal(activity.data.tab, 'confirmed');
  assert.equal(activity.data.visible[0].reserved, 0);
});

test('体验会话可改携伴、代签和现场登记，操作日志倒序显示，会员码重置经二次确认', async () => {
  const { page, crm, wx, requests } = runtime();
  crm.startDemo();
  const activity = await page('events');
  const detail = await page('event-guest', { eventId: 1, guestId: 1 });
  detail.openCompanions();
  detail.pickCount({ detail: { value: 2 } });
  detail.confirmConsent({ detail: { value: ['yes'] } });
  await detail.saveCompanions();
  await activity.onShow();
  assert.equal(activity.data.visible[0].reserved, 2);
  const member = await page('customer', { id: 1 });
  const originalModal = wx.showModal;
  wx.showModal = async () => ({ confirm: false });
  await member.resetMemberCode();
  assert.equal(member.data.resetMessage, '');
  wx.showModal = originalModal;
  await member.resetMemberCode();
  assert.equal(member.data.resetMessage, '会员码已重置。');

  const checkIn = await page('event-assistance', { mode: 'walk' });
  await checkIn.selectCustomer({ currentTarget: { dataset: { id: 1 } } });
  assert.equal(checkIn.data.events[0].reserved, 2);
  await checkIn.pickEvent({ currentTarget: { dataset: { id: 1 } } });
  checkIn.consentEvent({ detail: { value: ['yes'] } });
  wx.showModal = async () => ({ confirm: false });
  await checkIn.changeCustomer();
  assert.equal(checkIn.data.customer.id, 1);
  assert.equal(checkIn.data.eventConsent, true);
  wx.showModal = originalModal;
  await checkIn.registerEvent();
  assert.match(checkIn.data.eventMessage, /已完成代客签到/);
  assert.equal(checkIn.data.events[0].disabled, true);

  await checkIn.changeCustomer();
  assert.equal(checkIn.data.customer, null);
  const walk = checkIn;
  await walk.selectCustomer({ currentTarget: { dataset: { id: 2 } } });
  await walk.pickEvent({ currentTarget: { dataset: { id: 1 } } });
  walk.pickEventCount({ detail: { value: 1 } });
  walk.consentEvent({ detail: { value: ['yes'] } });
  await walk.registerEvent();
  assert.match(walk.data.eventMessage, /已完成现场登记签到/);
  const logs = await page('event-log', { id: 1, name: '珍珠鉴赏会' });
  assert.deepEqual(logs.data.rows.slice(0, 3).map(row => [row.title, row.note]), [
    ['现场登记签到', '携伴 1 位'], ['签到', '携伴 2 位'], ['SA 代报名', '携伴 2 位'],
  ]);
  assert.deepEqual(requests, []);
});

test('报名遇到席位变化刷新选项，保留补报名原因并要求重新确认有效人数', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const customer = await page('event-assistance', { mode: 'register' });
  let remaining = 3;
  customer.api = async (path, options) => {
    if (!options) return [{ id: 7, name: '活动', starts_at: new Date().toISOString(), remaining, companion_limit: 3, late: false }];
    remaining = 1;
    throw Object.assign(new Error('活动已满席。'), { code: 'capacity_reached' });
  };
  await customer.selectCustomer({ currentTarget: { dataset: { id: 2 } } });
  await customer.pickEvent({ currentTarget: { dataset: { id: 7 } } });
  customer.pickEventCount({ detail: { value: 2 } });
  customer.editEventReason({ detail: { value: '客户电话确认' } });
  customer.consentEvent({ detail: { value: ['yes'] } });
  await customer.registerEvent();
  assert.equal(customer.data.chosenEvent.id, 7);
  assert.equal(customer.data.eventCount, 0);
  assert.equal(customer.data.eventConsent, false);
  assert.equal(customer.data.eventReason, '客户电话确认');
  assert.match(customer.data.eventError, /已刷新/);
});

const tapData = dataset => ({ currentTarget: { dataset } });
const submitForm = value => ({ detail: { value } });

// Exercise the native page definitions and request wrapper, including Bearer auth.
async function taskRuntime(handler) {
  const env = await advisorRuntime();
  env.wx.getRandomValues = ({ success }) => success({ randomValues: new Uint8Array(16).buffer });
  env.wx.request = ({ url, method, header, data, success }) => {
    assert.equal(header.Authorization, 'Bearer test-session');
    const path = url.split('/api/')[1];
    const response = handler(path, method, data);
    assert.ok(response, '未预期的请求 ' + path);
    success({ statusCode: response.statusCode || 200, data: response.body || response });
  };
  return env;
}

const taskSummary = { total: 2, completed: 1, pending: 1, overdue: 0, failed: 0 };
const taskResponse = results => ({ results, page: 1, page_size: 20, summary: taskSummary, count: results.length,
  groups: [{ staff_id: 7, name: 'SA 7', ...taskSummary }] });

test('到期联系直达同一客户企微，记录结果按需打开', async () => {
  const calls = [];
  const duty = { key: 'contact:1', kind: 'contact', status: 'pending', action: '到期联系客户',
    title: '周女士', target: { customer_id: 9 }, due_at: '2026-12-25T09:00:00Z' };
  const { page, wx, routes } = await taskRuntime((path, method, data) => {
    calls.push({ path, method, data });
    if (path === 'ba/mini/auth/wecom/') return { external_user_id: 'linked_9' };
    if (path.startsWith('tasks/')) return taskResponse([duty]);
    if (path === 'ba/mini/performance/?period=month') return monthlyFigures;
    if (path === 'customers/9/') return { id: 9, name: '周女士' };
    if (path === 'customers/9/profile/') return { timeline: [] };
    return { user: { role: 'advisor' } };
  });
  const home = await page('workbench');
  const tasks = await page('tasks');
  await page('service-tasks', { mode: 'contact' });
  assert.match(home.data.todayTasks[0].url, /tasks\/index\?task_key=contact%3A1/);
  assert.equal(tasks.data.rows[0].canChat, true);
  assert.equal(routes.pop(), '/pages/tasks/index?scope=open&kind=contact');
  const chats = [];
  wx.qy.openEnterpriseChat = ({ externalUserIds, success }) => { chats.push(externalUserIds); success({}); };
  wx.setClipboardData = () => assert.fail('直接打开企微时不复制话术');
  const beforeRoutes = routes.length;
  await tasks.openCustomerConversation(tapData({ customerId: 9, customerName: '周女士' }));
  assert.equal(tasks.data.openingCustomerId, null);
  assert.deepEqual(chats, ['linked_9']);
  assert.equal(routes.length, beforeRoutes);
  assert.ok(calls.filter(({ method }) => method === 'POST').every(({ path, data }) =>
    path === 'ba/mini/auth/wecom/' && data.customer_id === 9));
  assert.equal(home.data.summary.pending, 1);

  const recordUrl = tasks.data.rows[0].url;
  const record = await page('contact', Object.fromEntries(new URLSearchParams(recordUrl.split('?')[1])));
  assert.equal(record.data.recordOnly, true);
  assert.equal(record.data.canChat, false);
  assert.ok(calls.every(({ path }) => !path.includes('scripts')));
  record.editNote(submitForm('已联系客户'));
  await record.save();
  assert.equal(calls.find(({ path }) => path === 'customers/9/follow-ups/').data.note, '已联系客户');
});

test('任务路径未开放时独立提示，工作台仍显示通知和月业绩', async () => {
  const { page } = await taskRuntime(path => {
    if (path.startsWith('tasks/')) return { statusCode: 403, code: 'ba_path_not_allowed' };
    if (path.startsWith('ba/mini/tasks/')) return { statusCode: 404, body: 'missing' };
    if (path === 'ba/mini/performance/?period=month') return monthlyFigures;
    if (path.startsWith('ba/mini/notices/')) return { unread: 3 };
    return { user: { role: 'advisor' } };
  });
  const home = await page('workbench');
  assert.equal(home.data.stats.created, 12);
  assert.equal(home.data.stats.orders, 7);
  assert.equal(home.data.unread, 3);
  assert.equal(home.data.summary, null);
  assert.match(home.data.boardError, /尚未开放/);
});

test('首页跨日期显示前三条和总数，预约进入全部待办，重试后显示空态', async () => {
  const paths = [];
  let response;
  let fallbackResponse;
  const { page } = await taskRuntime(path => {
    if (!path.startsWith('tasks/')) {
      if (path === 'ba/mini/performance/?period=month') return monthlyFigures;
      return { user: { role: 'advisor' } };
    }
    paths.push(path);
    return fallbackResponse && new URLSearchParams(path.split('?')[1]).get('status') === 'overdue' ? fallbackResponse : response;
  });
  const due_at = '2099-12-25T09:00:00Z';
  const confirmation = { key: 'confirm:9:11:confirm', kind: 'confirm', status: 'pending', due_at,
    action: '确认到店安排', title: '周女士', target: { appointment_id: 9, slot_id: 11, customer_id: 7 },
    progress: { actionable: true } };
  const gift = { key: 'give:2', kind: 'give', status: 'pending', due_at: '2099-12-26T09:00:00Z',
    action: '礼品派发', title: '圣诞礼赠', progress: { delivered: 6, quantity: 10 } };
  const outreach = { key: 'contact:2', kind: 'contact', status: 'pending', due_at: '2099-12-27T09:00:00Z' };
  response = { ...taskResponse([confirmation, gift, outreach]), count: 3,
    summary: { total: 12, completed: 0, pending: 3, overdue: 9, failed: 0 } };
  const home = await page('workbench');
  const homeQuery = new URLSearchParams(paths[0].split('?')[1]);
  assert.equal(homeQuery.get('scope'), 'open');
  assert.equal(homeQuery.get('page_size'), '3');
  assert.equal(homeQuery.get('status'), 'pending');
  assert.deepEqual(home.data.todayTasks.map(row => row.key), [confirmation.key, gift.key, outreach.key]);
  assert.match(home.data.todayTasks[0].meta, /周女士 · 2099-12-25 17:00/);
  assert.match(home.data.todayTasks[1].meta, /圣诞礼赠 · 已发 6\/10/);
  assert.equal(home.data.taskCount, 12);
  const query = Object.fromEntries(new URLSearchParams(home.data.todayTasks[0].url.split('?')[1]));
  const task = await page('tasks', { ...query, task_key: encodeURIComponent(query.task_key) });
  assert.equal(task.data.rows[0].canConfirm, true);
  assert.equal(task.data.taskKey, confirmation.key);
  assert.equal(task.data.status, 'pending');
  assert.equal(new URLSearchParams(paths[1].split('?')[1]).get('scope'), 'open');
  response = { statusCode: 500, body: { detail: '暂不可用' } };
  await home.onShow();
  assert.ok(home.data.boardError);
  assert.deepEqual(home.data.todayTasks, []);
  const overdueSummary = { total: 4, pending: 0, completed: 0, overdue: 4, failed: 0 };
  const overdue = [21, 22, 23].map(day => ({
    key: 'contact:' + day, kind: 'contact', status: 'overdue', due_at: '2026-12-' + day + 'T09:00:00Z',
  }));
  response = { ...taskResponse([]), summary: overdueSummary };
  fallbackResponse = { ...taskResponse(overdue), summary: overdueSummary, count: 4 };
  await home.loadBoard();
  assert.equal(home.data.boardError, '');
  assert.equal(home.data.taskCount, 4);
  assert.deepEqual(home.data.todayTasks.map(row => row.key), overdue.map(row => row.key));
  assert.ok(home.data.todayTasks.every(row => row.state === '已超期' && row.url.includes('status=overdue')));
  assert.deepEqual(paths.slice(-2), ['tasks/?scope=open&page_size=3&status=pending', 'tasks/?scope=open&page_size=3&status=overdue']);

  response = { ...taskResponse([confirmation]), summary: { ...overdueSummary, total: 5, pending: 1 } };
  await home.loadBoard();
  assert.deepEqual(home.data.todayTasks.map(row => row.key), [confirmation.key, overdue[0].key, overdue[1].key]);
  assert.deepEqual(home.data.todayTasks.map(row => row.state), ['待办', '已超期', '已超期']);
  assert.equal(home.data.taskCount, 5);
  assert.equal(paths.at(-1), 'tasks/?scope=open&page_size=2&status=overdue');
  const overdueQuery = Object.fromEntries(new URLSearchParams(home.data.todayTasks[1].url.split('?')[1]));
  const overduePage = await page('tasks', overdueQuery);
  assert.equal(overduePage.data.status, 'overdue');
  response = { ...taskResponse([]), summary: { ...taskSummary, total: 0, pending: 0, completed: 0 } };
  await home.loadBoard();
  assert.equal(home.data.taskCount, 0);
});

test('SA 电话待办保留轮次，跟进携带任务与下次约定，普通跟进不复用这些字段', async () => {
  const saved = [];
  const { page } = await taskRuntime((path, method, data) => {
    if (path === 'ba/mini/auth/session/') return { user: { role: 'advisor' } };
    if (path.startsWith('tasks/')) return taskResponse([{ key: 'phone:51', kind: 'phone', status: 'pending',
      target: { phone_task_id: 51, customer_id: 9, event_id: 4, invitation_id: 3, round: 'A' } }]);
    if (method === 'POST') { saved.push({ path, data }); return { id: 1 }; }
    if (path === 'customers/9/') return { id: 9, name: '李' };
    if (path === 'campaigns/advisor-events/') return [];
    return { timeline: [], scripts: [] };
  });
  const board = await page('tasks', { scope: 'open', kind: 'phone' });
  assert.equal(board.data.summary.pending, 1);
  assert.equal(board.data.labels.includes('年度复核'), false);
  const query = Object.fromEntries(new URLSearchParams(board.data.rows[0].url.split('?')[1]));
  const p = await page('contact', query);
  p.chooseChannel(tapData({ channel: 0 }));
  p.editNote(submitForm('电话已接通'));
  p.nextDate(submitForm('2027-01-15'));
  p.nextNote(submitForm('  确认到店时间 '));
  await p.save();
  assert.equal(saved[0].path, 'customers/9/follow-ups/');
  assert.equal(saved[0].data.channel, 'phone');
  assert.equal(saved[0].data.phone_task_id, 51);
  assert.equal(saved[0].data.next_contact_on, '2027-01-15');
  assert.equal(saved[0].data.next_contact_note, '确认到店时间');
  p.editNote(submitForm('普通跟进'));
  await p.save();
  assert.deepEqual(Object.keys(saved[1].data).sort(), ['channel', 'note', 'request_id']);
  const notice = await page('contact', { id: '9', channel: 'phone' });
  await notice.matchPhone({ round: 'B', invitation_id: 3, event_id: 4 });
  assert.ok(!notice.data.phoneTaskId);
  await notice.matchPhone({ round: 'A', invitation_id: 3, event_id: 4 });
  assert.equal(notice.data.phoneTaskId, 51);
});

test('店长按人员筛选，团队电话任务不可代办，无归属预约按时段提交确认，复核保留原因', async () => {
  const calls = [];
  const { page } = await taskRuntime((path, method, data) => {
    calls.push({ path, method, data });
    if (path === 'ba/mini/auth/session/') return { user: { role: 'manager' } };
    if (method === 'POST') return { id: 1 };
    return taskResponse([
      { key: 'phone:4', kind: 'phone', staff_id: 7, target: { customer_id: 9, phone_task_id: 4 } },
      { key: 'confirm:3', kind: 'unowned', target: { appointment_id: 3, slot_id: 8 }, progress: { phase: 'confirm', actionable: true } },
      { key: 'review:1', kind: 'review', target: { review_id: 1 }, progress: { decision: 'pending' } },
      { key: 'review:2', kind: 'review', target: { review_id: 2 }, progress: { decision: 'applied' } },
    ]);
  });
  const p = await page('tasks');
  assert.equal(p.data.rows[0].owner, 'SA 7');
  assert.doesNotMatch(p.data.rows[0].url, /phoneTaskId/);
  assert.equal(p.data.rows[3].canReview, false);
  p.edit(tapData({ key: 'confirm:3' }));
  p.choose(tapData({ result: 'unreachable' }));
  await p.submit();
  p.edit(tapData({ key: 'review:1' }));
  p.note(submitForm('客户已预约'));
  await p.submit();
  assert.deepEqual(calls.filter(r => r.method === 'POST'), [
    { path: 'bookings/appointments/3/confirm-contact/', method: 'POST', data: { slot_id: 8, result: 'unreachable', note: '' } },
    { path: 'tiers/reviews/1/keep/', method: 'POST', data: { reason: '客户已预约' } },
  ]);
  await p.change(tapData({ filter: 'staff', value: 7 }));
  assert.match(calls.at(-1).path, /staff_id=7/);
  await p.change(tapData({ filter: 'scope', value: 'open' }));
  assert.doesNotMatch(calls.at(-1).path, /date=/);
});

test('店长全部待办使用全店总数和服务端分页', async () => {
  const paths = [];
  const { page } = await taskRuntime(path => {
    if (path === 'ba/mini/auth/session/') return { user: { role: 'manager' } };
    paths.push(path);
    const second = new URLSearchParams(path.split('?')[1]).get('page') === '2';
    const staff = second ? 8 : 7;
    const row = { key: 'contact:' + staff, kind: 'contact', status: 'pending', staff_id: staff };
    return { ...taskResponse([row]), count: 21, summary: { total: 21, completed: 0, pending: 21 },
      groups: [{ staff_id: 7, name: 'SA 7' }, { staff_id: 8, name: 'SA 8' }] };
  });
  const tasks = await page('tasks', { scope: 'open' });
  assert.equal(tasks.data.count, 21);
  assert.equal(tasks.data.summary.total, 21);
  assert.equal(tasks.data.more, true);
  assert.equal(tasks.data.rows[0].owner, 'SA 7');
  await tasks.onReachBottom();
  assert.deepEqual(tasks.data.rows.map(row => row.owner), ['SA 7', 'SA 8']);
  assert.ok(paths.every(path => path.includes('page_size=10')));
  assert.equal(tasks.data.more, false);
  assert.deepEqual(paths.map(path => new URLSearchParams(path.split('?')[1]).get('page')), ['1', '2']);
  assert.ok(paths.every(path => !path.includes('staff_id=') && path.includes('scope=open')));
});

test('预约办理按后端允许的操作提交，保养留店和未到店分别回写', async () => {
  const writes = [];
  const bookings = [5, 6].map(id => ({ id, status: 'confirmed', service: 'repair', customer: { name: '陈' } }));
  const { page } = await taskRuntime((path, method, data) => {
    if (method === 'POST') {
      writes.push([path, data]);
      const row = bookings.find(item => item.id === Number(path.split('/')[3]));
      row.status = path.endsWith('/complete/') ? 'completed' : 'no_show';
      return row;
    }
    const when = new URLSearchParams(path.split('?')[1]).get('when');
    return { appointments: bookings.filter(row => (row.status === 'confirmed') === (when !== 'past'))
      .map(row => ({ ...row, can_complete: row.status !== 'completed', can_no_show: row.id === 5 && row.status === 'confirmed' })) };
  });
  const p = await page('service-tasks', { mode: 'due' });
  p.edit(tapData({ id: 6, action: 'no-show' }));
  await p.submit(submitForm({}));
  p.edit(tapData({ id: 6, action: 'complete' }));
  await p.submit(submitForm({ leave: true, item: '戒指' }));
  assert.deepEqual(p.data.rows.map(row => row.id), [5]);
  await p.filter(tapData({ mode: 'upcoming' }));
  assert.deepEqual(p.data.rows.map(row => row.id), [5]);
  p.edit(tapData({ id: 5, action: 'no-show' }));
  await p.submit(submitForm({}));
  await p.filter(tapData({ mode: 'past' }));
  assert.deepEqual(p.data.rows.map(row => [row.id, row.label]), [[5, '未到店'], [6, '已完成']]);
  assert.equal(p.data.rows.find(row => row.id === 6).can_complete, false);
  assert.deepEqual(writes, [
    ['ba/mini/appointments/6/complete/', { item_name: '戒指', finished: false }],
    ['ba/mini/appointments/5/no-show/', {}],
  ]);
});

test('通知定位指定业务，群发详情可切换同一批次多条消息', async () => {
  const { page, routes } = await taskRuntime(path => path.includes('broadcasts/')
    ? { results: [{ customer_id: 12, status: 'limited' }], page_size: 50, count: 1 }
    : { notices: [] });
  const inbox = await page('notices');
  for (const [target, url] of [
    [{ phone_task_id: 9 }, 'contact/index?id=4&channel=phone&scene=event&phoneTaskId=9'],
    [{ broadcast_id: 3 }, 'broadcast-task/index?ids=3'],
    [{ appointment_id: 7 }, 'service-tasks/index?appointment=7'],
    [{ review_year: 2026 }, 'service-tasks/index?mode=review&year=2026'],
  ]) {
    await inbox.openNotice(tapData({ item: { id: 1, read: true, target, customer_id: 4 } }));
    assert.equal(routes.pop(), '/pages/' + url);
  }
  const p = await page('broadcast-task', { ids: '3,4' });
  await p.change({ currentTarget: { dataset: {} }, detail: { value: 1 } });
  assert.equal(p.data.index, 1);
  assert.equal(p.data.rows[0].label, '已达限额');
});

async function giftRuntime(overrides = {}) {
  const writes = [];
  const env = await taskRuntime((path, method, data) => {
    if (method === 'POST' || method === 'PUT') {
      writes.push([path, data]);
      return { state: 'done' };
    }
    if (path.endsWith('allocations/')) return { staff: [
      { id: 7, name: '陈', working: true, quantity: 4, chosen: 1, delivered: 1, lost: 1 },
      { id: 8, name: '李', working: false, quantity: 0, chosen: 0, delivered: 0 },
    ] };
    if (path.endsWith('unassigned/')) return { customers: [{ id: 39, name: '刘' }] };
    if (path.endsWith('stock/')) return {
      stores: [{ quantity: 5, available: 1, received: 2 }],
      actions: [{ id: 13, kind: 'cancel', state: 'pending' }, { id: 14, kind: 'wrong', state: 'approved' },
        { id: 15, kind: 'replace', parent: 14, state: 'done' }, { id: 16, kind: 'receipt', quantity: 2 }],
    };
    if (path.startsWith('customers/?')) return { results: [{ id: 41, name: '刘', phone: '00000001234' }] };
    return { id: 2, name: '新年', unshared: 1, quantity: 5, selection: 'segment', state: 'active',
      givings: [{ id: 12, customer_name: '林', customer_id: 32, delivered_at: '2026-01-01T00:00:00Z' }], ...overrides };
  });
  return { ...env, writes };
}

test('店长分配计入损耗，旧指派链接转客户管理，店员不可进入库存操作', async () => {
  const { page, writes, routes } = await giftRuntime();
  const gifts = await page('gifts', { id: 2, focus: 'share' });
  gifts.amount({ currentTarget: { dataset: { id: 7 } }, detail: { value: '2' } });
  await gifts.allocate();
  assert.match(gifts.data.error, /分配数量/);
  await page('gift-admin', { id: 2, tab: 'assign' });
  assert.equal(routes.pop(), '/pages/customers/index');
  assert.deepEqual(writes, []);
  const advisor = await giftRuntime({ unshared: undefined });
  await assert.rejects(advisor.page('gift-admin', { id: 2 }), /仅店长/);
  assert.deepEqual(advisor.writes, []);
});

test('门店管理入口独立，流水仅展示入库与盘点，旧取消申请不可操作', async () => {
  const { page, writes } = await giftRuntime();
  const gifts = await page('gifts', { id: 2 });
  assert.equal(gifts.data.sharePage, false);
  assert.equal(gifts.data.showTabs, false);
  const form = await page('gift-admin', { id: 2, tab: 'log', kind: 'approve', case: 13 });
  assert.equal(form.data.editing, '');
  assert.deepEqual(form.data.rows.map(r => r.id), [14]);
  const movements = await page('gift-admin', {id:2, tab:'movements'});
  assert.deepEqual(movements.data.rows.map(r => r.id), [16]);
  assert.deepEqual(writes, []);
});

test('门店登记到货、库存下限和实物收回按单据及申请编号提交', async () => {
  const { page, writes } = await giftRuntime();
  let p = await page('gift-admin', { id: '2' });
  p.edit(tapData({ kind: 'adjust' }));
  await p.submit(submitForm({ quantity: '-2', reference: 'A', reason: '盘点' }));
  assert.match(p.data.error, /库存/);
  await p.submit(submitForm({ quantity: '-1', reference: 'A', reason: '盘点' }));
  p.edit(tapData({ kind: 'receipt' }));
  await p.submit(submitForm({ quantity: '2', reference: 'B' }));
  assert.match(p.data.error, /差异/);
  await p.submit(submitForm({ quantity: '3', reference: 'B' }));
  p = await page('gift-admin', { id: 2, tab: 'log' });
  assert.deepEqual(p.data.rows.map(r => r.choices), [['return']]);
  p.edit(tapData({ kind: 'return', id: 14 }));
  await p.submit(submitForm({ reason: '已收回' }));
  assert.match(p.data.error, /实物/);
  await p.submit(submitForm({ reason: '已收回', checked: true }));
  assert.deepEqual(writes, [
    ['ba/mini/gifts/2/receipts/', { kind: 'adjust', reference: 'A', reason: '盘点', quantity: -1 }],
    ['ba/mini/gifts/2/receipts/', { kind: 'receipt', reference: 'B', reason: '', quantity: 3 }],
    ['ba/mini/gifts/2/exceptions/14/', { action: 'return', reason: '已收回', accepted: true }],
  ]);
});

test('新任务撤销和纠错经过异常接口，历史任务仍走原撤销接口', async () => {
  const { page, writes } = await giftRuntime();
  const p = await page('gift-admin', { id: 2, tab: 'sent' });
  p.edit(tapData({ kind: 'undo', id: 12 }));
  await p.submit(submitForm({ reason: '误点', checked: true }));
  p.edit(tapData({ kind: 'correct', id: 12 }));
  p.keyword(submitForm('1234'));
  await p.search();
  p.select(tapData({ id: 41 }));
  await p.submit(submitForm({ reason: '更正' }));
  assert.deepEqual(writes, [
    ['ba/mini/gifts/2/givings/12/exceptions/', { kind: 'undo', reason: '误点', in_store: true }],
    ['ba/mini/gifts/2/givings/12/exceptions/', { kind: 'correct', reason: '更正', customer_id: 41 }],
  ]);
  const legacy = await giftRuntime({ selection: '' });
  const old = await legacy.page('gift-admin', { id: 2 });
  assert.deepEqual(old.data.tabs, ['sent']);
  old.edit(tapData({ kind: 'undo', id: 12 }));
  await old.submit(submitForm({}));
  assert.deepEqual(legacy.writes, [['ba/mini/gifts/2/givings/12/undo/', {}]]);
});

test('仅路径未开放时使用小程序路由，保级写入不重复，业务拒绝不改用其他路径', async () => {
  const seen = [];
  const { page } = await taskRuntime((path, method) => {
    seen.push(path);
    if (method === 'POST') return { statusCode: 403, code: 'forbidden' };
    if (path.startsWith('tiers/')) return { statusCode: 403, code: 'ba_path_not_allowed' };
    return { results: [{ id: 47, year: 2026, status: 'pending', customer: { name: '李' } }] };
  });
  const p = await page('service-tasks', { mode: 'review', year: '2026' });
  p.edit(tapData({ action: 'keep', id: 47 }));
  await p.submit(submitForm({ reason: '回店' }));
  assert.deepEqual(seen, [
    'tiers/reviews/?status=pending&page=1', 'ba/mini/tiers/reviews/?status=pending&page=1',
    'ba/mini/tiers/reviews/47/keep/',
  ]);
  assert.match(p.data.error, /权限/);
  assert.equal(p.data.editing, 47);
});

test('旧电话通知跨页定位同轮次，不把其他轮次的任务作为本次跟进', async () => {
  const { page } = await taskRuntime(path => {
    if (path === 'customers/9/') return { id: 9, name: '李' };
    if (path.startsWith('tasks/')) {
      const second = path.includes('&page=2');
      const target = { customer_id: 9, round: second ? 'A' : 'B', event_id: 1, invitation_id: 3, phone_task_id: second ? 52 : 36 };
      return { ...taskResponse([{ target }]), count: 2, page_size: 1 };
    }
    return { scripts: [], timeline: [] };
  });
  const p = await page('contact', { id: '9', channel: 'phone' });
  await p.matchPhone({ round: 'A', event_id: 1, invitation_id: 3 });
  assert.equal(p.data.phoneTaskId, 52);
});

test('错赠须上报，获批后才允许补送，不重复处理已收回的实物', async () => {
  const { page, writes } = await giftRuntime();
  const p = await page('gift-admin', { id: 2, tab: 'sent' });
  p.edit(tapData({ kind: 'wrong', id: 12 }));
  await p.submit(submitForm({ reason: '送错' }));
  const api = p.api;
  p.api = async (path, options) => path.endsWith('/stock/') ? {
    stores: [], actions: [
      { id: 17, kind: 'wrong', state: 'pending' },
      { id: 18, kind: 'wrong', state: 'approved' },
      { id: 19, kind: 'return', parent: 18, state: 'done' },
    ],
  } : api(path, options);
  p.setData({ tab: 'log' });
  await p.load();
  p.edit(tapData({ kind: 'approve', id: 17 }));
  assert.equal(p.data.editing, '');
  assert.deepEqual(p.data.rows[1].choices, ['replace']);
  p.edit(tapData({ kind: 'replace', id: 18 }));
  await p.submit(submitForm({ reason: '补送' }));
  assert.deepEqual(writes, [
    ['ba/mini/gifts/2/givings/12/exceptions/', { kind: 'wrong', reason: '送错' }],
    ['ba/mini/gifts/2/exceptions/18/', { action: 'replace', reason: '补送' }],
  ]);
});

test('任务中心按职责切换，清除人员与类型，店长代办联系，复核显示消费', async () => {
  const queries = [];
  const { page } = await taskRuntime(path => {
    if (!path.startsWith('tasks/')) return { user: { role: 'manager' } };
    const q = new URLSearchParams(path.split('?')[1]);
    queries.push(q);
    return taskResponse(q.get('role') === 'manager' ? [
      { kind: 'review', progress: { from_tier: 'vic', to_tier: 'core', spend: '68000.00', decision: 'pending' },
        target: { review_id: 4 } },
    ] : [{ kind: 'contact', staff_id: 7, target: { customer_id: 9 },
      progress: { last_contact: '2026-12-01T02:00:00Z', reason: '分级服务到期' } }]);
  });
  const p = await page('tasks', { role: 'advisor', kind: 'contact' });
  assert.equal(p.data.rows[0].url, '/pages/contact/index?id=9&mode=record');
  assert.ok(p.data.rows[0].canChat);
  assert.equal(p.data.rows[0].detail, '');
  assert.ok(!p.keys.includes('review'));
  await p.change(tapData({ filter: 'staff', value: 7 }));
  await p.change(tapData({ filter: 'role', value: 'manager' }));
  assert.deepEqual(p.keys, ['', 'allocate', 'assign', 'unowned', 'review']);
  assert.equal(queries.at(-1).get('role'), 'manager');
  assert.ok(!queries.at(-1).has('staff_id'));
  assert.match(p.data.rows[0].detail, /VIC → 核心客户 · 年度消费 ¥68,000/);
  await p.onShow();
  assert.equal(p.data.role, 'manager');
  await p.change(tapData({ filter: 'role', value: '' }));
  assert.ok(!queries.at(-1).has('role'));
  assert.ok(p.keys.includes('review') && p.keys.includes('contact'));
});

test('预约管理按编号定位，切换历史预约后清除编号', async () => {
  const paths = [];
  const { page } = await taskRuntime(path => { paths.push(path); return { appointments: [] }; });
  const p = await page('service-tasks', { mode: 'due', appointment: 9 });
  assert.match(paths.at(-1), /appointment_id=9/);
  await p.filter(tapData({ mode: 'past' }));
  assert.equal(paths.at(-1), 'ba/mini/appointments/?when=past&page=1');
});

test('复核失败保留理由和筛选，重试成功后回到仍有记录的页码', async () => {
  let writes = 0;
  const { page } = await taskRuntime((path, method) => {
    if (path === 'ba/mini/auth/session/') return { user: { role: 'manager' } };
    if (method === 'POST') {
      assert.equal(path, 'tiers/reviews/22/keep/');
      return ++writes === 1 ? { statusCode: 500, body: { detail: '请重试' } } : { ok: true };
    }
    const query = new URLSearchParams(path.split('?')[1]);
    assert.equal(query.get('role'), 'manager');
    assert.equal(query.get('scope'), 'open');
    const second = query.get('page') === '2';
    const rows = second && writes === 2 ? [] : [{ key: 'review:22', kind: 'review', status: 'pending',
      progress: { decision: 'pending' }, target: { review_id: 22 } }];
    return { ...taskResponse(rows), count: writes === 2 ? 20 : 21 };
  });
  const p = await page('tasks', { role: 'manager', scope: 'open' });
  await p.onReachBottom();
  p.edit(tapData({ key: 'review:22' }));
  p.note(submitForm('客户已预约'));
  await p.change(tapData({ filter: 'role', value: 'advisor' }));
  await p.submit();
  assert.ok(p.data.error);
  assert.equal(p.data.note, '客户已预约');
  assert.equal(p.data.editing, 'review:22');
  await p.submit();
  assert.equal(p.data.error, '');
  assert.equal(p.data.page, 1);
  assert.equal(p.data.role, 'manager');
  assert.equal(p.data.more, false);
});

test('V6 提醒复核变化保留其余勾选，超时重查使用同一请求编号', async () => {
  const env = await advisorRuntime();
  const p = await env.page('event-reminder');
  const candidates = [1,2,3].map(id => ({ id, name: '客户' + id }));
  const plan = { event_id: 4, candidate_count: 3, eligible_count: 3, eligible_ids: [1,2,3],
    excluded: [], interval_hours: 36, content: '请回复活动邀请', plan_id: 'p1', expires_at: new Date(Date.now()+600000).toISOString() };
  p.source = { eventId: 4, candidates, plan, name: '活动' };
  p.start();
  p.change({ currentTarget: { dataset: { id: 3 } } });
  p.draft();
  const requests = [];
  p.api = async (path, { data }) => {
    if (path.endsWith('plan/')) return { ...plan, plan_id: 'p2', eligible_count: 2, eligible_ids: [2,3], excluded: [{ customer_id: 1, reason: 'responded' }] };
    requests.push(structuredClone(data));
    if (requests.length === 1) throw Object.assign(Error(), { code: 'selection_changed', remainingIds: [2] });
    if (requests.length === 2) throw Error('timeout');
    return { event_id: 4, request_id: data.request_id, broadcast_ids: [61] };
  };
  await p.submit();
  assert.equal(p.data.confirm, false);
  assert.deepEqual([...p.selected], [2]);
  p.draft();
  await p.submit();
  assert.equal(p.data.uncertain, true);
  await p.submit();
  assert.deepEqual(requests[2], requests[1]);
  assert.match(env.routes.pop(), /broadcast-task.*ids=61/);
});

test('通知触底防重、失败原页重试，筛选切换丢弃迟到响应', async () => {
  const { page } = await taskRuntime(() => ({ notices: [{ id: 1 }], has_more: true, page: 1 }));
  const inbox = await page('notices');
  const calls = [];
  let finish;
  inbox.api = async path => {
    calls.push(path);
    if (path.includes('kind=')) return { notices: [{ id: 8 }], page: 1, has_more: false };
    if (calls.length === 1) throw Error('中断');
    if (calls.length === 2) return { notices: [{ id: 1 }, { id: 2 }], page: 2, has_more: true };
    return new Promise(resolve => { finish = resolve; });
  };
  await Promise.all([inbox.onReachBottom(), inbox.onReachBottom()]);
  assert.equal(inbox.data.moreError, '中断');
  await inbox.onReachBottom();
  assert.equal(calls.length, 1);
  await inbox.loadMore();
  assert.deepEqual(calls, ['ba/mini/notices/?page=2', 'ba/mini/notices/?page=2']);
  assert.deepEqual(inbox.data.result.notices.map(row => row.id), [1, 2]);
  const pending = inbox.onReachBottom();
  await inbox.pick(tapData({ i: 1 }));
  finish({ notices: [{ id: 3 }], page: 3, has_more: false });
  await pending;
  assert.deepEqual(inbox.data.result.notices.map(row => row.id), [8]);
  assert.equal(inbox.data.loadingMore, false);
});

test('现场登记名单按十条请求，续载保留关联主客和未提交表单', async () => {
  const calls = [];
  const { page } = await taskRuntime(path => {
    calls.push(path);
    const number = calls.length;
    return { results: [{ id: number, name: '来宾' + number }], can_walk_in: true, next: number === 1 };
  });
  const lead = await page('event-assistance', { eventId: '8', mode: 'lead-walk' });
  lead.selectLeadPerson(tapData({ id: 1 }));
  lead.setData({ leadReason: '补登记' });
  await lead.loadLeadMore();
  await lead.loadLeadMore();
  assert.equal(calls.length, 2);
  assert.ok(calls.every(path => path.includes('page_size=10')));
  assert.deepEqual(lead.data.leadRows.map(row => row.id), [1, 2]);
  assert.equal(lead.data.leadHost.id, 1);
  assert.equal(lead.data.leadReason, '补登记');
});

test('预约列表按固定批次追加，查看客户返回保留记录和页码', async () => {
  const calls = [];
  const { page } = await taskRuntime(path => {
    calls.push(path);
    return { appointments: [{ id: calls.length, status: 'confirmed' }], has_more: calls.length === 1 };
  });
  const list = await page('service-tasks');
  await list.onReachBottom();
  list.markCustomerOpened();
  await list.onShow();
  assert.deepEqual(list.data.rows.map(row => row.id), [1, 2]);
  assert.equal(list.data.page, 2);
  assert.deepEqual(calls, ['ba/mini/appointments/?when=upcoming&page=1', 'ba/mini/appointments/?when=upcoming&page=2']);
});
