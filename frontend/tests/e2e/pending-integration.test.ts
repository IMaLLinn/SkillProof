import { test } from '@playwright/test'

/**
 * 待后续合并集成的浏览器端到端测试用例清单。
 *
 * 说明：
 * 1. 以下用例对应其他分支/Issue 尚未正式合并到 main 的功能，使用 test.fixme 明确标记为未启用，
 *    不计入本轮通过用例，也不得提前宣称通过。
 * 2. 当对应 PR 正式合入 main 后，移除 test.fixme 并补充真实浏览器断言，再同步登记到对应 Issue 的必测清单。
 */
test.describe('待后续集成测试（未合并新功能）', () => {
  test.fixme('不确定标记跨会话持久化并在作答复盘页按标记筛选（待 Issue #117 合并）', async () => {
    // 当前 main 分支的不确定标记仅存于前端 sessionStorage，尚未持久化至后端或同步到作答复盘页。
  })

  test.fixme('历史测评记录前端分页加载与翻页交互（后端 #112 已合并，待前端分页 UI 接入）', async () => {
    // 当前 HistoryPage 仍一次拉取全部历史记录，待前端接入 limit/offset 分页交互后补充端到端验证。
  })

  test.fixme('个人首页视觉统一与新增展示模块回归（待 Issue #119 合并）', async () => {
    // 待个人首页重构分支合入 main 后补充桌面端与移动端回归断言。
  })
})
