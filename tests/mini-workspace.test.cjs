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
    reLaunch: navigate, redirectTo: navigate, switchTab: navigate,
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    request(options) {
      requests.push(options);
      const data = options.url.endsWith('/login/') ? { token: 'test-session' } : { id: 42 };
      if (options.url.includes('ba/mini/points/')) Object.assign(data, {
        tickets: [{kind:'礼遇',state:'待使用'},{kind:'门店结算',state:'待确认'}],
      });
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
  assert.equal(home.data.taskCount, 1);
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

test('SA 代客签到、预约、追加备注，体验数据只在本次会话生效', async () => {
  const { page, requests } = runtime();
  (await page('login')).startDemo();
  const events = await page('events');
  await events.assistCheckIn({ currentTarget: { dataset: { id: 1 } } });
  assert.equal(events.data.visible[0].status, 'attended');
  const customer = await page('customer', { id: '1' });
  await customer.toggleBooking();
  customer.pickSlot({ detail: { value: '0' } });
  await customer.book();
  assert.match(customer.data.bookingMessage, /预约成功/);
  assert.match(customer.data.profile.timeline[0].title, /到店鉴赏/);
  customer.editNote({ detail: { value: '优先电话联系' } });
  await customer.saveNote();
  await customer.load();
  assert.match(customer.data.customer.notes, /偏好简约款式/);
  assert.match(customer.data.customer.notes, /优先电话联系/);
  assert.equal(customer.data.draft, '');
  assert.equal(requests.length, 0);
});

test('语音转写追加到草稿，失败或离开页面时不覆盖原文', async () => {
  const recorder = { start() {}, stop() {} };
  const { page } = runtime(recorder);
  (await page('login')).startDemo();
  const customer = await page('customer', { id: '2' });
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
  other.dictate();
  recorder.onStop({ result: '延迟返回' });
  assert.equal(customer.data.draft, '周末到店');
  assert.equal(other.data.draft, '');
});

test('从客户档案代报名并刷新活动，礼品选客、释放和送出均在体验会话内完成', async () => {
  const { page, crm, requests } = runtime();
  crm.startDemo();
  const customer = await page('customer', { id: 2 });
  const tap = (id, action) => ({ currentTarget: { dataset: { id, action } } });
  await customer.eventOptions();
  customer.pickEvent(tap(customer.data.events[0].id));
  await customer.registerEvent();
  assert.ok(customer.data.events);
  customer.consentEvent({detail:{value:['yes']}});
  await customer.registerEvent();
  assert.equal((await page('events')).data.selected.guests.find(g => g.id === 2).status, 'confirmed');
  await customer.eventOptions();
  assert.equal(customer.data.events.length, 0);
  const gifts = await page('gifts', { id: 1 });
  gifts.togglePick(tap(1));
  await gifts.chooseMany();
  assert.equal(gifts.data.detail.remaining, 1);
  await gifts.act(tap(1, 'release'));
  assert.equal(gifts.data.detail.remaining, 2);
  gifts.togglePick(tap(1));
  gifts.togglePick(tap(2));
  await gifts.chooseMany();
  assert.equal(gifts.data.givings.length, 2);
  assert.equal(gifts.data.detail.remaining, 0);
  await gifts.act(tap(2, 'deliver'));
  assert.equal((await page('gifts')).data.tasks[0].delivered, 1);
  assert.equal(requests.length, 0);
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

test('会员服务按客户读取只读积分，区分核销凭证与门店结算', async () => {
  const {page,requests} = runtime();
  await (await page('employee-login')).login({detail:{value:{username:'test',password:'test'}}});
  const tools = await page('member-tools',{id:'42'});
  assert.equal(tools.data.result.vouchers.length,1);
  assert.ok(requests.at(-1).url.endsWith('/api/ba/mini/points/?id=42'));
  await page('member-tools',{view:'performance'});
  assert.ok(requests.at(-1).url.endsWith('/api/ba/mini/performance/?period=month'));
});

test('核销和撤销失败后保留输入，重新提交成功后清空', async () => {
  const {page,wx} = runtime();
  await (await page('employee-login')).login({detail:{value:{username:'test',password:'test'}}});
  const p = await page('member-tools',{id:'42'});
  wx.showModal = ({success}) => success({confirm:true});
  for (const state of ['待使用','已使用']) {
    const item = {id:1,state,kind:'礼遇',can_undo:state==='已使用'};
    const event = {currentTarget:{dataset:{item,name:'测试礼遇'}}};
    if (state==='待使用') p.editInput({currentTarget:{dataset:{id:1}},detail:{value:'001234'}});
    p.verify(event);
    if (state==='已使用') p.editInput({detail:{value:'abc'}});
    p.api = async () => { throw Error('操作失败'); };
    p.confirmVerify(event);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(p.data.input,state==='待使用'?'001234':'abc');
    assert.equal(p.data.verifyError,'操作失败');
    assert.ok(p.data.result);
    p.api = async (_, {data}) => {
      assert.equal(data.op,state==='待使用'?'use':'undo');
      assert.equal(data.code || data.reason,state==='待使用'?'001234':'abc');
      return {tickets:[item]};
    };
    if (state === '待使用') p.verify(event);
    await p.confirmVerify(event);
    assert.equal(p.data.input,'');
    assert.equal(p.data.verifying,null);
  }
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
  p.api = async () => { throw Error('不应再次提交'); };
  await p.assistCheckIn({ currentTarget: { dataset: { id: 2 } } });
  assert.equal(p.data.error, '');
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

test('从档案定位积分明细，加载失败保留已读流水并使用同一游标重试', async () => {
  const { page } = await advisorRuntime();
  const p = await page('member-tools', { id: '42', focus: 'ledger' });
  assert.equal(p.data.ledgerFirst, true);
  const calls = [];
  p.api = async url => {
    calls.push(url);
    if (calls.length === 1) return {
      tickets: [], entries: [{id: 8, delta: 2}], has_more: true,
      growth: { basis: 'year', spend: 72000, gap: 28000, target: 'VIC' },
    };
    if (calls.length === 2) throw Error('暂时离线');
    return { entries: [{id: 6, delta: -2}], has_more: false };
  };
  await p.load();
  assert.match(p.data.result.growth.progress, /VIC.*28,000/);
  assert.match(p.data.result.growth.consumption, /365.*72,000/);
  await p.more();
  assert.equal(p.data.moreError, '暂时离线');
  assert.equal(p.data.result.entries.length, 1);
  await Promise.all([p.more(), p.more()]);
  await p.more();
  assert.equal(calls.length, 3);
  assert.equal(calls[1], 'ba/mini/points/?id=42&before=8');
  assert.equal(calls[1], calls[2]);
  assert.deepEqual(p.data.result.entries.map(e => e.change), ['+2', '-2']);
  assert.equal(p.data.moreError, '');
});

test('升阶状态和核销权限由实际会员数据决定', async () => {
  const { page } = await advisorRuntime();
  const p = await page('member-tools', { id: '42', focus: 'vouchers' });
  assert.equal(p.data.ledgerFirst, false);
  for (const [growth, message] of [[{}, /暂无生效/], [{highest:true}, /最高等级/], [{target:'金卡',gap:0}, /已达到.*门槛/]]) {
    p.api = async () => ({ tickets: [], growth });
    await p.load();
    assert.match(p.data.result.growth.progress, message);
  }
  for (const item of [{id: 1, state:'待使用', blocked:'请先预约'}, {id: 2, state:'已使用', can_undo:false}]) {
    p.verify({ currentTarget: { dataset: { item } } });
    assert.equal(p.data.verifying, null);
  }
});

test('工作台独立展示待办和最新三条通知，未读数取全量，通知重试不刷新待办', async () => {
  const { page, wx, routes } = await advisorRuntime();
  const notices = [5, 4, 3, 2, 1].map(id => ({ id, kind: 'system', read: false }));
  const events = [{ id: 3, status: 'open', starts_at: '2026-12-18T09:00:00Z',
    guests: [{ id: 1, name: '林女士', status: 'invited' }, { id: 2, name: '陈女士', status: 'confirmed' }] }];
  wx.request = ({ url, success }) => {
    const data = url.endsWith('campaigns/advisor-events/') ? events
      : url.endsWith('ba/mini/notices/?page=1') ? { notices, unread: 5 } : {};
    success({ statusCode: 200, data });
  };
  const home = await page('workbench');
  assert.deepEqual(home.data.notices.map(n => n.id), [5, 4, 3]);
  assert.equal(home.data.unread, 5);
  assert.equal(home.data.taskCount, 1);
  home.api = async (url, { data }) => {
    assert.equal(url, 'ba/mini/notices/read/');
    assert.deepEqual(data.ids, [5]);
    return { unread: 4 };
  };
  await home.openNotice({ currentTarget: { dataset: { item: notices[0] } } });
  assert.equal(routes.pop(), '/pages/member-tools/index?view=notices');
  assert.equal(home.data.unread, 4);
  assert.equal(home.data.notices[0].read, true);
  home.api = async () => { throw Error('暂时离线'); };
  await home.loadNotices();
  assert.equal(home.data.noticeError, '暂时离线');
  home.api = async () => ({ notices: [], unread: 0 });
  await home.loadNotices();
  assert.equal(home.data.noticeError, '');
  assert.deepEqual(home.data.notices, []);
  assert.equal(home.data.tasks[0].customerId, 1);
  const inbox = await page('member-tools', { view: 'notices' });
  assert.equal(inbox.data.tabs[inbox.data.index], '全部');
  assert.equal(inbox.data.result.notices.length, 5);
});

test('通知按单条标读，再打开相应业务页，群发提醒不猜客户', async () => {
  const { page, routes } = await advisorRuntime();
  const p = await page('member-tools', { id: '42' });
  const ids = [];
  const markRead = async (url, {data}) => {
    assert.equal(url, 'ba/mini/notices/read/');
    ids.push(data.ids);
    return {unread: 2};
  };
  for (const [fields, dest, profile] of [
    [{customer_id: 42, topic:'journey_contact'}, 'contact/index?id=42&channel=phone'],
    [{customer_id: 42, kind:'booking'}, 'customer/index?id=42&focus=booking'],
    [{customer_id: 42, kind:'booking'}, 'customer/index?id=42', true],
    [{customer_id: 42, topic:'cross_store_purchase'}, 'customer/index?id=42&focus=purchases'],
    [{gift_task_id: 3}, 'gifts/index?id=3'],
    [{topic:'event_phone'}, 'events/index'],
  ]) {
    const item = {id: 55, ...fields};
    p.api = markRead;
    p.setData({view: 'notices', page: 2, index: 2, result: {notices: [item]}});
    await p.openNotice({currentTarget:{dataset:{item, profile}}});
    assert.equal(routes.pop(), '/pages/' + dest);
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
  const p = await page('member-tools', { id: '42' });
  p.setData({view:'performance', index:1});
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
        : { status: 'prospect', name: '谢女士', store: '上海', phone: '13800000001' } });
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
  wx.showModal = async () => ({ confirm: false });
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

test('核销码按凭证匹配，扫码回到页面只填入而不自动核销', async () => {
  const {page, wx} = await advisorRuntime();
  const p = await page('member-tools', {id:'42'});
  const item = { id:7, name:'护理', kind:'礼遇', state:'待使用' };
  const event = { currentTarget:{dataset:{item}} };
  p.verify(event);
  assert.match(p.data.verifyError,/6 位/);
  let scan;
  wx.scanCode = options => { scan = options; };
  p.scanBenefit(event);
  scan.success({result:'TASAKI:BENEFIT:8:123456'});
  scan.complete();
  assert.equal(p.data.input,'');
  assert.match(p.data.verifyError,/当前礼遇/);
  p.scanBenefit(event);
  p.onHide();
  scan.success({result:'TASAKI:BENEFIT:7:000208'});
  scan.complete();
  await p.onShow();
  assert.equal(p.data.input,'000208');
  assert.ok(!p.data.dialog);
  p.verify(event);
  assert.equal(p.data.dialog,true);
  p.closeDialog();
  assert.equal(p.data.input,'000208');
  const old = { currentTarget:{dataset:{item:{...item, legacy_code:true}}} };
  p.editInput({detail:{value:'AD1E 01EA CD56'}});
  p.verify(old);
  p.api = async (url, {data}) => {
    assert.equal(data.code,'AD1E01EACD56');
    return {tickets:[]};
  };
  await p.confirmVerify();
  assert.equal(p.data.input,'');
});

test('话术按入口选择，放弃前阻止切换，未确认保留草稿', async () => {
  const {page,crm,wx,routes} = runtime();
  crm.startDemo();
  const scripts = ['活动邀约','等级礼遇','预约确认'].map((scene,id)=>({id,scene,text:scene+'正文'}));
  for (const [index,scene] of ['event','level','booking'].entries()) {
    const p = await page('contact',{id:'1',scene});
    p.api = async () => ({scripts});
    await p.loadScripts();
    assert.equal(p.data.scriptIndex,index);
    assert.equal(p.data.draft,scripts[index].text);
    p.editNote({detail:{value:'保留草稿'}});
    const n = routes.length;
    wx.showModal = async () => ({confirm:false});
    const event={currentTarget:{dataset:{id:'account'}}};
    await p.switchSection(event);
    assert.equal(routes.length,n);
    assert.equal(p.data.note,'保留草稿');
    wx.showModal = async () => ({confirm:true});
    await p.switchSection(event);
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
