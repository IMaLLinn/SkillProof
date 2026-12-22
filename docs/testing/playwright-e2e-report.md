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
| `frontend/tests/e2e/mobile-regression.test.ts` | `mobile` (Pixel 5, 393×851) | 移动端品牌区展示与各核心页面无横向溢出、注册登录、选岗、自动保存刷新续答、18 题作答提交、能力画像、作答复盘错题筛选、错题本详情及移动端返回列表按钮、掌握状态切换、历史记录页展示 | 通过 |

### 二、待后续集成的测试（未合并新功能，已显式 `test.fixme`，不计入通过）

以下 3 条用例独立存放于 `frontend/tests/e2e/pending-integration.test.ts`，对应其他分支或未合并 Issue 的功能，当前 `main` 尚未包含对应实现，执行时显式标记为 `skipped`（`test.fixme`），不会被 `scripts/run_e2e_tests.py` 计入通过列表：

1. 不确定标记跨会话持久化并在作答复盘页按标记筛选（待 `Issue #117` 合并）
2. 历史测评记录前端分页加载与翻页交互（后端 `#112` 已合并，待前端分页 UI 接入）
3. 个人首页视觉统一与新增展示模块回归（待 `Issue #119` 合并）

## 稳定性与失败留痕验证

- 全部用例采用语义化定位（`getByRole`、`getByLabel`、`getByText` 等），未使用固定 `waitForTimeout`，不依赖随机题号或硬编码题目答案：
  - 单多选回归选用题库配额保证含多选题的岗位（前端开发 / 测试开发），按题型徽标动态定位单选与多选题；
  - 错题重练直接从错题详情页读取展示的“正确答案”进行重练，不依赖随机抽题内容或直连数据库。
- 失败产物留痕已通过一次真实失败（初版网络故障用例受 React `<StrictMode>` 双挂载影响导致首次拦截被提前消费）实际验证：`frontend/test-results/` 成功保留了失败截图（`test-failed-1.png`）、Playwright Trace（`trace.zip`）、页面快照（`error-context.md`）以及前后端服务日志（`server-logs/backend.log`、`server-logs/frontend.log`）；并已修正诊断附件捕获逻辑，确保异常时附加 `browser-diagnostics.txt`。

## 本轮实测结果汇总

> 以下数据来自最新 main 上本分支的实际运行。前端使用 npm run coverage，后端使用 coverage run 并设置 PYTHONUTF8=1，以保证 Windows 子进程输出编码一致。

| 检查项 | 执行命令 | 通过 | 失败 | 跳过（待合并） | 耗时 |
|---|---|---:|---:|---:|---|
| Playwright 浏览器回归 | `.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_e2e_tests.py` | 6 | 0 | 3 | 29.8s |
| Vitest 前端单元/组件测试 | `.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_frontend_tests.py` | 109 | 0 | 0 | — |
| 前后端 API 集成测试 | `.\backend\.venv\Scripts\python.exe -X utf8 scripts/run_integration_tests.py` | 7 | 0 | 0 | — |
| 后端单元与 QA 自测 | `$env:PYTHONPATH='backend'; .\backend\.venv\Scripts\python.exe -X utf8 scripts/run_backend_tests.py` | 216 | 0 | 0 | 63.5s |
| Ruff 静态检查 | `.\backend\.venv\Scripts\python.exe -m ruff check backend scripts` | 通过 | 0 | 0 | — |
| 前端 Lint 与类型构建 | `npm run lint`、`npm run build` | 通过 | 0 | 0 | — |

说明：

- 现有已合并功能回归用例共 6 条（桌面端 5 条 + 移动端 1 条），全部执行通过；
- 未合并新功能的 3 条用例显式使用 `test.fixme` 跳过，不计入 `passed_tests`，不提前宣称通过；
- 首次基于最新 main 运行时有 4 条通过、2 条失败、4 条跳过，失败原因为 PR #115 修改了错题数量文本和移动端返回按钮定位。已更新定位并补充岗位筛选断言；失败留痕机制经真实失败触发并验证，确认 `frontend/test-results/` 保留了失败截图、Trace、页面快照、浏览器诊断日志及前后端服务日志。

## 合并前集成回归

另在临时副本中合并 #116、#117、#118、#119 与本分支，检查其共同运行。首次集成时由于首页和全站导航改造，原有文本定位产生冲突。调整为主内容区域的语义化定位，并兼容新旧导航按钮后，独立 main 基线再次通过 6 条、跳过 3 条（29.8s），五项合并预演同样通过 6 条、跳过 3 条（29.9s）。三条待集成用例仍保持 fixme，不计入通过。

## 已知限制与后续事项

- 本机 Python 版本为 3.12.10、Node.js 为 v24.15.0，与 CI（Python 3.13.9、Node.js 24.12.0）存在小版本差异；CI 中的 `e2e-checks` 需在创建 PR 后由 GitHub Actions Ubuntu Runner 实际验证。
- 本任务的 Playwright E2E 与 QA 自测 ID 已登记在 `tests/acceptance/issues/120.json`。
