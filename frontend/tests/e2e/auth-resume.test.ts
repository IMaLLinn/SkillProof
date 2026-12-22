import { expect, test } from '@playwright/test'
import {
  DEFAULT_PASSWORD,
  attachFailureDiagnostics,
  findQuestionIndexByType,
  goToQuestion,
  loginViaUi,
  openJobsAndSelectRole,
  registerViaUi,
  startAssessmentForRole,
  trackPageDiagnostics,
  uniqueEmail,
} from './helpers.ts'

test.describe('桌面端认证与续答回归', () => {
  test('注册登录、选岗、单多选自动保存及刷新与重新登录续答', async ({ page }, testInfo) => {
    const readLogs = trackPageDiagnostics(page)
    let failed = false
    try {
      const email = uniqueEmail('auth-resume')
      const name = '续答测试同学'

      // 未登录访问首页应重定向至登录页，并验证表单校验与后端 401 提示
      await page.goto('/')
      await expect(page).toHaveURL(/\/login$/)
      await expect(page.getByRole('heading', { name: '欢迎回来' })).toBeVisible()

      await page.getByRole('button', { name: '登录', exact: true }).click()
      await expect(page.getByRole('alert')).toContainText('邮箱')

      await page.getByLabel('邮箱').fill('not-registered@example.invalid')
      await page.getByLabel('密码', { exact: true }).fill(DEFAULT_PASSWORD)
      await page.getByRole('button', { name: '登录', exact: true }).click()
      await expect(page.getByRole('alert')).toBeVisible()

      // 切换注册并完成注册登录
      await page.getByRole('button', { name: '注册新账号' }).click()
      await expect(page).toHaveURL(/\/register$/)
      await registerViaUi(page, { email, name })
      await expect(page.getByText('已完成测评')).toBeVisible()
      await expect(page.getByText('0 次')).toBeVisible()

      // 选择岗位（前端开发岗位保证同时包含单选题和多选题），查看六维参考并开始测评
      await openJobsAndSelectRole(page, '前端开发')
      await page.getByRole('button', { name: '查看六维参考' }).click()
      const refRegion = page.getByRole('region', { name: '岗位六维参考' })
      await expect(refRegion.getByText('程序设计')).toBeVisible()
      await expect(refRegion.getByText('软件工程')).toBeVisible()

      const attemptId = await startAssessmentForRole(page, '前端开发')
      const currentSection = page.getByRole('region', { name: '当前题目' })

      // 找到一道单选题并选择选项，等待真实 PUT 自动保存完成
      const singleNumber = await findQuestionIndexByType(page, 'single')
      const singleSaveResponse = page.waitForResponse(
        (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
      )
      const singleFirstOption = currentSection.locator('fieldset input[type="radio"]').nth(0)
      const singleValue = await singleFirstOption.getAttribute('value')
      expect(singleValue).toBeTruthy()
      await singleFirstOption.check()
      expect((await singleSaveResponse).status()).toBe(200)
      await expect(page.getByText(/已自动保存/)).toBeVisible()

      // 找到一道多选题，连续勾选两个选项并等待自动保存完成
      const multiNumber = await findQuestionIndexByType(page, 'multiple')
      const multiCheckboxes = currentSection.locator('fieldset input[type="checkbox"]')
      const firstMultiValue = await multiCheckboxes.nth(0).getAttribute('value')
      const secondMultiValue = await multiCheckboxes.nth(1).getAttribute('value')
      expect(firstMultiValue).toBeTruthy()
      expect(secondMultiValue).toBeTruthy()

      await multiCheckboxes.nth(0).check()
      const multiSaveResponse = page.waitForResponse(
        (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
      )
      await multiCheckboxes.nth(1).check()
      expect((await multiSaveResponse).status()).toBe(200)
      await expect(page.getByText(/已自动保存/)).toBeVisible()
      await expect(page.getByText('已答 2 题')).toBeVisible()

      // 刷新页面验证答案与进度完整恢复
      await page.reload()
      await expect(page.getByRole('heading', { name: '能力测评' })).toBeVisible()
      await expect(page.getByText('已答 2 题')).toBeVisible()

      await goToQuestion(page, singleNumber)
      await expect(currentSection.locator(`fieldset input[value="${singleValue}"]`)).toBeChecked()

      await goToQuestion(page, multiNumber)
      await expect(currentSection.locator(`fieldset input[value="${firstMultiValue}"]`)).toBeChecked()
      await expect(currentSection.locator(`fieldset input[value="${secondMultiValue}"]`)).toBeChecked()

      // 退出登录并重新登录，通过个人首页“继续测评”恢复同一测评
      await page.getByRole('button', { name: '返回岗位选择' }).click()
      await expect(page.getByRole('heading', { name: '选择目标岗位' })).toBeVisible()
      await page.getByRole('button', { name: '退出登录' }).click()
      await expect(page).toHaveURL(/\/login$/)
      await expect(page.getByRole('status')).toContainText('已退出登录')

      await loginViaUi(page, { email, name })
      await expect(page.getByRole('main').getByText(/进行中的测评：前端开发|继续「前端开发」能力测评/)).toBeVisible()
      await page.getByRole('button', { name: '继续测评' }).click()
      await expect(page).toHaveURL(new RegExp(`/attempts/${attemptId}$`))
      await expect(page.getByText('已答 2 题')).toBeVisible()

      await goToQuestion(page, singleNumber)
      await expect(currentSection.locator(`fieldset input[value="${singleValue}"]`)).toBeChecked()

      await goToQuestion(page, multiNumber)
      await expect(currentSection.locator(`fieldset input[value="${firstMultiValue}"]`)).toBeChecked()
      await expect(currentSection.locator(`fieldset input[value="${secondMultiValue}"]`)).toBeChecked()
    } catch (error) {
      failed = true
      throw error
    } finally {
      await attachFailureDiagnostics(testInfo, [{ label: 'desktop', read: readLogs }], failed)
    }
  })
})
