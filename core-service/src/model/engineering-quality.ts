const ENGINEERING_TOPIC_PATTERN = /Docker\s*Compose|docker-compose|compose\.(?:ya?ml)|容器编排|Dockerfile|Unraid|YAML配置|部署配置|容器部署|反向代理|Nginx|Caddy|Kubernetes|\bK8s\b/iu;
const ENGINEERING_ACTION_PATTERN = /帮我(?:写|生成|配置|部署|搭建|修改|修复|检查|审查|验证|优化|迁移)|请(?:写|生成|配置|部署|搭建|修改|修复|检查|审查|验证|优化|迁移)|(?:写一份|生成一份|提供完整|给我完整|配置一下|部署一下|排查|诊断|review|validate|generate|write|configure|deploy|migrate|debug|fix|audit)/iu;

export function buildEngineeringTaskContext(userText: string): string | null {
  if (!ENGINEERING_TOPIC_PATTERN.test(userText) || !ENGINEERING_ACTION_PATTERN.test(userText)) return null;
  const composeTask = /Docker\s*Compose|docker-compose|compose\.(?:ya?ml)|容器编排/iu.test(userText);
  const lines = [
    "本轮属于工程实施或配置审查任务。请先识别用户明确给出的目标、运行环境、现有约束和禁止变更项；不得要求用户重复已经提供的信息，也不得擅自改变现有网络、端口、卷、服务名、密钥或持久化路径。",
    "严格区分三类内容：来源明确记载的事实、基于事实作出的工程推论、尚未验证的假设。不要把建议写成已执行结果。",
    "交付配置时优先提供完整、可直接审阅的文件，而不是缺少上下文的零散片段；保持 YAML 缩进、字段层级、服务引用和变量名一致。",
    "不得编造镜像标签、主机路径、端口、密码、密钥或外部服务地址。缺少非关键值时使用明确占位符或必填变量；缺少会改变安全性、数据去向或可用性的关键条件时，先指出假设和风险。",
    "安全默认值优先：最小权限、最小网络暴露、持久化数据与容器生命周期分离、敏感值不写入镜像或明文日志。不要无理由启用 privileged、host network、额外 Linux capabilities 或挂载 Docker Socket。",
    "不要建议具有破坏性的清理命令（例如 docker compose down -v）作为常规更新步骤；如确实需要删除数据，必须先说明具体影响并要求单独确认。",
    "回答前逐项检查：语法和缩进、引用的服务/卷/网络/密钥是否已定义、端口映射方向、容器内路径与宿主机路径、启动依赖与就绪状态、健康检查命令是否确实存在于对应镜像、数据持久化、重启策略、镜像版本可复现性和回滚方式。",
    "没有在目标环境实际运行校验命令或启动容器时，不得声称配置已经通过 Docker Compose 校验、部署成功或运行正常。应明确列出需要用户在目标主机执行的验证命令和预期观察结果。"
  ];
  if (composeTask) lines.push(
    "Docker Compose 专项约束：使用现代 Docker Compose 插件语法，通常省略已过时且不再用于选择 Compose 文件格式的顶层 version 字段。",
    "不要用 links 代替 Compose 默认服务发现。depends_on 的短语法只表达启动顺序，不保证依赖服务已经就绪；需要等待就绪时，只有在依赖服务具备真实可用的 healthcheck 时才使用 condition: service_healthy。",
    "健康检查命令必须是镜像内实际存在的程序；不能为了看起来完整而臆造 curl、wget、bash 或数据库客户端。",
    "生产配置避免 latest 和隐式 latest；优先明确版本标签，关键生产组件可进一步固定 digest，并说明更新策略。",
    "检查 ports 是否会绑定到所有宿主机接口；若只需本机访问，考虑显式绑定 127.0.0.1。不要假定端口只对局域网开放。",
    "数据库或状态服务应明确数据目录与持久化卷；解释删除卷的后果。敏感凭据优先使用受限文件挂载或 Compose secrets（并核实镜像是否支持 *_FILE），不要把密码硬编码进 YAML。",
    "给出目标环境预检：docker compose config -q；再用 docker compose config 检查变量展开和最终配置。Core 未实际执行这些命令时，结果必须标记为待用户验证。"
  );
  return lines.join("\n");
}

function composeYamlBlocks(answerText: string): string[] {
  const fence = String.fromCharCode(96).repeat(3);
  const pattern = new RegExp(fence + "(?:yaml|yml)\\s*\\n([\\s\\S]*?)" + fence, "giu");
  return [...answerText.matchAll(pattern)]
    .map(match => match[1] ?? "")
    .filter(block => /^services\s*:/mu.test(block));
}

export function buildEngineeringQualityNotice(userText: string, answerText: string): string {
  if (!ENGINEERING_TOPIC_PATTERN.test(userText) || !ENGINEERING_ACTION_PATTERN.test(userText)) return "";
  const blocks = composeYamlBlocks(answerText);
  if (blocks.length === 0) return "";
  const yaml = blocks.join("\n");
  const warnings: string[] = [];
  if (/^version\s*:/mu.test(yaml)) warnings.push("检测到顶层 version 字段；现代 Compose 通常会忽略该字段，建议删除以免造成版本语义误解。");
  for (const match of yaml.matchAll(/^\s*image:\s*["']?([^\s"'#]+)["']?/gimu)) {
    const image = match[1] ?? "";
    const leaf = image.slice(image.lastIndexOf("/") + 1);
    if (!image.includes("@sha256:") && (!leaf.includes(":") || /:latest$/iu.test(leaf))) {
      warnings.push("检测到未明确固定版本或使用 latest 的镜像：" + image + "。生产环境应明确版本并制定更新策略。");
    }
  }
  if (/^\s*privileged:\s*true\s*$/imu.test(yaml)) warnings.push("检测到 privileged: true；这会显著扩大容器权限，必须有明确必要性。");
  if (/^\s*network_mode:\s*["']?host["']?\s*$/imu.test(yaml)) warnings.push("检测到 host 网络模式；请核实是否确有必要，并评估端口冲突和网络隔离影响。");
  if (/\/var\/run\/docker\.sock/iu.test(yaml)) warnings.push("检测到 Docker Socket 挂载；容器可能获得近似宿主机 Docker 管理权限，应视为高风险。");
  if (/^\s*ports:\s*\n(?:^\s+-\s*["']?\d{1,5}:\d{1,5}[^\n]*\n?)+/mu.test(yaml)) {
    warnings.push("检测到未显式指定宿主机绑定地址的端口映射；Docker 通常会绑定所有宿主机接口，请确认是否符合预期。");
  }
  if (/^\s{4}depends_on:\s*\n(?:^\s{6}-\s*[\w.-]+\s*\n?)+/mu.test(yaml)) {
    warnings.push("检测到 depends_on 短语法；它只保证启动顺序，不保证数据库或其他依赖已经就绪。需要就绪保障时应配置真实 healthcheck 和 service_healthy。");
  }
  const validationBoundary = [
    "**Core 工程预检（自动生成）**",
    "- 已对回答中的 Compose YAML 代码块执行有限的静态风险扫描；这不是完整 YAML/Compose Schema 校验，也没有连接目标 Docker Engine。",
    ...(warnings.length > 0 ? warnings.map(item => "- **风险提示：** " + item) : ["- 未识别到本检查器覆盖的常见高风险模式；这不代表配置已经安全或正确。"]),
    "- **部署前必须在目标主机执行：** docker compose config -q；随后执行 docker compose config 检查变量展开、卷和端口。Core 本轮没有执行这些命令，也没有启动或修改容器。",
    "- 若配置涉及数据库或其他持久化服务，部署后还应验证健康状态、服务连通性和数据在容器重建后的保留情况。"
  ];
  return "\n\n---\n" + validationBoundary.join("\n");
}
