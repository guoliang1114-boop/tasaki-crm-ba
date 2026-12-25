const { api, isDemo } = require('./crm');
const { recordId } = require('./presentation');
const sso = require('./sso');

const failureMessages = {
  login: '未能获取企微身份，请从企业微信工作台重新进入小程序。',
  selectExternalContact: '无法选择客户，请确认已开通企业微信的客户联系权限。',
  openEnterpriseChat: '无法打开单聊，请核对企微好友关系及应用可见范围。',
};

function call(method, options) {
  return new Promise((resolve, reject) => wx.qy[method]({
    ...options,
    success: resolve,
    fail(error) {
      if (/cancel/i.test(error.errMsg || '')) return resolve(null);
      reject(new Error(failureMessages[method]));
    },
  }));
}

function canOpenChat() {
  return !isDemo() && Boolean(wx.qy && typeof wx.qy.login === 'function' && typeof wx.qy.openEnterpriseChat === 'function');
}

async function chooseContact(customerName) {
  if (typeof wx.qy.selectExternalContact !== 'function') {
    throw new Error('请先在 CRM 的「企微好友」中关联该客户。');
  }
  const { confirm } = await new Promise((resolve, reject) => wx.showModal({
    title: '尚未关联企微好友',
    content: `请确认「${customerName}」对应的微信好友。手动选择仅用于本次聊天，可在 CRM 的「企微好友」中关联档案。`,
    confirmText: '选择好友',
    success: resolve,
    fail: () => reject(new Error('无法确认企微好友，请重试。')),
  }));
  if (!confirm) return null;
  const selected = await call('selectExternalContact', { filterType: 0 });
  const ids = selected?.userIds;
  if (!ids?.length) return null;
  if (!Array.isArray(ids) || ids.length !== 1) throw new Error('请只选择一位客户。');
  return ids[0];
}

async function openChat(customerId, customerName, { selectUnlinked = true } = {}) {
  if (!canOpenChat()) throw new Error('请从企业微信工作台打开小程序，并确认企业微信已更新。');
  const round = sso.status().generation;
  const login = await call('login');
  await sso.ensureCurrent(round);
  if (!login) return false;
  if (!login.code) throw new Error('未获取企微登录凭证，请重试。');
  const result = await api('ba/mini/auth/wecom/', { data: { code: login.code, customer_id: customerId } });
  let externalId = result?.external_user_id;
  if (externalId === null) {
    if (!selectUnlinked) throw new Error('该客户尚未关联企微好友，请先在 CRM 的「企微好友」中关联档案。');
    externalId = await chooseContact(customerName);
  }
  if (externalId === null) return false;
  await sso.ensureCurrent(round);
  if (typeof externalId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(externalId)) {
    throw new Error('无法确认要联系的企微客户，请核对 CRM 好友关联。');
  }
  return Boolean(await call('openEnterpriseChat', { externalUserIds: externalId, groupName: '' }));
}

async function openCustomerConversation(event) {
  const { customerId, customerName } = event.currentTarget.dataset;
  const id = recordId(customerId);
  if (!id || this.demoSession || this.data.openingCustomerId) return;
  this.setData({ openingCustomerId: id });
  try {
    await openChat(id, customerName);
  } catch (error) {
    wx.showModal({ title: '无法打开企微聊天', content: error.message, showCancel: false });
  } finally {
    this.setData({ openingCustomerId: null });
  }
}

module.exports = { canOpenChat, openChat, openCustomerConversation };
