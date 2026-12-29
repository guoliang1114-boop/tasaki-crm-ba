const { apiOrigin } = require('./config');
const { createDemo } = require('./demo');

const sso = require('./sso');
const { loginPage, workbench } = sso;
let demo = null;
// Sessions saved by the old login flow predate explicit consent.
const passwordSessionKey = 'tasaki.ba.password.session.v1';
const messages = {
  material_inactive: '素材已停用，请返回素材库重新选择。',
  material_chat_unlinked: '当前企微好友尚未关联可见的客户档案。请在 CRM「企微好友」中关联后重试。',
  material_send_conflict: '发送记录与本次操作不一致，请联系管理员核对。',
  material_broadcast_changed: '可发送名单已变化，请重新核对。',
  material_broadcast_conflict: '群发记录与本次操作不一致，请重新核对客户名单。',
  material_broadcast_out_of_scope: '有客户已不在你的服务范围，请返回重新选择。',
  material_broadcast_no_card: '素材缺少可用于群发的链接或图片，请联系总部补充。',
  quiet_hours: '当前处于免打扰时段，请稍后再创建群发任务。',
  invalid_credentials: '账号或密码有误。',
  invalid_phone: '请输入有效的手机号。境外号码请填写国际区号。',
  customer_phone_exists: '该手机号已有档案，请勿重复建档。',
  advisor_store_required: '请联系管理员为当前账号分配门店。',
  ba_role_required: '请使用 CRM 中的门店导购账号。',
  too_many_attempts: '登录过于频繁，请稍后再试。',
  follow_up_conflict: '这条跟进已经保存，请返回客户档案查看。',
  booking_slot_unavailable: '时段已满或已关闭，请重新选择。',
  booking_duplicate_time: '客户在该时间已有预约。',
  reserve_closed: '回执已截止，无法新增预留席位。',
  already_registered: '客户已报名，请刷新名单核对。',
  reminder_closed: '当前活动已停止提醒。',
  registration_closed: '活动已开始或已关闭报名。',
  late_reason_required: '已过回复截止时间，请重新选择活动并填写补报名原因。',
  rsvp_locked: '该客户已婉拒、候补或正在审核，请联系活动负责人。',
  invalid_invitee: '该客户不在可邀约范围内。',
  capacity_reached: '活动席位已满，请核对可用名额。',
  companion_limit: '超过本场携伴上限，请重新核对人数。',
  walk_in_unavailable: '仅可为本店当天开放的活动现场登记签到。',
  gift_task_not_started: '任务尚未开始。',
  gift_task_ended: '礼品任务已结束。',
  not_enough_left: '可用礼品不足，请刷新后重试。',
  customer_not_available: '客户已不在本次任务范围内。',
  already_chosen: '该客户在本次任务中已被选中。',
  already_delivered: '礼品已送出，无法取消选择。',
  over_allocated: '分配数量超过门店额度。',
  below_used: '分配数量不能低于已选、已送及错赠占用之和。',
  insufficient_stock: '门店可用库存不足，请核对到货及预留数量。',
  difference_reason: '请填写盘点或到货差异原因。',
  batch_conflict: '该单号已使用，请核对原单内容。',
  already_assigned: '客户已有归属，请刷新后查看。',
  case_closed: '此申请已处理，请刷新流水。',
  review_pending: '赠礼正在复核，暂不能操作。',
  physical_check_required: '请先核实实物在店。',
  invalid_giving_state: '赠礼状态已变化，请刷新查看。',
  appointment_changed: '预约已变更或已到预约时间，请刷新查看。',
  appointment_cancelled: '预约已取消，请刷新查看。',
  appointment_completed: '预约已完成，请刷新查看。',
  appointment_not_started: '尚未到可登记的时间。',
  already_confirmed: '本次预约已确认，请刷新查看。',
  already_decided: '已完成年度复核，请刷新查看。',
  call_not_pending: '电话任务已完成或失效，请返回任务中心核对。',
  contact_blocked: '当前客户不可联系，请返回任务中心核对。',
  ba_path_not_allowed: 'CRM 尚未开放该小程序接口。',
  notes_full: '客户备注累计不能超过 2000 字，请先在 CRM 整理已有备注。',
  invalid_member_code: '会员码无效，请扫描顾客的会员码。',
  member_not_visible: '客户不在当前服务范围，请核对。',
  check_in_expired: '签到码已过期，请客户刷新后重扫。',
  invalid_check_in_code: '签到码无效，请扫描客户出示的活动签到二维码。',
  check_in_event_mismatch: '此签到码不属于当前场次。',
  already_checked_in: '该客户已签到。',
  check_in_unavailable: '当前无法签到，请核对活动时间和回执状态。',
  wecom_unconfigured: '企微小程序的客户联系尚未配置，请联系管理员。',
  wecom_staff_unlinked: '当前 CRM 账号未绑定企微成员，请联系管理员。',
  wecom_staff_mismatch: '当前企微成员与登录的 CRM 账号不一致。',
  wecom_not_configured: '请联系管理员在 CRM 集成设置中配置企业 ID 和企微应用 Secret。',
  wecom_token_unavailable: '获取企微应用凭证失败，请管理员在 CRM 集成设置中测试自建应用连接。',
  wecom_userid_not_set: '当前 CRM 员工尚未绑定企微账号，请管理员在员工账号中填写企微 UserID。',
  wecom_user_mismatch: '当前企微成员与登录的 CRM 账号不一致，请切换到本人账号。',
  wecom_corp_mismatch: '当前企业与 CRM 配置不一致，请切换到对应企业。',
  wecom_contact_ambiguous: '该档案关联了多个企微好友，请先在 CRM 的「企微好友」中核对关联。',
  wecom_login_rejected: '企微身份校验失败，请重新打开小程序后重试。',
  wecom_unavailable: '暂时无法连接企业微信，请稍后重试。',
};

function getToken() {
  return (sso.isWeCom() ? sso.status().token : wx.getStorageSync(passwordSessionKey)) || '';
}

function startDemo() {
  if (demo || ['checking', 'active'].includes(sso.status().state)) return;
  demo = createDemo();
  wx.reLaunch({
    url: workbench,
    fail() {
      demo = null;
      wx.showToast({ title: '未能进入体验，请重试', icon: 'none' });
    },
  });
}

function isDemo() {
  return demo !== null;
}

// 绑定页面的数据来源，避免退出体验后的延迟回调转而访问线上 CRM。
function openWorkspace(page, resume = () => page.onShow?.()) {
  if (!demo && sso.waitForPage(page, resume)) return false;
  const round = sso.status().generation;
  if (page.ssoGeneration !== undefined && page.ssoGeneration !== round) return false;
  page.ssoGeneration = round;
  if (!demo && !getToken()) {
    wx.reLaunch({ url: loginPage });
    return false;
  }
  page.demoSession = demo;
  page.api = demo ? demo.request : (...args) => round === sso.status().generation
    ? api(...args) : Promise.reject(new Error('登录身份已变更，请重新进入。'));
  page.setData({ demo: isDemo() });
  return true;
}

async function api(path, options = {}) {
  if (demo) throw new Error('请退出体验后再访问 CRM。');
  const round = sso.status().generation;
  const check = () => {
    if (round !== sso.status().generation) throw new Error('登录身份已变更，请重新进入。');
  };
  await sso.ready();
  check();
  const token = getToken();
  try {
    const result = await request(path, options, token);
    await sso.ready();
    check();
    return result;
  } catch (error) {
    await sso.ready();
    check();
    if (error.status !== 401 || !token) throw error;
    if (!sso.isWeCom()) {
      if (getToken() === token) {
        wx.removeStorageSync(passwordSessionKey);
        sso.stop();
        wx.reLaunch({ url: loginPage });
      }
      throw error;
    }
    if (token === getToken()) await sso.verify();
    else await sso.ready();
    check();
    if (sso.status().state !== 'active') throw error;
    const method = options.method || (options.data === undefined ? 'GET' : 'POST');
    if (method !== 'GET') throw new Error('登录已恢复，请核对提交结果后再操作。');
    const result = await request(path, options, getToken());
    await sso.ready();
    check();
    return result;
  }
}

function request(path, options, token, { anonymous = false } = {}) {
  if (demo) return Promise.reject(new Error('请退出体验后再访问 CRM。'));
  if (!token && !anonymous) return Promise.reject(new Error('请先登录。'));
  const method = options.method || (options.data === undefined ? 'GET' : 'POST');
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${apiOrigin}/api/${path}`,
      method,
      data: options.data,
      timeout: 12000,
      header: {
        Accept: 'application/json',
        ...(['POST', 'PUT'].includes(method) && { 'content-type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      success(response) {
        const status = response.statusCode;
        const body = response.data;
        if (status === 204) return resolve(null);
        if (status >= 200 && status < 300 && body && typeof body === 'object') return resolve(body);
        if (path.endsWith('/enroll/') && [400, 409].includes(status) && typeof body?.detail === 'string') {
          return reject(new Error(body.detail));
        }
        if (status === 404 && typeof body === 'string' && /^ba\/mini\/materials\/\d+\/broadcasts\//.test(path)) {
          return reject(Object.assign(new Error('CRM 尚未开放小程序素材群发接口。'), { status }));
        }
        const code = body && body.code;
        const fallback = {
          400: '请检查提交的内容。',
          401: '登录已过期，请重新登录。',
          403: '当前账号没有操作权限。',
          404: typeof body === 'string' ? 'CRM 接口尚未部署，请联系管理员。' : '该记录不存在或不在您的名下。',
          405: 'CRM 尚未开放此操作，请联系管理员。',
          429: '请求过于频繁，请稍后重试。',
        };
        const error = new Error(messages[code] || fallback[status] || 'CRM 暂时无法访问，请稍后重试。');
        error.code = code;
        error.status = status;
        error.requestId = body?.request_id;
        if (code === 'selection_changed') error.remainingIds = body.remaining_ids;
        if (code === 'quiet_hours') error.until = body.until;
        reject(error);
      },
      fail() { reject(new Error('无法连接 CRM，请检查网络后重试。')); },
    });
  });
}

async function signIn(username, password) {
  if (sso.isWeCom()) throw new Error('请使用当前企业微信身份进入。');
  const round = sso.status().generation;
  const { token } = await request('ba/mini/auth/login/', { data: { username, password } }, '', { anonymous: true });
  if (round !== sso.status().generation || sso.isWeCom()) throw new Error('登录环境已变更，请重新进入。');
  if (typeof token !== 'string' || !token) throw new Error('CRM 未返回登录会话，请联系管理员。');
  wx.setStorageSync(passwordSessionKey, token);
}

async function signOut() {
  if (demo) {
    const current = demo;
    demo = null;
    return new Promise((resolve, reject) => wx.reLaunch({
      url: loginPage + '?from=demo',
      success: resolve,
      fail() {
        demo = current;
        reject(new Error('退出体验失败，请重试。'));
      },
    }));
  }
  const token = getToken();
  if (!sso.isWeCom()) wx.removeStorageSync(passwordSessionKey);
  sso.stop();
  let failed = false;
  try {
    if (token) await request('ba/mini/auth/logout/', { data: {} }, token);
  } catch (error) { failed = error.status !== 401; }
  wx.reLaunch({ url: loginPage, success() {
    if (failed) wx.showToast({ title: '本机已退出，服务端注销未确认', icon: 'none' });
  } });
}

module.exports = { api, getToken, openWorkspace, startDemo, isDemo, signIn, signOut, workbench };
