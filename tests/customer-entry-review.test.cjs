const test = require('node:test');
const assert = require('node:assert/strict');
const { compileFunction } = require('node:vm');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const read = rel => readFileSync(path.join(__dirname, '../miniprogram', rel), 'utf8');

test('客户列表仅保留客户查询管理，代客注册作为 SA 工作台快捷入口首位', () => {
  const customers = read('pages/customers/index.wxml');
  for (const label of ['代客注册', '注册记录', '新客建档']) assert.ok(!customers.includes(label));
  for (const fn of ['scanMember', 'search', 'list-footer']) assert.ok(customers.includes(fn));
  assert.match(read('templates/list-footer.wxml'), /bindtap="loadMore"/);
  assert.doesNotMatch(customers, /上一页|下一页|turnPage|filter-tabs|pickFilter/);
  const home = read('pages/workbench/index.wxml');
  assert.match(home, /wx:if="{{!demo && user.role === 'advisor' && user.store}}" class="shortcut" url="\/pages\/assisted-registration\/index"/);
  assert.doesNotMatch(read('pages/workbench/index.wxss'), /\.registration-shortcut/);
  const entries = ['代客注册', '扫码签到', '预约管理', '素材库'].map(label => home.indexOf(label));
  assert.ok(entries.every((position, i) => position !== -1 && (!i || position > entries[i-1])));
  assert.match(read('pages/assisted-registration/index.wxml'), /bindtap="openRecords"[^>]*>注册记录 ›/);
});

test('档案会员信息位于概览基本信息之后，不影响会员徽标、各标签、客户操作', () => {
  const detail = read('pages/customer/index.wxml');
  const section = ["tab === 'overview'", '基本信息', '会员等级', '偏好画像', "tab === 'purchases'"];
  const positions = section.map(label => detail.indexOf(label));
  assert.ok(positions.every((position, i) => position !== -1 && (!i || position > positions[i-1])));
  assert.match(detail, /customer.status==='member' && profile/);
  assert.match(detail, /入会方式<text>{{profile.method}}<\/text>/);
  assert.match(detail, /入会时间<text>{{profile.joined}}<\/text>/);
  assert.match(detail, /customer.tier/);
  assert.match(detail, /记录跟进/);
  assert.match(detail, /企微聊天/);
  assert.match(read('pages/customer/index.wxss'), /\.profile-tab-bar\s*{[^}]*position:\s*sticky;[^}]*top:\s*0/);
});

test('已吸顶时切换标签回到内容开头，未吸顶及录音期间不改变滚动位置', () => {
  let page, top=40;
  const scrolls = [];
  const wx = {
    nextTick(fn) { fn(); },
    createSelectorQuery() { return { select(selector) {
      assert.equal(selector, '#customer-profile-tab-anchor');
      return {boundingClientRect(fn) { return {exec() { fn({top}); }}; }};
    }}; },
    pageScrollTo(value) { scrolls.push(value); },
  };
  const stubRequire = () => ({});
  compileFunction(read('pages/customer/index.js'), ['require', 'wx', 'Page'])(stubRequire, wx, p => {page=p;});
  page.setData = values => Object.assign(page.data, values);
  const pick = id => page.pickTab({currentTarget:{dataset:{id}}});
  pick('purchases');
  assert.equal(page.data.tab,'purchases');
  assert.equal(scrolls.length,0);
  top=-90;
  pick('services');
  assert.equal(page.data.tab,'services');
  assert.deepEqual(scrolls,[{selector:'#customer-profile-tab-anchor',duration:0}]);
  page.data.recording=true;
  pick('overview');
  assert.equal(page.data.tab,'services');
  assert.equal(scrolls.length,1);
});
