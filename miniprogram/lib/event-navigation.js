const { recordId } = require('./presentation');

let pendingEvent;

function openEventTab(value) {
  const id = recordId(value);
  if (!id) return;
  // The activity tab is reused, so pass the selection separately from its URL.
  const request = { id };
  pendingEvent = request;
  wx.switchTab({
    url: '/pages/events/index',
    fail() {
      if (pendingEvent === request) pendingEvent = undefined;
      wx.showToast({ title: '暂时无法打开活动，请重试', icon: 'none' });
    },
  });
}

function takeEventSelection() {
  const id = pendingEvent?.id;
  pendingEvent = undefined;
  return id;
}

module.exports = { openEventTab, takeEventSelection };
