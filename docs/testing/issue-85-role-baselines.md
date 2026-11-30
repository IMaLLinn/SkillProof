# 四岗位预设参考（Issue #85）

以下为团队演示、自查用途的暂定分值，由本任务结合岗位简介与能力树设计，不是调查所得或经过验证的职业标准。分值独立于评分权重；不创建用户或测评记录。

| 岗位 | 程序设计 | 算法基础 | 数据库 | 计算机网络 | 操作系统 | 软件工程 |
| --- | --- | --- | --- | --- | --- | --- |
| 后端开发 | 75 | 65 | 80 | 70 | 65 | 70 |
| 前端开发 | 75 | 60 | 50 | 75 | 50 | 75 |
| 算法方向 | 80 | 85 | 55 | 45 | 75 | 60 |
| 测试开发 | 70 | 60 | 65 | 75 | 60 | 85 |

后端数据库较高：SQL、事务、索引与乐观并发；程序设计支持服务端代码理解。前端程序设计、网络、软件工程较高：输入校验、引用与复制隔离、HTTP、缓存、会话请求安全、单元测试与持续交付。算法方向算法与程序设计较高：复杂度、二分、BFS、归并、Top-K、有向环；操作系统关注互斥和进程隔离。测试开发软件工程与网络较高：单元测试、幂等性测试、安全日志、持续交付、HTTP及安全重试。依据见 `backend/app/catalog.py` 与 `backend/app/content/ability-tree.json`。

未配置岗位读取内置预设，虚拟权重为 0。管理员配置优先；首次有效提交后无管理员权重的岗位直接使用实测均值。岗位之间互不影响，历史统计与评分方式不变。

选岗页选择岗位后点击“查看六维参考”，显示接口返回的六维明细、来源与实测样本数；切换岗位时旧参考不显示。加载失败可重试。

## 验收记录（2026-11-30）

代码版本 `6a1ec8c`，Windows Chromium 无界面浏览器，桌面 1280×1000、手机 390×900。全新隔离 SQLite，浏览器注册专用测试账号，经真实 HTTP 完成选岗与交卷；未修改现有演示库。截图中的首次测评分数为测试账号选择每题首选项得到的功能验收结果，不作为用户调查数据。

- 四岗位选岗后均可打开入口，显示各自预设与实测样本 0，页面六维与接口分值表一致。
- 后端创建测评、保存全部答案并提交后，样本数变为 1、source 为 samples、weight 为 0，六维逐项等于该次报告。其他岗位的零样本隔离及管理员配置优先由专项后端测试验证。
- 手机页面内容宽度 390px，与视口一致，无横向溢出。
- 后端 196 项测试、Ruff、前端 lint/build、前端 89 项测试、真实前后端集成 6 项通过。
- 初始提交的四项 CI 全部成功：[运行记录](https://github.com/SkillProof-Team/SkillProof/actions/runs/46428916616)。截图与本记录补交后的最终 CI 以 PR 检查结果为准。

证据：

- [后端零样本](../verification/85-role-baselines/zero-backend.png)
- [前端零样本](../verification/85-role-baselines/zero-frontend.png)
- [算法零样本](../verification/85-role-baselines/zero-algorithm.png)
- [测试开发零样本](../verification/85-role-baselines/zero-qa.png)
- [首次提交后](../verification/85-role-baselines/first-backend.png)
- [手机首次提交后](../verification/85-role-baselines/mobile-first-backend.png)
- [接口聚合结果及视口测量](../verification/85-role-baselines/observations.json)
