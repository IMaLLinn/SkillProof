# SkillProof v2.0 API 契约

关联任务：Issue #80（沿用 T01/Issue #3 的契约）。核对日期：2026-12-03。

实现基线：标签 `v2.0`，提交 `fe0905aab4484a2a950f533a1d686d9709156726`。本次工作分支基于 `25b8a85`，其 `backend/app` 与该标签一致。状态：代码与已有测试核对稿，待王绥源确认示例可用于设计成功、错误用例，待成员 Review。

这里的 v2.0 是交付版本，不新增 `/api/v2` 前缀，也不修改现有 `modelVersion`、蓝图版本或 OpenAPI 中仍为 `0.1.0-alpha` 的应用元数据。

## 1. 范围与使用方式

本契约覆盖认证、四岗位目录、测评与报告、历史复测、学习建议、错题本、错题重练及同岗位群体对比，并记录已实现的群体基线管理接口。其他后台管理、改密和找回密码不在本次范围。

本文定义 v2.0 调用方依赖的路径、认证方式和最小字段；接口可返回契约允许的额外字段。示例中的账号、标识和分数仅用于说明，不是真实用户或测试记录。

已实现健康检查、认证、岗位查询、T06 测评创建、获取、答案保存与提交，以及 T07 评分与结果读取。第 5 节和第 6 节的测评路由均已注册。

当前 `backend`（后端开发）、`frontend`（前端开发）、`algorithm`（算法方向）、`qa`（测试开发）均开放。调用方仍以目录返回的 `enabled` 为准，测评创建使用相同配置。

## 2. 通用约定与认证

- 接口统一以 `/api` 开头；有请求体时使用 `Content-Type: application/json`。
- 注册和登录成功后，服务器创建会话，通过 `Set-Cookie` 设置HttpOnly、SameSite=Strict Cookie。HTTPS生产环境启用Secure；本地 HTTP 不启用 Secure；Vite 页面通常为 `http://localhost:5173`，后端允许的 Origin 应匹配浏览器页面地址，见第 10 节。
- 会话凭据由浏览器保存，不放入localStorage，也不通过JSON返回。前端请求使用 `credentials: 'include'`。
- 注册、登录、当前用户响应中的 `csrfToken` 保存在前端内存；已认证的 `POST/PUT/PATCH/DELETE` 写请求须携带 `X-CSRF-Token`。注册和登录不需要已有CSRF Token，但仍接受服务端Origin检查。
- 页面刷新后调用 `GET /api/auth/me`，恢复用户信息和CSRF Token。未登录或会话过期返回 401。首次访客会话探测的 401 不应强制将注册页跳转为登录页；访问受保护功能或已登录会话失效时再按页面流程引导登录。
- 会话自签发起固定有效期为24小时，当前实现不会因普通请求自动续期。
- 退出删除当前服务端会话并清除Cookie；前端同时清除用户信息和CSRF Token。其他设备的独立会话不因此注销。会话已过期时退出可能返回401，前端仍清除本地状态。
- 邮箱作为登录标识，去除首尾空白并转小写；邮箱未经验证，没有SMTP或邮件验证服务。
- 用户和测评ID为不透明UUID字符串。岗位ID为 `backend`、`frontend`、`algorithm`、`qa`，开放情况以 `enabled` 为准。报告ID与对应测评ID相同。
- 时间采用UTC ISO 8601字符串；测评状态为 `in_progress` 或 `submitted`。
- 私有测评与报告只能由所属用户访问；返回题目使用字段白名单，进行中不得返回正确答案、解析或其他内部字段。`answers` 仅表示用户自己的已保存选择。

## 3. 注册、登录、当前用户与退出

### POST /api/auth/register

必要输入：`email`、`name`、`password`。姓名去除首尾空白后为1–50个可显示字符；密码为15–128个字符、最多512字节，不能全为空白。

```json
{"email":"demo@example.com","name":"示例用户","password":"Example-password-2026"}
```

成功返回201，同时建立登录会话。以下Auth结构也用于登录和当前用户响应：

```json
{
  "user": {"id":"11111111-1111-4111-8111-111111111111","email":"demo@example.com","name":"示例用户"},
  "csrfToken":"example-csrf-token"
}
```

`user` 用于当前用户显示，`csrfToken` 用于认证写请求。响应不得含密码或密码哈希。重复邮箱返回409。

### POST /api/auth/login

必要输入：邮箱与密码。

```json
{"email":"demo@example.com","password":"Example-password-2026"}
```

成功返回200，响应同上面的Auth示例，并设置会话Cookie。邮箱不存在或密码错误统一返回401，不区分账号是否存在。

### GET /api/auth/me

无请求体，浏览器携带会话Cookie。成功返回200，响应同Auth示例；无有效会话返回401。

### POST /api/auth/logout

无请求体，需要会话Cookie和 `X-CSRF-Token`。成功返回200：

```json
{"ok":true}
```

## 4. 岗位与能力树

### GET /api/catalog

无需登录，无请求体。成功返回200。`roles` 支持岗位卡片展示与选择，`topics` 支持按维度展示知识点，`dimensions` 提供六维名称和说明。

下面仅展示后端岗位，且知识点名称数组为节选，不表示完整当前目录。目录提供六维 `weights`（整数百分比，总和为 100）。`topics` 延用按维度分组的知识点名称。前端开发、算法方向和测试开发另提供按维度分组的 `topicIds`，对应共享的 `ability-tree.json`。后端开发沿用全题库抽题，`topicIds` 为 `null`。未开放岗位的 `topics` 为 `{}`，且不能创建测评。

```json
{
  "roles": [
    {
      "id": "backend",
      "name": "后端开发",
      "description": "关注数据库、服务端程序与可靠接口",
      "enabled": true,
      "weights": {"programming": 20, "algorithms": 20, "database": 25, "network": 15, "os": 10, "software": 10},
      "topicIds": null,
      "topics": {
        "programming": [
          "队列与先进先出",
          "输入校验与边界",
          "引用与可变对象",
          "异常与资源释放",
          "金额表示与数值精度",
          "哈希键与相等关系",
          "嵌套数据的隔离"
        ],
        "algorithms": [
          "二分查找的前提",
          "时间复杂度分析",
          "哈希集合与去重",
          "无权图最短路径",
          "有序序列合并",
          "流式 Top-K",
          "有向图环检测"
        ],
        "database": [
          "SQL 查询与过滤",
          "主键与外键约束",
          "事务原子性",
          "LEFT JOIN 与过滤位置",
          "索引与执行计划",
          "乐观并发控制",
          "事务 Outbox 与重复投递"
        ],
        "network": [
          "HTTP 内容类型",
          "TCP 字节流与消息边界",
          "HTTP 创建资源响应",
          "HTTP 条件请求与 ETag",
          "超时与安全重试",
          "反向代理与转发头信任",
          "Cookie 会话、CSRF 与对象授权"
        ],
        "os": [
          "进程地址空间",
          "线程共享与私有资源",
          "共享计数器与临界区",
          "阻塞 I/O 与事件循环",
          "多锁与死锁风险",
          "条件变量与谓词重检",
          "有界缓冲区与信号量"
        ],
        "software": [
          "单元测试与外部依赖",
          "日志与敏感信息",
          "幂等请求的验收测试",
          "版本控制与冲突处理",
          "持续集成与依赖锁定",
          "兼容性数据库迁移",
          "至少一次投递与消费幂等"
        ]
      }
    }
  ],
  "dimensions": [
    {
      "id": "programming",
      "name": "程序设计",
      "description": "程序语义、数据结构基础与代码理解"
    },
    {
      "id": "algorithms",
      "name": "算法基础",
      "description": "复杂度、搜索排序与算法策略"
    },
    {
      "id": "database",
      "name": "数据库",
      "description": "关系建模、SQL、事务与索引"
    },
    {
      "id": "network",
      "name": "计算机网络",
      "description": "协议、HTTP、可靠传输与网络基础"
    },
    {
      "id": "os",
      "name": "操作系统",
      "description": "进程、并发、内存与文件管理"
    },
    {
      "id": "software",
      "name": "软件工程",
      "description": "需求、测试、版本控制与工程实践"
    }
  ]
}
```

## 5. 创建、获取和保存测评

本节接口均需登录；写请求还需CSRF Token。

### POST /api/attempts

必要输入为开放岗位ID：

```json
{"roleId":"backend"}
```

成功返回200。新卷采用 `adaptive-18-hard-max3-v2`，每维3题，共18题。每维先取1道简单题和1道中等题，在最多3个不同维度各取1道困难题，其他维度补1道简单题。目标为9易、6中、3难。仅抽取岗位允许的已发布题。无法满足最低配额时返回503，岗位不存在或关闭时返回422。下方仅展示一题。

```json
{
  "id":"22222222-2222-4222-8222-222222222222",
  "roleId":"backend",
  "roleName":"后端开发",
  "status":"in_progress",
  "createdAt":"2026-10-31T07:50:00Z",
  "submittedAt":null,
  "questionCount":18,
  "answeredCount":0,
  "answersVersion":0,
  "questions":[{
    "id":"example-question-01",
    "dimension":"database",
    "type":"single",
    "stem":"以下哪条语句用于查询数据？",
    "options":[{"id":"A","text":"SELECT"},{"id":"B","text":"INSERT"},{"id":"C","text":"UPDATE"},{"id":"D","text":"DELETE"}]
  }],
  "answers":{},
  "uncertainMarks":[]
}
```

题目 `type` 为 `single` 或 `multiple`，选项ID为字符串。前端使用题目ID保存选择，不能提交或自行决定分数。

数据库约束同一用户最多一个进行中测评。再次为相同岗位创建时返回已有测评，继续使用原题目快照。切换到其他开放岗位时返回 409。

### GET /api/attempts/history

仅返回当前用户的测评，包含进行中及已提交记录。支持可选参数 `roleId` 和 `status`（`in_progress` 或 `submitted`）。按 `createdAt` 降序排列，同一创建时间按 `id` 降序排列。v2.0 及现有前端调用不传分页参数，仍返回全部匹配记录，仅包含 `items`。

**#112 分页扩展**（v2.0 之后）。传入任一分页参数即启用分页。需要登录，无请求体。

| 查询参数 | 整数范围 | 分页时省略该参数 |
| --- | --- | --- |
| `limit` | 1–100 | 20 |
| `offset` | 0–9223372036854775807 | 0 |

先按当前用户、岗位和状态筛选，再按上述顺序跳过 `offset` 条，最多取 `limit` 条。`total` 是分页前的匹配总数。一次响应的总数和记录来自同一数据库快照。跨请求若新增或删除记录，偏移位置可能变化，建议刷新首屏。非法参数返回 422，错误字段为 `query.limit` 或 `query.offset`。

例如本人有 3 条后端开发已提交记录，`GET /api/attempts/history?roleId=backend&status=submitted&limit=10&offset=10` 返回 200，越界页仍保留总数。

```json
{"items":[],"total":3,"limit":10,"offset":10}
```

- 返回 `200` 和 `{"items":[...]}`，无匹配记录时 `items` 为空数组，未登录返回 `401`，状态参数无效时返回 `422`。
- 每条记录包含 `id`、`roleId`、`roleName`、`status`、`createdAt`、`submittedAt`、`reportId`、`score`、`dimensions`、`modelVersion`、`questionBankVersion`、`blueprintVersion` 和 `reusedQuestionCount`。
- 进行中记录的 `submittedAt`、`reportId`、`score` 和 `dimensions` 为 `null`。已提交记录的报告沿用测评 ID，分数与六维摘要来自第 6 节的报告快照。快照或分数摘要损坏时，该条的 `score` 和 `dimensions` 为 `null`，列表仍返回其他记录。单条测评或报告不存在或不属于本人时返回 `404`。 单独打开快照或分数摘要损坏的报告时返回 `500`。
- 新测评在抽题时保存已同步的题库版本。迁移前的旧记录返回 `questionBankVersion: null`。评分规则、抽题版本和重复题数量均取当前这条测评的保存值。

复测复用 `POST /api/attempts`。没有进行中测评时创建新 ID，历史答案和报告可继续查询。进行中记录可通过 `GET /api/attempts/{id}` 恢复。

对比时选择同一岗位、已提交且六维分数完整的两条记录，按维度 ID 对应，差值为后一次减前一次。题库版本变化时提示可能的知识点覆盖差异，版本未知时标明未知。评分或抽题规则不兼容时不展示直接差值。重复题可能影响得分，分数变化仅用于知识自查。

### GET /api/attempts/{id}

路径参数为测评ID，无请求体。成功返回200，结构同创建响应，包含最新状态及已保存答案，支持刷新恢复。已提交测评的状态为 `submitted`；结果通过第6节接口获取。

### PUT /api/attempts/{id}/answers

必要输入 `expectedVersion` 和 `answers`，可选输入 `uncertainMarks`。`expectedVersion` 是最近一次创建、获取或保存响应的 `answersVersion`，必须为非负整数；`answers` 的键为本次测评题目ID，值为所选选项ID数组；`uncertainMarks` 为本次测评中标记为不确定的题目ID数组（不能重复，全部题目ID必须属于本次测评，传入 `[]` 表示清空不确定标记；省略 `uncertainMarks` 时保留服务端已有不确定标记不变，兼容旧调用方）：

```json
{"expectedVersion":0,"answers":{"example-question-01":["A"]},"uncertainMarks":["example-question-01"]}
```

成功返回200，结构同创建响应；对应字段变为：

```json
{"answersVersion":1,"answeredCount":1,"answers":{"example-question-01":["A"]},"uncertainMarks":["example-question-01"]}
```

上面仅展示变化字段。T06 将本次传入答案合并到已保存答案，未传题目保留；传空数组表示清除该题答案。传入 `uncertainMarks` 时按本次测评原题序覆盖保存不确定标记列表。题目必须属于本次测评，选项必须存在，单选题最多一个选项。已提交测评不可修改答案或不确定标记。

服务端在同一 `BEGIN IMMEDIATE` 事务内检查状态与答案版本、合并答案、更新不确定标记并将版本加一。每次成功保存（包括空对象、相同答案或仅修改不确定标记）均递增版本。版本不一致返回 409：

```json
{"detail":{"code":"answers_version_conflict","message":"答案版本已更新，请同步后重新保存"}}
```

冲突不会改动答案、不确定标记或版本。客户端应仅提交本地实际修改过的题目（包括主动清空的空数组），不重复携带未改动题目；遇到 409 后重新 GET 最新状态与版本，自动同步其他端对非冲突题的更新，并对同题冲突明确提示双方选择，由用户选择采用其他端答案或确认覆盖保存，禁止静默覆盖其他端已保存答案。标记修改以本地编辑前状态为基线，在同步最新版本后只保留本地实际修改的标记并合并其他端的变更。不能把冲突、超时或取消当成保存成功。保存响应丢失后，只有 GET 返回的版本已前进且答案与本地发送结果完全一致、且无其他端并发改动时，才可确认该选择已保存；否则保留未确认或冲突提示。在写入结果尚未确认期间保留用户最新的答案与不确定标记修改，即使用户恢复为此前获取的服务端状态。前端不自动循环重试，用户可手动恢复。已提交状态的 409 仍使用原字符串错误，GET 确认 submitted 后进入报告。

调用方缺少 `expectedVersion` 返回 422。旧记录由迁移补初值 0，保留原答案与报告；调用方必须先读取版本，不能自行推测当前版本。

## 6. 提交与结果查询

### POST /api/attempts/{id}/submit

此接口由 T06 实现。需要登录和 CSRF Token，提交服务器已保存的答案。全部题目须已作答，否则返回 422。

为消除“保存成功后、交卷前另一端修改答案”的竞争窗口，支持在请求体中携带用户确认的 `expectedVersion`（严格非负整数）：

```json
{"expectedVersion":1}
```

- **新版调用方**：须等待保存成功并确认版本后，在请求体携带 `{"expectedVersion": answersVersion}` 提交。若服务端当前 `answersVersion` 与 `expectedVersion` 不一致，事务不评分、不改变测评状态，返回 409：

```json
{"detail":{"code":"answers_version_conflict","message":"答案版本已更新，请同步确认最新答案后再提交"}}
```

  客户端收到 409 后应重新 GET 最新状态与版本，同步并提示其他端的变更内容，保存或放弃其他本地修改后仍须保留核对要求，待用户明确确认后再提交。
- **兼容策略**：为兼容既有无请求体调用方，完全不传请求体时沿用旧行为（直接提交服务端当前已保存答案）；若传了 JSON 请求体，则必须提供合法的非负整数 `expectedVersion` 且拒绝未知字段，否则返回 422。

成功返回 200，结构同下方 Result 示例；测评转为 `submitted`。结果与错题快照在同一事务内基于同一份已确认答案生成并保存，后续题库修改不得改变已提交结果。重复提交（无论携带原版本、最新版本号或不传请求体）须返回原结果，不重新评分；状态、时间与报告须在同一事务内保存，接入示例见 [scoring.md](scoring.md)。

### GET /api/attempts/{id}/review

仅登录用户可回看本人已提交的测评。未登录返回 401，测评不存在或属于其他账号返回 404，本人测评尚未提交返回 409。

成功返回 200，`questions` 按当次测评的原题序排列，内容来自保存的题目与答案快照。`selected` 和 `correct` 是选项 ID 数组，`isCorrect` 表示两组 ID 的集合完全相等，`isUncertain` 表示该题在本次测评提交前是否被标记为不确定（迁移前的历史已提交记录默认为 `false`）。旧快照缺少解析时，`explanation` 为 `null`。下方仅展示一题。

```json
{
  "id": "attempt-id",
  "questions": [
    {
      "id": "database-01",
      "dimension": "database",
      "type": "multiple",
      "stem": "哪些操作可以结束当前事务？",
      "options": [{"id": "A", "text": "COMMIT"}, {"id": "B", "text": "ROLLBACK"}, {"id": "C", "text": "SELECT"}],
      "selected": ["A"],
      "correct": ["A", "B"],
      "isCorrect": false,
      "isUncertain": true,
      "explanation": "COMMIT 提交事务，ROLLBACK 回滚事务。"
    }
  ]
}
```

### GET /api/reports/{id}

需要登录，路径参数为测评ID，无请求体。成功返回200：

```json
{
  "id":"22222222-2222-4222-8222-222222222222",
  "roleId":"backend",
  "roleName":"后端开发",
  "createdAt":"2026-10-31T07:50:00Z",
  "submittedAt":"2026-10-31T08:00:00Z",
  "score":50,
  "correctCount":9,
  "questionCount":18,
  "modelVersion":"difficulty-1-2-3-v2",
  "dimensions":[
    {"id":"programming","name":"程序设计","score":100,"correct":3,"total":3},
    {"id":"algorithms","name":"算法基础","score":0,"correct":0,"total":3},
    {"id":"database","name":"数据库","score":100,"correct":3,"total":3},
    {"id":"network","name":"计算机网络","score":0,"correct":0,"total":3},
    {"id":"os","name":"操作系统","score":100,"correct":3,"total":3},
    {"id":"software","name":"软件工程","score":0,"correct":0,"total":3}
  ],
  "weakDimensions":[
    {"id":"algorithms","name":"算法基础","score":0,"correct":0,"total":3},
    {"id":"network","name":"计算机网络","score":0,"correct":0,"total":3},
    {"id":"software","name":"软件工程","score":0,"correct":0,"total":3}
  ]
}
```

`dimensions` 恰好包含六个固定维度，前端按ID对应展示，不依赖数组位置；`score` 是0–100的数值，用于六维图和分数展示。尚未提交的测评查询结果返回409。

新卷简单、中等、困难题权重分别为1、2、3，难度读取服务端测评快照。后端开发的综合分为答对题目权重之和 / 全部题目权重之和 × 100。前端开发、算法方向和测试开发先按难度计算每维得分比例，再乘以测评快照中该维的岗位权重百分数，最后将六维结果相加。维度展示分为该维度答对题数 / 该维度实际题数 × 100。分数按四舍五入保留两位小数。薄弱项包括所有未满分维度，按未舍入的维度展示分升序排列，并列按六维顺序。历史报告按保存的版本与快照读取。详细规则见 [scoring.md](scoring.md)。

### GET /api/reports/{id}/recommendations

仅限本人已提交报告。按测评快照中的题号、版本及知识点匹配错题。

返回 `wrongCount`、`matchedWrongCount`、`unmatchedQuestionNumbers` 和 `items`。`wrongCount` 为 0 表示全部答对；`wrongCount > 0` 时，`matchedWrongCount` 为已匹配到至少一条学习资料的错题数，`unmatchedQuestionNumbers` 为从 1 开始升序排列、暂未匹配到学习资料的错题题号数组（例如题目暂无对应资料或题库版本已变化）。当存在未匹配错题时，接口不以同维度无关资料替代，前端须明确说明原因并提供查看本次错题解析和进入错题本的入口。`items` 按考点（`topicId`）聚合同一考点的资料，每项保留维度 `id`、`name`、`description` 和 `resources`，同一维度可对应多个考点。考点按命中的去重错题数降序、最早错题题号升序排列，组内资料按各自命中错题数降序、最早错题题号升序排列。每条资源含 `topicId`、`topic`、`title`、`summary`、`source`、`url` 及该资料命中的从 1 开始的 `questionNumbers`。前端默认展示前三个考点，其余在末尾展开，标题汇总组内去重后的题号，多条资料时分别显示各自的关联题号。练习题须在本考点的候选清单内且与错题的 `topicId` 一致。无合适题目时仅展示资料。可选 `practice` 仅含 `id`、`version`、`dimension`、`type`、`stem` 和 `options`，排除本卷和本人进行中测评的题目，同一次推荐响应内不重复分配练习题。

### POST /api/reports/{id}/recommendations/practice

登录并携带CSRF令牌，提交questionId、version和单选项selected。校验推荐资格后返回isCorrect、correct和explanation。题目失效返回409，非法选项返回422。仅核对后按用户和题号去重登记，不修改原报告或错题本。复测在每个岗位允许的维度和难度内优先抽取未测且未练的题，数量不足时复用旧题。reusedQuestionCount仍只统计历史测评重复题。

未登录返回 401，测评不存在或不属于当前用户返回 404，未提交返回 409，报告快照无效返回 500，资源不可读或格式无效返回 503。结果页单独加载此接口，测评提交和报告查询可独立使用。

## 7. 基本错误表达

错误统一包含 `detail`，可以是字符串或包含 `message` 的对象。前端先读取字符串，否则读取 `detail.message`。

| 状态码 | 基本含义 |
| --- | --- |
| 401 | 未登录、会话过期或登录凭据错误 |
| 403 | 无权限、CSRF校验失败或跨站请求被拒绝 |
| 404 | 岗位不存在，或私有测评、报告、错题不存在或不属于当前用户 |
| 409 | 重复邮箱、答案版本冲突、重练 requestId 冲突或当前状态不允许操作 |
| 422 | 输入字段、筛选值、答案或群体配置无效 |
| 429 | 注册或登录过于频繁，响应含 Retry-After |
| 500 | 保存的报告无法解析等服务端异常 |
| 503 | 数据服务不可用、题库或可用配额异常 |

```json
{"detail":"请先登录"}
```

```json
{"detail":"请求校验失败，请刷新后重试"}
```

```json
{"detail":{"message":"输入内容不符合要求","errors":[{"field":"body.email","message":"请输入有效的电子邮箱地址"}]}}
```

不在错误信息中回显密码或其他敏感输入。本表不是完整错误清单，前端对其他非成功响应仍需提供通用失败提示。

## 8. 契约维护与确认时点

| 时点 | 责任与交付 |
| --- | --- |
| 阶段开始、开发与 QA 开工前 | 冯皙丹整理新增或变化的接口、示例、状态码和受影响调用方；开发与 QA 在 Issue/PR 中确认同一版契约及提交号，再据此并行实现和编写单元测试 |
| 阶段开发中 | 接口实现者主动告知字段、路径、鉴权或行为变化及兼容影响；冯皙丹集中更新本文件和示例，相关开发与 QA 同步代码和测试。对应功能 PR 关联文档变更；采用独立文档 PR 时互相链接并协调合并，不留下无记录的差异 |
| 阶段结束 | 冯皙丹按实际合入提交或发布标签，逐项核对路由、字段、测试与示例；开发与 QA 复核，记录完成项和待解决差异 |

本轮由王绥源核对第 11.5 节的成功及错误示例，确认能否据此设计两条用例。确认意见、所核对提交和必要修订保存在 #80 的 PR 中；在收到意见前不标记为已确认。其他成员完成 Review 后合并。本契约可随协商演进，不因正常变更反复重开已完成的 T01。

## 9. 题库内容与快照

核对基线的 `backend/app/content/manifest.json` 为题库 `0.1.6`，共 548 道题，包括原有 42 道和 #64 新增的 506 道，均为 published。具体数量与状态以后续版本清单和内容文件为准，不作为接口中固定数组长度。

当前蓝图仍为六维各 2 easy + 1 medium；hard 题可以存在于题库，但不进入当前蓝图。进行中测评返回公开字段，不返回正确答案、解析、来源和审核元数据。已提交错题的详情可以向本人展示对应快照的答案、解析和来源，用于复习；这与进行中测评的保密边界不同。

参见 [能力树](ability-tree.md)、[题库数据与接入约定](question-bank-contract.md)、[错题本说明](wrongbook.md)。历史报告读取保存的结果，重练不会改写原报告。

## 10. 本地接入

浏览器使用 `http://localhost:5173`，Vite 将 `/api` 代理到 `http://127.0.0.1:8000`（`changeOrigin: false`）。浏览器页面地址保持一致，后端 `SKILLPROOF_ORIGIN` 配置为该页面地址；代理目标的 127.0.0.1 不代表浏览器 Origin。保留 Host、Origin、CSRF 校验，生产 HTTPS 启用 Secure Cookie。

在已安装依赖的 Python 环境中，从仓库根目录启动：

```bash
export SKILLPROOF_ENV=development
export SKILLPROOF_ORIGIN=http://localhost:5173
export SKILLPROOF_COOKIE_SECURE=0
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

该命令读取进程环境，不自动加载 `.env`。另一个终端进入 `frontend` 执行 `npm run dev`。如使用后端同源页面或更换端口，同步调整允许的 Origin。`GET /api/health` 无需登录，返回 `200` 与 `{"Status":"ok"}`。

## 11. 错题本与重练

本节全部接口需要有效会话 Cookie；PUT、PATCH、POST 还需 `X-CSRF-Token`。无会话返回 401，CSRF 或来源校验失败返回 403。列表和详情仅涉及当前用户；他人的错题与不存在的错题都返回 404。请求体拒绝未声明字段。

只有成功提交测评才收集错题；以测评中的题目快照保存。同一原题在不同测评中答错可以产生不同错题记录。旧版本已提交记录不会仅因迁移自动补录错题。

### 11.1 GET /api/wrong-questions

无请求体。查询参数：

| 参数 | 约定 |
| --- | --- |
| roleId | 可选岗位 ID，最长 64 字符；未知值返回空匹配，不是 404 |
| dimension | 可选六维 ID，最长 64 字符；未知维度返回 422 |
| topicId | 可选知识点 ID，最长 128 字符；无匹配返回空列表 |
| status | review（默认）、mastered、all |
| limit | 整数，默认 20，范围 1–100 |
| offset | 整数，默认 0，最小 0 |

成功 200：`items` 为错题摘要数组；`total` 为筛选后总数，`limit`、`offset` 为当前分页；`counts` 包含 all/review/mastered 三个数量，统计当前用户全部错题，不受本次筛选影响。`filters` 合并开放岗位的已发布题目分类和当前用户的历史错题分类，每项含 `roleId`、`roleName`、`dimension`、`dimensionName`、`topicId`、`topic`。

摘要字段：`id`（错题记录 ID）、`attemptId`、`roleId`、`roleName`、`questionId`（原题 ID）、`dimension`、`dimensionName`、`topicId`、`topic`、`stem`、`type`、`questionVersion`、`collectedAt`、`mastered`、`masteryUpdatedAt`、`practiceCount`、`lastPractice`。未标记掌握时 `masteryUpdatedAt` 可为 null；无重练时 `lastPractice` 为 null，否则含 `isCorrect`、`createdAt`。

按 collectedAt 降序、id 降序排列。无匹配或 offset 超出范围时 items 为空；参数非法返回 422。无任何错题的响应示例：

```json
{"items":[],"total":0,"limit":20,"offset":0,"counts":{"all":0,"review":0,"mastered":0},"filters":[]}
```

### 11.2 GET /api/wrong-questions/{question_id}

路径参数虽然名为 question_id，实际使用列表中的错题记录 `id`，不能传原题 `questionId`。无请求体。成功 200 返回错题详情：摘要全部字段，加 `question`、`originalAnswer`、`practices`。

- question：保存的题目快照，含 id、dimension、topicId、topic、type、difficulty、stem、options、correct、explanation、sources、version；options 项为 id/text，sources 项为 title/url。
- originalAnswer：原测评中用户选择的选项 ID 数组。
- practices：按 createdAt、id 降序的重练记录数组；每项含 id、selected、isCorrect、createdAt，当前没有分页参数。

不存在或不属于本人返回 404：`{"detail":"错题不存在"}`。

### 11.3 PUT /api/wrong-questions/{question_id}

前端使用 PUT 设置掌握状态。旧客户端仍可向同一路径发送 PATCH，两种方法共用鉴权和校验逻辑。

必要请求：`{"mastered":true}` 或 `{"mastered":false}`。必须是 JSON 布尔值，字符串 `"true"` 无效。成功 200 返回完整错题详情。重复设置同一状态不更新时间；实际状态变化时更新 masteryUpdatedAt。非法输入返回 422，不存在或不属于本人返回 404。

### 11.4 POST /api/wrong-questions/{question_id}/practice

必要请求字段：

| 字段 | 约定 |
| --- | --- |
| requestId | UUID v4 字符串；每轮新练习生成新值，网络重试沿用原值 |
| selected | 1–4 个互不重复的 A/B/C/D；必须属于快照选项，单选只能有一个 |

成功 200：`{"result": Practice, "item": WrongDetail}`。Practice 含 `id`、`selected`（排序后）、`isCorrect`、`createdAt`；WrongDetail 为第 11.2 节完整详情。

按错题快照判分，单选和多选都要求选项集合完全一致，多选漏选、错选不得分；答案合法但答错仍返回 200 和 isCorrect=false。不会修改原测评、报告或自动设置 mastered。

同一用户、同一错题、相同 requestId 和相同选项集合重试时，复用原 result，不增加次数；item 返回最新详情，不能假设整个响应永久相同。同一编号改为另一组合法选项返回 409。非法 UUID、空数组、重复选项、单选多选或不存在的选项返回 422；不存在或不属于本人返回 404。输入校验可能先于重试冲突检查。

### 11.5 代表性请求与响应：供开发和 QA 确认

前提：已登录且持有有效 CSRF Token；本人有下例错题记录，快照为多选，正确集合为 A/C，原答案为 A；尚无重练记录且未标记掌握。以下 ID、题干和时间为构造示例，并非线上数据。

```http
POST /api/wrong-questions/33333333-3333-4333-8333-333333333333/practice
Content-Type: application/json
Cookie: skillproof_session=<有效会话>
X-CSRF-Token: <当前会话的csrfToken>

{"requestId":"44444444-4444-4444-8444-444444444444","selected":["C","A"]}
```

成功 200（完整响应示例）：

```json
{
  "result": {
    "id": "55555555-5555-4555-8555-555555555555",
    "selected": [
      "A",
      "C"
    ],
    "isCorrect": true,
    "createdAt": "2026-12-03T02:00:00Z"
  },
  "item": {
    "id": "33333333-3333-4333-8333-333333333333",
    "attemptId": "22222222-2222-4222-8222-222222222222",
    "roleId": "backend",
    "roleName": "后端开发",
    "questionId": "example-multiple-01",
    "dimension": "database",
    "dimensionName": "数据库",
    "topicId": "database.sql-filter",
    "topic": "SQL 查询与过滤",
    "stem": "哪些查询会筛选出满足条件的记录？",
    "type": "multiple",
    "questionVersion": 1,
    "collectedAt": "2026-12-03T01:00:00Z",
    "mastered": false,
    "masteryUpdatedAt": null,
    "practiceCount": 1,
    "lastPractice": {
      "isCorrect": true,
      "createdAt": "2026-12-03T02:00:00Z"
    },
    "question": {
      "id": "example-multiple-01",
      "dimension": "database",
      "topicId": "database.sql-filter",
      "topic": "SQL 查询与过滤",
      "type": "multiple",
      "difficulty": "medium",
      "stem": "哪些查询会筛选出满足条件的记录？",
      "options": [
        {
          "id": "A",
          "text": "SELECT * FROM users WHERE active = 1"
        },
        {
          "id": "B",
          "text": "SELECT * FROM users"
        },
        {
          "id": "C",
          "text": "SELECT * FROM users WHERE age >= 18"
        },
        {
          "id": "D",
          "text": "SELECT COUNT(*) FROM users"
        }
      ],
      "correct": [
        "A",
        "C"
      ],
      "explanation": "A 和 C 使用 WHERE 条件筛选记录。",
      "sources": [
        {
          "title": "SQL 示例说明",
          "url": "https://example.com/sql"
        }
      ],
      "version": 1
    },
    "originalAnswer": [
      "A"
    ],
    "practices": [
      {
        "id": "55555555-5555-4555-8555-555555555555",
        "selected": [
          "A",
          "C"
        ],
        "isCorrect": true,
        "createdAt": "2026-12-03T02:00:00Z"
      }
    ]
  }
}
```

在上述请求已成功之后，使用同一会话、同一路径、同一 requestId，改为另一组合法选项：

```json
{"requestId":"44444444-4444-4444-8444-444444444444","selected":["B"]}
```

返回 409：

```json
{"detail":"本次练习已提交，请开始新一轮重练"}
```

QA 可据此设计成功用例（200、isCorrect=true、次数为 1、mastered=false）和冲突用例（409、次数仍为 1、原报告不变）。沿用本例同一 requestId 重试 A/C 仍成功，复用原 result，practiceCount 保持 1；换新 requestId 才开始新一轮并增加次数。已有测试先用另一 requestId 答错一次，再用新 requestId 答对一次，因此重试前后 practiceCount 均为 2，并非重试导致从 1 增为 2。对应已有测试为 `WrongbookTests.test_practice_exact_sets_idempotency_and_no_report_changes`。王绥源的可用性确认待记录于 PR，不能以已有测试代替其 Review。

## 12. 同岗位群体对比

### 12.1 GET /api/roles/{role_id}/population

需要登录，无请求体、不要求 CSRF。role_id 为四岗位标识之一。成功 200；未登录 401、未知岗位 404、数据库不可用 503。

返回字段：

| 字段 | 含义 |
| --- | --- |
| roleId | 查询岗位 |
| sampleCount | 参与汇总的用户数，不是测评次数；不含预设权重 |
| vector | 六维 ID 到 0–100 数值的映射，供与个人六维图叠加 |
| preset | 六维预设参考值；未配置时均为 50 |
| weight | 预设参考值的权重，未配置时为 0，不是真实样本人数 |
| source | preset：无有效样本；samples：有样本且 weight=0；weighted：有样本且 weight>0 |
| updatedAt | 本次汇总刷新的 UTC 时间，不是最后一次测评时间 |

每次查询会刷新汇总。仅按同岗位筛选已提交测评，以 submittedAt、createdAt、id 降序选择每个用户最近一份有效报告；最新报告无效时可使用更早有效报告。有效报告要求 id、roleId 匹配、六维完整且分数有限并处于 0–100。复测不重复增加用户数，当前用户也可计入。响应不返回参与者身份、个人答案或报告明细。

有 n 个有效用户时，每维 `vector[d] = (weight * preset[d] + 用户该维得分之和) / (weight + n)`；无样本时直接返回 preset，包括 weight=0 的情况。当前没有最小样本量门槛，也没有按题库、蓝图或评分模型版本进一步分组。接口不承诺固定两位小数。预设值与小样本汇总仅供知识自查参考，不代表就业能力标准。

示例：无样本且未配置基线，返回 200：

```json
{
  "roleId":"frontend",
  "sampleCount":0,
  "vector":{"programming":50,"algorithms":50,"database":50,"network":50,"os":50,"software":50},
  "preset":{"programming":50,"algorithms":50,"database":50,"network":50,"os":50,"software":50},
  "weight":0,
  "source":"preset",
  "updatedAt":"2026-12-03T02:00:00Z"
}
```

同岗位两次个人历史结果对比仍使用第 5 节的历史与报告接口，由前端组合；本接口提供群体参考，不替代个人历史对比。

### 12.2 PUT /api/admin/roles/{role_id}/population

需要有效会话、当前用户角色为 admin，以及 X-CSRF-Token。注册接口不会创建管理员，本契约不提供自助提权接口。

必要输入：preset 恰好包含六个固定维度，每维有限数值 0–100；weight 为有限数值 0–1000000。拒绝额外字段。这是完整配置替换，不是局部 PATCH；当前未实现版本号或 If-Match 并发前置条件，不承诺 428。

```json
{
  "preset":{"programming":80,"algorithms":80,"database":80,"network":80,"os":80,"software":80},
  "weight":2
}
```

成功 200，返回第 12.1 节同一响应结构，立即按新配置刷新。如果当前只有一个有效用户且六维均为 20，则 sampleCount=1、weight=2、source=weighted、vector 六维均为 60。无样本时仍返回 preset。

常见错误：401 未登录；403 非管理员或 CSRF/来源校验失败；404 岗位不存在；422 维度缺失、多余维度、分数/权重越界或请求字段无效；503 数据服务不可用。对应已有测试见 `test_population.py`。

## 13. 本轮变更摘要与核对记录

- 将 T01 初稿说明校准为 v2.0 核对稿，修正四岗位开放状态、已发布题库及本地代理说明；保留仍适用的认证、测评、报告契约和版本标识。
- 补齐错题查询、掌握状态、重练的主要字段、鉴权、常见状态码及成功/冲突示例。
- 补齐群体查询、管理员预设配置、每用户最新有效报告的统计口径及无样本行为。
- 明确阶段前确认、阶段中实现者告知并集中更新、阶段末复核的维护责任。
- 本轮主要核对来源：`api_catalog.py`、`catalog.py`、`wrongbook.py`、`population.py`、`security.py`、`request_guard.py`、`main.py`；对应 `test_auth_catalog.py`、`test_wrongbook.py`、`test_population.py`。
- 2026-12-03 实际验证：Python 3.13.9，认证与目录、错题本、群体对比三个测试模块共 25 项通过；21 个 JSON 示例解析通过，相对文档链接存在，`git diff --check` 通过。本轮仅修改文档，未运行完整前后端回归。

```bash
PYTHONPATH=backend:backend/tests PYTHONDONTWRITEBYTECODE=1 python -m unittest test_auth_catalog test_wrongbook test_population -v
```

- 王绥源对代表性用例的确认及另一名成员的 Review 尚待完成；在 PR 中补充对应确认记录。
