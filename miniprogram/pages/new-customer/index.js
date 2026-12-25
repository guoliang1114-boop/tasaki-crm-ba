const { openWorkspace } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');

const sourceCodes = ['', 'walk_in', 'referral', 'brand_event', 'online_booking'];
const budgetCodes = ['', '20k_50k', '50k_100k', '100k_plus'];
const intentCodes = { 珍珠: 'pearl', 婚戒: 'bridal', 订婚戒指: 'engagement', 礼赠: 'gift', 钻石: 'diamond', 保养: 'care' };

Page({
  data: {
    sources: ['请选择', '自然到店', '老客转介绍', '品牌活动', '线上预约'],
    budgets: ['请选择', '¥20,000–50,000', '¥50,000–100,000', '¥100,000 以上'],
    intents: Object.keys(intentCodes),
    source: 0, budget: 0, chosen: {}, error: '', submitting: false, customerId: null, consented: false,
  },

  onLoad() {
    if (openWorkspace(this, () => this.onLoad()) && this.demoSession) {
      this.setData({ samplePhone: this.demoSession.nextPhone(), sampleName: '顾', sources: [...this.data.sources, '其他'] });
    }
  },

  chooseSource(event) { this.setData({ source: Number(event.detail.value) }); },

  chooseBudget(event) { this.setData({ budget: Number(event.detail.value) }); },

  changeConsent(event) {
    this.setData({ consented: event.detail.value.includes('agreed'), error: '' });
  },

  toggleIntent(event) {
    const intent = event.currentTarget.dataset.intent;
    this.setData({ chosen: { ...this.data.chosen, [intent]: !this.data.chosen[intent] } });
  },

  openCustomer() {
    wx.redirectTo({
      url: `/pages/customer/index?id=${this.data.customerId}`,
      fail: () => this.setData({ error: '档案已保存，请在客户列表中查看。' }),
    });
  },

  async save(event) {
    if (this.data.submitting || this.data.customerId || !this.api) return;
    if (!this.demoSession && !this.data.consented) {
      this.setData({ error: '请先阅读并同意相关协议，确认已取得客户同意。' });
      return;
    }
    const { phone = '', name = '', salutation = '女士', notes = '' } = event.detail.value;
    const { sources, source, budgets, budget, intents, chosen } = this.data;
    if (!phone.trim() || !name.trim()) {
      this.setData({ error: '请填写手机号和客户姓氏。' });
      return;
    }
    this.setData({ submitting: true, error: '' });
    try {
      const selectedIntents = intents.filter((intent) => chosen[intent]);
      const data = this.demoSession ? {
        phone: phone.trim(), name: name.trim(), salutation, notes: notes.trim(),
        source: source > 0 ? sources[source] : '', budget: budget > 0 ? budgets[budget] : '',
        intents: selectedIntents,
      } : {
        phone: phone.trim(), surname: name.trim(), salutation: salutation === '先生' ? 'mr' : 'ms',
        note: notes.trim(), source: sourceCodes[source], budget: budgetCodes[budget],
        intents: selectedIntents.map((intent) => intentCodes[intent]),
      };
      const path = this.demoSession ? 'customers/' : 'ba/mini/customers/';
      const response = await this.api(path, { method: 'POST', data });
      const id = recordId(response?.id);
      if (!id) throw new Error('CRM 未返回档案编号，请先在客户列表中核对。');
      this.setData({ customerId: id });
      this.openCustomer();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
