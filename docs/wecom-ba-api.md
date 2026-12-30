# TASAKI CRM 企微 BA 原生小程序接口清单

本文列出常用 CRM 接口，含企微免登录和原有账号密码登录。

## 请求地址与认证

- 小程序直接请求 CRM 后端。在小程序管理后台将 `https://tasaki.d2cgo.com` 配为 `request` 合法域名。项目配置中的 AppID 为 `wwcdc8868fca0ff6a3`。 [项目配置](../project.config.json) · [请求地址](../miniprogram/lib/config.js)
- BA 使用 PC CRM 的门店导购账号登录。密码登录与企微免登录入口无需会话，业务接口使用 `Authorization: Bearer <token>`。`POST` 请求发送 JSON。 [小程序请求封装](../miniprogram/lib/crm.js)
- 路径中的 `{id}` 为 CRM 客户 ID。请求体中的 `event_id` 为 CRM 活动场次 ID。

## 登录与身份

- **`GET /api/ba/mini/auth/wecom-login/`** 企微冷启动查询 `{enabled}`。关闭时、旧后端没有该入口时或普通微信环境沿用原登录。PC 管理员需先核对门店、员工角色和成员 UserID 并核准免登录。
- **`POST /api/ba/mini/auth/wecom-login/`** 提交 `{"code":"本次 wx.qy.login 返回值"}`。后台返回时可携带上次企微 Bearer 供复用。返回 `{token, expires_at, subject, auth_version, store_id, user}`。免登令牌仅存内存，默认 8 小时。员工、角色、门店或授权版本变化会清空原页面栈。企微聊天和工具栏仍需各自重新取码。[身份模块](../miniprogram/lib/sso.js)
- 收到 `wecom_not_pilot` 或 `wecom_sso_disabled` 可使用密码登录。未绑定、未核准、企业错误或停用时拒绝进入，请提供错误排查编号给管理员。业务 401 合并重验，身份未变时仅重试一次 GET，赠礼、建档和签到等写请求需先核对结果。403 不自动重试。主动退出后需手动再次进入。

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
- **`GET /api/customers/{id}/profile/`** 读取消费汇总、标签、购买记录、服务记录、活动记录、礼物记录和互动时间线。
  - 「概览」显示 `timeline` 的最近 40 条综合动态。「活动」从 `events` 中筛选 `status === "attended"`，按接口顺序展示活动名称、开始时间、门店和状态，隐藏 `checked_in_at`。
  - 旧后端未返回 `events` 时，从时间线筛选已参加的活动，时间标为「记录更新」。若 `events` 是空数组，直接展示「暂无参与活动记录」。 [客户详情](../miniprogram/pages/customer/index.js) · [后端实现](../../tasaki-crm/backend/crm/profile.py)
- **`POST /api/customers/{id}/follow-ups/`** 发送 `{channel, note, request_id}`，把 BA 填写的沟通结果写入客户互动时间线。`channel` 可为 `wecom`、`phone`、`in_store` 或 `other`，`note` 最长 500 字符，`request_id` 使用 UUID 去重。新建返回 `201` 和 `{id}`，同一请求重试返回 `200`。 [联系客户](../miniprogram/pages/contact/index.js) · [后端实现](../../tasaki-crm/backend/crm/followups.py)

## 活动与签到

- **`GET /api/campaigns/advisor-events/`** 读取当前门店内与导购名下客户相关的活动、宾客及邀请回执。工作台及活动选择器使用 `?roster=summary` 获取场次、`guest_count` 和 `counts`。无参数或仅 `summary=1` 的旧调用仍返回含 `guests` 的场次列表。 [活动页](../miniprogram/pages/events/index.js) · [后端实现](../../tasaki-crm/backend/campaigns/advisor_events.py)
  - 单场 `?event_id=18&page=1&page_size=50` 返回活动对象及 `results`、`count`、`has_next`。每页默认 50、最多 100。按 `q`（姓名）和 `status` 筛选，筛选后从第 1 页查询。`confirmed_or_attended` 含已签到，`confirmed` 仅已确认未签到。详情和联系页使用 `?event_id=18&customer_id=301`，取 `results[].id` 匹配客户。
  - 新版携伴活动小程序沿用 `GET /api/ba/mini/events/{id}/participants/?kind=registration&page=1&page_size=50`，按 `next` 翻页，切换 `kind=walk_in` 查看临时到场。报名记录使用 `customer_id` 打开详情。客户现场登记查询直接读取 `reserved`。
- **`POST /api/ba/mini/events/{id}/reminders/plan/`** 未回执页发送 `{"scope":"invited","q":"陈"}`，按本人名下客户姓名跨页预览。空姓名查询全部未回执。返回 `candidates`（客户 ID 和姓名）、`eligible_ids`、`excluded` 等。单人预览仍传 `customer_ids`，两种方式不能混用。创建任务仍提交确认勾选的 ID，不能直接按筛选条件发送。先发布 CRM 后端再更新 SA。
- **`POST /api/customer/check-in/redeem/`** 扫描客户出示的签到二维码后提交 `{token, event_id}`。成功返回 `{id, event, status}`。小程序确认场次匹配且 `status` 为 `attended` 后刷新名单。 [活动页](../miniprogram/pages/events/index.js) · [后端实现](../../tasaki-crm/backend/customer_portal/events.py)

## 礼品与店长代发

以下路径相对 `/api/ba/mini/gifts/{id}/`。未发放名单包含可交付原单和无单候选。客户须归属本店在职 SA，人群包仍按发布名单筛选。

- GET `customers/?page=1&staff_id=7&q=张` 每页 20 位。店长选指定 SA 时传 `allocations/` 返回的 `staff[].id`，全部 SA 和普通 SA 省略该参数。切换 SA 或搜索词从第 1 页开始。`staff_id` 只缩小可见范围，格式错误返回 400，超出可见范围返回空名单。`total` 是归属筛选后、关键词过滤前的人数。
- 首屏不自动补页。上滑或点击加载更多优先展开已有客户，按 `has_more` 最多再请求一页。名单全部读完后显示准确的页签人数。续页不锁定已有客户的代发，刷新后忽略旧响应。
- 只有 `can_issue=true` 且有有效 `staff_id` 才能直发。保留不可发客户并展示原因。`store_quota_unavailable` 表示所属 SA 及本店公共额度均已用完，`insufficient_stock` 表示实物不足。
- POST `issue/` 只传 `customer_id`、`expected_staff_id`、`request_id`。超时复用 UUID。店长优先使用客户所属 SA 额度，只有按门店分配的直发任务可在个人不足时动用公共额度。候选的 `quota_source` 是预估值，回执及明细返回实际来源 `staff` 或 `store`。原单仍用 `givings/{gid}/delivered/`。
- 详情及 GET `allocations/` 返回店长的 `direct_quota_remaining`、可再分配的 `unshared` 与公共占用 `store_quota_used`。全店可发上限为可交付原单数加直发额度与可用库存的较小值。历史任务不限制库存。旧接口缺少新字段时仅汇总有效个人余额。
- PUT `allocations/` 的变更行附带 `expected_quantity` 防止覆盖并发修改。保存冲突后刷新基准、保留草稿，需人工核对后重试。

## 小程序原生能力

- `wx.qy.login()` 获取短期企微身份凭证，交给 CRM 核验。 [企微调用代码](../miniprogram/lib/wecom.js)
- `wx.qy.selectExternalContact()` 允许 BA 在 CRM 未返回绑定的企微联系人 ID 时，手动选择一位联系人。 [企微调用代码](../miniprogram/lib/wecom.js)
- `wx.qy.openEnterpriseChat()` 打开客户单聊。BA 在企微会话中发送消息，随后可以在小程序保存沟通结果。 [企微调用代码](../miniprogram/lib/wecom.js) · [联系客户](../miniprogram/pages/contact/index.js)
- `wx.scanCode()` 扫描客户出示的签到二维码，扫码结果作为签到核销接口的 `token`。 [活动页](../miniprogram/pages/events/index.js)

## PC 后端接入情况

- 工作区已为新客建档接通 BA 密码登录、会话、退出及工作台、客户档案相关路由。本地远程跟踪分支 `origin/main` 的 `ab410db` 尚未包含本次改动，线上需部署包含建档的版本。 [PC 路由](../../tasaki-crm/backend/config/urls.py) · [活动路由](../../tasaki-crm/backend/campaigns/urls.py)
- 当前本地后端的 `/api/ba/mini/auth/wecom/` 还没有注册路由，门店、跟进和签到核销也需要在部署版本中核对 BA Bearer 鉴权。本文以客户端源码为准。 [鉴权配置](../../tasaki-crm/backend/config/settings.py) · [PC 路由](../../tasaki-crm/backend/config/urls.py) · [签到路由](../../tasaki-crm/backend/customer_portal/event_urls.py)
