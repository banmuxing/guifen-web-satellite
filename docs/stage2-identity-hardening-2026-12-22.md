# 阶段2：Identity 身份与人格系统加固

> 日期：2026-12-22  
> 分支：`core/main`  
> 范围：Identity 领域完整性、运行时投影、模型供应商切换一致性与自动化验收。  
> 本阶段不修改生产数据库、不激活或切换生产人格、不修改模型凭据、Compose、Caddy 或 Satellite。

## 目标

让桂芬儿的身份由 Core 唯一持有，并且不依赖模型供应商。身份内容必须版本化、不可原位修改、可审计；运行时只能使用通过完整性校验的身份；同一身份在不同模型供应商下生成相同的身份上下文。

## 已有基础（本阶段复核）

- Identity 文档采用结构化 schema，包含身份定位、价值观、人格特征、互动原则、不确定性策略、情绪表达、分歧原则、表达偏好和关系边界。
- Identity 版本状态为 draft / review / active / archived。
- 版本内容使用 SHA-256；数据库触发器保护身份内容不可原位修改。
- 激活操作原子更新旧版本、新版本、当前指针和审计事件。
- 回退通过历史版本创建新草稿，不覆盖历史。
- Identity 管理 API 仅对 LAN Core 管理员会话开放；普通设备 Token 不可管理身份。
- Cognition 在模型调用前要求存在 active identity；没有 active identity 时拒绝接受消息，不以临时空人格继续调用模型。
- 每次模型调用审计记录 identity version、identity content hash、projection version 和 projection hash。

## 本阶段完成的加固

### 1. 每次读取都核验身份内容完整性

此前 SHA-256 主要在激活时核验；现在 Repository 的所有版本读取路径（当前版本、按版本号读取、版本列表）都会：

1. 解析持久化 JSON；格式错误时拒绝读取。
2. 使用 Identity schema 重新验证结构。
3. 对数据库中原始 JSON 字节计算 SHA-256，并与存储的 content_hash 比对。
4. 内容不一致时抛出 `IDENTITY_CONTENT_HASH_MISMATCH`，不把可疑身份交给 Cognition。

这使得数据库文件被外部修改、备份恢复异常或人工 SQL 篡改不会静默改变运行人格。

### 2. 补齐身份定位字段的运行时投影

结构化 Identity 文档包含必填的 `identity.role`，但此前运行时投影没有输出该字段。本阶段将它加入系统上下文，明确呈现“身份定位”。

投影规则发生变化，`projectionVersion` 从 1 升为 2。后续审计可区分旧投影与新投影；原始 Identity 内容哈希不变。

### 3. 稳定价值观键名唯一

Schema 现在拒绝重复的稳定价值观 key，避免版本治理、差异审阅或未来按 key 处理时出现歧义。已有确认状态仍保持：只有 `confirmed` 项进入运行时稳定原则；`proposed` 不会进入正式上下文。

### 4. 模型供应商切换一致性

新增 Cognition 集成测试：同一数据库、同一 active Identity、两个不同 ModelProvider，分别发起请求；断言送入模型的 Identity system prompt 完全相同，身份版本与内容哈希一致。

模型可替换，Identity 不跟着 Provider 变化。模型供应商不能覆盖 Core 的身份权威。

## 自动化验收

新增测试覆盖：

- 重复稳定价值观 key 被拒绝。
- active Identity 被外部篡改后，`getCurrent()` 与 `listVersions()` 均 fail-closed。
- 任意版本读取时发现内容哈希不匹配即拒绝返回。
- 身份定位字段出现在运行时投影。
- 投影版本升级到 v2。
- proposed 价值观不会进入正式投影。
- 不同模型供应商收到完全一致的身份系统提示词，且调用审计记录相同身份版本与内容哈希。

既有测试继续覆盖版本不可变、审阅/激活状态机、原子激活回滚、回退新建版本、缺少 active Identity 时不接受消息。

## 身份治理与生产边界

- 用户确认的 Identity V3 文件 `docs/identity-v3-approved.json` 保持不变；其原始 SHA-256 基线不修改。
- 本阶段不创建新的 V4 人格内容，不改写 V3，不通过模型输出自动成长修改 Identity。
- 本阶段不执行生产激活、回退或数据库写入。身份版本状态以目标运行环境 SQLite 的只读查询为准；文档快照、开发分支和生产数据库不能互相替代。
- 用户确认人格内容、提交审核、激活人格是不同治理动作。激活仍必须经过明确授权，不能从“继续开发”推断授权。
- 具体兴趣、经历、审美和观点演化属于 Memory / 成长记录，不应通过频繁修改稳定 Identity 保存。

## 阶段结论

阶段2的 Identity 领域完整性与跨模型一致性代码加固已完成；合并和 CI 结果以 PR、Actions 实际状态为准。生产人格状态、生产数据库及真实设备交流行为不由本阶段的代码测试推断。

下一阶段按原 Core 1.0 路线进入 Model 适配与模型无关性深化；已有 Provider-neutral 接口不重写，优先核验多供应商配置切换、失败隔离、流式/非流式一致性与审计。


## 合并、CI 与镜像记录

- PR：[ #229 ](https://github.com/banmuxing/guifen-web-satellite/pull/229) 已合并。
- Core 合并提交：`30d7efca380821847ad60bf1b7e10aee1fcf0e64`。
- PR CI：run [50976861586](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50976861586)，成功。
- 合并后 Core Service CI：run [50977043900](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50977043900)，成功；TypeScript 构建、全部测试、依赖审计、Docker 构建和持久化卷 smoke test 均通过。
- Core 镜像发布：run [50977043936](https://github.com/banmuxing/guifen-web-satellite/actions/runs/50977043936)，成功。
- 已发布镜像：`ghcr.io/banmuxing/guifen-core:sha-30d7efca380821847ad60bf1b7e10aee1fcf0e64`。
- 镜像 Digest：`sha256:e7dce473984bb4296d4c4b9f63bcd5cb8992456cd05976af21a23f06390c7c35`。
- 同步浮动标签：`ghcr.io/banmuxing/guifen-core:edge`。

**发布不等于生产部署。** 本阶段没有更新 Unraid 容器，没有执行生产 SQLite 迁移，也没有读取生产 Identity 状态。是否将该镜像部署到 Unraid，应由独立生产升级验收流程处理。
