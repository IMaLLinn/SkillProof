import { expect, test } from '@playwright/test'
import {
  attachFailureDiagnostics,
  goToQuestion,
  registerViaUi,
  startAssessmentForRole,
  trackPageDiagnostics,
  uniqueEmail,
} from './helpers.ts'

test.describe('桌面端冲突与网络异常回归', () => {
  test('多标签页版本冲突错误提示与同步后重试保存', async ({ context, page }, testInfo) => {
    const readLogsA = trackPageDiagnostics(page)
    const tabB = await context.newPage()
    const readLogsB = trackPageDiagnostics(tabB)

    let failed = false
    try {
      const email = uniqueEmail('tab-conflict')
      await registerViaUi(page, { email, name: '冲突测试同学' })

      const attemptId = await startAssessmentForRole(page, '后端开发')
      const attemptUrl = `/attempts/${attemptId}`

      // 标签页 B 打开同一测评，两个标签页初始均持有 answersVersion = 0
      await tabB.goto(attemptUrl)
      await expect(tabB.getByRole('heading', { name: '能力测评' })).toBeVisible()
      await expect(tabB.getByRole('region', { name: '当前题目' })).toBeVisible()

      // 标签页 A 选择第 1 题选项 1 并等待自动保存成功（服务端版本推进为 1）
      await goToQuestion(page, 1)
      const saveTabA = page.waitForResponse(
        (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
      )
      await page.getByRole('region', { name: '当前题目' }).locator('fieldset input').nth(0).check()
      expect((await saveTabA).status()).toBe(200)
      await expect(page.getByText(/已自动保存/)).toBeVisible()

      // 标签页 B 仍持有旧版本 0，选择第 1 题选项 2 触发真实 409 版本冲突
      await goToQuestion(tabB, 1)
      const tabBSecondOption = tabB.getByRole('region', { name: '当前题目' }).locator('fieldset input').nth(1)
      const tabBSecondValue = await tabBSecondOption.getAttribute('value')
      expect(tabBSecondValue).toBeTruthy()

      const conflictResponse = tabB.waitForResponse(
        (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
      )
      await tabBSecondOption.check()
      expect((await conflictResponse).status()).toBe(409)

      await expect(tabB.getByRole('alert')).toContainText(/答案版本已更新|存在多端作答冲突/)
      const retryButton = tabB.getByRole('button', { name: /^(重新保存|以当前页答案覆盖保存)$/ })
      await expect(retryButton).toBeVisible()

      // 点击“重新保存”使用已同步的最新版本号重新提交，保存成功
      const retrySaveResponse = tabB.waitForResponse(
        (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
      )
      await retryButton.click()
      expect((await retrySaveResponse).status()).toBe(200)
      await expect(tabB.getByRole('alert')).toHaveCount(0)
      await expect(tabB.locator('.assessment-sync-text')).toContainText('已保存')

      // 标签页 A 刷新后应看到标签页 B 重试保存的最终选项
      await page.reload()
      await goToQuestion(page, 1)
      await expect(
        page.getByRole('region', { name: '当前题目' }).locator(`fieldset input[value="${tabBSecondValue}"]`),
      ).toBeChecked()
    } catch (error) {
      failed = true
      throw error
    } finally {
      await attachFailureDiagnostics(
        testInfo,
        [
          { label: 'tab-A', read: readLogsA },
          { label: 'tab-B', read: readLogsB },
        ],
        failed,
      )
      await tabB.close()
    }
  })

  test('网络异常错误提示与恢复后失败重试', async ({ page }, testInfo) => {
    const readLogs = trackPageDiagnostics(page)
    let failed = false
    try {
      const email = uniqueEmail('network-retry')
      await registerViaUi(page, { email, name: '网络重试同学' })

      // 场景 1：岗位目录加载网络中断 -> 展示错误提示 -> 解除网络故障拦截后点击“重新加载”恢复
      const abortCatalog = (route: import('@playwright/test').Route) => route.abort('failed')
      await page.route('**/api/catalog', abortCatalog)
      await page.getByRole('button', { name: '开始测评' }).click()
      await expect(page.getByRole('heading', { name: '选择目标岗位' })).toBeVisible()
      await expect(page.getByRole('alert')).toContainText('无法连接服务器，请检查网络后重试')

      await page.unroute('**/api/catalog', abortCatalog)
      await page.getByRole('button', { name: '重新加载' }).click()
      await expect(page.getByRole('heading', { name: '后端开发' })).toBeVisible()
      await expect(page.getByRole('heading', { name: '前端开发' })).toBeVisible()

      // 场景 2：答题自动保存网络中断 -> 显示保存失败与“重新保存” -> 恢复后点击重试成功并持久化
      const attemptId = await startAssessmentForRole(page, '后端开发')
      await goToQuestion(page, 1)

      const abortSave = async (route: import('@playwright/test').Route) => {
        if (route.request().method() === 'PUT') {
          await route.abort('failed')
          return
        }
        await route.continue()
      }
      await page.route(`**/api/attempts/${attemptId}/answers`, abortSave)

      const firstOption = page.getByRole('region', { name: '当前题目' }).locator('fieldset input').nth(0)
      const chosenValue = await firstOption.getAttribute('value')
      expect(chosenValue).toBeTruthy()
      await firstOption.check()

      await expect(page.getByRole('alert')).toContainText('无法连接服务器，请检查网络后重试')
      const retrySave = page.getByRole('button', { name: '重新保存' })
      await expect(retrySave).toBeVisible()

      await page.unroute(`**/api/attempts/${attemptId}/answers`, abortSave)
      const recoveryResponse = page.waitForResponse(
        (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
      )
      await retrySave.click()
      expect((await recoveryResponse).status()).toBe(200)
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.locator('.assessment-sync-text')).toContainText('已保存')

      // 刷新确认重试保存的数据已真实落库
      await page.reload()
      await goToQuestion(page, 1)
      await expect(
        page.getByRole('region', { name: '当前题目' }).locator(`fieldset input[value="${chosenValue}"]`),
      ).toBeChecked()
    } catch (error) {
      failed = true
      throw error
    } finally {
      await attachFailureDiagnostics(testInfo, [{ label: 'desktop', read: readLogs }], failed)
    }
  })
})
