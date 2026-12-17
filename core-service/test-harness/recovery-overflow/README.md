# 隔离恢复容量溢出浏览器验收

本目录提供一个一次性、独立的 Core + Satellite 测试栈，用于真实浏览器检查“9 条待恢复请求超过 Satellite 本地容量 8”时的 fail-closed UI。

## 安全边界

- 使用独立 Docker network、独立 Core 容器、独立 SQLite named volume 和独立 TLS 证书 volume。
- Core 使用已发布镜像，但不挂载生产 /mnt/cache/appdata/guifen-core，不连接生产 Core 数据库。
- Satellite 使用固定 SHA 镜像 sha-f50632a，包含恢复不完整期间的输入禁用、派发保护和清晰的手动录音禁用提示。
- 前置 Gateway 会拦截所有 /core/ 请求并转发到测试 Core；不会使用 Satellite 镜像内指向生产主机的 Core 代理。
- 测试 Origin 固定为 https://192.168.0.2:18078；不经过 Caddy，不修改 80/443/9443/8788/8078，不修改任何生产容器或网络。
- Seed 脚本要求测试专用环境变量和精确测试 Origin；创建 1 个临时 Principal、1 个 conversation、9 条 accepted 请求和仅有 dialogue read/write scope 的一次性配对码。
- 不创建 active Identity、不创建 Model Invocation、不调用模型、不写 Memory、不授予 Memory/MCP/外部工具权限。
- 浏览器验收时不要发送新消息，不要授予麦克风权限。

## 前置条件

- Unraid 已安装 Docker Compose。
- 宿主机 TCP 端口 18078 未被占用。
- 能从 Unraid 拉取 Core、Satellite、nginx 和 alpine 镜像。
- 用户可以访问 Unraid LAN 地址 192.168.0.2。

## 启动

在本目录执行：

~~~bash
docker compose -p guifen-recovery-overflow -f compose.yaml pull
docker compose -p guifen-recovery-overflow -f compose.yaml up -d
docker compose -p guifen-recovery-overflow -f compose.yaml ps
~~~

确认测试 Core 为 healthy、Gateway 正常运行后，执行一次数据初始化：

~~~bash
docker exec -it guifen-core-recovery-test node /app/seed-overflow.mjs
~~~

命令会输出一次性 pairingCode，默认 5 分钟过期。若过期，可再次执行 seed 命令获取新配对码；脚本会复用现有 9 条测试请求，不会继续创建更多请求。

## 浏览器验收

1. 打开 https://192.168.0.2:18078。这是测试 Gateway 动态生成的自签名证书，浏览器会显示安全警告；确认地址无误后，为这次隔离测试临时继续访问。
2. 在页面尚未配对时打开浏览器开发者工具 Console，执行：

   ~~~js
   localStorage.setItem("guifen-satellite-backend-mode", "core");
   location.reload();
   ~~~

   Satellite 默认选择 Nestor；这一步仅将测试 Origin 切换到 Core，不影响生产域名。
3. 页面刷新后输入刚才输出的 pairingCode 完成测试设备配对。
4. 等待初始化结束。预期看到醒目的提示：

   **待恢复请求未能完整装载，所有新指令已暂停**

   说明文字应指出待恢复请求超过本地安全容量，且系统不会部分恢复、自动重发或丢弃请求。
5. 确认没有出现可继续发送的新指令流程；后台切换和语音派发应被阻止。
6. 不发送任何新消息，不点击语音，不授权麦克风。记录页面实际表现后关闭测试标签页。

如果没有看到预期提示，停止测试，不要尝试重复发送请求；记录浏览器页面表现和测试 Gateway/Core 日志即可。

## 查看日志

~~~bash
docker logs --tail=100 guifen-core-recovery-test
docker logs --tail=100 guifen-satellite-recovery-test
docker logs --tail=100 guifen-recovery-test-gateway
~~~

## 清理

验收结束后执行：

~~~bash
docker compose -p guifen-recovery-overflow -f compose.yaml down -v --remove-orphans
~~~

-v 只删除本 Compose 项目创建的测试 SQLite 与测试证书 volumes。生产 Core/Satellite 容器、生产 appdata、Caddy 和现有 Docker volumes 不属于此 Compose 项目，不会被此命令删除。

## 固定镜像基线

- Core：ghcr.io/banmuxing/guifen-core:sha-932b57974067f8c2358f2aa37f9d8e123045d5bf
- Satellite：ghcr.io/banmuxing/guifen-web-satellite:sha-f50632a（包含 PR #110/#111；Build and Publish Docker Image run 50011142679 成功）


## 2026-12-17 浏览器验收补充（最新固定镜像）

- 本测试栈 Satellite 镜像已更新为 `ghcr.io/banmuxing/guifen-web-satellite:sha-f50632a`，对应 PR #110/#111 的合并代码。
- 用户已在隔离浏览器环境确认：9 条测试请求仍保留；恢复不完整告警显示；自主监听与手动录音均禁用；手动录音有明显灰色禁用样式及说明文字。
- 只读 Console 检查曾确认手动录音按钮的 `disabled` 属性为 true。用户没有启动麦克风、没有授权录音、没有发送语音。
- 生产 Satellite 未升级；本记录仅用于隔离测试栈复现。完整结果见 Satellite 分支 `docs/recovery-incomplete-browser-acceptance-2026-12-17.md`。
