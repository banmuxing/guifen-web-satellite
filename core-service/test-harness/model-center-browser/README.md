# Core 模型中心隔离浏览器验收

本测试栈用于真实浏览器验收 Core 管理中心的凭据状态与 Token 用量统计 UI。它完全独立于生产 Core，不经过 Caddy，也不需要 Satellite。

## 安全边界

- 独立 Docker Compose project、bridge network（Compose 默认网络）和 named SQLite volume。
- 只绑定 Unraid LAN 地址 `192.168.0.2:18788`；不占用或修改生产 8788、8078、9443、80/443。
- Core 镜像固定为 PR #133 合并提交构建标签 `ghcr.io/banmuxing/guifen-core:sha-1a0f25b4c8fb8b46725e4c5f98086e7e6a8895b1`。
- 使用测试专用环境变量和数据库路径；seed 脚本在任何条件不匹配时拒绝运行。
- Seed 只创建 1 个测试 Principal、5 个测试对话和 5 条模拟 `model_invocations` 账本记录。
- 模拟记录覆盖 completed、failed、indeterminate、pending；包含 DeepSeek 两个模型、未知 Provider/模型、已知与 NULL Token、缓存命中/未命中、reasoning 和耗时。
- 不创建真实 API Key；只配置随机生成的隔离测试 master key，用于验证 AES-256-GCM 凭据存储；不发起真实模型请求、不写入 Memory、不创建设备配对码。
- 生产数据库目录不会被挂载；禁止把生产 appdata 路径加入本 Compose 文件。
- 测试数据仅在本测试 named volume 中；清理必须显式执行，且不使用 `down -v`，除非确认无需保留测试记录。

## 启动

在 Unraid 上创建目录并放入本目录文件（或从仓库检出对应分支）：

~~~bash
mkdir -p /mnt/user/appdata/guifen-model-center-browser
cd /mnt/user/appdata/guifen-model-center-browser
~~~

将 `compose.yaml` 与 `seed-model-usage.mjs` 放入该目录，然后执行：

~~~bash
# 为隔离测试数据库生成独立的 32 字节主密钥；不要复用生产密钥。
openssl rand -hex 32 > test-master-key.hex
chown 1000:1000 test-master-key.hex
chmod 600 test-master-key.hex

docker compose -p guifen-model-center-browser -f compose.yaml pull
docker compose -p guifen-model-center-browser -f compose.yaml up -d
docker compose -p guifen-model-center-browser -f compose.yaml ps
docker compose -p guifen-model-center-browser -f compose.yaml logs --tail=80 core
~~~

等待 Core 正常启动。若镜像标签不可拉取，停止，不要改用 `latest`；先核对 PR #133 的 Publish Guifen Core Image 工作流实际发布标签。

## 首次管理员设置

1. 在局域网浏览器打开 `http://192.168.0.2:18788/admin`。
2. 首次进入时按页面提示设置一个临时测试管理员密码（建议随机生成，不要复用生产密码）。
3. 登录后打开“模型中心”，确认三家供应商、模型选择和 master key 状态可正常显示。页面应显示测试专用 master key 已加载。
4. 关闭浏览器标签页或保持登录状态，继续下一步。

## 写入模拟统计数据

在 Unraid 执行：

~~~bash
docker exec guifen-model-center-browser-core-1 node /app/seed-model-usage.mjs
~~~

Compose 生成的容器名称可能随项目版本变化。若上述名称不存在，先运行 `docker compose ... ps` 找到 Core 容器，再以实际容器名执行相同命令。

Seed 预期输出 5 条记录、0 次模型调用、0 次凭据创建、0 次 Memory 写入。重复执行会因账本非空而拒绝，不会重复插入。

## 浏览器验收清单

刷新 `http://192.168.0.2:18788/admin`，登录后进入“模型中心”。

- [ ] 凭据状态正常显示；页面不会回显任何 Key。
- [ ] 测试 master key 已加载，页面明确显示密钥加密状态；删除/保存操作均不会回显密钥。
- [ ] 最近 30 天能看到 5 条模拟调用；成功 2、失败 1、结果不确定 1、处理中 1。
- [ ] 输入 Token 已知合计为 3,300；输出 Token 已知合计为 970；未知记录分别显示，不补零。
- [ ] 缓存命中输入 Token 为 2,200，缓存未命中输入 Token 为 1,100；二者是输入 Token 的细分，不应再加到输入总量。
- [ ] Provider/模型分布中可见 seed 预置的 DeepSeek 模型和 unknown 分组。
- [ ] 日期筛选能只显示指定 UTC 日期范围；结束日期包含当天。
- [ ] 状态筛选分别检查 completed、failed、indeterminate、pending。
- [ ] 空日期范围显示空状态，不出现脚本错误。
- [ ] 刷新页面后数据仍存在；重新启动测试容器后数据仍存在。
- [ ] 分别为 OpenAI、Gemini 保存明显标记为测试用途的无效占位 Key（例如 `not-a-real-openai-key`、`not-a-real-gemini-key`），确认保存后不回显。
- [ ] 使用测试 Key 切换 OpenAI/Gemini/DeepSeek 模型，刷新页面并重启测试容器，确认选择持久化恢复。
- [ ] 测试期间不要发送聊天消息或调用模型生成；占位 Key 不可用于真实模型请求。
- [ ] 页面无请求正文、回复正文、API Key 或供应商响应内容泄漏。

## 日志与只读核验

~~~bash
docker compose -p guifen-model-center-browser -f compose.yaml logs --tail=120 core
docker compose -p guifen-model-center-browser -f compose.yaml ps
~~~

不要录入任何真实供应商 Key，不要测试真实模型连通性、余额查询或产生计费的生成请求。可以使用无效占位 Key 测试加密保存、模型选择切换和重启恢复。

## 清理

测试完成并确认不再需要保留样例数据后：

~~~bash
docker compose -p guifen-model-center-browser -f compose.yaml down --remove-orphans
~~~

该命令不带 `-v`，会停止并移除测试容器和网络，但保留测试 SQLite volume。若要彻底删除测试数据，必须先确认测试结果已记录，再单独执行：

~~~bash
docker volume ls --filter name=guifen-model-center-browser
~~~

确认卷名确属本测试项目后，再单独删除对应卷。**不要使用全局 prune，也不要删除任何生产 volume。**

## 固定基线

- Core：`ghcr.io/banmuxing/guifen-core:sha-1a0f25b4c8fb8b46725e4c5f98086e7e6a8895b1`
- 来源：PR #133 合并提交 `1a0f25b4c8fb8b46725e4c5f98086e7e6a8895b1`
- 镜像 digest：`sha256:b91ea8ee4701de3c0dfc8453696424dcd21144a91ac7fc2880872d5c0f65b95c`
- 测试 master key 文件 `test-master-key.hex` 仅用于此隔离卷，若文件丢失，测试凭据将无法解密；不要将该文件用于生产。
- 生产 Core 不升级；生产 schema 不迁移；不设置生产 master key；不录入真实凭据。
