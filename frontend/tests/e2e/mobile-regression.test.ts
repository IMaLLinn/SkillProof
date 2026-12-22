import { expect, test } from '@playwright/test'
import {
  attachFailureDiagnostics,
  completeAllQuestionsAndSubmit,
  goToQuestion,
  registerViaUi,
  startAssessmentForRole,
  trackPageDiagnostics,
  uniqueEmail,
} from './helpers.ts'

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(2)
}

test.describe('移动端关键流程回归', () => {
  test('移动端注册、选岗、自动保存刷新续答、18题提交、复盘、错题本与历史页', async ({ page }, testInfo) => {
    const readLogs = trackPageDiagnostics(page)
    let failed = false
    try {
      const email = uniqueEmail('mobile-core')
      await page.goto('/login')
      await expect(page.getByRole('heading', { name: '欢迎回来' })).toBeVisible()
      await expect(page.locator('.mobile-brand')).toBeVisible()
      await expectNoHorizontalOverflow(page)

      await registerViaUi(page, { email, name: '移动端测试同学' })
      await expectNoHorizontalOverflow(page)

      // 选岗并进入测评，先验证第 1 题自动保存与刷新恢复
      const attemptId = await startAssessmentForRole(page, '前端开发')
      await expectNoHorizontalOverflow(page)

      await goToQuestion(page, 1)
      const currentSection = page.getByRole('region', { name: '当前题目' })
      const firstInput = currentSection.locator('fieldset input').nth(0)
      const firstValue = await firstInput.getAttribute('value')
      expect(firstValue).toBeTruthy()
      const firstSave = page.waitForResponse(
        (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
      )
      await firstInput.check()
      expect((await firstSave).status()).toBe(200)
      await expect(page.getByText(/已自动保存/)).toBeVisible()

      await page.reload()
      await expect(page.getByText('已答 1 题')).toBeVisible()
      await goToQuestion(page, 1)
      await expect(currentSection.locator(`fieldset input[value="${firstValue}"]`)).toBeChecked()

      // 完成全部 18 题并提交，验证能力画像与无横向溢出
      await completeAllQuestionsAndSubmit(page)
      await expect(page.getByRole('heading', { name: '前端开发 · 能力画像' })).toBeVisible()
      await expectNoHorizontalOverflow(page)

      // 移动端展开作答复盘并筛选错题
      await page.getByRole('button', { name: '查看本次作答' }).click()
      const reviewSection = page.locator('section.attempt-review')
      await expect(reviewSection.getByRole('status')).toContainText('共 18 道题')
      await reviewSection.getByRole('button', { name: '只看错题' }).click()
      const wrongItems = reviewSection.getByRole('list', { name: '作答明细' }).locator('> li')
      expect(await wrongItems.count()).toBeGreaterThan(0)

      // 移动端错题本：打开错题详情，验证移动端返回列表按钮与掌握状态切换
      await page.getByRole('button', { name: '查看错题本' }).click()
      await expect(page).toHaveURL(/\/wrongbook$/)
      await expect(page.getByRole('heading', { name: '错题本' })).toBeVisible()
      await expectNoHorizontalOverflow(page)

      const listRegion = page.getByRole('region', { name: '错题列表' })
      await listRegion.locator('button.wb-record').first().click()

      const detailRegion = page.getByRole('region', { name: '错题详情' })
      const mobileBack = page.getByRole('button', { name: '← 返回列表' })
      await expect(mobileBack).toBeVisible()
      await expect(detailRegion.getByRole('heading', { name: '答案解析' })).toBeVisible()

      await detailRegion.getByRole('button', { name: '标记为已掌握' }).click()
      await expect(detailRegion.getByText('已掌握', { exact: true })).toBeVisible()

      await mobileBack.click()
      await expect(listRegion).toBeVisible()

      // 移动端返回选岗页并进入历史记录页验证展示
      await page.getByRole('button', { name: /^(← 返回岗位选择|岗位选择)$/ }).click()
      await expect(page.getByRole('heading', { name: '选择目标岗位' })).toBeVisible()
      await page.getByRole('button', { name: '历史测评记录' }).click()
      await expect(page).toHaveURL(/\/history$/)
      await expect(page.getByRole('heading', { name: '历次测评与复测对比' })).toBeVisible()
      await expect(page.getByRole('status')).toContainText('共 1 条记录')
      await expectNoHorizontalOverflow(page)
    } catch (error) {
      failed = true
      throw error
    } finally {
      await attachFailureDiagnostics(testInfo, [{ label: 'mobile', read: readLogs }], failed)
    }
  })
})
