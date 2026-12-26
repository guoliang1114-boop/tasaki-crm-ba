// node --test tests/mini-workspace.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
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
    showModal: async () => ({ confirm: true }),
    reLaunch: navigate, redirectTo: navigate, switchTab: navigate, navigateTo: navigate,
    navigateBack: () => routes.push('back'), showToast() {},
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    request(options) {
      requests.push(options);
      const data = options.url.endsWith('/login/') ? { token: 'test-session' } : { id: 42 };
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
  async function page(name, query = {}) {
    const def = load(path.join(root, 'pages', name, 'index'));
    const p = { ...def, data: structuredClone(def.data), setData(data) { Object.assign(this.data, data); } };
    await p.onLoad?.(query);
    await p.onShow?.();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(!p.data.error, p.data.error);
    return p;
  }
  return { wx, page, routes, requests, storage, effects, crm: load(path.join(root, 'lib/crm')) };
}

test('免登录体验可建档、筛选、跟进、签到，退出即重置，全程不连接 CRM、企微或相机', async () => {
  const { page, routes, requests, storage, effects, crm } = runtime();
  await page('workbench');
  assert.equal(routes.pop(), '/pages/login/index');
  (await page('login')).startDemo();
  assert.equal(routes.pop(), '/pages/workbench/index');
  const home = await page('workbench');
  assert.equal(home.data.stats.customers, 3);
  assert.equal(home.data.invitationSummary.total - home.data.invitationSummary.responded, 1);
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
  const contact = await page('contact', { id: '4' });
  assert.equal(contact.data.canChat, false);
  await contact.chat();
  contact.editNote({ detail: { value: '已约到店' } });
  await contact.save();
  await profile.load();
  assert.equal(profile.data.profile.timeline[0].title, '已约到店');
  const events = await page('events');
  await events.scanAndRedeem();
  assert.equal(events.data.selected.counts.attended, 1);
  const account = await page('account');
  assert.equal(account.data.stats.prospects, 2);
  await account.logout();
  assert.equal(crm.isDemo(), false);
  assert.equal(storage.size, 0);
  (await page('employee-login')).startDemo();
  assert.equal((await page('customers')).data.count, 3);
  assert.equal((await page('events')).data.selected.counts.confirmed, 1);
  assert.deepEqual(requests, []);
  assert.deepEqual(effects, []);
});

test('退出后员工登录仍需授权，建档需要同意并以 POST 提交', async () => {
  const { page, requests, crm } = runtime();
  (await page('employee-login')).startDemo();
  const demo = await page('customers');
  await crm.signOut();
  const employee = await page('employee-login');
  await employee.login({ detail: { value: { username: 'test', password: 'test' } } });
  assert.ok(requests[0].url.endsWith('/api/ba/mini/auth/login/'));
  await demo.load();
  const form = await page('new-customer');
  const event = { detail: { value: { name: '示例', phone: '00000000000', salutation: '先生', notes: '到店咨询' } } };
  await form.save(event);
  assert.equal(requests.length, 1);
  form.changeConsent({ detail: { value: ['agreed'] } });
  form.setData({ source: 1, budget: 2, chosen: { 珍珠: true } });
  await form.save(event);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].header.Authorization, 'Bearer test-session');
  assert.equal(requests[1].method, 'POST');
  assert.ok(requests[1].url.endsWith('/api/ba/mini/customers/'));
  assert.deepEqual(requests[1].data, {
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
  await events.openOperations();
  assert.equal(events.data.selected.statusLabel, '邀约中');
  assert.equal(events.data.selected.registrationLabel, '补报名');
  await events.openAssistance(action('walk'));
  assert.equal(routes.length, 0);
  await events.openAssistance(action('register'));
  assert.equal(routes.length, 0);
  await select(1);
  await events.openOperations();
  assert.equal(events.data.selected.statusLabel, '活动当天');
  await events.openAssistance(action('register'));
  assert.equal(routes.length, 0);
  await events.openAssistance(action('walk'));
  assert.match(routes.pop(), /mode=walk&eventId=41&eventName=/);
  for (const index of [2, 3]) {
    await select(index);
    await events.openOperations();
    assert.equal(events.data.selected.statusLabel, '已结束');
    await events.openAssistance(action('walk'));
    assert.equal(routes.length, 0);
  }
  await select(4);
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
  assert.equal(activity.data.activity.registrationLabel, '补报名');
  await activity.openRegistration();
  assert.equal(activity.data.options.id, 7);
  activity.confirmConsent({ detail: { value: ['yes'] } });
  await activity.saveRegistration();
  assert.equal(writes.length, 0);
  assert.match(activity.data.error, /补报名原因/);
  activity.editReason({ detail: { value: '客户已确认出席' } });
  activity.pickCount({ detail: { value: 2 } });
  await activity.saveRegistration();
  assert.deepEqual(activity.data.options.counts, ['0 位']);
  assert.equal(activity.data.consent, false);
  await activity.saveRegistration();
  assert.equal(writes.length, 1);
  activity.confirmConsent({ detail: { value: ['yes'] } });
  await activity.saveRegistration();
  assert.deepEqual(writes, [
    { event_id: 7, consent: true, companion_count: 2, reason: '客户已确认出席' },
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
    await events.openOperations();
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
  assert.equal(events.data.selected.guests.find(g => g.id === 2).status, 'confirmed');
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

test('礼品名单打开赠礼操作，客户档案仅显示已送记录', async () => {
  const { page, crm, requests, routes } = runtime();
  crm.startDemo();
  const taskPage = await page('gift-tasks');
  const profile = await page('customer', { id: 1, giftTask: 1 });
  assert.equal(profile.applyProfileGift, undefined);
  assert.deepEqual(profile.data.profile.gifts, []);
  const tap = (id, action) => ({ currentTarget: { dataset: { id, action } } });
  const filter = id => taskPage.selectFilter(tap(id));

  assert.equal(taskPage.data.rows[0].recordTitle, '预留礼品');
  taskPage.openGiving(tap(1));
  assert.equal(taskPage.data.giftSheet.canReserve, true);
  assert.equal(taskPage.data.giftSheet.title, '预留礼品');
  await taskPage.submitGiving(tap(1, 'reserve'));
  await profile.onShow();
  assert.deepEqual(profile.data.profile.gifts, []);
  await filter('pending');
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [1]);
  assert.equal(taskPage.data.rows[0].recordTitle, '赠礼记录');
  taskPage.openGiving(tap(1));
  assert.equal(taskPage.data.giftSheet.title, '赠礼记录');
  assert.equal(taskPage.data.giftSheet.canCancel, true);
  assert.equal(taskPage.data.giftSheet.canDeliver, true);
  await taskPage.submitGiving(tap(1, 'deliver'));
  assert.equal(taskPage.data.filter, 'pending');
  assert.equal(taskPage.data.rows.length, 0);
  await profile.onShow();
  assert.equal(profile.data.profile.gifts[0].gift, '珠宝收纳袋');
  assert.equal(profile.data.profile.gifts[0].staff, '体验顾问');
  await filter('sent');
  assert.equal(taskPage.data.task.progress, 50);
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [1]);
  assert.equal(taskPage.data.rows[0].recordTitle, '赠礼凭证');
  taskPage.openGiving(tap(1));
  assert.equal(taskPage.data.giftSheet.title, '赠礼凭证');
  assert.equal(taskPage.data.giftSheet.canCancel, false);
  assert.match(taskPage.data.giftSheet.deliveredAt, /\d{4}-\d{2}-\d{2}/);
  taskPage.closeGiving();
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

test('礼赠联系客户直接打开关联企微单聊，未关联时提示且不跳转', async () => {
  const { page, wx, storage, routes, effects } = runtime();
  storage.set('tasaki.ba.session', 'test-session');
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
  const rows = taskPage.data.rows;
  const event = { currentTarget: { dataset: { customerId: 42, customerName: '陈女士' } } };
  await taskPage.openGivingContact(event);
  assert.deepEqual(effects, ['qy.login', 'wm_gift_friend']);
  assert.deepEqual(routes, []);
  assert.equal(feedback, undefined);
  await taskPage.onShow();
  assert.equal(taskPage.data.rows, rows);

  externalId = null;
  await taskPage.openGivingContact(event);
  assert.deepEqual(effects, ['qy.login', 'wm_gift_friend', 'qy.login']);
  assert.match(feedback.content, /尚未关联企微好友/);
  assert.deepEqual(routes, []);
  assert.equal(taskPage.data.openingGivingChat, false);
});

test('库存任务用现有异常接口取消预留，失败保留原因，已承诺时显示待复核', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const taskPage = await page('gift-tasks');
  const task = { id: 1, name: '节日礼赠', gift: '方巾', selection: 'open', state: 'active', quantity: 3, delivered: 0, remaining: 1 };
  const rows = [false, true].map((promised, i) => ({
    id: i + 10, customer_id: i + 1, customer_name: '客户' + (i + 1), state: 'chosen', reserved: true, promised,
  }));
  const calls = [];
  let failed = false;
  taskPage.api = async (url, options) => {
    calls.push(url);
    if (url === 'ba/mini/gifts/') return { tasks: [task] };
    if (url.endsWith('/1/')) return { ...task, givings: rows, stock: { available: 1 } };
    if (url.includes('/customers/')) return { customers: [], has_more: false };
    const row = rows.find(item => url.endsWith('/' + item.id + '/exceptions/'));
    assert.ok(row);
    assert.deepEqual(options.data, { kind: 'cancel', reason: '客户改期' });
    if (row.promised) {
      row.pending = true;
      return { state: 'pending' };
    }
    if (!failed) {
      failed = true;
      throw new Error('网络中断');
    }
    rows.splice(rows.indexOf(row), 1);
    return { state: 'applied' };
  };
  const tap = (id, action) => ({ currentTarget: { dataset: { id, action } } });
  await taskPage.run(() => taskPage.load());
  taskPage.openGiving(tap(1));
  taskPage.startGivingAction(tap(1, 'cancel'));
  await taskPage.submitGiving(tap(1));
  assert.equal(taskPage.data.sheetError, '请填写原因。');
  taskPage.editGivingReason({ detail: { value: '客户改期' } });
  await taskPage.submitGiving(tap(1));
  assert.equal(taskPage.data.sheetError, '网络中断');
  assert.equal(taskPage.data.sheetReason, '客户改期');
  await taskPage.submitGiving(tap(1));
  assert.equal(taskPage.data.giftSheet, null);
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [2]);
  taskPage.openGiving(tap(2));
  taskPage.startGivingAction(tap(2, 'cancel'));
  taskPage.editGivingReason({ detail: { value: '客户改期' } });
  await taskPage.submitGiving(tap(2));
  assert.equal(taskPage.data.rows[0].status, '待复核');
  taskPage.openGiving(tap(2));
  assert.equal(taskPage.data.giftSheet.canCancel, false);
  assert.equal(taskPage.data.giftSheet.canDeliver, false);
  assert.ok(!calls.some(url => url.includes('notices')));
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
  assert.equal(taskPage.data.filters[0].title, '全部');
  await taskPage.nextPage();
  assert.equal(taskPage.data.visibleCandidateError, '网络中断');
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [10, 11]);
  retry = true;
  await taskPage.nextPage();
  assert.equal(taskPage.data.visibleCandidateError, '');
  assert.equal(taskPage.data.filters[0].title, '全部 (3)');
  assert.equal(taskPage.data.filters[3].title, '未派发 (2)');
  await taskPage.selectTask({ detail: { value: '1' } });
  assert.equal(taskPage.data.task.id, 2);
  assert.deepEqual(taskPage.data.rows.map(row => row.id), [12]);
});

test('礼品任务首页展示任务类型和四条名单，加载更多优先使用已有候选', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const taskPage = await page('gift-tasks');
  const task = {
    id: 1, name: '节日礼赠', gift: '真丝方巾', selection: 'open', state: 'active',
    ends_on: '2026-12-24', quantity: 5, delivered: 2, remaining: 1,
  };
  const customers = Array.from({ length: 8 }, (_, index) => ({ id: index + 1, name: '客户' + (index + 1) }));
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
  assert.equal(taskPage.data.filters[0].title, '全部 (8)');
  assert.equal(taskPage.data.rows.length, 4);
  assert.equal(taskPage.data.more, true);
  await taskPage.nextPage();
  assert.equal(taskPage.data.rows.length, 8);
  assert.equal(taskPage.data.more, false);
  assert.equal(calls.length, 3);
  await taskPage.load();
  assert.equal(taskPage.data.rows.length, 8);
  availableStock = 0;
  await taskPage.load();
  assert.equal(taskPage.data.task.canSelect, false);
});

test('店长分配礼品时不能挪用已选份额，也不能超过本店总量', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const gifts = await page('gifts', { id: 1 });
  const changes = [];
  let quota = 2;
  gifts.api = async (url, options) => {
    if (options?.method === 'PUT') {
      changes.push(options.data.allocations);
      quota = changes[0][0].quantity;
    } else if (url.endsWith('allocations/')) {
      return { staff: [{ id: 5, name: 'SA', quantity: quota, working: true, chosen: 1, delivered: 1 }] };
    }
    return { quantity: 3, unshared: 3-quota, givings: [], state: 'active' };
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
        timeline: [{ kind: 'event', at: '2026-12-18', title: '鉴赏会', meta: { status: 'attended' } }],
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
  assert.equal(profile.data.profile.timeline[0].title, '鉴赏会 · 已签到');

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
  await (await env.page('employee-login')).login({ detail: { value: { username: 'test', password: 'test' } } });
  env.wx.navigateTo = env.wx.redirectTo;
  return env;
}

test('活动已确认含已签到，已签到不能再次代客签到', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const p = await page('events');
  const guests = ['confirmed', 'attended', 'invited'].map((status, i) => ({ id: i + 1, name: '来宾', status }));
  p.api = async () => [{ id: 4, status: 'open', guests }];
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

test('工作台铃铛显示全量未读，刷新通知不影响原待办', async () => {
  const { page, wx } = await advisorRuntime();
  const notices = [5, 4, 3, 2, 1].map(id => ({ id, kind: 'system', read: false }));
  const events = [{ id: 3, status: 'open', starts_at: '2026-12-18T09:00:00Z',
    guests: [{ id: 1, name: '林女士', status: 'invited' }, { id: 2, name: '陈女士', status: 'confirmed' }] }];
  wx.request = ({ url, success }) => {
    const data = url.endsWith('campaigns/advisor-events/') ? events
      : url.endsWith('ba/mini/notices/?page=1') ? { notices, unread: 5 } : {};
    success({ statusCode: 200, data });
  };
  const home = await page('workbench');
  assert.equal(home.data.unread, 5);
  assert.equal(home.data.invitationSummary.total - home.data.invitationSummary.responded, 1);
  home.api = async () => { throw Error('暂时离线'); };
  await home.loadNotices();
  assert.equal(home.data.noticeError, '暂时离线');
  home.api = async () => ({ notices: [], unread: 0 });
  await home.loadNotices();
  assert.equal(home.data.noticeError, '');
  assert.equal(home.data.unread, 0);
  assert.equal(home.data.recent[0].responded, 1);
  const inbox = await page('notices');
  assert.equal(inbox.data.tabs[inbox.data.index], '全部');
  assert.equal(inbox.data.result.notices.length, 5);
});

test('邀约进度切到对应活动并显示全部回执，活动已不可见时提示', async () => {
  const { page, wx, routes } = await advisorRuntime();
  const events = [
    { id: 3, name: '第一场', status: 'open', starts_at: '2026-12-18T09:00:00Z',
      guests: [{ id: 1, name: '林女士', status: 'invited' }] },
    { id: 8, name: '第二场', status: 'open', starts_at: '2026-12-19T09:00:00Z',
      guests: [{ id: 2, name: '陈女士', status: 'confirmed' }, { id: 6, name: '吴女士', status: 'invited' }] },
  ];
  let visibleEvents = events;
  wx.request = ({ url, success }) => {
    const data = url.endsWith('campaigns/advisor-events/') ? visibleEvents : {};
    success({ statusCode: 200, data });
  };
  const workbench = await page('workbench');
  const activities = await page('events');
  activities.selectTab({ currentTarget: { dataset: { id: 'invited' } } });
  assert.equal(activities.data.selected.id, 3);
  const pickSecond = () => workbench.openInvitationProgress({ currentTarget: { dataset: { id: workbench.data.recent[1].id } } });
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
    [{customer_id: 42, kind:'booking'}, 'customer/index?id=42&focus=booking'],
    [{customer_id: 42, kind:'booking'}, 'customer/index?id=42', true],
    [{kind:'booking', topic:'appointment_overdue'}, 'notice-detail/index'],
    [{customer_id: 42, topic:'cross_store_purchase'}, 'customer/index?id=42&focus=purchases'],
    [{gift_task_id: 3}, 'gifts/index?id=3'],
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

test('预约提醒定位客户现有预约，不自动打开代约表单', async () => {
  const { page, wx } = runtime();
  (await page('login')).startDemo();
  const p = await page('customer', { id: '1' });
  const profile = await p.api('customers/1/profile/');
  const original = p.api;
  const booking = { service: 'care', starts_at: '2026-12-20T06:00:00Z', store: '体验店' };
  p.api = url => url.endsWith('/profile/') ? {
    ...profile, appointments: [{ ...booking, id: 1, status: 'confirmed' }, { ...booking, id: 2, status: 'cancelled' }],
  } : original(url);
  let section;
  wx.nextTick = fn => fn();
  wx.pageScrollTo = ({ selector }) => { section = selector; };
  p.onLoad({ id: '1', focus: 'booking' });
  await p.load();
  assert.equal(section, '#customer-booking');
  assert.equal(p.data.profile.appointments.length, 1);
  assert.match(p.data.profile.appointments[0].title, /保养清洁.*14:00.*体验店.*已确认/);
  assert.ok(!p.data.options);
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
  const { wx, storage, page } = runtime();
  storage.set('tasaki.ba.session', 'qa');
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
  customer.switchSection(event);
  assert.equal(routes.pop(), '/pages/account/index');
  customer.startNoteEdit();
  customer.editNote({ detail: { value: '备注草稿' } });
  customer.switchSection(event);
  assert.equal(routes.pop(), '/pages/account/index');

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

test('客户查找限定姓名和尾号，翻页并保留筛选，服务异常时可重试', async () => {
  const {page,crm} = runtime();
  crm.startDemo();
  const p=await page('customers');
  p.setData({term:'2716',filter:'member',page:2});
  let url;
  p.api=async u=>{url=u;throw Error('连接失败');};
  await p.load();
  assert.match(url,/lookup=name_or_tail/);
  assert.match(p.data.error,/连接失败/);
  p.api=async u=>{
    assert.equal(u,url);
    return {count:12,pages:2,scope:'store',previous:true,results:[]};
  };
  await p.load();
  assert.equal(p.data.pages,2);
  assert.equal(p.data.scope,'store');
  assert.equal(p.data.error,'');
});

test('企微话术预览可取消，复制失败可重试，成功后仅打开会话', async () => {
  const { page, storage, wx, effects } = runtime();
  storage.set('tasaki.ba.session', 'test-session');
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

function sharingRuntime() {
  const env = runtime();
  const { wx, storage } = env;
  storage.set('tasaki.ba.session', 'isolation');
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
  const { page, state, wx } = sharingRuntime();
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

test('素材群发多选保留筛选前勾选，跳过未关联好友，体验模式只更新模拟次数', async () => {
  const { page, wx, requests, effects } = runtime();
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
  await picker.filter(tap({ field: 'kind', id: 'fan' }));
  toggle(0);
  assert.equal(picker.data.selectedCount, 3);
  await picker.confirmSelection();
  assert.deepEqual(picker.data.plan.eligible.map(row => row.id), [1, 3]);
  assert.deepEqual(picker.data.plan.skipped.map(row => row.id), [2]);
  let batch = '';
  wx.redirectTo = ({ url }) => { batch = new URL('https://example.test' + url).searchParams.get('batch'); };
  await Promise.all([picker.submitBroadcast(), picker.submitBroadcast()]);
  const result = await page('material-preview', { id: '1', entry: 'broadcasts', batch });
  assert.equal(result.data.task.sent, 2);
  assert.equal(result.data.item.sent, 2);
  await result.refreshBroadcast();
  assert.equal(result.data.item.sent, 2);
  await result.listBroadcasts();
  assert.equal(result.data.tasks.length, 1);
  assert.deepEqual(requests, []);
  assert.deepEqual(effects, []);
});

test('从档案分享仅在确认后计数，重复点击和只打开会话均不计数', async () => {
  const { page, state } = sharingRuntime();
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
  const { page, state } = sharingRuntime();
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
  const { page, state } = sharingRuntime();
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
  await lib.turn(evt({delta:1}));
  assert.equal(lib.data.rows[0].id, 5);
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
    return { event: 7, status: 'confirmed', created: true, companion_count: 2 };
  };
  await customer.selectCustomer({ currentTarget: { dataset: { id: 2 } } });
  await customer.pickEvent({ currentTarget: { dataset: { id: 7 } } });
  assert.deepEqual(customer.data.chosenEvent.countOptions, ['0 位', '1 位', '2 位']);
  customer.consentEvent({ detail: { value: ['yes'] } });
  customer.pickEventCount({ detail: { value: 2 } });
  await customer.registerEvent();
  assert.equal(requests.length, 0);
  assert.match(customer.data.eventError, /原因/);
  customer.editEventReason({ detail: { value: '客户电话确认' } });
  await customer.registerEvent();
  assert.deepEqual(requests, [{ event_id: 7, consent: true, companion_count: 2, reason: '客户电话确认' }]);
  assert.match(customer.data.eventMessage, /携伴 2 位/);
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
  assert.equal(activity.data.selected.guests[0].reserved, 0);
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
  assert.equal(activity.data.selected.guests[0].reserved, 2);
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
    ['现场登记签到', '携伴 1 位'], ['SA 代客签到', '携伴 2 位'], ['SA 代报名', '携伴 2 位'],
  ]);
  assert.deepEqual(requests, []);
});

test('报名遇到席位变化刷新选项，保留补报名原因并要求重新确认有效人数', async () => {
  const { page, crm } = runtime();
  crm.startDemo();
  const customer = await page('event-assistance', { mode: 'register' });
  let remaining = 3;
  customer.api = async (path, options) => {
    if (!options) return [{ id: 7, name: '活动', starts_at: new Date().toISOString(), remaining, companion_limit: 3, late: true }];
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
    if (path === 'campaigns/advisor-events/') return [{ id: 3, status: 'open', guests: [{ id: 9, name: '周女士', status: 'invited' }] }];
    if (path.startsWith('ba/mini/contacts-due/')) return { results: [{ id: 9, name: '周女士' }] };
    if (path === 'customers/9/') return { id: 9, name: '周女士' };
    if (path === 'customers/9/profile/') return { timeline: [] };
    return { user: { role: 'advisor' } };
  });
  const home = await page('workbench');
  const tasks = await page('tasks');
  const service = await page('service-tasks', { mode: 'contact' });
  assert.equal(home.data.todayTasks[0].canChat, true);
  assert.equal(tasks.data.rows[0].canChat, true);
  assert.equal(service.data.rows[0].customer.name, '周女士');
  const chats = [];
  wx.qy.openEnterpriseChat = ({ externalUserIds, success }) => { chats.push(externalUserIds); success({}); };
  wx.setClipboardData = () => assert.fail('直接打开企微时不复制话术');
  const beforeRoutes = routes.length;
  for (const source of [home, tasks, service]) {
    await source.openCustomerConversation(tapData({ customerId: 9, customerName: '周女士' }));
    assert.equal(source.data.openingCustomerId, null);
  }
  assert.deepEqual(chats, ['linked_9', 'linked_9', 'linked_9']);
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

test('任务路径未开放时独立提示，工作台仍显示活动、通知和客户统计', async () => {
  const { page } = await taskRuntime(path => {
    if (path.startsWith('tasks/')) return { statusCode: 403, code: 'ba_path_not_allowed' };
    if (path.startsWith('ba/mini/tasks/')) return { statusCode: 404, body: 'missing' };
    if (path.startsWith('dashboard/')) return { customers: 12 };
    if (path.startsWith('ba/mini/notices/')) return { unread: 3 };
    if (path.startsWith('campaigns/')) return [{ id: 5, status: 'open', guests: [{ id: 1, name: '陈', status: 'invited' }] }];
    return { user: { role: 'advisor' } };
  });
  const home = await page('workbench');
  assert.equal(home.data.stats.customers, 12);
  assert.equal(home.data.invitationSummary.total - home.data.invitationSummary.responded, 1);
  assert.equal(home.data.unread, 3);
  assert.equal(home.data.summary, null);
  assert.match(home.data.boardError, /尚未开放/);
});

test('首页显示今日任务明细并定位预约确认，重试和返回时刷新', async () => {
  const paths = [];
  let response;
  const { page } = await taskRuntime(path => {
    if (!path.startsWith('tasks/')) {
      if (path.startsWith('campaigns/')) return [];
      return { user: { role: 'advisor' } };
    }
    paths.push(path);
    return response;
  });
  const due_at = '2026-12-25T09:00:00Z';
  const confirmation = { key: 'confirm:9:11:confirm', kind: 'confirm', status: 'pending', due_at,
    action: '确认到店安排', title: '周女士', target: { appointment_id: 9, slot_id: 11, customer_id: 7 },
    progress: { actionable: true } };
  response = { ...taskResponse([confirmation]), date: '2026-12-25' };
  const home = await page('workbench');
  const homeQuery = new URLSearchParams(paths[0].split('?')[1]);
  assert.equal(homeQuery.get('unfinished'), '1');
  assert.equal(homeQuery.get('scope'), 'day');
  assert.equal(homeQuery.get('page_size'), '3');
  assert.match(home.data.todayTasks[0].meta, /周女士.*17:00 截止/);
  const query = Object.fromEntries(new URLSearchParams(home.data.todayTasks[0].url.split('?')[1]));
  const task = await page('tasks', { ...query, task_key: encodeURIComponent(query.task_key) });
  assert.equal(task.data.rows[0].canConfirm, true);
  assert.equal(new URLSearchParams(paths[1].split('?')[1]).get('task_key'), confirmation.key);
  response = { statusCode: 500, body: { detail: '暂不可用' } };
  await home.onShow();
  assert.ok(home.data.boardError);
  assert.deepEqual(home.data.todayTasks, []);
  response = { ...taskResponse([]), summary: { ...taskSummary, total: 1, pending: 0 } };
  await home.loadBoard();
  assert.equal(home.data.boardError, '');
  assert.equal(home.data.summary.completed, 1);
  assert.equal(home.data.remainingTodayTasks, 0);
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

test('预约办理按后端允许的操作提交，保养留店和未到店分别回写', async () => {
  const writes = [];
  const { page } = await taskRuntime((path, method, data) => {
    if (method === 'POST') { writes.push([path, data]); return { id: 1 }; }
    return { appointments: [{ id: 5, service: 'repair', customer: { name: '陈' }, can_complete: true, can_no_show: true },
      { id: 6, can_no_show: false, customer: { name: '王' } }] };
  });
  const p = await page('service-tasks', { mode: 'due' });
  p.edit(tapData({ id: 6, action: 'no-show' }));
  await p.submit(submitForm({}));
  p.edit(tapData({ id: 5, action: 'complete' }));
  await p.submit(submitForm({ leave: true, item: '戒指' }));
  p.edit(tapData({ id: 5, action: 'no-show' }));
  await p.submit(submitForm({}));
  assert.deepEqual(writes, [
    ['ba/mini/appointments/5/complete/', { item_name: '戒指', finished: false }],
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
        { id: 15, kind: 'replace', parent: 14, state: 'done' }],
    };
    if (path.startsWith('customers/?')) return { results: [{ id: 41, name: '刘', phone: '00000001234' }] };
    return { id: 2, name: '新年', unshared: 1, quantity: 5, selection: 'segment', state: 'active',
      givings: [{ id: 12, customer_name: '林', customer_id: 32, delivered_at: '2026-01-01T00:00:00Z' }], ...overrides };
  });
  return { ...env, writes };
}

test('店长分配计入损耗，指派只使用在岗 SA，店员不可进入库存操作', async () => {
  const { page, writes } = await giftRuntime();
  const gifts = await page('gifts', { id: 2 });
  gifts.amount({ currentTarget: { dataset: { id: 7 } }, detail: { value: '2' } });
  await gifts.allocate();
  assert.match(gifts.data.error, /分配数量/);
  const p = await page('gift-admin', { id: 2, tab: 'assign' });
  assert.deepEqual(p.data.staff.map(r => r.id), [7]);
  await p.assign({ currentTarget: { dataset: { id: 39 } }, detail: { value: 0 } });
  assert.deepEqual(writes, [['ba/mini/gifts/2/unassigned/', { customer_id: 39, staff_id: 7 }]]);
  const advisor = await giftRuntime({ unshared: undefined });
  await assert.rejects(advisor.page('gift-admin', { id: 2 }), /仅店长/);
  assert.deepEqual(advisor.writes, []);
});

test('店长详情展示四个 Tab，切换库存和复核时保留分配草稿', async () => {
  const { page } = await giftRuntime();
  const gifts = await page('gifts', { id: 2 });
  const select = tab => gifts.selectTab({ currentTarget: { dataset: { tab } } });
  assert.deepEqual(gifts.data.tabs, ['giving', 'share', 'stock', 'review']);
  await select('share');
  gifts.amount({ currentTarget: { dataset: { id: 7 } }, detail: { value: '5' } });
  await select('stock');
  assert.equal(gifts.data.stock.available, 1);
  await select('review');
  assert.deepEqual(gifts.data.visibleLedger.map(row => row.id), [13, 14]);
  await select('share');
  assert.equal(gifts.data.team[0].draft, '5');

  const form = await page('gift-admin', { id: 2, tab: 'log', kind: 'approve', case: 13 });
  assert.equal(form.data.editing, 'approve');
  assert.equal(form.data.selected.id, 13);
  const legacy = await giftRuntime({ selection: '' });
  const old = await legacy.page('gifts', { id: 2 });
  assert.deepEqual(old.data.tabs, ['giving', 'share', 'stock', 'review']);
  await old.selectTab(tapData({ tab: 'stock' }));
  assert.equal(old.data.tab, 'stock');
  assert.equal(old.data.showLedger, false);
  assert.ok(!old.data.stock);
});

test('门店登记到货、库存下限、审批和实物收回按单据及申请编号提交', async () => {
  const { page, writes } = await giftRuntime();
  const p = await page('gift-admin', { id: '2' });
  p.edit(tapData({ kind: 'adjust' }));
  await p.submit(submitForm({ quantity: '-2', reference: 'A', reason: '盘点' }));
  assert.match(p.data.error, /库存/);
  await p.submit(submitForm({ quantity: '-1', reference: 'A', reason: '盘点' }));
  p.edit(tapData({ kind: 'receipt' }));
  await p.submit(submitForm({ quantity: '2', reference: 'B' }));
  assert.match(p.data.error, /差异/);
  await p.submit(submitForm({ quantity: '3', reference: 'B' }));
  await p.switchTab(tapData({ tab: 'log' }));
  p.pending();
  assert.deepEqual(p.data.rows.map(r => r.choices), [['approve','reject'], ['return']]);
  p.edit(tapData({ kind: 'approve', id: 13 }));
  await p.submit(submitForm({ reason: '同意' }));
  p.edit(tapData({ kind: 'return', id: 14 }));
  await p.submit(submitForm({ reason: '已收回' }));
  assert.match(p.data.error, /实物/);
  await p.submit(submitForm({ reason: '已收回', checked: true }));
  assert.deepEqual(writes, [
    ['ba/mini/gifts/2/receipts/', { kind: 'adjust', reference: 'A', reason: '盘点', quantity: -1 }],
    ['ba/mini/gifts/2/receipts/', { kind: 'receipt', reference: 'B', reason: '', quantity: 3 }],
    ['ba/mini/gifts/2/exceptions/13/', { action: 'approve', reason: '同意' }],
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
  await p.switchTab(tapData({ tab: 'log' }));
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
