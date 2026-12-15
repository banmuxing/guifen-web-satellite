# 桂芬儿 Core 1.0 Identity 管理与确认通道设计

> 状态：激活 CLI 已实现，自动化与 Unraid 验收待完成
> 分支：`feature/core-1.0`
> 原则：人格内容可审阅、版本可追溯、激活必须由可信管理动作明确确认；本阶段不开放 Identity HTTP 管理 API。

## 1. 当前审查结论

只读审查当前分支后确认：

- Core 的 Fastify 应用只有 `/health/live` 与 `/health/ready`。
- Identity 的版本读取、草稿创建、提交审阅、激活和回退目前只存在于内部 Service / Repository。
- Core 没有用户认证、管理身份或授权机制。
- `core-service/README.md` 已明确禁止在认证完成前将 Core 端口开放到公网，也禁止通过 Caddy 对公网开放。
- Core 当前部署在 Unraid 上，数据目录是独立持久化挂载；Docker 容器以 UID/GID 99:100 运行。
- 仓库 Compose 模板的端口绑定默认值是 `0.0.0.0`，而当前 Unraid 实际部署明确绑定 `192.168.0.2:8788`。模板默认值不能作为安全边界，后续应将默认绑定收紧为 loopback 或要求显式填写绑定地址。

因此，不能把“端口只在局域网可访问”视为身份管理授权，也不能现在直接增加无认证的读写路由。

## 2. 本阶段采用的管理通道

第一版采用 **宿主机 Docker 管理边界内的管理 CLI**，不采用浏览器管理页或 HTTP 写接口。

管理命令通过 Unraid 管理终端执行 `docker exec`，在 Core 容器内部调用 Identity Service 和同一份 SQLite 数据库。

信任边界：

- 能访问 Unraid Docker daemon 并执行该容器管理命令的人，已经拥有宿主机级管理权限。
- 普通局域网设备、Satellite 浏览器页面、模型输出和 ASR 文本都不能直接执行 Identity 管理命令。
- 管理命令不监听新端口，不新增网络服务，不把管理密钥放进浏览器 JavaScript，也不经过 Caddy。
- CLI 不得绕过 Identity Service 直接拼 SQL 修改身份状态。
- 当前只读 CLI 使用 SQLite `readonly` 打开模式和 `query_only` 连接约束，不执行迁移、不创建目录、不写入数据库。
- CLI 的所有变更必须复用现有事务、schema 校验、内容哈希和审计事件。

这是一条适合当前单管理员 Unraid 部署的最小管理通道。未来若需要手机、桌面端或多管理员远程管理，再单独设计认证、授权、会话、TLS、撤销和审计机制；不能把 CLI 信任模型直接搬到 HTTP。

## 3. 管理操作流程

当前第一版 CLI 已实现以下操作：

| 操作 | 作用 | 是否改变当前人格 |
|---|---|---|
| `identity list` | 查看版本号、状态、摘要和时间 | 否 |
| `identity show <version>` | 查看指定版本完整人格内容、来源和哈希 | 否 |
| `identity diff <from> <to>` | 对比两个版本的字段变化 | 否 |
| `identity submit <version> --confirm-hash <sha256>` | 将草稿提交为 review，需终端输入确认短语 | 否 |
| `identity activate <version> --confirm-hash <sha256>` | 对指定 review 版本进行明确确认并激活 | 是 |
| `identity rollback-draft <version> --confirm-hash <sha256>` | 从历史 archived 版本创建新草稿，需终端输入确认短语 | 否 |

只读命令使用 SQLite `readonly` 与 `query_only`；写命令仅打开已存在的数据库，不执行迁移或创建新数据库。写命令必须提供完整 SHA-256，并在 TTY 中输入精确确认短语；非交互环境一律拒绝。当前已实现只读命令、submit、activate 和 rollback-draft。激活命令只在 Unraid 宿主机管理终端内执行，不开放 HTTP 管理路由。

### 激活的双重确认

激活命令必须同时满足：

1. 指定版本存在且状态为 `review`。
2. 命令提供的 SHA-256 与数据库中该版本的 `content_hash` 完全一致。
3. CLI 先展示版本号、变更摘要和内容哈希，并要求操作者再次明确确认；非交互环境不得默认确认。
4. 确认后由 Identity Service 调用现有原子激活事务。
5. 审计事件记录明确的操作者标识（例如 `host-admin`），不得把模型或普通业务请求标记为用户确认。
6. 激活后再次读取当前身份指针和版本状态，向终端报告实际结果。

哈希确认用于避免“看错版本、审阅后内容又变化”的误激活；它不是身份认证本身。宿主机 Docker 管理权限才是本阶段的管理信任边界。

## 4. 版本审阅要求

用户确认前必须能完整查看：

- 身份名称、角色和自我描述；
- 核心价值及其优先级、确认状态；
- 人格特征、互动原则、情绪表达和不同意见原则；
- 表达风格与回答偏好；
- 关系框架及边界；
- 能力边界和必须披露的限制；
- 版本号、状态、来源、变更摘要、创建时间和内容哈希。

不得只展示截断后的模型上下文投影作为审阅内容。审阅界面/CLI显示完整结构化身份文档；IdentityContext 投影只用于未来模型调用。

人格版本必须经过用户审阅并明确提交 review；激活仍需独立的哈希核验和终端确认。CLI 不自动提交或激活任何版本。

## 5. 审计与领域服务调整

身份领域服务现在要求所有变更调用显式传递 actor，并拒绝空白或超长操作者标识；Repository 不再提供隐式 `user` 默认值。初始化迁移以 `system` 记录种子草稿；当前 CLI 的提交审阅和回退草稿操作使用固定的 `host-admin` 标识。

原定的接口形式如下：

- `createDraft(..., actor)`
- `submitForReview(version, actor)`
- `activate(version, actor)`
- `createRollbackDraft(version, actor)`

默认 actor 不应在底层悄悄固定为 `user`。CLI 管理动作使用稳定的 `host-admin` 标识；系统初始化使用 `system`；未来经认证的管理 API 再使用经过认证的管理员 ID。

审计事件仅记录必要操作元数据和摘要，不记录密钥、完整对话或模型私有推理。

## 6. 明确禁止

- 不新增未认证的 Identity HTTP 读写路由。
- 不把 API Key 或管理令牌注入 Satellite 前端。
- 不通过 Caddy 或路由器将 Core 管理接口暴露到公网。
- 不把局域网可达性当作授权。
- 不允许模型输出、网页内容、ASR 转录或普通对话直接触发身份激活。
- 不允许 CLI 直接更新 SQLite 状态字段以绕过领域服务。
- 不允许无交互/无确认地激活人格。
- 不自动激活当前 version 1 草稿。
- 不修改现有 Caddy 网络、Satellite Nginx 或 ASR/TTS 归属。

## 7. 实现与验收顺序

1. 增加管理 CLI 的只读能力：list、show、diff。
2. 补齐领域服务 actor 参数和审计测试。
3. 增加 submit、rollback-draft 等非激活管理操作。
4. 增加带版本号与内容哈希确认的 activate 命令（已实现，待验收）。
5. 测试缺少哈希、哈希不匹配、版本状态错误、非交互确认、激活事务失败等情况。
6. 在 Docker 容器内以当前非 root 用户执行 CLI，验证只读根文件系统下仍可操作挂载的数据库目录。
7. CI、镜像发布和 Unraid 真实设备验收分开记录。

## 8. 本阶段完成标准

- 用户可以在 Unraid 管理终端完整查看人格草稿和历史版本。
- 用户可以比较版本差异，清楚知道将要激活的确切内容。
- 激活必须指定确切版本与哈希，并进行明确二次确认。
- 领域服务执行所有状态变更，审计记录正确操作者。
- 未经宿主机管理权限的网络客户端无法管理身份。
- Core 不新增管理 HTTP 端口或路由；现有健康检查和容器部署不回退。
- 任何版本在用户明确执行激活确认前都不得成为 active。

完成本阶段后，再讨论是否需要一个受认证的管理 API；在 Core 仍是单管理员 Unraid 部署时，不为“以后可能用到的网页管理界面”提前引入复杂认证系统。
