const { openWorkspace } = require('./crm');
const { eventDate } = require('./presentation');
const { openChat } = require('./wecom');
const base = 'ba/mini/gifts/';
const labels = {
  active: '进行中',
  scheduled: '未开始',
  ended: '已结束',
  chosen: '待送出',
  observing: '已送出 · 观察中',
  converted: '已转化',
  not_converted: '未转化',
};
function card(row) {
  return {
    ...row,
    label: labels[row.state],
    percent: row.quantity ? Math.round((100 * row.delivered) / row.quantity) : 0,
  };
}

function givingStatus(row) {
  if (row.pending) return '待复核';
  if (row.state === 'chosen') {
    if (row.promised) return '已承诺';
    if (row.reserved === false) return '待到货';
    if (row.reserved === true) return '实物已预留';
    return labels.chosen;
  }
  return row.state === 'converted' ? labels.converted : '已送出';
}

function givingTitle(row) {
  if (!row) return '预留礼品';
  return row.state === 'chosen' ? '赠礼记录' : '赠礼凭证';
}

function canPick(task) {
  return task.state === 'active' && task.unshared == null && task.selection !== 'named';
}

function reservable(task) {
  return Math.min(task.remaining || 0, task.stock?.available ?? Infinity, 100);
}

const givingSheet = {
  onHide() {
    if (this.data.giftSheet && !this.data.sheetSubmitting) this.setData({ giftSheet: null });
  },
  async openGivingContact(event) {
    const { customerId, customerName } = event.currentTarget.dataset;
    const id = Number(customerId);
    if (!id || this.data.busy || this.data.openingGivingChat) return;
    if (this.demoSession) {
      wx.showModal({ title: '体验模式', content: '正式使用时会打开该客户的企业微信单聊。', showCancel: false });
      return;
    }
    this.setData({ openingGivingChat: true });
    this.returningFromGivingChat = true;
    let opened = false;
    try {
      opened = await openChat(id, customerName, { selectUnlinked: false });
    } catch (error) {
      wx.showModal({ title: '无法打开企微聊天', content: error.message, showCancel: false });
    } finally {
      if (!opened) this.returningFromGivingChat = false;
      this.setData({ openingGivingChat: false });
    }
  },
  showGiving(task, name, customerId, record) {
    if (this.data.busy || this.data.sheetSubmitting || !task) return;
    const chosen = record?.state === 'chosen';
    const sent = !!record && !chosen;
    const active = task.state === 'active';
    const managed = !!task.selection;
    const canCancel = chosen && !record.pending && (active || managed);
    this.setData({
      giftSheet: {
        taskId: task.id, name, gift: task.gift, customerId, recordId: record?.id, managed,
        status: record ? givingStatus(record) : '未派发',
        title: givingTitle(record),
        deliveredAt: record?.delivered_at ? eventDate(record.delivered_at) : '',
        staff: sent ? record.staff : '',
        canReserve: !record && canPick(task) && reservable(task) > 0,
        canCancel,
        canDeliver: chosen && active && !record.pending && record.reserved !== false,
        canPromise: chosen && active && !record.pending && record.reserved === true && !record.promised,
        notice: record?.pending ? '等待复核，处理完成前保留原额度和实物。'
          : chosen && record.reserved === false ? '到货并预留后可登记送出。'
          : !record && canPick(task) && reservable(task) < 1
            ? (task.remaining ? '门店暂无可预留实物。' : '个人额度已用完。') : '',
      },
      sheetAction: '', sheetReason: '', sheetError: '',
    });
  },
  closeGiving() {
    if (this.data.sheetSubmitting) return;
    if (this.data.sheetAction) this.setData({ sheetAction: '', sheetReason: '', sheetError: '' });
    else this.setData({ giftSheet: null });
  },
  ignoreSheetTouch() {},
  startGivingAction(event) {
    const { giftSheet, sheetSubmitting } = this.data;
    const { action } = event.currentTarget.dataset;
    if (!giftSheet || sheetSubmitting) return;
    if ((action === 'cancel' && giftSheet.canCancel) || (action === 'promise' && giftSheet.canPromise)) {
      this.setData({ sheetAction: action, sheetError: '', sheetReason: '' });
    }
  },
  editGivingReason(event) { this.setData({ sheetReason: event.detail.value }); },
  async submitGiving(event) {
    const { giftSheet: sheet, sheetAction, sheetReason, sheetSubmitting, busy } = this.data;
    if (!sheet || sheetSubmitting || busy) return;
    const action = sheetAction || event.currentTarget.dataset.action;
    const allowed = { reserve: sheet.canReserve, deliver: sheet.canDeliver, cancel: sheet.canCancel, promise: sheet.canPromise };
    if (!allowed[action]) return;
    const reason = (sheetReason || '').trim();
    if (sheet.managed && sheetAction && !reason) {
      this.setData({ sheetError: '请填写原因。' });
      return;
    }
    this.setData({ sheetSubmitting: true, sheetError: '' });
    const path = base + sheet.taskId + '/givings/';
    try {
      let message;
      if (action === 'reserve') {
        await this.api(path, { data: { customer_ids: [sheet.customerId] } });
        message = '已预留礼品。';
      } else if (action === 'deliver') {
        await this.api(path + sheet.recordId + '/delivered/', { data: {} });
        message = '已登记送出。';
      } else if (sheet.managed) {
        const result = await this.api(path + sheet.recordId + '/exceptions/', { data: { kind: action, reason } });
        message = action === 'promise' ? '已登记承诺。'
          : result.state === 'pending' ? '已提交店长复核。' : '已取消预留。';
      } else {
        await this.api(path + sheet.recordId + '/', { method: 'DELETE' });
        message = '已取消预留。';
      }
      this.setData({ giftSheet: null, sheetAction: '', sheetReason: '' });
      await this.run(async () => {
        this.setData({ message });
        await this.refreshGivings();
      });
    } catch (error) {
      this.setData({ sheetError: error.message || '提交失败，请重试。' });
    } finally {
      this.setData({ sheetSubmitting: false });
    }
  },
};

const lifecycle = {
  onShow() {
    if (this.returningFromGivingChat || this.data.openingGivingChat) {
      this.returningFromGivingChat = false;
      return;
    }
    if (this.data.sheetSubmitting) return;
    if (openWorkspace(this)) return this.run(() => this.load());
  },
  onPullDownRefresh() {
    if (this.data.giftSheet || this.data.sheetSubmitting) return wx.stopPullDownRefresh();
    this.run(() => this.load()).finally(() => wx.stopPullDownRefresh());
  },
  async run(action) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '', message: '' });
    try {
      await action();
    } catch (error) {
      this.setData({ error: error.message || '操作失败，请刷新后重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
};

module.exports = { base, labels, card, lifecycle, givingStatus, givingTitle, givingSheet, canPick, reservable };
