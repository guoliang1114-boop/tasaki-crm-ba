const test = require('node:test');
const assert = require('node:assert/strict');
const { compileFunction } = require('node:vm');
const { readFileSync } = require('node:fs');
const base = 'ba/mini/registration-applications/';
const row = { id: '123', created_at: new Date().toISOString(), expires_at: new Date(Date.now()+7200000).toISOString(), status: 'pending' };

function pageFor(api, records = false, envVersion = 'trial') {
  let page;
  const wx = {
    setNavigationBarTitle() {},
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
    env: { USER_DATA_PATH: 'tmp' },
    getFileSystemManager: () => ({ writeFileSync() {}, unlink() {} }),
    showModal: options => options.success({ confirm: true }),
  };
  const source = readFileSync(__dirname+'/../miniprogram/pages/assisted-registration/index.js', 'utf8');
  compileFunction(source, ['require','wx','Page'])(() => ({ openWorkspace(p) { p.api = api; return true; } }), wx, p => { page = p; });
  page.setData = values => Object.assign(page.data, values);
  page.onLoad({ records: records ? '1' : '0' });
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
