# Playwright 浏览器端到端自动化回归测试报告

## 基本信息

- 对应任务：Issue #120（Playwright 自动化回归测试）
- 分支：`test/120-playwright-e2e`（基于 `origin/main` `a29dd10`）
- 执行日期：2026-12-22
- 本地环境：Windows（PowerShell 5.1）、Python 3.12.10（CI 为 3.13.9）、Node.js v24.15.0（CI 为 24.12.0）、`@playwright/test` 1.66.1、Chromium v1260
- 测试隔离方式：`scripts/run_e2e_tests.py` 自动在空闲 loopback 端口启动真实 FastAPI 后端与 Vite 前端，挂载独立临时 SQLite 数据库（`tempfile.TemporaryDirectory(prefix="skillproof-e2e-")`），测试结束后自动终止进程树并清理临时库，不读写开发库、不访问外部正式服务。

## 目录与现有测试体系分工

本轮为补充浏览器级端到端回归测试，不替换既有测试体系：

| 层级 | 目录与命名 | 运行命令 | 说明 |
|---|---|---|---|
| 后端单元与接口测试 | `backend/tests/test_*.py` | `$env:PYTHONPATH='backend'; .\backend\.venv\Scripts\python.exe -X utf8 scripts/run_backend_tests.py` | 含新增的 `E2ERunnerTests` 与 QA 检查器 E2E 支持自测 |
| 前端单元与组件测试 | `frontend/tests/*.test.{ts,tsx}` | `.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_frontend_tests.py` | `frontend/vitest.config.ts` 已排除 `tests/integration/**` 与 `tests/e2e/**`，不重复执行 Playwright 用例 |
| 前后端直连集成测试 | `frontend/tests/integration/*.test.ts` | `.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_integration_tests.py` | 仅包含 `tests/integration/**`，直接验证前端真实 API 层与临时后端 |
| 真实浏览器 E2E 回归 | `frontend/tests/e2e/*.test.ts` | `.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_e2e_tests.py` | 遵循仓库 `frontend/tests/` 下 `*.test.ts` 规则，接入 `.github/workflows/ci.yml` 的 `e2e-checks` 与 `qa-checks` |

## 安装与可复现执行命令

```powershell
# 1. 准备后端测试环境
python -m venv backend/.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend/requirements-test.txt

# 2. 安装前端依赖与 Playwright Chromium
Set-Location frontend
npm ci
npx playwright install chromium
Set-Location ..

# 3. 执行完整浏览器端到端回归（桌面端 + 移动端）
.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_e2e_tests.py

# 可选：单独执行桌面端或移动端
.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_e2e_tests.py --project=desktop
.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_e2e_tests.py --project=mobile

# 4. 执行既有静态检查与全部既有测试套件
.\backend\.venv\Scripts\python.exe -m ruff check backend scripts
Set-Location frontend; npm run lint; npm run build; Set-Location ..
.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_frontend_tests.py
.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_integration_tests.py
$env:PYTHONPATH = 'backend'
.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_backend_tests.py
```

## 覆盖场景与分层区分

### 一、现有已合并功能回归测试（已全部实际执行并通过）

| 用例文件 | 项目 | 覆盖场景 | 状态 |
|---|---|---|---|
| `frontend/tests/e2e/auth-resume.test.ts` | `desktop` (1280×800) | 未登录重定向、登录空表单校验与 401 提示、注册登录、个人首页、选岗（前端开发）及六维参考、单选题与多选题勾选/自动保存、页面刷新恢复、退出并重新登录通过首页“继续测评”续答 | 通过 |
| `frontend/tests/e2e/full-assessment-wrongbook.test.ts` | `desktop` (1280×800) | 选岗（测试开发）、未答完提交拦截、完整 18 题作答提交、能力画像与六维得分明细、群体对比切换、作答复盘（全题/只看错题）、进入错题本按详情展示的正确答案重练、重练记录更新、掌握状态切换及刷新持久化、跳转回原报告 | 通过 |
| `frontend/tests/e2e/retake-history.test.ts` | `desktop` (1280×800) | 同岗位（前端开发）首次完整测评、历史页单条记录提示、点击“复测该岗位”完成第二次完整 18 题测评、勾选同岗位两条已提交记录展示六维雷达与差值对比表、清空对比选择 | 通过 |
| `frontend/tests/e2e/conflict-and-network.test.ts` | `desktop` (1280×800) | 双标签页打开同一测评，标签页 A 先保存推进版本、标签页 B 旧版本触发真实 409 冲突并展示错误提示与“重新保存”、同步版本后重试保存成功并在标签页 A 刷新验证 | 通过 |
| `frontend/tests/e2e/conflict-and-network.test.ts` | `desktop` (1280×800) | 岗位目录加载网络中断展示错误提示并点击“重新加载”恢复；答题保存网络中断展示保存失败与“重新保存”并在网络恢复后重试保存落库 | 通过 |
| `frontend/tests/e2e/uncertain-marks-review.test.ts` | `desktop` (1280×800) | 不确定标记添加/取消与答题卡图例、不依赖 `sessionStorage`、刷新及独立浏览器上下文跨设备恢复、双端并发修改触发 409 冲突并合并保存不静默覆盖、交卷冻结后复盘分类汇总与全部 6 项筛选按钮、复测新实例隔离（`#117`） | 通过 |
| `frontend/tests/e2e/personal-home-navigation.test.ts` | `desktop` (1280×800) | 统一顶部导航与当前页高亮、首次登录引导与真实 KPI 初始态、后端岗位长知识点折叠展开、进行中测评进度条与续答入口、提交后六维画像与待复习错题卡片、同岗位复测后的趋势折线图与真实分差（`#119`） | 通过 |
| `frontend/tests/e2e/mobile-regression.test.ts` | `mobile` (Pixel 5, 393×851) | 移动端品牌区展示与各核心页面无横向溢出、注册登录、选岗、自动保存刷新续答、18 题作答提交、能力画像、作答复盘错题筛选、错题本详情及移动端返回列表按钮、掌握状态切换、历史记录页展示 | 通过 |
| `frontend/tests/e2e/mobile-home-navigation.test.ts` | `mobile` (Pixel 5, 393×851) | 移动端个人首页首次登录、进行中进度、提交后六维画像与待复习错题状态流转，后端知识点展开及统一顶部导航切换，全流程无横向溢出（`#119`） | 通过 |

### 二、待后续集成的测试（未合并新功能，已显式 `test.fixme`，不计入通过）

以下 1 条用例独立存放于 `frontend/tests/e2e/pending-integration.test.ts`，对应尚未接入前端分页交互的功能，执行时显式标记为 `skipped`（`test.fixme`），不会被 `scripts/run_e2e_tests.py` 计入通过列表：

1. 历史测评记录前端分页加载与翻页交互（后端 `#112` 已合并，待前端分页 UI 接入）

## 稳定性与失败留痕验证

- 全部用例采用语义化定位（`getByRole`、`getByLabel`、`getByText` 等），未使用固定 `waitForTimeout`，不依赖随机题号或硬编码题目答案：
  - 单多选回归选用题库配额保证含多选题的岗位（前端开发 / 测试开发），按题型徽标动态定位单选与多选题；
  - 错题重练直接从错题详情页读取展示的“正确答案”进行重练，不依赖随机抽题内容或直连数据库；
  - 不确定标记复盘回归按已标记的多选题必错特性与复盘分类统计等式校验，覆盖全部 6 项筛选按钮及空态文案，不依赖随机抽题结果。
- 失败产物留痕已通过一次真实失败（初版网络故障用例受 React `<StrictMode>` 双挂载影响导致首次拦截被提前消费）实际验证：`frontend/test-results/` 成功保留了失败截图（`test-failed-1.png`）、Playwright Trace（`trace.zip`）、页面快照（`error-context.md`）以及前后端服务日志（`server-logs/backend.log`、`server-logs/frontend.log`）；并已修正诊断附件捕获逻辑，确保异常时附加 `browser-diagnostics.txt`。

## 本轮实测结果汇总

> 以下数据来自 `main`（合并 PR #125 后，基线 `c721b14`）上的实际运行结果（Linux Ubuntu 24.04、Python 3.12.16、Node.js v22.23.5）。

| 检查项 | 执行命令 | 通过 | 失败 | 跳过（待合并） |
|---|---|---:|---:|---:|
| Playwright 浏览器回归 | `python scripts/run_e2e_tests.py` | 9 | 0 | 1 |
| Vitest 前端单元/组件测试 | `python scripts/run_frontend_tests.py` | 141 | 0 | 0 |
| 前后端 API 集成测试 | `python scripts/run_integration_tests.py` | 9 | 0 | 0 |
| 后端单元与 QA 自测 | `PYTHONPATH=backend python scripts/run_backend_tests.py` | 227 | 0 | 0 |
| Ruff 静态检查 | `python -m ruff check backend scripts` | 通过 | 0 | 0 |
| 前端 Lint 与类型构建 | `npm run lint`、`npm run build` | 通过 | 0 | 0 |

说明：

- 已合并功能回归用例共 9 条（桌面端 7 条 + 移动端 2 条），全部执行通过；
- 待前端分页 UI 接入的 1 条用例显式使用 `test.fixme` 跳过，不计入 `passed_tests`，不提前宣称通过；
- `#117` 与 `#119` 新增的 3 条 Playwright E2E 用例 ID 已同步登记在 `tests/acceptance/issues/117.json`、`tests/acceptance/issues/119.json` 与 `tests/acceptance/issues/120.json`。

## 合并前集成回归

初始建立 E2E 框架时（Issue #120），曾在临时副本中合并 `#116`、`#117`、`#118`、`#119` 预演通过 6 条基础用例。上述功能全部正式合入 `main` 后，本轮补齐 `#117` 与 `#119` 对应的 3 条桌面端与移动端浏览器回归用例，全量 9 条回归用例一次通过、仅保留 1 条未接入前端 UI 的历史分页 `fixme`。

## 已知限制与后续事项

- 本机与 CI（Python 3.13.9、Node.js 24.12.0）存在小版本差异，提 PR 后仍需由 GitHub Actions Ubuntu Runner 的 `e2e-checks` 与 `qa-checks` 最终确认。
- 本任务的 Playwright E2E 与 QA 自测 ID 已登记在 `tests/acceptance/issues/120.json`（并分别同步至 `117.json`、`119.json`）。
