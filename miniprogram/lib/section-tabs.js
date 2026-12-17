// Secondary pages use the same destinations and assets as the native app.json tabs.
const sections = [
  { id: 'workbench', name: '工作台' }, { id: 'customers', name: '客户' },
  { id: 'events', name: '活动' }, { id: 'account', name: '我的' },
];

async function switchSection(event) {
  const id = event.currentTarget.dataset.id;
  const { saving, submitting, recording, processing, busy, opening, draft, note, input } = this.data;
  if (saving || submitting || recording || processing || busy || opening || !sections.some(s => s.id === id)) return;
  const unsaved = this.hasFollowDraft ? this.hasFollowDraft() : (draft || note || input || '').trim();
  if (unsaved) {
    const answer = await wx.showModal({
      title: '放弃未保存的内容？', content: '切换页面会清空本次输入。',
      cancelText: '继续填写', confirmText: '放弃填写',
    });
    if (!answer.confirm) return;
    wx.disableAlertBeforeUnload?.();
    this.guarded = false;
  }
  wx.switchTab({ url: '/pages/' + id + '/index', fail: () => {
    this.guardDraft?.();
    wx.showToast({ title: '暂时无法打开，请重试', icon: 'none' });
  } });
}

module.exports = { sections, switchSection };
