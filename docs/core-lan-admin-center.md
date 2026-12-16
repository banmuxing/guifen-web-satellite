# Core LAN 管理中心与双端配对

状态：实现中，等待 Core/Satellite CI 和 Unraid 设备验收。  
范围：第一阶段只做内网管理、设备配对和设备授权；不激活 Identity，不开始正式 Memory，不开放公网管理。

## 1. 参考项目与采用原则

### Nestor

参考 Nestor Admin 的独立管理平面和卫星管理模型：

- 管理 API 与 Satellite 终端 API 分开。
- 管理员会话与卫星设备凭证分开。
- 卫星列表区分待配对与已配对设备。
- 配对、识别、批准、撤销有明确的生命周期与状态。
- 管理 API 以明确权限保护；会话 Cookie 为 HttpOnly、SameSite=Strict，服务重启后会话失效。

本阶段先采用 Core 生成一次性配对码、Satellite 兑换的简化闭环。待设备量和接入方式增加后，再引入“终端申请加入—Core 待审批—管理员批准”的第二阶段流程。

### Home Assistant 与 Syncthing

- Home Assistant：采用图形化向导完成首次配置和服务接入，减少用户依赖命令行。
- Syncthing：采用设备身份、双端配对确认、设备列表和撤销的清晰模型。

这些项目只提供交互与安全设计参考，不引入其运行时依赖。

## 2. 职责边界

- Core 是 Principal、设备身份、授权 scopes、配对码、设备撤销和审计事件的唯一权威。
- Satellite 负责本终端身份、配对码兑换、当前凭证状态展示和退出撤销本设备。
- Satellite 不生成 Core 管理员凭证，不创建 Principal，不授予或扩大权限。
- Nestor 保留为独立兼容后台，不复用 Nestor 的设备 Token 或配对凭证。
- Core 管理界面不包含人格激活、Memory 写入、模型调用、MCP 或系统命令执行入口。

## 3. LAN 管理入口

当前 Unraid 地址：

`http://192.168.0.2:8788/admin`

默认允许来源：

- `192.168.0.0/24`
- loopback

可通过 `CORE_ADMIN_ALLOWED_CIDRS` 配置逗号分隔的 IPv4 CIDR。Core 的 `trustProxy` 保持关闭，不使用 `X-Forwarded-For` 判断来源。默认不信任 Docker bridge 网段。

管理员首次从允许的 LAN 地址打开页面时设置至少 12 位密码。密码使用 Node scrypt 哈希存入 SQLite；不保存明文。管理员会话使用随机 HttpOnly、SameSite=Strict Cookie，仅存于 Core 进程内，重启即失效。登录失败按来源 IP 限速。所有状态变更要求 Origin 与当前访问源一致。

该边界不代表可以将 8788 端口映射到公网，也不等同于完整的远程管理身份系统。

## 4. 第一阶段页面与 API

页面：`GET /admin`

管理员会话：
- `GET /admin/api/session`
- `POST /admin/api/setup`
- `POST /admin/api/login`
- `POST /admin/api/logout`

管理数据：
- `GET /admin/api/overview`
- `GET /admin/api/principals`
- `POST /admin/api/principals`
- `GET /admin/api/principals/:principalId/devices`
- `POST /admin/api/principals/:principalId/pairing-codes`
- `POST /admin/api/principals/:principalId/devices/:deviceId/revoke`
- `GET /admin/api/events`

配对码五分钟有效、一次性使用；数据库只保存 SHA-256 哈希，明文只在创建响应中返回一次。默认 scopes 为 `dialogue:read` 和 `dialogue:write`。Memory 权限必须显式选择；`memory:write` 必须同时包含 `memory:read`。

Satellite 通过现有同源 `/core/` 代理兑换配对码。Core 的设备凭证仍通过 HttpOnly Secure Cookie 保存，不进入 localStorage、前端日志或页面脚本。

## 5. 网络诊断

新增 `GET /core/v1/connectivity`，只返回服务标识、可达状态和 API 版本，不包含设备、Principal、权限或敏感数据。

当 Satellite 的认证请求发生浏览器网络层失败时，会独立探测该端点：
- 探测失败：提示 Core 或同源代理链路不可达。
- 探测成功：提示 Core 可达，但认证请求未正常完成。

该诊断不要求用户打开开发者工具，也不读取设备 Cookie。

## 6. 数据库与升级

schema v11 新增唯一的 `core_admin_credentials` 表，只保存 scrypt 密码哈希与时间戳。迁移不修改现有 Principal、设备 Token、配对码、设备权限、Identity、Memory 或删除账本。

管理员会话不持久化，不增加 SQLite session 表。现有设备 Token 和管理员 Cookie 使用不同名称、不同校验路径和不同权限边界。

## 7. 设备验收

代码合并、CI 通过和镜像发布不等于真实设备验收。Unraid 部署后需检查：

1. Core healthy，schema v11 正常迁移，既有删除账本仍通过 verify。
2. 在 LAN 浏览器首次打开管理中心并设置管理员密码。
3. 管理员登录后能看到 Principal 和设备列表。
4. 创建 dialogue-only 配对码，五分钟有效且只显示一次。
5. Satellite 输入配对码后成功配对；刷新页面仍保持设备认证。
6. Core 管理中心能显示设备名称、权限、创建时间和最近活动。
7. 撤销设备后，Satellite 设备认证立即失效。
8. 错误配对码、过期配对码、重复配对和网络中断均有明确提示。
9. 公网 Satellite 页面不暴露 Core 管理界面或管理 API；不改变 Caddy 网络。
10. Identity 仍为 review，Memory 不产生新记录，未授权模型请求和工具执行均未发生。

## 8. 后续阶段（不在本次实现范围）

- 新终端主动申请加入，Core 显示待审批终端，管理员批准或拒绝。
- 二维码配对、终端识别提示、设备分组和权限变更审计。
- 管理员密码恢复与更完善的多管理员身份。
- 远程管理需单独设计可信身份、TLS、CSRF、恢复和访问策略；不得直接把当前 LAN 页面转发到公网。
