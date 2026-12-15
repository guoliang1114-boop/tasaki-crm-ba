# TASAKI CRM · 企业微信 BA

门店导购可以通过原生小程序访问 CRM。同仓库也提供手机 H5，使用 React、TypeScript 和 Vite。

## 原生小程序

用微信开发者工具导入本仓库，项目配置中的 AppID 为 `wwcdc8868fca0ff6a3`。入口为 `miniprogram/pages/login/index`。小程序默认请求 `https://tasaki.d2cgo.com/api/`，在小程序管理后台将该 HTTPS 域名添加为 `request` 合法域名。

先部署支持 BA 小程序登录的 `tasaki-crm` 后端并执行数据库迁移。BA 使用 PC 后台的门店导购账号登录。点击活动的「扫码签到」会调用小程序摄像头。客户档案、活动回执、签到和跟进结果使用同一套 CRM 接口和数据库。

在企微后台关联 BA 小程序，并确保测试员工在可见范围内且已开通客户联系。使用原生单聊前，在 CRM 员工资料中绑定企业微信成员 ID，并在 CRM 后端配置 `WECOM_CORP_ID` 和关联 BA 小程序的 `WECOM_MINI_APP_SECRET`。绑定到客户档案的企微联系人会直接打开单聊，其他客户由 BA 手动选择企微联系人。应用 Secret 只保存在后端。

## H5 本地运行

```sh
npm ci
npm run dev
```

打开 [手机 H5 本地预览](http://127.0.0.1:5182/)。新增与修改保存在当前浏览器标签页，请使用虚构资料。在活动页点击「扫码签到」，扫码测试可使用内容为 `BA-DEMO-1` 的二维码。手机访问需在 HTTPS 环境开启摄像头权限。

## 连接 CRM

运行当前版本的 CRM 后端并完成数据库迁移，然后打开 [CRM 登录模式](http://127.0.0.1:5182/?mode=crm)。Vite 默认把 `/api/` 转发到 `http://127.0.0.1:8000`。本地后端地址不同时，启动前设置 `BA_CRM_TARGET`。

CRM 模式复用 Django 的账号会话，要求角色为 `advisor`（门店导购）。客户列表、档案详情、消费与服务记录、活动历史和客户统计由 CRM 返回，数据范围由后端校验。

会员小程序与 BA 共用 CRM 客户档案。客户在小程序出示动态会员码后，可从「我的客户 → 扫会员码」打开该档案。小程序的到店预约、改期和取消可在客户的互动时间线中查看。

活动协同从 `GET /api/campaigns/advisor-events/` 读取导购所在门店、名下客户关联的活动和回执。场次选择保存在页面链接中。扫码测试可用 `BA-DEMO-1`（第 1 场）或 `BA-DEMO-2-1`（第 2 场），只有对应场次能核销。

```sh
npm run build
```

生产构建输出至 `dist/`，默认使用 CRM 模式。部署时为 H5 提供 HTTPS，并在同源路径 `/api/` 转发到 `https://tasaki.d2cgo.com`，保留 `/api/` 路径。在 CRM 后端的 `DJANGO_CSRF_TRUSTED_ORIGINS` 中追加 `https://tasakiwechat.d2cgo.com`。扫到客户签到二维码后向 `POST /api/customer/check-in/redeem/` 提交凭证与当前活动 ID，CRM 需启用支持场次校验的会员小程序核销接口。企业微信免登、真实建档、画像、自动邀约提醒和素材发送仍需接入。

Nginx 模板位于 `deploy/nginx/tasakiwechat.d2cgo.com.conf`。将 `dist/` 部署到模板配置的目录，并确认 `proxy_ssl_trusted_certificate` 指向服务器的系统 CA 证书集合，然后检查配置并重载。

## 企微客户联系

在 CRM 模式下，从客户详情或活动未回执名单进入「联系客户」。BA 可以复制话术，在企微联系人列表中选一位客户，打开单聊并发送。沟通结果可保存到 CRM 客户互动时间线。

1. 部署更新后的 CRM 后端并执行数据库迁移。
2. 在企微自建应用的「网页授权及 JS-SDK」中校验 BA 域名。为该应用开通客户联系接口权限，为测试员工开通客户联系功能并添加测试客户。按企微后台要求配置 CRM 服务端的公网出口 IP。
3. 在 CRM 后端环境配置 `WECOM_CORP_ID`、`WECOM_AGENT_ID`、`WECOM_APP_SECRET` 和 `WECOM_WEB_ORIGIN`。`WECOM_WEB_ORIGIN` 填 BA 的公开 HTTPS 源地址，省略路径。应用 Secret 只保存在 CRM 服务端。
4. 在手机企微工作台打开应用，使用 BA 账号登录，选一位测试联系人验证单聊，并保存一条测试跟进。
