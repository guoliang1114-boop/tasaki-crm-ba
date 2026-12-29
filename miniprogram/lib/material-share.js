const { base, material } = require('./materials');
const sso = require('./sso');

const unsupported = '当前客户端不支持预选客户，请使用企业微信 4.1.10 或以上版本的手机端或 Windows 端。';

function call(method, params, message) {
  return new Promise((resolve, reject) => {
    if (typeof wx.qy?.[method] !== 'function') return reject(new Error(unsupported));
    wx.qy[method]({
      ...params, success: resolve,
      fail(error) {
        const reason = error?.errMsg || '';
        if (/cancel/i.test(reason)) return reject(new Error('已取消，已保留选择。'));
        if (/permission|denied/i.test(reason)) return reject(new Error('请联系管理员核对应用和本人的客户联系权限。'));
        const failure = new Error(message);
        if (method === 'shareToExternalContact') failure.code = 'material_share_unknown';
        reject(failure);
      },
    });
  });
}

async function loginForShare() {
  const info = wx.getSystemInfoSync?.();
  if (info?.environment !== 'wxwork' || !['ios', 'android', 'windows'].includes(info.platform)
      || typeof wx.qy?.shareToExternalContact !== 'function'
      || wx.qy.canIUse?.('shareToExternalContact.object.externalUserIds') !== true) throw new Error(unsupported);
  // wx.getSystemInfoSync().version is not the WeCom client version.
  const { version } = await call('getSystemInfo', {}, unsupported);
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\.\d+)?$/.exec(version);
  if (!match) throw new Error(unsupported);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (major < 4 || (major === 4 && (minor < 1 || (minor === 1 && patch < 10)))) {
    throw new Error(unsupported);
  }
  const { code } = await call('login', {}, '企微身份验证失败，请重新进入。');
  if (!code) throw new Error('企微身份验证失败，请重新进入。');
  return code;
}

function clip(text, limit) {
  let result = '';
  for (const char of text || '') {
    limit -= encodeURIComponent(char).replace(/%../g, '_').length;
    if (limit < 0) break;
    result += char;
  }
  return result;
}

async function shareSelection(api, item, plan, generation, active) {
  if (!plan.selection_digest || !item?.version) throw new Error('CRM 尚未开放预选群发，请联系管理员。');
  const code = await loginForShare();
  if (!active()) return;
  const result = await api(base + item.id + '/broadcasts/direct/', { data: {
    code, customer_ids: plan.customer_ids, selection_digest: plan.selection_digest, version: item.version,
  } });
  await sso.ensureCurrent(generation);
  if (!active()) return;
  const contacts = result.contacts;
  const expected = plan.eligible.map(row => row.id);
  if (!Array.isArray(contacts) || !contacts.length || contacts.length !== expected.length
      || contacts.some((row, i) => row?.id !== expected[i] || typeof row.external_user_id !== 'string'
        || !/^[a-zA-Z0-9_-]{1,64}$/.test(row.external_user_id))
      || new Set(contacts.map(row => row.external_user_id)).size !== contacts.length) {
    throw new Error('企微名单不完整或重复，请返回重新核对。');
  }
  const fresh = material(result.material || {});
  if (fresh.id !== item.id || fresh.version !== item.version || !fresh.link || fresh.link !== item.link) {
    throw new Error('素材已变化或链接无效，请重新选择素材。');
  }
  const link = { title: clip(fresh.title, 64), url: fresh.link, desc: clip(fresh.summary, 512) };
  if (fresh.image_url) link.imgUrl = fresh.image_url;
  await call('shareToExternalContact', {
    externalUserIds: contacts.map(row => row.external_user_id), attachments: [{ msgtype: 'link', link }],
  }, '企微群发结果未确认，请先查看企微群发记录，避免重复发送。');
  return true;
}

module.exports = { shareSelection };
