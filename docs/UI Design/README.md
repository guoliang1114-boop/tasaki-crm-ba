# TASAKI CRM · UI Design

三端（微信小程序 / 企业微信 BA 工作台 / PC 管理后台）全部页面设计稿，依据 `docs/TASAKI_CRM_需求拆解与功能规划（自研版）.md` 与 TASAKI UI 规范绘制，使用品牌字体 Tasaki Sans / Tasaki Serif。

- 在线设计画布：https://claude.ai/artifact/ML2cv7vHnGFLFkDrsfrb9v
- UI 规范文档：https://claude.ai/artifact/CRs9EFynpSznJHcUSjD9C2

## 如何查看

用浏览器直接打开 `index.html`（总览，含全部缩略图），点击任一缩略图在新标签页打开可交互页面。页面内的标签切换、步骤、开关等交互均可点击，页面之间的链接可跳转。无需安装或启动服务。

## 目录

| 路径 | 内容 |
|---|---|
| `index.html` | 全部页面总览 |
| `pages/` | 可在浏览器直接打开的页面（`support.js` 为本地预览运行时） |
| `source/` | 设计画布原始文件（`*.dc.html` + `canvas.json`），可重新导入画布 |
| `fonts/` | Tasaki Sans / Tasaki Serif（woff2） |

## 微信小程序 · 消费者（10）

| 页面 | 文件 | 尺寸 |
|---|---|---|
| W2 会员中心 | [Main.dc.html](pages/Main.dc.html) | 390 × 1180 |
| W1 授权入会 | [Mini_Join.dc.html](pages/Mini_Join.dc.html) | 390 × 1180 |
| W5 个人资料与纪念日 | [Mini_Profile.dc.html](pages/Mini_Profile.dc.html) | 390 × 1180 |
| W6 我的作品档案 | [Mini_Works.dc.html](pages/Mini_Works.dc.html) | 390 × 1180 |
| W7 服务预约 | [Mini_Booking.dc.html](pages/Mini_Booking.dc.html) | 390 × 1180 |
| W3 活动邀请函 RSVP | [Mini_Invite.dc.html](pages/Mini_Invite.dc.html) | 390 × 1180 |
| W4 签到码 | [Mini_CheckIn.dc.html](pages/Mini_CheckIn.dc.html) | 390 × 900 |
| W8 专属顾问名片 | [Mini_Advisor.dc.html](pages/Mini_Advisor.dc.html) | 390 × 1180 |
| W9 消息订阅管理 | [Mini_Subscribe.dc.html](pages/Mini_Subscribe.dc.html) | 390 × 1180 |
| 我的预约 | [Mini_Appointments.dc.html](pages/Mini_Appointments.dc.html) | 390 × 1180 |

## 企业微信 · BA（10）

| 页面 | 文件 | 尺寸 |
|---|---|---|
| E1 工作台首页 | [WeCom_Workbench.dc.html](pages/WeCom_Workbench.dc.html) | 390 × 1180 |
| 名下客户列表 | [WeCom_Customers.dc.html](pages/WeCom_Customers.dc.html) | 390 × 1180 |
| E4 客户 360° | [WeCom_Customer.dc.html](pages/WeCom_Customer.dc.html) | 390 × 1180 |
| E2 客户建档 | [WeCom_NewCustomer.dc.html](pages/WeCom_NewCustomer.dc.html) | 390 × 1180 |
| E3 画像补录 | [WeCom_Tagging.dc.html](pages/WeCom_Tagging.dc.html) | 390 × 1180 |
| E5 跟进记录 | [WeCom_FollowUp.dc.html](pages/WeCom_FollowUp.dc.html) | 390 × 1180 |
| E6 素材库 | [WeCom_Materials.dc.html](pages/WeCom_Materials.dc.html) | 390 × 1180 |
| E7 活动协同 | [WeCom_Event.dc.html](pages/WeCom_Event.dc.html) | 390 × 1180 |
| E8 个人业绩看板 | [WeCom_Performance.dc.html](pages/WeCom_Performance.dc.html) | 390 × 1180 |
| E9 客户归属提示 | [WeCom_Notices.dc.html](pages/WeCom_Notices.dc.html) | 390 × 1180 |

## PC 管理后台（22）

| 页面 | 文件 | 尺寸 |
|---|---|---|
| P1 客户数据中心 | [PC_Customers.dc.html](pages/PC_Customers.dc.html) | 1440 × 1000 |
| P1 客户 360° 详情 | [PC_CustomerDetail.dc.html](pages/PC_CustomerDetail.dc.html) | 1440 × 1000 |
| P1 合并去重（OneID 仲裁） | [PC_Merge.dc.html](pages/PC_Merge.dc.html) | 1440 × 1000 |
| P2 标签管理 | [PC_Tags.dc.html](pages/PC_Tags.dc.html) | 1440 × 1000 |
| P3 人群圈选 | [PC_Segments.dc.html](pages/PC_Segments.dc.html) | 1440 × 1000 |
| P4 活动列表 | [PC_Events.dc.html](pages/PC_Events.dc.html) | 1440 × 1000 |
| P4 新建活动 | [PC_EventNew.dc.html](pages/PC_EventNew.dc.html) | 1440 × 1000 |
| P4 活动 RSVP 看板 | [PC_Event.dc.html](pages/PC_Event.dc.html) | 1440 × 1000 |
| P5 邀约旅程配置 | [PC_Journey.dc.html](pages/PC_Journey.dc.html) | 1440 × 1000 |
| P6 等级规则与试运行 | [PC_Loyalty.dc.html](pages/PC_Loyalty.dc.html) | 1440 × 1000 |
| 6.3 权益目录 | [PC_Benefits.dc.html](pages/PC_Benefits.dc.html) | 1440 × 1000 |
| P7 报表中心 | [PC_Reports.dc.html](pages/PC_Reports.dc.html) | 1440 × 1000 |
| 6.1 组织与账号 | [PC_Org.dc.html](pages/PC_Org.dc.html) | 1440 × 1000 |
| 6.4 消息模板 | [PC_Templates.dc.html](pages/PC_Templates.dc.html) | 1440 × 1000 |
| 6.5 频控与防扰 | [PC_Frequency.dc.html](pages/PC_Frequency.dc.html) | 1440 × 1000 |
| 6.6 / 6.7 字段与数据字典 | [PC_Fields.dc.html](pages/PC_Fields.dc.html) | 1440 × 1000 |
| 6.8 隐私协议管理 | [PC_Privacy.dc.html](pages/PC_Privacy.dc.html) | 1440 × 1000 |
| 6.9 数据源监控 | [PC_DataSources.dc.html](pages/PC_DataSources.dc.html) | 1440 × 1000 |
| 6.10 审计日志 | [PC_Audit.dc.html](pages/PC_Audit.dc.html) | 1440 × 1000 |
| 组件 · PC 侧边导航 | [PC_Nav.dc.html](pages/PC_Nav.dc.html) | 220 × 936 |
| PC 登录 | [PC_Login.dc.html](pages/PC_Login.dc.html) | 1440 × 900 |
| PC 首页 · 工作台 | [PC_Home.dc.html](pages/PC_Home.dc.html) | 1440 × 1000 |

## 说明

- 页面中的客户、门店、BA 姓名与数据均为示意数据。
- PC 端页面宽度按 1440 设计，内容区可随窗口自适应；小程序与企业微信页面按 390 宽设计。
- PC 登录页可在画布中通过 `showError` 开关查看登录失败状态。
