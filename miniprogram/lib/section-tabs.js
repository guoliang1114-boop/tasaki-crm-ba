// Secondary pages use the same destinations and assets as the native app.json tabs.
const sections = [
  { id: 'workbench', name: '工作台' }, { id: 'customers', name: '客户' },
  { id: 'gift-tasks', name: '礼品' },
  { id: 'events', name: '活动' }, { id: 'account', name: '我的' },
];

function switchSection(event) {
  const id = event.currentTarget.dataset.id;
  const { saving, submitting, recording, processing, busy, opening } = this.data;
  if (saving || submitting || recording || processing || busy || opening || !sections.some(s => s.id === id)) return;
  wx.switchTab({ url: '/pages/' + id + '/index', fail: () => {
    wx.showToast({ title: '暂时无法打开，请重试', icon: 'none' });
  } });
}

module.exports = { sections, switchSection };
