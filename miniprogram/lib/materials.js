const { customerRow, eventDate, recordId } = require('./presentation');
const sso = require('./sso');

const base = 'ba/mini/materials/';
const kinds = { product: '产品图', story: '系列故事', event: '活动' };
const formats = { album: '图册', pdf: 'PDF', h5: 'H5', card: '链接卡片' };
const statuses = { member: '会员', prospect: '潜客', fan: '关注' };
function tabs(map) {
  return [{ id: '', label: '全部' }, ...Object.keys(map).map(id => ({ id, label: map[id] }))];
}

function recipient(row) {
  if (!recordId(row?.id)) throw new Error('客户不在当前服务范围，请核对。');
  const { name, id, initial, badge } = customerRow(row);
  const tail = String(row.phone || '').match(/\d{4}$/)?.[0];
  return { id, name, initial, badge, phone: tail ? '•••• ' + tail : '', label: name + (tail ? ' · 尾号 ' + tail : ''),
    linked: row.wecom_linked !== false };
}

const exclusionLabels = {
  no_wecom: '未关联企微', blocked: '已设置免打扰', withdrawn: '已撤回联系授权', frequency: '达到联系频次限制',
};
const batchLabels = {
  creating: '正在创建任务', pending: '待在企微确认', sent: '发送结果',
  failed: '任务创建失败', unknown: '任务状态待核实', cancelled: '任务已取消',
};
const deliveryLabels = { pending: '待发送', sent: '已发送', not_friend: '已非企微好友', limited: '发送受限', failed: '发送失败' };

function broadcast(row) {
  return {
    ...row, label: batchLabels[row.status], sent: row.counts.sent,
    date: eventDate(row.created_at),
    recipients: row.recipients?.map(item => ({
      ...item,
      label: item.status === 'skipped' ? (exclusionLabels[item.reason] || '已跳过') + ' · 已跳过'
        : item.status === 'pending' && row.status === 'unknown' ? '待核实' : deliveryLabels[item.status],
    })) || [],
  };
}

function material(row) {
  const link = row.view_url || (row.format === 'card' && row.image_url) || '';
  const pages = row.format === 'album' ? row.pages || [] : [];
  return {
    ...row, pages, link: /^https:\/\/[^/\s?#]+(?:[/?#]\S*)?$/i.test(link) ? link : '',
    description: [kinds[row.kind], formats[row.format], row.page_count > 0 ? row.page_count + ' 页' : ''].filter(Boolean).join(' · '),
  };
}

function invoke(method, params, error) {
  return new Promise((resolve, reject) => {
    if (typeof wx.qy?.[method] !== 'function') return reject(new Error(error));
    wx.qy[method]({
      ...params, success: resolve,
      fail(err) {
        const cancelled = /cancel/i.test(err?.errMsg || '');
        reject(new Error(cancelled ? '已取消，未记录发送。' : error));
      },
    });
  });
}

async function currentContact() {
  const hint = '请从客户单聊的工具栏打开素材库。';
  const { entry } = await invoke('getContext', {}, hint);
  if (entry !== 'single_chat_tools') throw new Error(hint);
  const { userId } = await invoke('getCurExternalContact', {}, hint);
  if (!userId) throw new Error(hint);
  return userId;
}

// Never trust a customer ID in a toolbar launch URL. Match the active chat on the server.
async function chatCustomer(api) {
  const external = await currentContact();
  const { code } = await invoke('login', {}, '企微身份验证失败，请重新进入。');
  if (!code) throw new Error('企微身份验证失败，请重新进入。');
  const row = await api(base + 'chat/', { data: { code, external_user_id: external } });
  return { external, customer: recipient(row) };
}

async function sendCard(item, external) {
  const round = sso.status().generation;
  if (await currentContact() !== external) throw new Error('当前会话已切换，请重新打开素材库。');
  await sso.ensureCurrent(round);
  const news = { title: item.title, desc: item.summary || '', link: item.link };
  if (item.image_url) news.imgUrl = item.image_url;
  await invoke('sendChatMessage', { msgtype: 'news', news, enterChat: false }, '企微未能发送卡片，请检查会话后重试。');
}

module.exports = { base, kinds, formats, statuses, tabs, recipient, material, chatCustomer, sendCard, exclusionLabels, broadcast };
