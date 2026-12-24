const { openWorkspace } = require('../../lib/crm');
const { eventDate, inviteLabels } = require('../../lib/presentation');
const { eventChangeOptions, repliesClosed, seatConflict } = require('../../lib/activity-seats');

const tabs = [{ id: 'all', label: '全部' }, ...['confirmed','tentative','invited','attended','declined','waitlist','no_show'].map((id) => ({ id, label: inviteLabels[id] }))];
function scan() {
  return new Promise((resolve, reject) => wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: resolve, fail: reject }));
}

Page({
  data: { activities: [], selected: null, index: 0, tabs, tab: 'all', visible: [], scanning: false, loading: true, error: '', notice: '',
    edit: null, editCount: 0, editConsent: false, editReason: '', editError: '', savingCompanions: false },

  onShow() { if (openWorkspace(this) && !this.data.scanning && !this.data.savingCompanions) return this.load(); },
  onPullDownRefresh() {
    if (this.data.scanning || this.data.savingCompanions) wx.stopPullDownRefresh();
    else this.load().finally(() => wx.stopPullDownRefresh());
  },

  selectEvent(event) {
    const index = Number(event.detail.value);
    if (index === this.data.index || this.data.savingCompanions) return;
    const select = () => {
      this.setData({ tab: 'all', notice: '', error: '' });
      this.showEvent(index);
    };
    if (!this.data.edit) return select();
    return this.discardCompanionEdit().then(ok => { if (ok) select(); });
  },

  selectTab(event) {
    const tab = event.currentTarget.dataset.id;
    if (tab === this.data.tab || this.data.savingCompanions) return;
    const select = () => {
      this.setData({ tab });
      this.showEvent(this.data.index);
    };
    if (!this.data.edit) return select();
    return this.discardCompanionEdit().then(ok => { if (ok) select(); });
  },

  showEvent(index) {
    const selected = this.data.activities[index] || null;
    const tab = this.data.tab;
    const visible = selected?.guests.filter(({ status }) =>
      tab === 'all' || status === tab || (tab === 'confirmed' && status === 'attended')) || [];
    this.setData({ index, selected, visible });
  },

  async load() {
    if (this.loadingRequest) return;
    this.loadingRequest = true;
    const selectedId = this.data.selected?.id;
    this.setData({ loading: true, error: '' });
    try {
      const rows = await this.api('campaigns/advisor-events/');
      const activities = rows.map((event) => {
        const date = eventDate(event.starts_at);
        const counts = {};
        for (const guest of event.guests) counts[guest.status] = (counts[guest.status] || 0) + 1;
        // 已签到仍计入已确认，签到权限继续以客户的原始状态判断。
        counts.confirmed = (counts.confirmed || 0) + (counts.attended || 0);
        return {
          ...event,
          date,
          cutoff: event.reply_by && eventDate(event.reply_by),
          canCancel: event.status === 'open' && Date.parse(event.starts_at) > Date.now(),
          today: date.slice(0, 10) === eventDate(new Date().toISOString()).slice(0, 10),
          pickerLabel: `${event.name} · ${date.slice(5, 10)}`,
          statusLabel: event.status === 'open' ? '进行中' : '已结束',
          counts,
          guests: event.guests.map((guest) => ({
            ...guest, host: guest.brought_by, label: inviteLabels[guest.status] || '—',
            initial: Array.from(guest.name)[0] || '客',
            companions: (guest.companions || []).map(friend => ({ ...friend, label: inviteLabels[friend.status] || '—' })),
            canEditCompanions: guest.status === 'confirmed' && !guest.brought_by && guest.can_edit_companion_count !== false
              && Number.isInteger(guest.reserved) && (guest.reserved > 0 || event.companion_limit > 0),
          })),
        };
      });
      this.setData({ activities });
      this.showEvent(Math.max(0, activities.findIndex(({ id }) => id === selectedId)));
      const { edit, selected } = this.data;
      if (edit) {
        const guest = selected?.guests.find(row => row.id === edit.id);
        if (selected?.id !== selectedId || !selected.canCancel || !guest?.canEditCompanions) {
          this.setData({ edit: null, editError: '', error: '当前报名已不可修改，请核对活动状态。' });
        } else {
          const bounds = eventChangeOptions(selected, guest);
          const reset = guest.reserved !== edit.reserved || this.data.editCount >= bounds.options.length;
          this.setData({
            edit: { ...guest, ...bounds, late: repliesClosed(selected) },
            ...(reset && { editCount: guest.reserved, editConsent: false, editError: '报名或席位已变化，请重新核对人数。' }),
          });
        }
      }
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.loadingRequest = false;
      this.setData({ loading: false });
    }
  },

  async discardCompanionEdit() {
    const { edit, editCount, editConsent, editReason, savingCompanions } = this.data;
    if (savingCompanions) return false;
    if (!edit) return true;
    if (edit.reserved !== editCount || editConsent || editReason.trim()) {
      const answer = await wx.showModal({
        title: '放弃未提交的更改？', content: '当前填写的内容还没有保存。', confirmText: '放弃更改',
      });
      if (!answer.confirm || this.data.savingCompanions) return false;
    }
    this.setData({ edit: null, editError: '', editReason: '', editConsent: false });
    return true;
  },

  async openAssistance(event) {
    if (this.data.scanning || !await this.discardCompanionEdit()) return;
    const mode = event.currentTarget.dataset.mode === 'walk' ? 'walk' : 'register';
    wx.navigateTo({
      url: '/pages/event-assistance/index?mode=' + mode,
      fail: () => this.setData({ error: '暂时无法打开活动办理页，请重试。' }),
    });
  },

  async openEventLog() {
    const selected = this.data.selected;
    if (!selected || this.data.scanning || this.data.loading || !await this.discardCompanionEdit()) return;
    wx.navigateTo({
      url: '/pages/event-log/index?id=' + selected.id + '&name=' + encodeURIComponent(selected.name),
      fail: () => this.setData({ error: '暂时无法打开活动操作日志，请重试。' }),
    });
  },

  async openCompanionEdit(event) {
    const { selected, loading, scanning, edit } = this.data;
    const guest = selected?.guests.find(row => row.id === Number(event.currentTarget.dataset.id));
    if (loading || scanning || !selected?.canCancel || !guest?.canEditCompanions || edit?.id === guest.id ||
        !await this.discardCompanionEdit()) return;
    const bounds = eventChangeOptions(selected, guest);
    if (!bounds) return;
    this.setData({
      edit: { ...guest, ...bounds, late: repliesClosed(selected) }, editCount: guest.reserved, editReason: '',
      editConsent: false, editError: '', notice: '', error: '',
    });
  },

  closeCompanionEdit() { return this.discardCompanionEdit(); },
  pickCompanionCount(event) { this.setData({ editCount: Number(event.detail.value) }); },
  editCompanionReason(event) { this.setData({ editReason: event.detail.value }); },
  consentCompanions(event) { this.setData({ editConsent: event.detail.value.length > 0 }); },

  async saveCompanions() {
    const { edit, selected, editCount, editConsent, loading, scanning, savingCompanions } = this.data;
    if (!edit || !selected || !editConsent || loading || scanning || savingCompanions ||
        !Number.isInteger(editCount) || !edit.options[editCount] || editCount === edit.reserved) return;
    if (selected.status !== 'open' || Date.parse(selected.starts_at) <= Date.now()) {
      this.setData({ edit: null, error: '活动已开始或已关闭报名。' });
      return;
    }
    const late = edit.late || repliesClosed(selected);
    const reason = this.data.editReason.trim();
    if (late && !reason) {
      this.setData({ 'edit.late': true, editError: '已过回复截止时间，请填写修改原因。' });
      return;
    }
    this.setData({ savingCompanions: true, editError: '' });
    try {
      const result = await this.api('ba/mini/customers/' + edit.id + '/event-registration/', {
        data: { event_id: selected.id, consent: true, companion_count: editCount, ...(late && { reason }) },
      });
      if (result?.event !== selected.id || result.status !== 'confirmed' || result.companion_count !== editCount) {
        throw new Error('未收到有效的修改结果，请刷新名单后核对。');
      }
      this.setData({ edit: null, notice: edit.name + '的预留携伴人数已更新为 ' + editCount + ' 位。' });
      await this.load();
    } catch (error) {
      if ([403, 404].includes(error.status)) {
        this.setData({ edit: null, error: '当前客户或活动已不可见，请刷新名单后核对。' });
      } else if (error.code === 'late_reason_required') {
        this.setData({ 'edit.late': true, editError: '已过回复截止时间，请填写修改原因。' });
      } else if (seatConflict(error) || ['registration_closed', 'rsvp_locked', 'invalid_invitee'].includes(error.code)) {
        await this.load();
        if (this.data.edit) this.setData({ editConsent: false, editError: error.message + ' 请核对名单后重试。' });
      } else this.setData({ editError: error.message || '修改未确认，请刷新后核对。' });
    } finally { this.setData({ savingCompanions: false }); }
  },

  async cancelGuest(event) {
    const { selected, scanning, loading } = this.data;
    const guest = selected?.guests.find(row => row.id === Number(event.currentTarget.dataset.id));
    if (!selected?.canCancel || guest?.status !== 'confirmed' || scanning || loading || this.data.edit || this.data.savingCompanions) return;
    this.setData({ scanning: true, error: '', notice: '' });
    try {
      const answer = await wx.showModal({ title: '取消个人报名', confirmText: '确认取消',
        content: '已与' + guest.name + '本人确认取消「' + selected.name + '」？其他已确认来宾不受影响。' });
      if (!answer.confirm) return;
      await this.api('ba/mini/customers/' + guest.id + '/event-registration/cancel/', { data: { event_id: selected.id } });
      this.setData({ notice: guest.name + '已取消参加。' });
      await this.load();
    } catch (error) {
      this.setData({ error: error.message || '无法取消，请联系 CRM 处理。' });
    } finally { this.setData({ scanning: false }); }
  },

  async assistCheckIn(event) {
    const { selected, scanning, loading } = this.data;
    const guest = selected?.guests.find(row => row.id === Number(event.currentTarget.dataset.id));
    if (loading || scanning || selected?.status !== 'open' || !selected.today || guest?.status !== 'confirmed' || this.data.edit || this.data.savingCompanions) return;
    this.setData({ scanning: true, error: '', notice: '' });
    try {
      const result = await wx.showModal({
        title: '代客签到', content: selected.name + ' · ' + selected.date + '，确认' + guest.name + '已到场？',
        confirmText: '确认签到',
      });
      if (!result.confirm) return;
      if (this.demoSession) this.demoSession.checkIn(selected.id, guest.id);
      else await this.api('ba/mini/customers/' + guest.id + '/check-in/', { data: { event_id: selected.id } });
      this.setData({ tab: 'attended', notice: guest.name + '已签到。' });
      await this.load();
    } catch (error) {
      this.setData({ error: error.message || '签到失败，请重试。' });
    } finally {
      this.setData({ scanning: false });
    }
  },

  async demoCheckIn() {
    const { selected, scanning } = this.data;
    if (!this.demoSession || !selected || scanning) return;
    const guests = selected.guests.filter(guest => guest.status === 'confirmed');
    if (!guests.length) {
      this.setData({ tab: 'attended', notice: '已确认的示例来宾均已签到。' });
      this.showEvent(this.data.index);
      return;
    }
    this.setData({ scanning: true, error: '', notice: '' });
    try {
      const { tapIndex } = await new Promise((resolve, reject) => wx.showActionSheet({
        itemList: guests.map(guest => '为' + guest.name + '模拟签到'), success: resolve, fail: reject,
      }));
      const guest = guests[tapIndex];
      this.demoSession.checkIn(selected.id, guest.id);
      this.setData({ tab: 'attended', notice: guest.name + '已完成模拟签到。' });
      await this.load();
    } catch (error) {
      if (!/cancel/i.test(error.errMsg || '')) this.setData({ error: error.message || '无法选择示例来宾，请重试。' });
    } finally {
      this.setData({ scanning: false });
    }
  },

  async scanAndRedeem() {
    if (this.data.edit || this.data.savingCompanions) return;
    if (this.demoSession) return this.demoCheckIn();
    const { selected, scanning } = this.data;
    if (!selected || selected.status !== 'open' || scanning) return;
    this.setData({ scanning: true, notice: '', error: '' });
    try {
      const code = await scan();
      const token = code.result?.trim();
      if (!token || token.length > 512) throw new Error('无法识别活动签到码。');
      const result = await this.api('customer/check-in/redeem/', { data: { token, event_id: selected.id } });
      if (result.event !== selected.id || result.status !== 'attended') throw new Error('未收到有效的签到结果。');
      this.setData({ tab: 'attended', notice: '签到成功。' });
      await this.load();
    } catch (error) {
      if (!/cancel/i.test(error.errMsg || '')) this.setData({ error: error.message || '无法打开摄像头，请检查小程序权限。' });
    } finally {
      this.setData({ scanning: false });
    }
  },
});
