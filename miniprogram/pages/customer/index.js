const { sections, switchSection } = require('../../lib/section-tabs');
const { openWorkspace } = require('../../lib/crm');
const { customerRow, eventDate, inviteLabels, labelDate, money, recordId } = require('../../lib/presentation');
const customerAssistance = require('../../lib/customer-assistance');
const { openChat } = require('../../lib/wecom');

const tabs = [{ id: 'overview', label: '概览' }, { id: 'purchases', label: '消费' }, { id: 'services', label: '服务' },
  { id: 'events', label: '活动' }, { id: 'gifts', label: '礼物' }];
const methods = { purchase: '首笔消费', wechat: '微信注册入会', manual: '人工入会', history: '历史名单确认' };
const kinds = { enrollment: '入会', appointment: '预约', purchase: '消费', service: '服务', event: '活动', consent: '授权', merge: '档案合并', created: '建档', follow_up: '跟进' };
const channels = { wecom: '企微消息', phone: '电话', in_store: '到店', other: '其他' };
const statusLabels = { completed: '已完成', scheduled: '已预约', in_progress: '处理中' };
const sources = { walk_in: '自然到店', referral: '老客转介绍', brand_event: '品牌活动', online_booking: '线上预约' };
const salutations = { mr: '先生', ms: '女士' };

const serviceNames = { visit: '到店鉴赏', care: '保养清洁', restring: '珍珠项链重穿', repair: '维修', resize: '尺寸调整' };
const appointmentStates = { confirmed: '已确认', completed: '已完成', cancelled: '已取消' };

function tagsInEditor(savedTags, groups) {
  const choices = groups.flatMap((group, groupIndex) => group.tags.map((tag, tagIndex) => ({
    ...tag, groupIndex, tagIndex, removable: true,
  })));
  const editableIds = new Set(choices.map(tag => tag.id));
  return [...savedTags.filter(tag => !editableIds.has(tag.id)), ...choices.filter(tag => tag.selected)];
}

function timelineTitle(row) {
  if (row.kind === 'enrollment') return [methods[row.meta?.method], { silver: '银卡', gold: '金卡' }[row.title] || row.title.toUpperCase()].filter(Boolean).join(' · ');
  if (row.kind === 'event') return [row.title, inviteLabels[row.meta?.status]].filter(Boolean).join(' · ');
  if (row.kind !== 'appointment' || !row.meta) return row.title;
  const { starts_at, status, store, store_name_translations } = row.meta;
  return [serviceNames[row.title] || row.title, eventDate(starts_at), store_name_translations?.['zh-CN'] || store,
    appointmentStates[status]].filter(Boolean).join(' · ');
}

Page({
  switchSection,
  ...customerAssistance,
  data: { sections, tabs, draft: '', savedNote: '', noteHeader: '', editingNote: false, busy: false, recording: false, processing: false, tab: 'overview',
    editingTags: false, loadingTags: false, savingTags: false, tagGroups: [], tagPreview: [], tagError: '', tagMessage: '',
    assignmentBusy: '', assignmentOptions: [], assignmentOriginal: null, assignmentPending: null, assignmentUnavailable: false,
    assignmentError: '', assignmentMessage: '',
    resettingCode: false, resetMessage: '', resetError: '', id: null, customer: null, profile: null, loading: true, opening: false, error: '' },

  onLoad(query) {
    this.focusBooking = query.focus === 'booking';
    this.setData({ id: recordId(query.id), tab: query.focus === 'purchases' ? 'purchases' : 'overview' });
  },
  onShow() { if (openWorkspace(this)) return this.refreshProfile(); },
  onPullDownRefresh() { this.refreshProfile().finally(() => wx.stopPullDownRefresh()); },
  refreshProfile() { return this.load(); },
  pickTab(event) {
    const tab = event.currentTarget.dataset.id;
    if (this.data.recording || tab === this.data.tab) return;
    this.setData({ tab });
    // 从吸顶状态切换标签时，回到新标签内容开头；未滚动时保留客户摘要。
    if (wx.createSelectorQuery && wx.nextTick) wx.nextTick(() => {
      wx.createSelectorQuery().select('#customer-profile-tab-anchor').boundingClientRect(rect => {
        if (this.data.tab === tab && rect && rect.top < 0) wx.pageScrollTo({ selector: '#customer-profile-tab-anchor', duration: 0 });
      }).exec();
    });
  },

  readAssignment() {
    return this.api(`ba/mini/customers/${this.data.id}/assignment/`);
  },

  async loadAssignmentOptions(message = '') {
    const [{ advisor }, { store }] = await Promise.all([this.readAssignment(), this.api('my-store/')]);
    const options = (store?.team || []).filter(person => person.role === 'advisor' && person.id !== advisor?.id);
    this.setData({ customer: { ...this.data.customer, advisor: advisor?.name ?? null }, assignmentOriginal: advisor,
      assignmentOptions: options, assignmentError: options.length ? message : '本店暂无可选 SA。' });
  },

  showAssignmentError(error) {
    if (error.status === 403 || error.status === 404) {
      this.setData({ assignmentUnavailable: true, assignmentOptions: [], assignmentPending: null,
        assignmentError: '当前客户档案已不可操作，请刷新后核对。' });
    } else {
      this.setData({ assignmentError: error.message || '负责 SA 暂时无法更新，请重试。' });
    }
  },

  async beginAssignment() {
    const { profile, customer, assignmentBusy, assignmentUnavailable, loading } = this.data;
    if (this.demoSession || !customer || !profile?.canAssignAdvisor || assignmentBusy || assignmentUnavailable || loading) return;
    this.setData({ assignmentBusy: 'loading', assignmentOptions: [], assignmentPending: null, assignmentError: '', assignmentMessage: '' });
    try {
      await this.loadAssignmentOptions();
    } catch (error) {
      this.showAssignmentError(error);
    } finally {
      this.setData({ assignmentBusy: '' });
    }
  },

  cancelAssignment() {
    if (this.data.assignmentBusy) return;
    this.setData({ assignmentOptions: [], assignmentPending: null, assignmentError: '' });
  },

  async chooseAdvisor(event) {
    const { assignmentOptions, assignmentOriginal, assignmentBusy, customer } = this.data;
    const advisor = assignmentOptions[Number(event.detail.value)];
    if (!customer || !advisor || assignmentBusy) return;
    this.setData({ assignmentBusy: 'confirming', assignmentOptions: [], assignmentError: '' });
    try {
      const action = assignmentOriginal ? '更换' : '指定';
      const change = assignmentOriginal ? `从${assignmentOriginal.name}更换为${advisor.name}` : `指定为${advisor.name}`;
      const answer = await wx.showModal({ title: `确认${action} SA`, content: `将${customer.name}的负责 SA ${change}。` });
      if (answer.confirm) this.setData({ assignmentPending: { advisor, expectedId: assignmentOriginal?.id ?? null } });
    } catch (error) {
      this.showAssignmentError(error);
    } finally {
      this.setData({ assignmentBusy: '' });
    }
    if (this.data.assignmentPending) await this.saveAssignment();
  },

  async saveAssignment() {
    const { id, profile, assignmentPending, assignmentBusy } = this.data;
    if (this.demoSession || !profile?.canAssignAdvisor || !assignmentPending || assignmentBusy) return;
    this.setData({ assignmentBusy: 'saving', assignmentError: '' });
    try {
      const { advisor } = await this.api(`ba/mini/customers/${id}/assignment/`, {
        data: { advisor_id: assignmentPending.advisor.id, expected_advisor_id: assignmentPending.expectedId },
      });
      this.setData({ customer: { ...this.data.customer, advisor: advisor.name }, assignmentOriginal: advisor, assignmentPending: null,
        assignmentMessage: `负责 SA 已更新为${advisor.name}。` });
    } catch (error) {
      try {
        if (error.code === 'assignment_changed') {
          this.setData({ assignmentPending: null });
          const { advisor } = await this.readAssignment();
          this.setData({ customer: { ...this.data.customer, advisor: advisor?.name ?? null },
            assignmentOriginal: advisor, assignmentError: '负责 SA 已更新，请核对后重新操作。' });
        } else if (error.code === 'invalid_advisor') {
          this.setData({ assignmentPending: null });
          await this.loadAssignmentOptions('所选 SA 当前不可用，请重新选择。');
        } else this.showAssignmentError(error);
      } catch (refreshError) {
        this.showAssignmentError(refreshError);
      }
    } finally {
      this.setData({ assignmentBusy: '' });
    }
  },

  async editTags() {
    const { id, profile, loadingTags, editingTags } = this.data;
    if (this.demoSession || !profile || loadingTags || editingTags) return;
    this.setData({ loadingTags: true, tagError: '', tagMessage: '' });
    try {
      const { groups } = await this.api(`ba/mini/customers/${id}/portrait/`);
      this.setData({ editingTags: true, tagGroups: groups, tagPreview: tagsInEditor(profile.tags, groups) });
    } catch (error) {
      this.setData({ tagError: error.message || '暂时无法读取业务标签，请重试。' });
    } finally {
      this.setData({ loadingTags: false });
    }
  },

  toggleTag(event) {
    if (!this.data.editingTags || this.data.savingTags) return;
    const { groupIndex, tagIndex, remove } = event.currentTarget.dataset;
    const tagGroups = this.data.tagGroups.slice();
    const group = tagGroups[groupIndex];
    const tag = group?.tags[tagIndex];
    if (!tag) return;
    const tags = group.tags.slice();
    tags[tagIndex] = { ...tag, selected: remove ? false : !tag.selected };
    tagGroups[groupIndex] = { ...group, tags };
    this.setData({ tagGroups, tagPreview: tagsInEditor(this.data.profile.tags, tagGroups), tagError: '' });
  },

  cancelTags() {
    if (this.data.savingTags) return;
    this.setData({ editingTags: false, tagGroups: [], tagPreview: [], tagError: '' });
  },

  async saveTags() {
    const { id, profile, tagGroups, savingTags, editingTags } = this.data;
    if (!editingTags || savingTags || !tagGroups.length) return;
    const choices = tagGroups.flatMap(group => group.tags);
    this.setData({ savingTags: true, tagError: '' });
    try {
      const { groups } = await this.api(`ba/mini/customers/${id}/portrait/`, {
        method: 'PATCH', data: { tag_ids: choices.filter(tag => tag.selected).map(tag => tag.id) },
      });
      const editableIds = new Set(choices.map(tag => tag.id));
      const tags = profile.tags.filter(tag => !editableIds.has(tag.id));
      for (const group of groups) {
        for (const tag of group.tags) {
          if (tag.selected) tags.push({ id: tag.id, name: tag.name, group: group.name, kind: 'manual' });
        }
      }
      this.setData({ profile: { ...this.data.profile, tags }, editingTags: false, tagGroups: [], tagPreview: [], tagMessage: '业务标签已保存。' });
    } catch (error) {
      this.setData({ tagError: error.message || '业务标签保存失败，请重试。' });
    } finally {
      this.setData({ savingTags: false });
    }
  },

  async chat() {
    if (this.demoSession || this.data.opening || !this.data.customer || !openWorkspace(this)) return;
    this.setData({ opening: true });
    try {
      await openChat(this.data.id, this.data.customer.name);
    } catch (error) {
      wx.showModal({ title: '无法打开企微聊天', content: error.message, showCancel: false });
    } finally {
      this.setData({ opening: false });
    }
  },

  async resetMemberCode() {
    const { id, customer, profile, resettingCode } = this.data;
    if (resettingCode || customer?.status !== 'member' || !profile?.canResetMemberCode) return;
    this.setData({ resettingCode: true, resetError: '', resetMessage: '' });
    try {
      const answer = await wx.showModal({
        title: '重置' + customer.name + '的会员码？',
        content: '重置后旧会员码立即失效。会员下次打开会员码页面时会看到新码。',
        confirmText: '确认重置',
      });
      if (!answer.confirm) return;
      const result = await this.api('customers/' + id + '/member-code/reset/', { data: {} });
      if (result?.reset !== true) throw new Error('未收到重置确认，请核对后再试。');
      this.setData({ resetMessage: '会员码已重置。' });
    } catch (error) {
      if (error.status === 403 || error.status === 404) {
        this.setData({ 'profile.canResetMemberCode': false, resetError: '当前客户档案已不可操作，请刷新后核对。' });
      } else this.setData({ resetError: error.message || '会员码暂时无法重置，请重试。' });
    } finally { this.setData({ resettingCode: false }); }
  },

  async load() {
    const id = this.data.id;
    if (!id) return this.setData({ loading: false, error: '客户档案不存在。' });
    this.setData({ loading: true, error: '' });
    try {
      const [customer, profile, portrait] = await Promise.all([
        this.api(`customers/${id}/`), this.api(`customers/${id}/profile/`),
        this.demoSession ? null : this.api('ba/mini/customers/' + id + '/portrait/').catch(() => null),
      ]);
      const interests = { pearl: '珍珠', bridal: '婚戒', engagement: '订婚戒指', gift: '礼赠', diamond: '钻石', care: '保养' };
      const events = profile.events ?? profile.timeline.filter(row => row.kind === 'event').map((row, index) => ({
        id: index, title: row.title, status: row.meta?.status, updated_at: row.at,
      }));
      this.setData({
        ...this.loadNote(customer.notes),
        ...(this.data.assignmentUnavailable && { assignmentUnavailable: false, assignmentError: '' }),
        customer: {
          ...customerRow(customer), birthdayLabel: labelDate(customer.birthday),
          salutationLabel: salutations[customer.salutation] || customer.salutation || '',
          sourceLabel: sources[portrait?.source] || '',
          bindingLabel: typeof customer.wechat?.bound === 'boolean' ? (customer.wechat.bound ? '已绑定' : '未绑定') : '—',
        },
        profile: {
          historical: !!profile.pending_enrollment,
          canEnroll: profile.can_enroll === true,
          canResetMemberCode: profile.permissions?.member_code === true,
          canAssignAdvisor: profile.permissions?.transfer === true,
          method: methods[profile.enrollment?.method] || '未记录',
          joined: profile.enrollment?.at ? eventDate(profile.enrollment.at) : '未记录',
          total: money(profile.summary.total_spend), spend12m: money(profile.summary.spend_12m),
          orders: profile.summary.orders, recent: labelDate(eventDate(profile.summary.last_purchase_at)),
          tags: profile.tags,
          events: events.filter(row => row.status === 'attended').map(row => ({ ...row, date: row.starts_at ? '活动时间 ' + eventDate(row.starts_at)
            : row.updated_at ? '记录更新 ' + eventDate(row.updated_at) : '',
            label: inviteLabels[row.status] || '',
            store: row.store_name_translations?.['zh-CN'] || row.store })),
          gifts: (profile.gifts || []).filter(row => row.delivered_at)
            .sort((a, b) => Date.parse(b.delivered_at) - Date.parse(a.delivered_at))
            .map(row => ({ ...row, date: eventDate(row.delivered_at) })),
          appointments: (profile.appointments || []).filter(row => row.status === 'confirmed')
            .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
            .map(row => ({ id: row.id, title: timelineTitle({ kind: 'appointment', title: row.service, meta: row }) })),
          preferences: (portrait?.intents || []).map(i => interests[i] || i).join(' · '),
          anniversaries: [...(portrait?.anniversaries || []), ...(portrait?.member_anniversaries || [])],
          purchases: profile.purchases.map((row) => ({ ...row, date: labelDate(eventDate(row.purchased_at)), money: money(row.amount) })),
          services: profile.services.map((row) => ({ ...row, date: labelDate(row.service_date), label: statusLabels[row.status] || '服务记录' })),
          timeline: profile.timeline.map((row, index) => ({
            ...row, title: timelineTitle(row), key: `${row.kind}-${row.at}-${index}`, date: labelDate(row.at.includes('T') ? eventDate(row.at) : row.at),
            label: [kinds[row.kind] || '记录', channels[row.meta?.channel], row.meta?.handled_by].filter(Boolean).join(' · '),
          })),
        },
      });
      if (this.focusBooking) {
        this.focusBooking = false;
        wx.nextTick(() => {
          // 预约定位时为吸顶标签栏留出空间，避免遮挡到店服务标题。
          const scroll = (height = 0) => wx.pageScrollTo({ selector: '#customer-booking', duration: 0, offsetTop: -height });
          if (wx.createSelectorQuery) {
            wx.createSelectorQuery().select('.profile-tab-bar').boundingClientRect(rect => scroll(rect?.height || 0)).exec();
          } else scroll();
        });
      }
    } catch (error) {
      this.setData({ customer: null, profile: null, error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
});
