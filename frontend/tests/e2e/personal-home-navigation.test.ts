import { expect, test } from '@playwright/test'
import {
  attachFailureDiagnostics,
  completeAllQuestionsAndSubmit,
  goToQuestion,
  openJobsAndSelectRole,
  registerViaUi,
  trackPageDiagnostics,
  uniqueEmail,
} from './helpers.ts'

test.describe('桌面端个人首页与全站导航回归', () => {
  test('首次登录引导、进行中进度、六维画像、同岗位趋势及统一顶部导航', async ({ page }, testInfo) => {
    const readLogs = trackPageDiagnostics(page)
    let failed = false

    try {
      const email = uniqueEmail('home-nav')
      const name = '首页导航同学'
      await registerViaUi(page, { email, name })

      // 1. 首次登录态：校验统一顶部导航、欢迎引导卡片与四项真实 KPI 初始状态
      const topNav = page.getByRole('navigation', { name: '主导航' })
      await expect(topNav.getByText('个人首页', { exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(topNav.getByRole('button', { name: '岗位选择' })).toBeVisible()
      await expect(topNav.getByRole('button', { name: '历史测评记录' })).toBeVisible()
      await expect(topNav.getByRole('button', { name: '错题本' })).toBeVisible()
      await expect(page.locator('.app-topbar')).toContainText(`你好，${name}`)
      await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible()

      await expect(page.getByText('开始首次测评', { exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: '选择目标岗位，生成你的第一份六维能力画像' })).toBeVisible()
      const kpiGrid = page.getByRole('region', { name: '学习数据概览' })
      await expect(kpiGrid).toContainText('暂无')
      await expect(kpiGrid).toContainText('0 次')
      await expect(kpiGrid).toContainText('0 题')
      await expect(kpiGrid).toContainText('暂无错题')

      // 2. 进入岗位选择页：校验顶部导航高亮与后端岗位长知识点列表折叠/展开交互
      await page.getByRole('button', { name: '选择岗位并开始首次测评' }).click()
      await expect(page).toHaveURL(/\/jobs$/)
      await expect(topNav.getByText('岗位选择', { exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('button', { name: '返回个人首页' })).toBeVisible()

      await openJobsAndSelectRole(page, '后端开发')
      const toggleAllBtn = page.getByRole('button', { name: '展开全部知识点' })
      await expect(toggleAllBtn).toHaveAttribute('aria-expanded', 'false')
      const initialTopicCount = await page.locator('.job-topic-tag').count()
      await toggleAllBtn.click()
      const collapseAllBtn = page.getByRole('button', { name: '收起全部知识点' })
      await expect(collapseAllBtn).toHaveAttribute('aria-expanded', 'true')
      expect(await page.locator('.job-topic-tag').count()).toBeGreaterThan(initialTopicCount)
      await collapseAllBtn.click()
      await expect(page.getByRole('button', { name: '展开全部知识点' })).toHaveAttribute('aria-expanded', 'false')
      expect(await page.locator('.job-topic-tag').count()).toBe(initialTopicCount)

      // 3. 选前端开发开始测评，答 1 题落库后通过统一导航返回首页，校验“测评进行中”状态与进度条
      await openJobsAndSelectRole(page, '前端开发')
      await page.getByRole('button', { name: '开始 / 继续测评' }).click()
      await expect(page).toHaveURL(/\/attempts\/[^/]+$/)
      const attemptId = decodeURIComponent(/\/attempts\/([^/]+)$/.exec(page.url())![1])

      await goToQuestion(page, 1)
      const saveQ1 = page.waitForResponse(
        (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
      )
      await page.getByRole('region', { name: '当前题目' }).locator('fieldset input').nth(0).check()
      expect((await saveQ1).status()).toBe(200)
      await expect(page.getByText(/已自动保存/)).toBeVisible()

      await page.getByRole('button', { name: '返回岗位选择' }).click()
      await expect(page).toHaveURL(/\/jobs$/)
      await topNav.getByRole('button', { name: '个人首页' }).click()
      await expect(page).toHaveURL(/\/$/)

      await expect(page.getByText('测评进行中', { exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: '继续「前端开发」能力测评' })).toBeVisible()
      const pendingProgress = page.getByRole('progressbar', { name: '进行中测评答题进度' })
      await expect(pendingProgress).toHaveAttribute('aria-valuenow', '1')
      await expect(page.getByText('当前进度：已答 1 / 18 题')).toBeVisible()
      await expect(page.getByRole('heading', { name: '最近测评记录' })).toBeVisible()

      // 4. 从首页“继续作答”完成第 1 次完整测评，回到首页校验六维画像、待复习错题与首次成绩提示
      await page.getByRole('button', { name: '继续作答' }).click()
      await expect(page).toHaveURL(new RegExp(`/attempts/${attemptId}$`))
      await completeAllQuestionsAndSubmit(page)

      await page.getByRole('button', { name: '返回个人首页' }).click()
      await expect(page).toHaveURL(/\/$/)
      await expect(kpiGrid).toContainText('1 次')
      await expect(page.getByRole('heading', { name: '最近一次六维得分' })).toBeVisible()
      await expect(page.locator('section.home-profile svg[role="img"]')).toBeVisible()
      await expect(page.getByRole('heading', { name: '同岗位成绩变化' })).toBeVisible()
      await expect(page.getByText('该岗位首次成绩')).toBeVisible()
      await expect(page.getByText(/当前「前端开发」仅有 1 次已提交测评/)).toBeVisible()
      await expect(page.getByRole('heading', { name: '待复习错题', exact: true })).toBeVisible()
      await expect(page.getByText('建议下一步 · 复习错题')).toBeVisible()
      expect(await page.locator('.home-wrong-item').count()).toBeGreaterThan(0)

      // 校验统一顶部导航在历史、错题本与首页之间切换正常
      await topNav.getByRole('button', { name: '历史测评记录' }).click()
      await expect(page).toHaveURL(/\/history$/)
      await expect(topNav.getByText('历史测评记录', { exact: true })).toHaveAttribute('aria-current', 'page')

      await topNav.getByRole('button', { name: '错题本' }).click()
      await expect(page).toHaveURL(/\/wrongbook$/)
      await expect(topNav.getByText('错题本', { exact: true })).toHaveAttribute('aria-current', 'page')

      await topNav.getByRole('button', { name: '个人首页' }).click()
      await expect(page).toHaveURL(/\/$/)

      // 5. 从首页直接发起同岗位复测并完成第 2 次测评，验证首页同岗位成绩变化折线图与真实分差
      await page.getByRole('button', { name: '复测前端开发' }).click()
      await expect(page).toHaveURL(/\/attempts\/[^/]+$/)
      await completeAllQuestionsAndSubmit(page)

      await topNav.getByRole('button', { name: '个人首页' }).click()
      await expect(page).toHaveURL(/\/$/)
      await expect(kpiGrid).toContainText('2 次')

      const trendCard = page.locator('section.home-trend-card')
      await expect(trendCard).toContainText('上一次同版本成绩')
      await expect(trendCard).toContainText('最近一次成绩')
      await expect(trendCard).toContainText('真实分差')
      await expect(trendCard.getByRole('img', { name: /前端开发同版本历史成绩变化/ })).toBeVisible()
    } catch (error) {
      failed = true
      throw error
    } finally {
      await attachFailureDiagnostics(testInfo, [{ label: 'desktop', read: readLogs }], failed)
    }
  })
})
