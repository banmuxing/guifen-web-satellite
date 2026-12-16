# D2.3 统一 Web 终端身份 v1 最终源码审查记录

状态：源码审查通过；PR #21 仍为 Draft，未合并。  
审查分支：`test/core-device-identity-v10`  
审查提交：`ba49e37c678edfea45afc0462ca660a63be7bdfb`  
审查日期：2026-12-16  
关联 PR：[feat(core): implement unified Web terminal identity v1](https://github.com/banmuxing/guifen-web-satellite/pull/21)

## 1. 审查范围

本轮对 PR #21 的 19 个变更文件进行最终交叉审查，覆盖：

- Core schema v10 migration、migration registry 与管理 CLI schema guard。
- DeviceService 配对事务、terminalId 冲突检查、配对码消费、Scopes 和审计事件。
- Fastify 配对路由的请求 schema、legacy/v1 分流、Origin、Cookie、错误映射与限流边界。
- Satellite 稳定 terminalId 来源、配对 payload、客户端存储行为与 Nestor 主链路隔离。
- D0/D1/D1.5/D2 文档与实际实现状态的一致性。

## 2. 审查结论

**未发现阻止 D2 合并讨论的代码级问题。** 当前实现符合 Web v1 已确认的身份和权限边界：

1. Core 仍是 deviceId、principal、Scopes、凭据和撤销状态的唯一权威；terminalId 只是客户端声明的逻辑终端标识，不是认证凭据。
2. v10 只增加 nullable terminal metadata 与普通非唯一索引，不重建设备表、不伪造历史 terminalId、不改变旧 Token 和 Scopes。
3. 配对在现有 SQLite `BEGIN IMMEDIATE` 事务中执行；写锁取得后生成统一时间点；先检查配对码与 terminalId 冲突，再消费配对码；设备记录和 paired 审计一起提交。
4. 冲突只检查同一 principal 下未撤销且未过期的 terminalId；冲突返回 409，不消费配对码、不泄露已绑定设备资料；撤销或过期后可重新配对。
5. capabilities 只作为终端自述保存，不会授予或扩大 Core scopes。默认设备仍只有 dialogue scopes；Memory scopes 仍需管理员明确授权。
6. 管理员在配对码中批准的 deviceName 是权威名称；旧客户端字段只兼容接收，服务端忽略。
7. Web Satellite 复用原有 localStorage 稳定 ID，发送协议 v1 payload，不发送 deviceName；未更换 Nestor 语音主链路。
8. logout 仍是撤销当前设备凭据的强操作；没有改变 Caddy、Nginx、生产 Compose 或数据库。

## 3. 本轮发现并处理

### D2.3-01：管理 CLI 帮助文本版本过期

`admin.ts` 的设备管理实际 schema guard 已要求 v10，但 usage 文案仍写 v9。已修正为 v10，且继续明确 CLI 不自动迁移数据库。

### D2.3-02：设计文档残留实施前状态

D1.5 与 D2 契约中仍有部分“尚未实施/进入 runtime 前”的旧表述，与 PR #21 已完成的实现不一致。已更新阶段状态、测试覆盖、最终源码审查清单和后续授权边界。

### D2.3-03：历史设备迁移 fixture 不够完整

原 v9→v10 fixture 仅包含一条活动设备。已扩展为活动、已撤销、已过期但未撤销三种历史设备，并逐项断言 deviceId、principal、deviceName、token_hash、Scopes、时间戳、撤销状态和审计记录均保留；所有新增 terminal metadata 保持 NULL。

### D2.3-04：缺少稳定浏览器 ID 的独立回归测试

新增 `src/utils/deviceIdentity.test.mjs`，覆盖有效 ID 重用、首次 UUIDv4 生成与持久化、损坏存储值修复，以及清除 localStorage 后创建新逻辑终端 ID。测试继续使用项目现有 Node 内置测试运行器，没有引入新测试框架。

## 4. 自动化验收

本轮审查提交 `ba49e37c678edfea45afc0462ca660a63be7bdfb` 对应 GitHub Actions：

- Core Service CI：成功；Build and test、依赖审计、Docker image build、容器启动/readiness/持久化 Smoke Test 均完成成功。
- Validate Web Satellite：成功；生产构建与测试 job 成功。

D2.2 另已覆盖真实独立 Node 进程并发、同一配对码重复消费、写锁等待跨设备过期边界、配对码等待期间过期。

## 5. 尚未授权的事项

本审查通过只表示代码与测试达到进入合并讨论的条件，不代表自动批准后续操作：

- PR #21 仍保持 Draft，尚未合并到 `core/main`。
- 未发布 GHCR 镜像。
- 未在 Unraid 生产数据库执行 v10 migration。
- 未升级或重启 `guifen-core` 或 Satellite 容器。
- 未修改 Compose、Caddy、Nginx 或 Nestor 语音链路。
- 不涉及 Identity v3 的提交或激活。

合并、镜像发布、生产迁移和部署必须分别取得明确授权。
