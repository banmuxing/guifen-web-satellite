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

export function buildTechnicalPrecisionTaskContext(userText: string): string | null {
  const rules: string[] = [];
  if (/\bTCP\b|\bUDP\b/iu.test(userText)) {
    rules.push("TCP/UDP：UDP 协议本身不提供拥塞控制，但应用可以在上层实现；TCP 的可靠传输不等于远端业务操作已经完成。");
  }
  if (/SQLite|WAL|数据库备份|数据库结构审计/iu.test(userText)) {
    rules.push("SQLite/WAL：不要把活动数据库的普通文件复制说成可靠备份；优先使用 SQLite Online Backup API、VACUUM INTO 或一致性快照。WAL 相关限制和安全漏洞必须限定到官方明确说明的版本范围。只读审计不得暗中执行 VACUUM、迁移或写入操作。");
  }
  if (/\bHTTP\s*(?:502|504)\b|502|504|网关错误/iu.test(userText)) {
    rules.push("HTTP 网关状态：502 通常表示网关收到无效上游响应或连接异常；504 表示等待上游响应超时。实际代理可能按配置映射错误，必须结合网关与上游日志，不能只凭状态码断定根因。");
  }
  if (/幂等|\bPOST\b/iu.test(userText)) {
    rules.push("HTTP 幂等性：HTTP 方法语义不保证 POST 幂等，但具体 API 可以通过幂等键、去重表或业务约束实现幂等；必须区分协议默认语义与具体端点契约。");
  }
  if (/healthcheck|健康检查|健康检查.*Compose|Compose.*健康检查/iu.test(userText)) {
    rules.push("容器健康检查：只能证明配置的检查命令在该时刻满足其条件，不自动证明反向代理、外部依赖、完整业务链路或用户请求都可用；Compose/Engine 行为应注明版本与具体配置。");
  }
  if (/CPU|内存|磁盘 I\/O|磁盘IO|低功耗|资源瓶颈/iu.test(userText)) {
    rules.push("资源规划：CPU、内存和磁盘 I/O 都能通过限流、并发控制、缓存、排队、swap 或容量规划缓解，但各有吞吐、延迟和稳定性代价；不要称某一资源是唯一无法缓解的资源。");
  }
  if (/向量检索|全文检索|BM25|\bFTS\b/iu.test(userText)) {
    rules.push("检索比较：全文检索不等于纯字面精确匹配；分词、词干、同义词、字段权重和查询扩展都会影响召回与排序。BM25 是排序函数，不是所有全文检索系统的完整定义。");
  }
  if (/exactly.once|at.least.once|消息队列|恰好一次|至少一次/iu.test(userText)) {
    rules.push("消息投递语义：说明 exactly-once 的系统边界、事务范围、去重键、消费者副作用和外部系统边界；避免“物理上不可能”或“只是营销词”等绝对化判断。");
  }
  if (/OAuth|access token|refresh token/iu.test(userText)) {
    rules.push("OAuth Token：refresh token 用于授权服务器换取新的 token，不能直接当作资源 API 的 access token；但其可换取权限可能受 scope、resource、client 和授权服务器策略约束，不能说它完全不携带任何权限边界。");
  }
  if (/MIT|Apache.?2\.0|GPL.?3\.0|许可证|开源许可/iu.test(userText)) {
    rules.push("软件许可证：区分修改、组合/链接、分发和网络提供服务等行为；不要把 GPL 的衍生作品范围或兼容性简化成“整个项目必然都要 GPL”。具体结论取决于作品关系和分发方式，法律边界不确定时明确说明。");
  }
  if (/相关性|因果性|巧合|因果关系/iu.test(userText)) {
    rules.push("因果分析：不要把“默认接受巧合”或“默认接受因果”当作普遍规则；结合先验概率、研究设计、时间顺序、混杂因素、机制和反事实证据判断。");
  }
  if (/Schema|schema 校验|参数校验|工具参数/iu.test(userText)) {
    rules.push("工具参数校验：只有在执行器调用前完成的校验才能支持“工具未执行”；若校验层级不明、工具已进入执行器或状态未知，不能断言没有副作用，应核对调用日志与执行状态。");
  }
  if (/记忆候选|偏好候选|记忆检索|记忆命中|memory candidate/iu.test(userText)) {
    rules.push("记忆归因：只把用户明确表达或可追溯的重复行为归为用户偏好候选；不要把模型自己的回答风格、推测或单次行为写成用户偏好。声称用户曾确认某条记忆，必须有对应历史来源。");
  }
  if (/仓库工具|GitHub 工具|当前工具|PR|Pull Request|仓库操作/iu.test(userText)) {
    rules.push("环境能力声明：是否能读取仓库、创建分支、提交、合并或发布，必须以本轮实际可用工具、授权和执行结果为准；不得根据过去某轮的工具状态宣称当前没有工具，也不得把计划写成已执行。");
  }
  if (rules.length === 0) return null;
  return [
    "本轮技术精度约束（适用时必须遵守）：",
    ...rules.map(rule => "- " + rule),
    "避免绝对化措辞；明确区分协议语义、具体实现、配置行为和已观察证据。"
  ].join("\n");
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
  const lines = [
    ...(warnings.length > 0
      ? ["**部署前有几项需要确认：**", ...warnings.map(item => "- " + item)]
      : []),
    "我没有连接目标 Docker Engine，也没有在你的主机上执行校验；部署前请运行 `docker compose config -q`，再检查变量展开和最终配置。"
  ];
  return "\n\n" + lines.join("\n");
}
