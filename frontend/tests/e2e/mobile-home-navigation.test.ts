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

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(2)
}

test.describe('移动端个人首页与全站导航回归', () => {
  test('移动端首页状态流转、统一导航切换与布局无横向溢出', async ({ page }, testInfo) => {
    const readLogs = trackPageDiagnostics(page)
    let failed = false

    try {
      const email = uniqueEmail('mobile-home')
      const name = '移动首页同学'
      await registerViaUi(page, { email, name })

      const topNav = page.getByRole('navigation', { name: '主导航' })
      await expect(topNav.getByText('个人首页', { exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(page.getByText('开始首次测评', { exact: true })).toBeVisible()
      await expectNoHorizontalOverflow(page)

      // 移动端进入岗位选择页，验证后端岗位知识点折叠展开与无横向溢出
      await page.getByRole('button', { name: '选择岗位并开始首次测评' }).click()
      await expect(page).toHaveURL(/\/jobs$/)
      await expect(topNav.getByText('岗位选择', { exact: true })).toHaveAttribute('aria-current', 'page')
      await openJobsAndSelectRole(page, '后端开发')
      await expectNoHorizontalOverflow(page)

      const expandAllBtn = page.getByRole('button', { name: '展开全部知识点' })
      await expandAllBtn.click()
      await expect(page.getByRole('button', { name: '收起全部知识点' })).toBeVisible()
      await expectNoHorizontalOverflow(page)

      // 切换前端开发作答 1 题后返回首页，验证移动端进行中进度展示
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
      await topNav.getByRole('button', { name: '个人首页' }).click()
      await expect(page).toHaveURL(/\/$/)
      await expect(page.getByRole('heading', { name: '继续「前端开发」能力测评' })).toBeVisible()
      await expect(page.getByText('当前进度：已答 1 / 18 题')).toBeVisible()
      await expectNoHorizontalOverflow(page)

      // 提交完整测评后回到首页，校验六维画像、待复习错题与统一导航切换无横向溢出
      await page.getByRole('button', { name: '继续作答' }).click()
      await completeAllQuestionsAndSubmit(page)

      await topNav.getByRole('button', { name: '个人首页' }).click()
      await expect(page).toHaveURL(/\/$/)
      await expect(page.getByRole('heading', { name: '最近一次六维得分' })).toBeVisible()
      await expect(page.getByRole('heading', { name: '同岗位成绩变化' })).toBeVisible()
      await expect(page.getByRole('heading', { name: '待复习错题', exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: '最近测评记录' })).toBeVisible()
      await expectNoHorizontalOverflow(page)

      await topNav.getByRole('button', { name: '历史测评记录' }).click()
      await expect(page).toHaveURL(/\/history$/)
      await expectNoHorizontalOverflow(page)

      await topNav.getByRole('button', { name: '错题本' }).click()
      await expect(page).toHaveURL(/\/wrongbook$/)
      await expectNoHorizontalOverflow(page)

      await topNav.getByRole('button', { name: '个人首页' }).click()
      await expect(page).toHaveURL(/\/$/)
      await expectNoHorizontalOverflow(page)
    } catch (error) {
      failed = true
      throw error
    } finally {
      await attachFailureDiagnostics(testInfo, [{ label: 'mobile', read: readLogs }], failed)
    }
  })
})
