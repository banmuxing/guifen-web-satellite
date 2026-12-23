# P5.4 隔离验收栈

本目录提供 P5.4 的零 Provider 调用验收。它只验证 Core 编译产物中的数据库迁移、模型路由策略/审计、预算保护边界，以及记忆反思队列和中断恢复。

## 安全边界

- 固定使用 P5.4 镜像 tag 与 digest：`sha-7d74ce4eec38696a896ae0f37ebaecd7eb358207`。
- 使用独立命名 Docker volume：`p54_acceptance_data`；不挂载生产 appdata、Master Key、Compose 或任何生产文件。
- 验收容器使用 `network_mode: none`，没有网络出口，不可能访问 Provider、SearXNG、生产 Core 或 Satellite。
- 不映射宿主机端口，不创建管理员、设备或 Provider 凭据。
- 不包含生产对话或生产记忆；脚本只创建一个临时 principal、一条隔离对话。
- 所有开关变更仅写入临时 volume；脚本不调用模型、不调用 HTTP API、不产生 Provider 费用。
- 测试失败时容器以非零状态退出；不会重试模型请求。

## 运行

在 Unraid 上进入本目录后执行。先单独完成数据卷权限初始化，再运行验收服务，避免一次性初始化容器退出时触发 Compose 的 `--abort-on-container-exit`：

```bash
docker compose -p guifen-p54-acceptance -f compose.yaml pull
docker compose -p guifen-p54-acceptance -f compose.yaml up data-init
docker compose -p guifen-p54-acceptance -f compose.yaml up --no-deps acceptance
docker compose -p guifen-p54-acceptance -f compose.yaml ps -a
docker logs guifen-core-p54-acceptance
```

预期脚本输出 `"status": "passed"`，并列出各项检查。若 volume 已经运行过一次，脚本会因发现已有 principal 而拒绝覆盖；不要手动清空数据库，直接按下方步骤删除本测试项目后重新运行。

## 清理

确认验收结果已保存后执行：

```bash
docker compose -p guifen-p54-acceptance -f compose.yaml down -v --remove-orphans
```

该命令只删除 Compose 项目 `guifen-p54-acceptance` 创建的容器、网络和测试 volume。不要修改项目名，也不要把生产路径挂载到此栈。

## 覆盖范围与限制

| 检查 | 本栈验证内容 |
|---|---|
| 数据库 | v29 迁移、SQLite integrity、foreign key |
| 模型路由 | 默认关闭保留用户模型；隔离开启后复杂任务路由；决策与设置审计 |
| 预算 | 默认软模式不拦截；零日额度硬限制拦截；设置审计 |
| 反思 | 自动关闭；手动任务可入队；running 中断后变为 indeterminate 且不重领 |
| 费用 | Provider 调用数为 0；网络隔离 |

本栈不验证真实模型生成、模型回答质量、真实 Provider 账单、HTTP 管理接口或 Satellite 浏览器交互。反思候选生成需要模型输出，因此留在后续经明确授权的真实模型评测中。100 道基准题的真实运行与人工评分也不属于本栈。

P5.4 的 100 题评测仍需使用项目已有的 `evaluation:prepare`、外部 Core 执行适配器、`evaluation:finalize` 和人工评分；不能把本栈的零费用断言冒充真实模型成绩。
