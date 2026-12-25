const sso = require('../../lib/sso');
const { signIn, startDemo, workbench } = require('../../lib/crm');

Page({
  data: { busy: false, error: '' },

  onLoad(query = {}) {
    if (sso.waitForPage(this, () => this.onLoad(query))) return;
    if (sso.status().state !== 'legacy') return wx.reLaunch({ url: sso.loginPage });
    this.fromMaterials = query.from === 'material-toolbar';
  },

  startDemo() { if (!this.data.busy) startDemo(); },

  async login(event) {
    if (this.data.busy) return;
    const { username = '', password = '' } = event.detail.value;
    if (!username.trim() || !password) {
      this.setData({ error: '请输入 SA 账号和密码。' });
      return;
    }
    this.setData({ busy: true, error: '' });
    try {
      await signIn(username.trim(), password);
      if (this.fromMaterials) wx.reLaunch({ url: '/pages/materials/index?entry=toolbar' });
      else wx.switchTab({ url: workbench });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },
});
