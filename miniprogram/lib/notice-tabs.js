const { recordId } = require('./presentation');
const kinds = ['', 'ownership', 'level', 'phone', 'booking', 'event', 'gift', 'system'];
const labels = ['全部', '归属', '等级', '电话', '预约', '活动', '礼品', '系统'];
const giftTab = '/pages/gift-tasks/index';
const eventsTab = '/pages/events/index';
const noticeDetail = '/pages/notice-detail/index';

function noticeLabel({ topic, kind }) {
  const type = topic === 'journey_contact' ? 'phone' : topic === 'event_phone' ? 'event' : kind;
  return labels[kinds.indexOf(type)] || '系统';
}

function taskLink(item) {
  const t = item.target || {};
  const customer = recordId(item.customer_id || t.customer_id);
  const phone = recordId(t.phone_task_id);
  if (recordId(t.gift_task_id)) return ['查看礼品任务', '/pages/gift-tasks/detail?id=' + t.gift_task_id];
  if (phone && customer) return ['记录电话跟进', '/pages/contact/index?id=' + customer + '&channel=phone&scene=event&phoneTaskId=' + phone];
  if (item.topic === 'team_due') return ['团队进度', '/pages/tasks/index?role=advisor' +
    (/^\d{4}-\d{2}-\d{2}$/.test(t.date) ? '&date=' + t.date : '')];
  if (recordId(t.broadcast_id)) return ['发送明细', '/pages/broadcast-task/index?ids=' + t.broadcast_id];
  if (recordId(t.review_year)) return ['年度复核', '/pages/service-tasks/index?mode=review&year=' + t.review_year];
  const appointment = recordId(t.appointment_id);
  if (appointment || (item.kind === 'booking' && customer)) {
    const mode = item.topic === 'appointment_cancelled' ? 'past' : item.topic === 'appointment_overdue' ? 'due' : '';
    const query = [appointment && 'appointment=' + appointment, mode && 'mode=' + mode].filter(Boolean).join('&');
    return ['查看预约', '/pages/service-tasks/index' + (query ? '?' + query : '')];
  }
  if (item.topic === 'event_changed' && recordId(t.event_id) && customer) {
    return ['参与详情', '/pages/event-guest/index?eventId=' + t.event_id + '&guestId=' + customer];
  }
  if (!customer && t.round && ['event_phone', 'journey_contact'].includes(item.topic)) {
    return ['电话待办', '/pages/tasks/index?scope=open&kind=phone'];
  }
}

function noticeAction(item) {
  const link = taskLink(item);
  if (link) return link[0];
  if (item.gift_task_id || item.kind === 'gift') return '查看礼品任务';
  if (item.topic === 'event_phone' || item.topic === 'journey_contact') return item.customer_id ? '记录电话跟进' : '查看活动';
  if (item.topic === 'cross_store_purchase' && item.customer_id) return '查看消费';
  if (item.customer_id) return '查看客户';
  return '查看详情';
}

function destination(item) {
  const link = taskLink(item);
  if (link) return link[1];
  const id = item.customer_id;
  if (item.gift_task_id || item.kind === 'gift') {
    return item.gift_task_id ? '/pages/gift-tasks/detail?id=' + item.gift_task_id : giftTab;
  }
  if (!id) return item.topic === 'journey_contact' || item.topic === 'event_phone' ? eventsTab : noticeDetail;
  if (item.topic === 'journey_contact' || item.topic === 'event_phone') {
    return '/pages/contact/index?id=' + id + '&channel=phone' + (item.topic === 'event_phone' ? '&scene=event' : '');
  }
  const focus = item.topic === 'cross_store_purchase' ? '&focus=purchases' : item.kind === 'level' ? '&scene=level' : '';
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
            if (url.startsWith('/pages/contact/') && !item.target?.phone_task_id && item.target?.round) {
              result?.eventChannel?.emit('phoneNotice', item.target);
            }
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
