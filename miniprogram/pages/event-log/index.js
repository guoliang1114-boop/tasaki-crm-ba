const { openWorkspace } = require('../../lib/crm');
const { eventDate, recordId } = require('../../lib/presentation');

const actions = {
  registered: 'SA 代报名', late_registered: '截止后补报名', cancelled: 'SA 取消报名',
  checked_in: 'SA 代客签到', host_cancelled: '邀请人自行取消', friend_cancelled: '好友取消',
  released: '释放携伴名额', walk_in: '现场登记签到',
};

Page({
  data: { name: '', rows: [], loading: true, error: '', unavailable: false },

  onLoad(query) {
    this.id = recordId(query.id);
    let name = query.name || '';
    try { name = decodeURIComponent(name); } catch { /* The route can also already be decoded. */ }
    this.setData({ name });
  },

  onShow() { if (openWorkspace(this)) return this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  async load() {
    if (this.loadingRequest || !this.api) return;
    if (!this.id) return this.setData({ loading: false, error: '活动已不可见，请返回活动名单。', unavailable: true });
    this.loadingRequest = true;
    this.setData({ loading: true, error: '', unavailable: false, rows: [] });
    try {
      const rows = await this.api('campaigns/events/' + this.id + '/log/');
      this.setData({ rows: rows.map(row => ({
        ...row,
        date: eventDate(row.at),
        title: actions[row.action] || '活动操作',
        subject: row.customer?.name || '活动',
        operator: row.actor || (row.action === 'released' ? '系统' : '会员或系统'),
      })) });
    } catch (error) {
      const unavailable = [403, 404].includes(error.status);
      this.setData({ unavailable, error: unavailable ? '活动已不可见，请返回活动名单。' : '暂时无法读取活动操作日志。' });
    } finally {
      this.loadingRequest = false;
      this.setData({ loading: false });
    }
  },

  backToEvents() { wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/events/index' }) }); },
});
