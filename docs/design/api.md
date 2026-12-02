# Alpha最小API契约

关联任务：T01/Issue #3。状态：初稿，待前后端Review。

## 1. 范围与使用方式

本次契约覆盖注册登录、当前用户与退出、岗位和能力树查询、测评创建与获取、答案保存与提交、结果查询、历史测评与复测及学习建议。后台管理、改密和找回密码不在本次范围。

本文定义 Alpha 调用方依赖的路径、认证方式和最小字段；接口可返回契约允许的额外字段。示例中的账号、标识和分数仅用于说明，不是真实用户或测试记录。

已实现健康检查、认证、岗位查询、T06 测评创建、获取、答案保存与提交，以及 T07 评分与结果读取。第 5 节和第 6 节的测评路由均已注册。

T04 岗位接口按 T03 能力树提供开放状态：仅 `backend` 的 `enabled` 为 true，其他三个岗位为 false。测评创建使用相同的开放状态。

## 2. 通用约定与认证

-接口统一以 `/api` 开头；有请求体时使用 `Content-Type: application/json`。
-注册和登录成功后，服务器创建会话，通过 `Set-Cookie` 设置HttpOnly、SameSite=Strict Cookie。HTTPS生产环境启用Secure；本地开发使用同源 `http://localhost:8000`，与服务端允许的Origin保持一致。
-会话凭据由浏览器保存，不放入localStorage，也不通过JSON返回。前端请求使用 `credentials: 'include'`。
-注册、登录、当前用户响应中的 `csrfToken` 保存在前端内存；已认证的POST/PUT等写请求须携带 `X-CSRF-Token`。注册和登录不需要已有CSRF Token，但仍接受服务端Origin检查。
-页面刷新后调用 `GET /api/auth/me`，恢复用户信息和CSRF Token。未登录或会话过期返回401，前端清除登录状态并引导登录。
-会话自签发起固定有效期为24小时，当前实现不会因普通请求自动续期。
-退出删除当前服务端会话并清除Cookie；前端同时清除用户信息和CSRF Token。其他设备的独立会话不因此注销。会话已过期时退出可能返回401，前端仍清除本地状态。
-邮箱作为登录标识，去除首尾空白并转小写；邮箱未经验证，没有SMTP或邮件验证服务。
-用户和测评ID为不透明UUID字符串。岗位ID为 `backend`、`frontend`、`algorithm`、`qa`，开放情况以 `enabled` 为准。报告ID与对应测评ID相同。
-时间采用UTC ISO 8601字符串；测评状态为 `in_progress` 或 `submitted`。
-私有测评与报告只能由所属用户访问；返回题目使用字段白名单，进行中不得返回正确答案、解析或其他内部字段。`answers` 仅表示用户自己的已保存选择。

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

下面仅展示一个岗位。目录提供六维 `weights`（整数百分比，总和为 100）。`topics` 延用按维度分组的知识点名称。前端开发、算法方向和测试开发另提供按维度分组的 `topicIds`，对应共享的 `ability-tree.json`。后端开发沿用全题库抽题，`topicIds` 为 `null`。未开放岗位的 `topics` 为 `{}`，且不能创建测评。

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

成功返回 200，结构如下。当前抽题蓝图为 `alpha-18-easy12-medium6-v1`，共 18 题，六个维度各抽 2 道 easy 和 1 道 medium，合计 easy 12、medium 6、hard 0。只抽取 `published` 题目。配置 `topicIds` 的岗位还要求题目匹配所在维度的知识点。任一维度和难度的合格题量不足时返回 503，并说明缺少的配额。岗位配置不存在或岗位关闭时返回 422。下方 `questions` 仅展示一题。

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
  "answers":{}
}
```

题目 `type` 为 `single` 或 `multiple`，选项ID为字符串。前端使用题目ID保存选择，不能提交或自行决定分数。

数据库约束同一用户最多一个进行中测评。再次为相同岗位创建时返回已有测评，继续使用原题目快照。切换到其他开放岗位时返回 409。

### GET /api/attempts/history

仅返回当前用户的测评，包含进行中及已提交记录。支持可选参数 `roleId` 和 `status`（`in_progress` 或 `submitted`）。按 `createdAt` 降序排列，同一创建时间按 `id` 降序排列。Alpha 阶段一次返回所有匹配记录。

- 返回 `200` 和 `{"items":[...]}`，无匹配记录时 `items` 为空数组，未登录返回 `401`，状态参数无效时返回 `422`。
- 每条记录包含 `id`、`roleId`、`roleName`、`status`、`createdAt`、`submittedAt`、`reportId`、`score`、`dimensions`、`modelVersion`、`questionBankVersion`、`blueprintVersion` 和 `reusedQuestionCount`。
- 进行中记录的 `submittedAt`、`reportId`、`score` 和 `dimensions` 为 `null`。已提交记录的报告沿用测评 ID，分数与六维摘要来自第 6 节的报告快照。快照或分数摘要损坏时，该条的 `score` 和 `dimensions` 为 `null`，列表仍返回其他记录。单条测评或报告不存在或不属于本人时返回 `404`。 单独打开快照或分数摘要损坏的报告时返回 `500`。
- 新测评在抽题时保存已同步的题库版本。迁移前的旧记录返回 `questionBankVersion: null`。评分规则、抽题版本和重复题数量均取当前这条测评的保存值。

复测复用 `POST /api/attempts`。没有进行中测评时创建新 ID，历史答案和报告可继续查询。进行中记录可通过 `GET /api/attempts/{id}` 恢复。

对比时选择同一岗位、已提交且六维分数完整的两条记录，按维度 ID 对应，差值为后一次减前一次。题库版本变化时提示可能的知识点覆盖差异，版本未知时标明未知。评分或抽题规则不兼容时不展示直接差值。重复题可能影响得分，分数变化仅用于知识自查。

### GET /api/attempts/{id}

路径参数为测评ID，无请求体。成功返回200，结构同创建响应，包含最新状态及已保存答案，支持刷新恢复。已提交测评的状态为 `submitted`；结果通过第6节接口获取。

### PUT /api/attempts/{id}/answers

必要输入 `expectedVersion` 和 `answers`。`expectedVersion` 是最近一次创建、获取或保存响应的 `answersVersion`，必须为非负整数；`answers` 的键为本次测评题目ID，值为所选选项ID数组：

```json
{"expectedVersion":0,"answers":{"example-question-01":["A"]}}
```

成功返回200，结构同创建响应；对应字段变为：

```json
{"answersVersion":1,"answeredCount":1,"answers":{"example-question-01":["A"]}}
```

上面仅展示变化字段。T06 将本次传入答案合并到已保存答案，未传题目保留；传空数组表示清除该题答案。题目必须属于本次测评，选项必须存在，单选题最多一个选项。已提交测评不可修改。

服务端在同一 `BEGIN IMMEDIATE` 事务内检查状态与答案版本、合并答案并将版本加一。每次成功保存（包括空对象或相同答案）均递增版本。版本不一致返回 409：

```json
{"detail":{"code":"answers_version_conflict","message":"答案版本已更新，请同步后重新保存"}}
```

冲突不会改动答案或版本。客户端应重新 GET 最新状态与版本，保留当前本地选择后重试；不能把冲突、超时或取消当成保存成功。保存响应丢失后，只有 GET 返回的版本已前进且答案与本地一致，才可确认该选择已保存；否则保留未确认提示并使用最新版本重新保存。前端不自动循环重试，用户可手动重试。已提交状态的 409 仍使用原字符串错误，GET 确认 submitted 后进入报告。

PR #25 同步调整现有前端和验收调用方；旧调用方缺少 `expectedVersion` 返回 422，不能默认使用当前版本，否则会重新允许过期覆盖。数据库通过新增 `002_answers_version.sql` 为已有记录补初值 0，保留原答案与报告。该契约调整随本 PR 一并交由相关前后端成员 Review，不代表已获得协商批准。

## 6. 提交与结果查询

### POST /api/attempts/{id}/submit

此接口由 T06 实现。需要登录和 CSRF Token，无请求体，提交服务器已保存的答案。前端须等待保存成功后再提交。全部题目须已作答，否则返回 422。

成功返回 200，结构同下方 Result 示例；测评转为 `submitted`。结果保存为快照，后续题库修改不得改变已提交结果。重复提交须返回原结果，不重新评分；状态、时间与报告须在同一事务内保存，接入示例见 [scoring.md](scoring.md)。

### GET /api/attempts/{id}/review

仅登录用户可回看本人已提交的测评。未登录返回 401，测评不存在或属于其他账号返回 404，本人测评尚未提交返回 409。

成功返回 200，`questions` 按当次测评的原题序排列，内容来自保存的题目与答案快照。`selected` 和 `correct` 是选项 ID 数组，`isCorrect` 表示两组 ID 的集合完全相等。旧快照缺少解析时，`explanation` 为 `null`。下方仅展示一题。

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
  "modelVersion":"alpha-difficulty-1-2-5-v1",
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

简单、中等、困难题权重分别为 1、2、5，难度读取服务端测评快照。后端开发的综合分为答对题目权重之和 / 全部题目权重之和 × 100。前端开发、算法方向和测试开发先按难度计算每维得分比例，再乘以测评快照中该维的岗位权重百分数，最后将六维结果相加。维度展示分为该维度答对题数 / 该维度实际题数 × 100。分数按四舍五入保留两位小数。薄弱项包括所有未满分维度，按未舍入的维度展示分升序排列，并列按六维顺序。历史报告按保存的版本与快照读取。详细规则见 [scoring.md](scoring.md)。

### GET /api/reports/{id}/recommendations

需要登录，路径参数为测评 ID，无请求体。按本人已提交报告快照中的 `weakDimensions` 顺序取前三项，第 3 项之后同答对率的维度一并纳入。每个维度按资源文件顺序最多返回两条。匹配粒度为维度，条目中的知识点表示资料主题。

资源见 `backend/app/content/learning-resources.json`。每条资源记录能力树的知识点 ID 和名称、标题、中文速读、练习建议、延伸阅读来源及 HTTPS 链接。页面展示中文速读和资料入口，练习建议可以展开查看，包含操作步骤和预期结果。维度说明沿用能力树。维护资源时打开链接核对内容与知识点是否对应。

请求成功返回 200。示例为一条匹配资源。

```json
{
  "items": [
    {
      "id": "programming",
      "name": "程序设计",
      "description": "程序语义、数据结构基础与代码理解",
      "resources": [
        {
          "topicId": "programming.aliasing",
          "topic": "引用与可变对象",
          "title": "判断两个变量是否共用列表",
          "summary": "把一个列表赋给另一个变量，两个变量会指向同一个列表。用 .copy() 可为这个简单列表创建副本。",
          "exercise": "打开 Python，把下面两段依次运行，比较两次 print(a) 的输出。\n\na = [1]\nb = a\nb.append(2)\nprint(a)\n\na = [1]\nb = a.copy()\nb.append(2)\nprint(a)",
          "expectedResult": "第一次打印 [1, 2]，第二次打印 [1]。第二次修改的是副本。",
          "source": "Python 3.13 中文文档",
          "url": "https://docs.python.org/zh-cn/3.13/library/copy.html"
        }
      ]
    }
  ]
}
```

没有薄弱维度或匹配资源时返回 `{"items":[]}`。未登录返回 401，测评不存在或不属于当前用户返回 404，未提交返回 409，报告快照无效返回 500，资源不可读或格式无效返回 503。结果页单独加载此接口，测评提交和报告查询可独立使用。

## 7. 基本错误表达

错误统一包含 `detail`，可以是字符串或包含 `message` 的对象。前端先读取字符串，否则读取 `detail.message`。

| 状态码 | 基本含义 |
| --- | --- |
| 401 | 未登录、会话过期或登录凭据错误 |
| 403 | 无权限、CSRF校验失败或跨站请求被拒绝 |
| 404 | 测评不存在或不属于当前用户，避免暴露他人对象是否存在 |
| 409 | 重复邮箱、答案版本冲突或当前状态不允许该操作 |
| 422 | 输入字段或答案无效 |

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

## 8. 后续细化与协作

抽题策略、评分实现、综合分和薄弱项排序，以及并发、重复请求等完整边界处理，由对应业务任务细化，不作为T01必须全部确定的条件。本文提到的现有行为用于启动协作，不冻结未来实现。

基础业务负责人负责账户、岗位查询和数据库基础；测评负责人负责测评创建、答案处理、评分与结果接口。共同维护涉及双方的标识、状态和数据结构。

开发中需要调整字段或行为时，由相关前后端成员协商，在对应功能PR中同步更新实现、示例和本文件，并说明受影响调用方及必要的兼容处理。初版通过Review后，正常调整不反复重开T01。


## 9. 题库内容交付

Issue #5 第一版题库位于 `backend/app/content/questions.json`，共 42 题，六维各 7 题；配套能力树与版本清单保存在同目录。参见 [能力树](ability-tree.md)、[题库数据与接入约定](question-bank-contract.md) 和 [人工复核记录](../testing/question-bank-review.md)。

首批题库初始标注为 30 道 easy、12 道 medium、0 道 hard，难度分布满足第 5 节的抽题蓝图。题目目前仍为 draft，发布后才可用于正式抽题。进行中的测评按公开字段白名单返回题目，正确答案、解析、来源和审核元数据保留在服务端。

## T04 本地接入说明

Vite 通过 `/api` 代理转发到 `http://localhost:8000` 时，后端允许的 Origin 必须是浏览器页面地址，例如 `http://localhost:5173`。代理由前端配置，不重写或放宽服务端的来源校验。浏览器统一使用 localhost，不混用 127.0.0.1。

在已激活的 se-skillproof 环境、仓库根目录安装测试依赖：

```bash
python -m pip install -r backend/requirements-test.txt
python -B -m unittest discover -s backend/tests -p 'test_*.py' -v
```

然后从 backend 启动（配置通过进程环境读取，不自动加载 .env）：

```bash
export SKILLPROOF_ORIGIN=http://localhost:5173
export SKILLPROOF_COOKIE_SECURE=0
python -m uvicorn app.main:app --host localhost --port 8000
```

如果直接从 localhost:8000 同源访问，将 Origin 配为该地址；端口改变时同步配置。保留 Host、Origin 和 CSRF 校验；生产 HTTPS 必须启用 Secure Cookie。认证响应可能包含安全的额外用户字段，前端仅依赖上述最小字段。

## 错题本与重练（#66）

已实现错题自动收集、个人错题查询、独立重练和手动掌握状态：

- `GET /api/wrong-questions`：岗位、维度、知识点、状态筛选与分页。
- `GET /api/wrong-questions/{id}`：原测评答案、题目快照、解析和重练记录。
- `POST /api/wrong-questions/{id}/practice`：提交本轮重练，按请求编号防止重复计次。
- `PATCH /api/wrong-questions/{id}`：标记已掌握或移回待复习。

只有成功提交的测评才会收集错题；重练不修改原测评答案、分数和报告。全部数据按用户隔离，修改操作沿用现有 CSRF 校验。字段、来源快照与历史数据范围见 [错题本接口说明](wrongbook.md)。
