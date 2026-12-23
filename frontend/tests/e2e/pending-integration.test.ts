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
  test.fixme('历史测评记录前端分页加载与翻页交互（后端 #112 已合并，待前端分页 UI 接入）', async () => {
    // 当前 HistoryPage 仍一次拉取全部历史记录，待前端接入 limit/offset 分页交互后补充端到端验证。
  })
})
