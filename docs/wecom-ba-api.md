# TASAKI CRM 企微 BA 原生小程序接口清单

核对日期为 2026 年 12 月 10 日。按 HTTP 方法和路径去重，`tasaki-crm-ba/miniprogram` 共直接调用 **13 个 CRM 接口**。

## 请求地址与认证

- 小程序直接请求 CRM 后端。在小程序管理后台将 `https://tasaki.d2cgo.com` 配为 `request` 合法域名。项目配置中的 AppID 为 `wwcdc8868fca0ff6a3`。 [项目配置](../project.config.json) · [请求地址](../miniprogram/lib/config.js)
- BA 使用 PC CRM 的门店导购账号登录。密码登录接口无需会话，其余接口使用 `Authorization: Bearer <token>`。`POST` 请求发送 JSON。 [小程序请求封装](../miniprogram/lib/crm.js)
- 路径中的 `{id}` 为 CRM 客户 ID。请求体中的 `event_id` 为 CRM 活动场次 ID。

## 登录与身份（4 个）

- **`POST /api/ba/mini/auth/login/`** 登录页提交 `{username, password}`。后端验证 CRM 凭据和 BA 角色，成功返回 `{token, user}`。 [调用代码](../miniprogram/lib/crm.js)
- **`GET /api/ba/mini/auth/session/`** 校验已保存的会话，返回 `{user}`。登录页、工作台及「我的」会调用。 [登录页](../miniprogram/pages/login/index.js) · [工作台](../miniprogram/pages/workbench/index.js) · [我的](../miniprogram/pages/account/index.js)
- **`POST /api/ba/mini/auth/logout/`** 发送 `{}` 注销 BA 会话。后端成功返回 `204`，小程序清除本地 Token。 [调用代码](../miniprogram/lib/crm.js)
- **`POST /api/ba/mini/auth/wecom/`** 点击「打开企微会话」后提交 `{code, customer_id}`。`code` 来自 `wx.qy.login()`，用于核对企微成员身份和 CRM BA 绑定。小程序读取返回的 `external_user_id`，有绑定时尝试直达单聊，否则从企微联系人中选择。 [调用代码](../miniprogram/lib/wecom.js)

## 工作台与门店（2 个）

- **`GET /api/dashboard/`** 读取当前 BA 可见的客户统计。响应包括 `customers`、`members`、`prospects`、`stores`。工作台传 `include=created_this_month`，同时读取本月建档数。 [工作台](../miniprogram/pages/workbench/index.js) · [后端实现](../../tasaki-crm/backend/crm/views.py)
- **`GET /api/my-store/`** 「我的」读取当前 BA 所属门店、同事和近期活动。返回 `{store}`，未分配门店时 `store` 为 `null`。 [我的](../miniprogram/pages/account/index.js) · [后端实现](../../tasaki-crm/backend/crm/stores.py)

## 客户与跟进（5 个）

- **`GET /api/customers/`** 分页加载 BA 可见的客户。发送 `page`，有搜索词时传 `q`，有筛选时传 `status`（`member`、`prospect` 或 `fan`）。响应为 `{count, next, previous, results}`。后端按姓名、手机号或邮箱匹配 `q`，每页 10 条。 [客户列表](../miniprogram/pages/customers/index.js) · [后端实现](../../tasaki-crm/backend/crm/views.py)
- **`POST /api/customers/`** 新客建档提交 `phone`、`name`，可附 `salutation`、`source`、`intents`、`budget`、`notes`。按手机号查重，成功以 `201` 返回 `{id}`，新档案按当前登录导购和门店归属为潜客。重复手机号返回 `409 customer_phone_exists`。 [建档页面](../miniprogram/pages/new-customer/index.js) · [后端实现](../../tasaki-crm/backend/crm/prospects.py)
- **`GET /api/customers/{id}/`** 进入客户详情或「联系客户」时读取客户基本资料。 [客户详情](../miniprogram/pages/customer/index.js) · [联系客户](../miniprogram/pages/contact/index.js)
- **`GET /api/customers/{id}/profile/`** 读取消费汇总、标签、购买记录、服务记录和互动时间线。 [客户详情](../miniprogram/pages/customer/index.js) · [后端实现](../../tasaki-crm/backend/crm/profile.py)
- **`POST /api/customers/{id}/follow-ups/`** 发送 `{channel, note, request_id}`，把 BA 填写的沟通结果写入客户互动时间线。`channel` 可为 `wecom`、`phone`、`in_store` 或 `other`，`note` 最长 500 字符，`request_id` 使用 UUID 去重。新建返回 `201` 和 `{id}`，同一请求重试返回 `200`。 [联系客户](../miniprogram/pages/contact/index.js) · [后端实现](../../tasaki-crm/backend/crm/followups.py)

## 活动与签到（2 个）

- **`GET /api/campaigns/advisor-events/`** 读取当前门店内与导购名下客户相关的活动、宾客及邀请回执。工作台、活动页和从活动进入的联系页会调用。响应是含 `guests` 数组的场次列表。 [活动页](../miniprogram/pages/events/index.js) · [后端实现](../../tasaki-crm/backend/campaigns/advisor_events.py)
- **`POST /api/customer/check-in/redeem/`** 扫描客户出示的签到二维码后提交 `{token, event_id}`。成功返回 `{id, event, status}`。小程序确认场次匹配且 `status` 为 `attended` 后刷新名单。 [活动页](../miniprogram/pages/events/index.js) · [后端实现](../../tasaki-crm/backend/customer_portal/events.py)

## 小程序原生能力

- `wx.qy.login()` 获取短期企微身份凭证，交给 CRM 核验。 [企微调用代码](../miniprogram/lib/wecom.js)
- `wx.qy.selectExternalContact()` 允许 BA 在 CRM 未返回绑定的企微联系人 ID 时，手动选择一位联系人。 [企微调用代码](../miniprogram/lib/wecom.js)
- `wx.qy.openEnterpriseChat()` 打开客户单聊。BA 在企微会话中发送消息，随后可以在小程序保存沟通结果。 [企微调用代码](../miniprogram/lib/wecom.js) · [联系客户](../miniprogram/pages/contact/index.js)
- `wx.scanCode()` 扫描客户出示的签到二维码，扫码结果作为签到核销接口的 `token`。 [活动页](../miniprogram/pages/events/index.js)

## PC 后端接入情况

- 工作区已为新客建档接通 BA 密码登录、会话、退出及工作台、客户档案相关路由。本地远程跟踪分支 `origin/main` 的 `ab410db` 尚未包含本次改动，线上需部署包含建档的版本。 [PC 路由](../../tasaki-crm/backend/config/urls.py) · [活动路由](../../tasaki-crm/backend/campaigns/urls.py)
- 当前本地后端的 `/api/ba/mini/auth/wecom/` 还没有注册路由，门店、跟进和签到核销也需要在部署版本中核对 BA Bearer 鉴权。本文以客户端源码为准。 [鉴权配置](../../tasaki-crm/backend/config/settings.py) · [PC 路由](../../tasaki-crm/backend/config/urls.py) · [签到路由](../../tasaki-crm/backend/customer_portal/event_urls.py)
