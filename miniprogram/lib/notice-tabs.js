const kinds = ['', 'level', 'phone', 'booking', 'ownership', 'event', 'gift', 'system'];
const labels = ['全部', '等级', '电话', '预约', '归属', '活动', '礼品', '系统'];
const giftTab = '/pages/gift-tasks/index';

function noticeLabel({ topic, kind }) {
  const type = topic === 'journey_contact' ? 'phone' : topic === 'event_phone' ? 'event' : kind;
  return labels[kinds.indexOf(type)] || '系统';
}

// The workbench and the full inbox must resolve the same notice to the same page.
function destination(item) {
  const id = item.customer_id;
  if (item.gift_task_id || item.kind === 'gift') {
    return item.gift_task_id ? '/pages/gifts/index?id=' + item.gift_task_id : giftTab;
  }
  if (!id) return '';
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
  this.openingNotice = true;
  try {
    if (!item.read) {
      const { unread } = await this.api('ba/mini/notices/read/', { data: { ids: [item.id] } });
      const inbox = this.data.view === 'notices';
      const list = inbox ? this.data.result.notices : this.data.notices;
      const notices = list.map(n => n.id === item.id ? { ...n, read: true } : n);
      this.setData(inbox ? { result: { ...this.data.result, unread, notices } } : { unread, notices });
    }
    if (url === giftTab) wx.switchTab({
      url,
      fail: () => wx.showToast({ title: '暂时无法打开，请重试', icon: 'none' }),
    });
    else if (url) wx.navigateTo({
      url,
      success: () => { this.returningFromNotice = this.data.view === 'notices'; },
      fail: () => wx.showToast({ title: '暂时无法打开，请重试', icon: 'none' }),
    });
    else if (item.topic === 'journey_contact' || item.topic === 'event_phone') {
      // Group reminders contain names but no individual customer identifier.
      wx.switchTab({ url: '/pages/events/index' });
    } else if (this.data.view !== 'notices') {
      wx.navigateTo({ url: '/pages/member-tools/index?view=notices' });
    }
  } catch (error) {
    wx.showToast({ title: error.message || '通知更新失败，请重试', icon: 'none' });
  } finally {
    this.openingNotice = false;
  }
}

module.exports = { kinds, labels, openNotice, noticeLabel };
