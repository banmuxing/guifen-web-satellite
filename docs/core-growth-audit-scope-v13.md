# Core Growth Audit Principal Scope：schema v13

> 状态：开发分支实现，等待 CI 与 PR 审查；尚未发布或部署。
> 目标：让 SQLite 强制保证每条成长事件审计记录与被审计事件属于同一 Principal。

## 背景

Schema v12 的 `growth_event_audits` 同时保存 `growth_event_id` 与 `principal_id`，但两个字段分别引用事件 ID 和 Principal ID，没有约束二者的归属关系。管理 API 当前会写入正确的 Principal，但数据库仍允许错误的跨 Principal 组合。

## v13 变更

- 为 `growth_events(principal_id, id)` 增加唯一索引，作为复合外键目标。
- 重建 `growth_event_audits`，将事件归属改为复合外键 `(principal_id, growth_event_id)`。
- 迁移前检查已有审计记录；若审计行的 Principal 与成长事件所属 Principal 不一致，抛出 `CORE_GROWTH_AUDIT_PRINCIPAL_MISMATCH`，并由迁移事务回滚。
- 合法审计行原样保留；迁移不会重新归属或删除记录。

## 自动化验收

新增 `growth.audit-scope.test.ts` 覆盖：

1. v12 数据库中合法审计行升级到 v13 后完整保留，foreign key check 通过。
2. v13 拒绝向 Principal B 写入引用 Principal A 成长事件的审计行。
3. 若 v12 已存在错配记录，v13 失败关闭，schema migration 仍停留在 v12，原表和原记录保持不变。

## 生产边界

- 当前生产基线仍为 schema v12；本 PR 不发布镜像、不执行生产迁移、不修改 Unraid。
- v13 进入主线后，仍需先在数据库副本中演练，再单独安排生产 SQLite 与独立 Memory deletion ledger 备份及迁移授权。
- 不创建或确认真实成长事件，不写入 Memory，不激活或修改 Identity，不调用模型/MCP。
