# Issue #81 选岗、保存答案与继续测评验收

## 验收环境

- 对应 [Issue #81](https://github.com/SkillProof-Team/SkillProof/issues/81)。验收日期为 2026-11-30。
- 版本为官方 `main` 的 `25b8a850a8bfdf20d5ac82cd4ffa0c0c205e6a1c`（`v2.0-2-g25b8a85`，含 PR #86）。正式题库版本为 `0.1.6`。
- Debian 13，桌面 Chromium `156.0.8078.79`（1440 × 1080，Playwright `1.65.1` 驱动）。Node.js `24.22.3`、npm `11.19.1`、Python `3.13.5`。
- Vite `127.0.0.1:5173` 代理到 FastAPI `127.0.0.1:8000`，两端的健康检查均返回 `{"Status":"ok"}`。使用仓库锁定依赖、独立临时 SQLite 数据库和四个浏览器注册的测试账号。

## 四岗位创建测评

岗位目录返回 HTTP 200，四个岗位均显示「已开放」。分别在独立账号中选择岗位，核对「已选择」与测评页的当前岗位。创建和加载接口均返回 HTTP 200，返回的岗位与选岗一致。每份测评的答题卡都有 18 个题号，逐一打开后，浏览器中的题干、选项和初始未选状态均与接口数据一致。

| 岗位 | 结果 | 测评 ID | 截图 |
| --- | --- | --- | --- |
| 后端开发 | 通过，18 题 | `ba5d7a8d-f7fc-4f43-8a4f-9ba052064e6d` | [创建后](evidence/issue-81/02-backend-created.png) |
| 前端开发 | 通过，18 题 | `e81d7fe1-1103-4e94-9f7e-9bf2ddeab069` | [创建后](evidence/issue-81/03-frontend-created.png) |
| 算法方向 | 通过，18 题 | `2a8b31e0-14bd-477d-8e5d-0bcf380c5260` | [创建后](evidence/issue-81/04-algorithm-created.png) |
| 测试开发 | 通过，18 题 | `bff1a1d4-e1e2-4398-a0d6-32e9bd9f57f4` | [创建后](evidence/issue-81/05-qa-created.png) |

![岗位页显示四个已开放岗位](evidence/issue-81/01-role-selection.png)

## 后端开发测评恢复与提交

下表各节点的请求、页面地址和返回数据均对应同一测评 ID `ba5d7a8d-f7fc-4f43-8a4f-9ba052064e6d`。只读核对 SQLite 后确认，每个测试账号各有一份测评，重新登录继续时没有新增测评。

| 操作 | 页面题号 | 已答 / 已保存 | 进度 | 选项及接口实测 | 截图 |
| --- | --- | --- | --- | --- | --- |
| 做完前 5 题，进入第 6 题后保存 | 6 | 5/18 · 5/18 | 28% | 保存返回 200，答案版本 1，第 1–5 题均为选项 C | [保存 5 题](evidence/issue-81/06-answers-saved.png) |
| 刷新测评页 | 1 | 5/18 · 5/18 | 28% | 加载返回 200，答案版本仍为 1，逐题确认第 1–5 题均恢复选项 C | [刷新后](evidence/issue-81/07-refresh-restored.png) |
| 继续完成第 6–8 题，进入第 9 题后保存 | 9 | 8/18 · 8/18 | 44% | 保存返回 200，答案版本 2，第 1–8 题均为选项 C | [保存 8 题](evidence/issue-81/08a-before-logout.png) |
| 返回选岗页，退出后重新登录，选后端开发并点「开始 / 继续测评」 | 1 | 8/18 · 8/18 | 44% | 退出、登录、继续与加载均返回 200，答案版本仍为 2，逐题确认第 1–8 题均恢复选项 C | [重新登录后](evidence/issue-81/08-relogin-restored.png) |
| 完成第 9–18 题并保存 | 18 | 18/18 · 18/18 | 100% | 保存返回 200，答案版本 3。第 9、10 题为多选，两题均保存 A、C，其余为单选 C | [全部保存](evidence/issue-81/09a-all-saved.png) |
| 额外刷新，打开第 9 题复核多选 | 1 → 9（手动） | 18/18 · 18/18 | 100% | 同一测评返回 200，接口保留全部 18 题选项，页面第 9 题 A、C 均勾选 | [多选恢复](evidence/issue-81/09b-full-refresh-multiple-restored.png) |
| 返回第 18 题，提交测评 | 跳转报告 | 提交前 18/18 · 18/18 | 提交前 100% | 提交、报告读取和刷新报告均返回 200，报告 ID 与测评 ID 一致 | [能力画像](evidence/issue-81/09-report.png) |

单选先选 A 再选 C，页面上只保留 C。多选同时勾选 A、C，两项均写入保存响应和刷新后的读取响应。

提交后页面打开 `/reports/ba5d7a8d-f7fc-4f43-8a4f-9ba052064e6d`，显示「后端开发 · 能力画像」、18 道测评题和六维表现。本次试选答案得到 20.83 分，答对 4/18。临时库中对应测评为 `submitted`，持久化 18 题答案，报告 ID 一致。

![刷新后，第 1 题恢复勾选，服务器已保存 5 道](evidence/issue-81/07-refresh-restored.png)

![重新登录继续后，第 1 题恢复勾选，服务器已保存 8 道](evidence/issue-81/08-relogin-restored.png)

![提交后打开同一测评的后端开发能力画像](evidence/issue-81/09-report.png)

## 本地自动化

| 检查 | 实际结果 |
| --- | --- |
| 前端 ESLint、TypeScript / Vite 构建 | 通过 |
| 前端 `scripts/run_frontend_tests.py --coverage` | 88 项通过。逻辑层语句 92.11%，分支 94.29% |
| 后端依赖一致性、Ruff | 通过 |
| 后端 `coverage run scripts/run_backend_tests.py` | 195 项通过。语句 94.05%，分支 84.11% |
| 前后端覆盖率门禁与 `main` 基线对比 | 通过，语句与分支覆盖率均与基线相同 |
| `scripts/run_integration_tests.py`（真实 HTTP、独立 SQLite） | 6 项通过 |
| `scripts/check_qa.py` | 使用本轮三组测试输出和 PR 正文，#81 登记的 4 项均通过 |

[必测清单](../../tests/acceptance/issues/81.json)复用选岗、同岗位续测、登录后草稿与报告、正式题库四岗位集成用例。

## 结论与范围

Issue #81 的桌面浏览器验收通过。刷新和重新登录后均从第 1 题打开，可在答题卡跳回离开时的题号。浏览器中未出现白屏或异常 API 响应，未发现需单独登记的产品缺陷。前端开发、算法方向、测试开发的浏览器验收做到创建和加载题目，四岗位提交及报告均有集成测试覆盖。本轮未验证移动端、其他浏览器或服务重启。
