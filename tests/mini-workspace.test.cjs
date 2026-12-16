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
  return { page, routes, requests, storage, effects, crm: load(path.join(root, 'lib/crm')) };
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
