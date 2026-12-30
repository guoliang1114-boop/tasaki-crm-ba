const test = require('node:test');
const assert = require('node:assert/strict');
const { compileFunction } = require('node:vm');
const { readFileSync } = require('node:fs');
const base = 'ba/mini/registration-applications/';
const row = { id: '123', created_at: new Date().toISOString(), expires_at: new Date(Date.now()+7200000).toISOString(), status: 'pending' };

function pageFor(api, records = false, envVersion = 'trial', overrides = {}, query = {}) {
  let page;
  const wx = {
    setNavigationBarTitle() {},
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
    env: { USER_DATA_PATH: 'tmp' },
    getFileSystemManager: () => ({ writeFileSync() {}, unlink() {} }),
    showModal: options => options.success({ confirm: true }),
    ...overrides,
  };
  const source = readFileSync(__dirname+'/../miniprogram/pages/assisted-registration/index.js', 'utf8');
  compileFunction(source, ['require','wx','Page'])(() => ({ openWorkspace(p) { p.api = api; return true; } }), wx, p => { page = p; });
  page.setData = values => Object.assign(page.data, values);
  page.onLoad({ records: records ? '1' : '0', ...query });
  return page;
}

test('代客注册需先告知，只发送本次预填资料，体验版码在完成后清除', async t => {
  const calls = [];
  const p = pageFor(async (path, options) => {
    calls.push([path, options?.data]);
    return [{notice_version:'v1'}, {state:'existing',lookup:'key'}, row, {...row,image:'test'}, {...row,status:'completed'}][calls.length-1];
  });
  t.after(() => p.onUnload());
  await p.onShow();
  p.setData({phone:'13800000000'});
  await p.lookup();
  assert.equal(calls.length,1);
  p.agree({detail:{value:['yes']}});
  assert.equal(p.data.phone,'');
  p.setData({phone:'13800000000'});
  await p.lookup();
  assert.equal(p.data.name,'');
  p.setData({name:'李明'});
  await p.create();
  assert.deepEqual(calls[1], [base+'lookup/',{phone:'13800000000',confirmed:true,notice_version:'v1'}]);
  assert.deepEqual(calls[2],[base,{lookup:'key',phone:'13800000000',name:'李明'}]);
  assert.equal(calls[3][0],base+'123/code/?env_version=trial');
  assert.ok(p.data.image);
  assert.equal(p.data.phone,'');
  await p.reload();
  assert.equal(p.data.image,'');
  assert.equal(p.data.record.label,'已完成');
});

test('SA 正式版从记录重新取码仍指向顾客端体验版', async t => {
  const calls = [];
  const p = pageFor(async path => {
    calls.push(path);
    return path === base+'?page=1' ? { rows:[row], page:1, pages:1 } : {...row,image:'test'};
  }, true, 'release');
  t.after(() => p.onUnload());
  await p.onShow();
  await p.showCode({currentTarget:{dataset:{id:row.id}}});
  assert.equal(calls[1], base+'123/code/?env_version=trial');
  assert.equal(p.data.trial, true);
  assert.ok(p.data.image);
});

test('已有会员无法发起代客申请', async () => {
  const calls = [];
  const p = pageFor(async path => { calls.push(path); return {state:'other'}; });
  await p.onShow();
  p.setData({confirmed:true,phone:'13800000000',name:'李明'});
  await p.lookup();
  await p.create();
  assert.equal(calls.length,2);
  assert.equal(p.data.editable,false);
  assert.equal(p.data.customerId,null);
});

test('本人记录查询和确认撤销', async () => {
  const p = pageFor(async path => {
    if (path === base+'?page=1') return { rows:[row], page:1, pages:1 };
    assert.equal(path,base+'123/revoke/');
    return {...row,status:'revoked'};
  }, true);
  await p.onShow();
  assert.equal(p.data.rows[0].label,'待确认');
  p.revoke({currentTarget:{dataset:{id:'123'}}});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.data.rows[0].label,'已撤销');
});

test('注册记录从代客注册内部打开，普通返回保留草稿，重新发起清除草稿', async () => {
  let options, back = 0;
  const p = pageFor(async () => ({notice_version:'v1'}), false, 'trial', {
    navigateTo(value) { options = value; value.complete(); },
  });
  await p.onShow();
  p.setData({confirmed:true, phone:'13800000000'});
  p.openRecords();
  assert.equal(options.url, '/pages/assisted-registration/index?records=1&from_registration=1');
  await p.onShow();
  assert.equal(p.data.confirmed,true);
  assert.equal(p.data.phone,'13800000000');
  const records = pageFor(async () => ({rows:[],page:1,pages:1}), true, 'trial', {
    navigateBack(value) { assert.equal(value.delta,1); back++; },
  }, {from_registration:'1'});
  records.getOpenerEventChannel = () => ({emit: event => options.events[event]()});
  records.restart();
  assert.equal(back,1);
  assert.equal(p.data.confirmed,false);
  assert.equal(p.data.phone,'');
  assert.equal(p.data.notice,null);
  await p.onShow();
  assert.equal(p.data.notice.notice_version,'v1');
});

test('记录列表撤销后仍可分页、刷新；分页失败保留当前页', async () => {
  let fail = true;
  const calls = [];
  const p = pageFor(async path => {
    calls.push(path);
    if (path === base+'123/revoke/') return {...row,status:'revoked'};
    if (path === base+'?page=1') return {rows:[row],page:1,pages:2};
    if (path === base+'?page=2') {
      if (fail) throw new Error('暂不可用');
      return {rows:[{...row,id:'456'}],page:2,pages:2};
    }
    throw new Error('unexpected '+path);
  }, true);
  await p.onShow();
  p.revoke({currentTarget:{dataset:{id:'123'}}});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.data.record,null);
  assert.equal(p.data.rows[0].label,'已撤销');
  await p.onReachBottom();
  assert.equal(p.data.page,1);
  assert.equal(p.data.rows[0].id,'123');
  assert.equal(p.data.moreError,'暂不可用');
  fail = false;
  await p.loadMore();
  assert.equal(p.data.page,2);
  assert.deepEqual(p.data.rows.map(item => item.id), ['123', '456']);
  await p.onReachBottom();
  await p.reload();
  assert.equal(calls.at(-1),base+'?page=1');
  assert.equal(calls.filter(path=>path===base+'?page=3').length,0);
});

test('查看隐私政策不等于授权，撤回授权后清空手机号', async () => {
  const page = pageFor(async () => ({ notice_version: 'v1', body: '协议正文' }));
  await page.onShow();
  const editPhone = () => page.edit({ currentTarget: { dataset: { field: 'phone' } }, detail: { value: '13800000000' } });
  page.showPolicy();
  assert.equal(page.data.policyOpen, true);
  page.closePolicy();
  assert.equal(page.data.policyOpen, false);
  assert.equal(page.data.confirmed, false);
  editPhone();
  assert.equal(page.data.phone, '');
  page.agree({ detail: { value: ['yes'] } });
  editPhone();
  page.showPolicy();
  page.closePolicy();
  assert.equal(page.data.phone, '13800000000');
  page.agree({ detail: { value: [] } });
  assert.equal(page.data.phone, '');
  const markup = readFileSync(__dirname + '/../miniprogram/pages/assisted-registration/index.wxml', 'utf8');
  const input = markup.match(/<input [^>]*data-field="phone"[^>]*>/)[0];
  assert.ok(input.includes('wx:if="{{confirmed}}"'));
  assert.match(input, /disabled="{{busy \|\| !confirmed}}"/);
});

test('隐私政策链接在告知末尾，原始告知和版本保持不变', async () => {
  const notice = { notice: '处理主体、联系方式和权利行使途径详见下方隐私政策。', notice_version: '1.2:v1' };
  const page = pageFor(async () => notice);
  await page.onShow();
  assert.equal(page.data.noticeLead, '处理主体、联系方式和权利行使途径详见');
  assert.equal(page.data.notice.notice, '处理主体、联系方式和权利行使途径详见下方隐私政策。');
  assert.equal(page.data.notice.notice_version, '1.2:v1');
  const markup = readFileSync(__dirname + '/../miniprogram/pages/assisted-registration/index.wxml', 'utf8');
  assert.match(markup, /{{noticeLead}}<text [^>]*bindtap="showPolicy">《隐私政策》<\/text>。<\/view>/);
});
