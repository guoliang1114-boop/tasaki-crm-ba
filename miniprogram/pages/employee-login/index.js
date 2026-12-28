const sso = require('../../lib/sso');
const { signIn, workbench } = require('../../lib/crm');

Page({
  data: { agreed: false, busy: false, error: '' },

  onLoad(query = {}) {
    this.fromMaterials = query.from === 'material-toolbar';
    if (sso.isWeCom()) return wx.reLaunch({
      url: sso.loginPage + (this.fromMaterials ? '?from=material-toolbar' : ''),
    });
  },

  changeConsent(event) {
    this.setData({ agreed: event.detail.value.includes('accepted') });
  },

  async login(event) {
    if (this.data.busy || !this.data.agreed || sso.isWeCom()) return;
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
