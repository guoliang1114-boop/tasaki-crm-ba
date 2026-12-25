const kinds = ['', 'ownership', 'level', 'phone', 'booking', 'event', 'gift', 'system'];
const labels = ['全部', '归属', '等级', '电话', '预约', '活动', '礼品', '系统'];
const giftTab = '/pages/gift-tasks/index';
const eventsTab = '/pages/events/index';
const noticeDetail = '/pages/notice-detail/index';

function noticeLabel({ topic, kind }) {
  const type = topic === 'journey_contact' ? 'phone' : topic === 'event_phone' ? 'event' : kind;
  return labels[kinds.indexOf(type)] || '系统';
}

function noticeAction(item) {
  if (item.gift_task_id || item.kind === 'gift') return '查看礼品任务';
  if (item.topic === 'event_phone' || item.topic === 'journey_contact') return item.customer_id ? '联系客户' : '查看活动';
  if (item.kind === 'booking' && item.customer_id) return '查看预约';
  if (item.topic === 'cross_store_purchase' && item.customer_id) return '查看消费';
  if (item.customer_id) return '查看客户';
  return '查看详情';
}

function destination(item) {
  const id = item.customer_id;
  if (item.gift_task_id || item.kind === 'gift') {
    return item.gift_task_id ? '/pages/gifts/index?id=' + item.gift_task_id : giftTab;
  }
  if (!id) return item.topic === 'journey_contact' || item.topic === 'event_phone' ? eventsTab : noticeDetail;
  if (item.topic === 'journey_contact' || item.topic === 'event_phone') {
    return '/pages/contact/index?id=' + id + '&channel=phone' + (item.topic === 'event_phone' ? '&scene=event' : '');
  }
  const focus = item.kind === 'booking' ? '&focus=booking'
    : item.topic === 'cross_store_purchase' ? '&focus=purchases' : item.kind === 'level' ? '&scene=level' : '';
  return '/pages/customer/index?id=' + id + focus;
}

async function openNotice(event) {
  if (this.openingNotice || this.data.busy) return;
  const { item, profile } = event.currentTarget.dataset;
  const url = profile && item.customer_id ? '/pages/customer/index?id=' + item.customer_id : destination(item);
  const inbox = this.data.view === 'notices';
  const switchTab = url === giftTab || url === eventsTab;
  this.openingNotice = true;
  try {
    try {
      await new Promise((resolve, reject) => {
        const navigate = switchTab ? wx.switchTab : wx.navigateTo;
        navigate({
          url,
          success: result => {
            if (url === noticeDetail) result?.eventChannel?.emit('notice', item);
            if (inbox && !switchTab) this.returningFromNotice = true;
            resolve();
          },
          fail: reject,
        });
      });
    } catch {
      wx.showToast({ title: '暂时无法打开，请重试', icon: 'none' });
      return;
    }
    if (!item.read) {
      const { unread } = await this.api('ba/mini/notices/read/', { data: { ids: [item.id] } });
      const list = inbox ? this.data.result.notices : this.data.notices;
      const notices = list.map(n => n.id === item.id ? { ...n, read: true } : n);
      this.setData(inbox ? { result: { ...this.data.result, unread, notices } } : { unread, notices });
    }
  } catch (error) {
    wx.showToast({ title: error.message || '通知更新失败，请重试', icon: 'none' });
  } finally {
    this.openingNotice = false;
  }
}

module.exports = { kinds, labels, openNotice, noticeLabel, noticeAction };
