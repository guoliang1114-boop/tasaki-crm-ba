// Only the explicit logout marker persists. A WeCom session lives for this App instance.
const { apiOrigin } = require('./config');
const loginPage = '/pages/login/index';
const workbench = '/pages/workbench/index';
const stoppedKey = 'tasaki.ba.wecom.signedOut';
const legacyKey = 'tasaki.ba.session';
const errors = {
  wecom_staff_unlinked: '当前企微账号尚未开通 SA 工作台，请联系管理员核对绑定及授权。',
  wecom_binding_ambiguous: '员工绑定异常，请联系管理员。',
  wecom_corp_mismatch: '请切换到正确的企业后重试。',
  ba_access_denied: '当前员工或门店无法使用工作台，请联系管理员。',
  too_many_attempts: '验证过于频繁，请稍后再试。',
  invalid_login_code: '登录凭证已失效，请重新验证。',
  wecom_login_rejected: '企业微信身份验证失败，请重试。',
};
let state = 'legacy';
let session = null;
let pending = null;
let generation = 0;
let hidden = false;
let paused = null;
let wake;
let message = '';
let started = false;

function pages() {
  return typeof getCurrentPages === 'function' ? getCurrentPages() : [];
}

function shield(locked) {
  for (const page of pages()) page.setData({ ssoLocked: locked });
}

function getCode() {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('未能获取当前企业微信身份，请从企微工作台重新进入。'));
    const timer = setTimeout(fail, 10000);
    wx.qy.login({
      success(result) {
        clearTimeout(timer);
        if (result?.code) resolve(result.code);
        else fail();
      },
      fail() { clearTimeout(timer); fail(); },
    });
  });
}

// Deliberately independent of the authenticated business client and its 401 handler.
function exchange(code, previous) {
  return new Promise((resolve, reject) => wx.request({
    url: apiOrigin + '/api/ba/mini/auth/wecom-login/',
    method: code ? 'POST' : 'GET',
    timeout: 12000,
    data: code ? { code } : undefined,
    header: previous ? { Authorization: 'Bearer ' + previous.token } : {},
    success({ statusCode, data }) {
      // During a staged rollout, an older backend has no discovery endpoint.
      if (!code && statusCode === 404) return resolve({ enabled: false });
      if (statusCode === 200 && data && typeof data === 'object') return resolve(data);
      if (statusCode === 403 && ['wecom_not_pilot', 'wecom_sso_disabled'].includes(data?.code)) {
        return resolve({ enabled: false });
      }
      const ref = data?.request_id ? ' 排查编号 ' + data.request_id : '';
      reject(new Error((errors[data?.code] || '无法验证企业微信身份，请稍后重试。') + ref));
    },
    fail() { reject(new Error('无法连接 CRM，请检查网络后重试。')); },
  }));
}

function status() { return { state, message, generation, token: session?.token }; }
function ready() {
  const wait = paused || pending;
  return wait ? wait.then(ready) : Promise.resolve();
}

async function ensureCurrent(round) {
  await ready();
  if (round !== generation) throw new Error('登录身份已变更，请重新进入。');
}

function verify(manual = false) {
  if (pending) return pending;
  const round = generation;
  const previous = session;
  state = 'checking';
  message = '';
  shield(true);
  async function run() {
    // When disabled, leave the original password token and all password flows untouched.
    if (!previous) {
      const flags = await exchange();
      if (round !== generation) return;
      if (flags.enabled === false) {
        state = 'legacy';
        return;
      }
      if (flags.enabled !== true) throw new Error('无法获取登录配置，请稍后重试。');
      wx.removeStorageSync(legacyKey);
      if (!manual && wx.getStorageSync(stoppedKey)) {
        state = 'stopped';
        return;
      }
    }
    const code = await getCode();
    if (round !== generation) return;
    const next = await exchange(code, previous);
    if (round !== generation) return;
    if (next.enabled === false) {
      session = null;
      state = 'legacy';
      if (previous) {
        generation++;
        wx.reLaunch({ url: loginPage });
      }
      return;
    }
    if (!next.token || !next.subject || !next.user?.role || !next.store_id || !next.auth_version) {
      throw new Error('登录信息不完整，请重新验证。');
    }
    const changed = previous && (previous.subject !== next.subject || previous.user.role !== next.user.role
      || previous.store_id !== next.store_id || previous.auth_version !== next.auth_version);
    wx.removeStorageSync(stoppedKey);
    session = next;
    state = 'active';
    if (changed) {
      generation++;
      wx.reLaunch({ url: workbench });
    }
  }
  const task = run().catch(error => {
    if (round !== generation) return;
    session = null;
    state = 'failed';
    message = error.message || '企业微信身份验证失败，请重试。';
    if (previous) {
      generation++;
      wx.reLaunch({ url: loginPage });
    }
  }).finally(() => {
    if (pending !== task) return;
    pending = null;
    if (!hidden && round === generation && ['active', 'legacy'].includes(state)) shield(false);
  });
  pending = task;
  return task;
}

function foreground() {
  const first = !started;
  started = true;
  const resume = hidden;
  hidden = false;
  if (paused) {
    paused = null;
    wake();
    wake = null;
  }
  if (first && typeof wx.qy?.login === 'function') return verify();
  if (resume && state === 'active') return verify();
  return ready();
}

function background() {
  hidden = true;
  if (state === 'active' || pending) {
    if (!paused) paused = new Promise(resolve => { wake = resolve; });
    shield(true);
  }
}

function waitForPage(page, resume) {
  if (!pending && !paused) return false;
  if (page.ssoWait) return true;
  const round = generation;
  page.setData({ ssoLocked: true });
  page.ssoWait = ready();
  page.ssoWait.then(() => {
    page.ssoWait = null;
    if (round !== generation || (typeof getCurrentPages === 'function' && !pages().includes(page))) return;
    if (state === 'active' || state === 'legacy') {
      if (!hidden) page.setData({ ssoLocked: false });
      resume();
    } else wx.reLaunch({ url: loginPage });
  });
  return true;
}

function stop() {
  generation++;
  pending = null;
  state = 'stopped';
  session = null;
  message = '';
  wx.setStorageSync(stoppedKey, true);
  wx.removeStorageSync(legacyKey);
  shield(true);
}

module.exports = { foreground, background, status, ready, ensureCurrent, verify, stop, waitForPage, legacyKey, workbench, loginPage };
