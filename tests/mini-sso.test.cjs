const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { compileFunction } = require('node:vm');

const root = path.resolve(__dirname, '../miniprogram');
const tick = () => new Promise(resolve => setImmediate(resolve));
function runtime(storage = new Map()) {
  const routes = [], calls = [], pages = [], modules = new Map();
  const env = { storage, routes, calls, pages, enabled: true, staff: 1, version: 1, codes: 0, exchanges: 0 };
  const nav = ({ url, success }) => { routes.push(url); success?.(); };
  const wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    reLaunch: nav, switchTab: nav, redirectTo: nav, navigateTo: nav, showToast() {},
    qy: { login({ success }) { success({ code: 'once-' + ++env.codes }); } },
    request(options) {
      const { url, method, data, success, header } = options;
      const api = url.split('/api/')[1];
      calls.push({ api, method, data, header });
      const reply = (data, statusCode = 200) => success({ data, statusCode });
      if (api === 'ba/mini/auth/wecom-login/') {
        if (method === 'GET') return reply({ enabled: env.enabled }, env.discoveryStatus);
        assert.deepEqual(Object.keys(data), ['code']);
        const n = ++env.exchanges;
        if (env.denied) return reply({ code: env.denied, request_id: 'r-1' }, 403);
        const result = { token: 'ba_' + n, subject: 'staff:' + env.staff, auth_version: env.version,
          store_id: 5, user: { role: 'advisor' } };
        if (env.defer) return env.finish = () => reply(result);
        return reply(result);
      }
      if (env.handle) return env.handle(api, options, reply);
      if (api === 'ba/mini/auth/login/') return reply({ token: 'password-session' });
      if (api.endsWith('/logout/')) return reply(null, 204);
      reply({ ok: true });
    },
  };
  function load(file) {
    if (!modules.has(file)) {
      const mod = { exports: {} };
      modules.set(file, mod);
      const fn = compileFunction(readFileSync(file + '.js', 'utf8'),
        ['module', 'require', 'wx', 'Page', 'App', 'getCurrentPages']);
      const register = def => { mod.exports = def; };
      fn(mod, name => load(path.resolve(path.dirname(file), name)), wx, register, register, () => pages);
    }
    return modules.get(file).exports;
  }
  function page(name) {
    const def = load(path.join(root, 'pages', name, 'index'));
    const item = { ...def, data: structuredClone(def.data), setData(data) { Object.assign(this.data, data); } };
    pages.push(item);
    return item;
  }
  function enter() {
    const login = page('login');
    login.changeConsent({ detail: { value: ['accepted'] } });
    return login.retry();
  }
  return Object.assign(env, { wx, page, enter, sso: load(path.join(root, 'lib/sso')), app: load(path.join(root, 'app')), crm: load(path.join(root, 'lib/crm')) });
}

test('首次打开默认不勾选，旧密码会话无法登录，阅读协议期间不调用企微', async () => {
  const env = runtime(new Map([['tasaki.ba.session', 'old-password']]));
  const login = env.page('login');
  await Promise.all([env.app.onShow(), login.onLoad()]);
  login.openPasswordLogin();
  await login.retry();
  login.changeConsent({ detail: { value: ['accepted'] } });
  login.changeConsent({ detail: { value: [] } });
  await login.retry();
  assert.equal(login.data.agreed, false);
  assert.equal(env.crm.getToken(), '');
  assert.deepEqual(env.calls, []);
  assert.deepEqual(env.routes, []);
});

test('企微未开通时可进入体验，不回退到旧密码会话', async () => {
  for (const mode of [404, 503]) {
    const env = runtime(new Map([['tasaki.ba.session', 'old-password']]));
    env.discoveryStatus = mode;
    await env.enter();
    assert.equal(env.crm.getToken(), '');
    assert.equal(env.codes, 0);
    assert.deepEqual(env.routes, []);
    env.page('login').startDemo();
    assert.equal(env.crm.isDemo(), true);
    assert.equal(env.routes.at(-1), '/pages/workbench/index');
  }
});

test('普通微信员工登录跳转账号密码页，主动同意后才发送登录请求', async () => {
  const env = runtime(new Map([['tasaki.ba.session', 'old-password']]));
  delete env.wx.qy;
  const home = env.page('login');
  await home.onLoad();
  await home.retry();
  assert.deepEqual(env.routes, []);
  home.openPasswordLogin();
  assert.equal(env.routes.at(-1), '/pages/employee-login/index');
  assert.equal(env.crm.getToken(), '');
  const employee = env.page('employee-login');
  employee.onLoad();
  const event = { detail: { value: { username: 'test', password: 'test' } } };
  await employee.login(event);
  assert.deepEqual(env.calls, []);
  employee.changeConsent({ detail: { value: ['accepted'] } });
  await employee.login(event);
  assert.equal(env.calls[0].api, 'ba/mini/auth/login/');
  assert.equal(env.crm.getToken(), 'password-session');
  assert.equal(env.routes.at(-1), '/pages/workbench/index');
  await env.crm.api('dashboard/');
  assert.equal(env.calls.at(-1).header.Authorization, 'Bearer password-session');
});

test('企微直达账号密码页会返回首页单点入口', async () => {
  const env = runtime();
  const employee = env.page('employee-login');
  employee.onLoad({ from: 'material-toolbar' });
  assert.equal(env.routes.at(-1), '/pages/login/index?from=material-toolbar');
  assert.deepEqual(env.calls, []);
});

test('后台期间暂停读写，切换员工后丢弃之前的请求', async () => {
  const env = runtime();
  await env.enter();
  env.app.onHide();
  const writes = env.crm.api('customers/', { data: { name: 'A' } });
  await tick();
  assert.ok(!env.calls.some(row => row.api === 'customers/'));
  env.staff++;
  await env.app.onShow();
  await assert.rejects(writes, /变更/);
  assert.ok(!env.calls.some(row => row.api === 'customers/'));
});

test('企微冷启动不依赖聊天能力，只交换一次，令牌不落盘', async () => {
  const env = runtime(new Map([['tasaki.ba.session', 'old-password']]));
  await Promise.all([env.app.onShow(), env.enter(), env.app.onShow()]);
  assert.equal(env.codes, 1);
  assert.equal(env.exchanges, 1);
  assert.equal(env.storage.size, 0);
  assert.equal(env.routes.at(-1), '/pages/workbench/index');
  await env.crm.api('dashboard/');
  assert.equal(env.calls.at(-1).header.Authorization, 'Bearer ba_1');
});

test('业务页面直达等待验证再加载，保留 onLoad 参数和同步拦截语义', async () => {
  const env = runtime();
  env.defer = true;
  const ready = env.sso.verify();
  const page = env.page('new-customer');
  page.onLoad();
  await tick();
  assert.equal(page.api, undefined);
  assert.equal(page.data.ssoLocked, true);
  env.finish();
  await ready;
  await tick();
  assert.equal(typeof page.api, 'function');
  assert.equal(page.data.ssoLocked, false);
  assert.deepEqual(env.routes, []);
});

test('企微聊天工具栏直达素材库先验证员工，再独立取码核验当前客户', async () => {
  const env = runtime();
  env.wx.qy.getContext = ({ success }) => success({ entry: 'single_chat_tools' });
  env.wx.qy.getCurExternalContact = ({ success }) => success({ userId: 'external' });
  env.handle = (api, options, reply) => {
    if (api.endsWith('/chat/')) return reply({ id: 1, name: '客户' });
    return reply({ materials: [], count: 0, page: 1 });
  };
  const ready = env.sso.verify();
  env.page('materials').onLoad({ entry: 'toolbar' });
  await ready;
  await tick();
  assert.deepEqual(env.routes, []);
  assert.equal(env.exchanges, 1);
  const chat = env.calls.find(row => row.api.endsWith('/chat/'));
  assert.equal(chat.data.code, 'once-2');
  assert.equal(chat.header.Authorization, 'Bearer ba_1');
});

test('冷启动从企微工具栏进入素材库时先阅读协议，同意登录后回到素材库', async () => {
  const env = runtime();
  await env.app.onShow();
  env.page('materials').onLoad({ entry: 'toolbar' });
  assert.equal(env.routes.at(-1), '/pages/login/index?from=material-toolbar');
  const login = env.page('login');
  await login.onLoad({ from: 'material-toolbar' });
  await login.retry();
  assert.equal(env.exchanges, 0);
  login.changeConsent({ detail: { value: ['accepted'] } });
  await login.retry();
  assert.equal(env.exchanges, 1);
  assert.equal(env.routes.at(-1), '/pages/materials/index?entry=toolbar');
});

test('切换员工或权限变化时旧页面、迟到响应和待提交数据隔离', async () => {
  for (const field of ['staff', 'version']) {
    const env = runtime();
    await env.enter();
    const page = env.page('new-customer');
    page.onLoad();
    let finish;
    env.handle = (api, options, reply) => { finish = reply; };
    const old = page.api('customers/');
    await tick();
    env.app.onHide();
    assert.equal(page.data.ssoLocked, true);
    env[field]++;
    await env.app.onShow();
    assert.equal(env.routes.at(-1), '/pages/login/index');
    assert.equal(page.data.ssoLocked, true);
    finish({ private: true });
    await assert.rejects(old, /变更/);
    await assert.rejects(page.api('customers/', { data: {} }), /变更/);
    assert.equal(env.calls.at(-1).header.Authorization, 'Bearer ba_1');
  }
});

test('并发 401 共享一次验证，只重试读取，赠礼不重放', async () => {
  const env = runtime();
  await env.enter();
  env.handle = (api, { header }, reply) => header.Authorization === 'Bearer ba_1'
    ? reply({ code: 'ba_login_required' }, 401) : reply({ ok: true });
  const results = await Promise.allSettled([env.crm.api('dashboard/'), env.crm.api('my-store/'),
    env.crm.api('customers/'), env.crm.api('ba/mini/gifts/1/givings/', { data: { customer_ids: [1] } })]);
  assert.equal(env.exchanges, 2);
  assert.deepEqual(results.map(row => row.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected']);
  assert.equal(env.calls.filter(row => row.api.includes('gifts')).length, 1);
  env.handle = (api, options, reply) => reply({}, 403);
  await assert.rejects(env.crm.api('forbidden/'));
  assert.equal(env.exchanges, 2);
});

test('未核准、企业不符、停用及上游故障不回退缓存，手动重试使用新 code', async () => {
  for (const denied of ['wecom_staff_unlinked', 'wecom_corp_mismatch', 'ba_access_denied', 'wecom_unavailable']) {
    const env = runtime(new Map([['tasaki.ba.session', 'old-password']]));
    env.denied = denied;
    const page = env.page('login');
    await page.onLoad();
    page.changeConsent({ detail: { value: ['accepted'] } });
    await page.retry();
    assert.match(page.data.error, /r-1/);
    assert.equal(env.crm.getToken(), '');
    assert.deepEqual(env.routes, []);
    env.denied = '';
    await page.retry();
    assert.equal(env.codes, 2);
    assert.equal(env.crm.getToken(), 'ba_2');
  }
});

test('主动退出使并发验证失效，断网和冷启动后也需主动进入', async () => {
  const env = runtime();
  await env.enter();
  env.app.onHide();
  env.defer = true;
  const check = env.app.onShow();
  await tick();
  env.handle = (api, options) => options.fail();
  await env.crm.signOut();
  env.finish();
  await check;
  assert.equal(env.crm.getToken(), '');
  const next = runtime(env.storage);
  await next.app.onShow();
  const page = next.page('login');
  await page.onLoad();
  assert.equal(next.codes, 0);
  assert.equal(page.data.agreed, false);
  await page.retry();
  assert.equal(next.codes, 0);
  page.changeConsent({ detail: { value: ['accepted'] } });
  await page.retry();
  assert.equal(next.codes, 1);
  assert.equal(next.storage.size, 0);
});
