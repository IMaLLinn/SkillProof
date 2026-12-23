import { expect, test } from '@playwright/test'
import {
  attachFailureDiagnostics,
  completeAllQuestionsAndSubmit,
  findQuestionIndexByType,
  goToQuestion,
  loginViaUi,
  registerViaUi,
  startAssessmentForRole,
  trackPageDiagnostics,
  uniqueEmail,
} from './helpers.ts'

test.describe('桌面端不确定标记与复盘分类回归', () => {
  test('不确定标记跨会话持久化、多端并发不覆盖与作答复盘分类筛选', async ({ browser, page }, testInfo) => {
    const readLogsA = trackPageDiagnostics(page)
    const collectors: Array<{ label: string; read: () => string[] }> = [
      { label: 'device-A', read: readLogsA },
    ]
    let deviceTwoContext: import('@playwright/test').BrowserContext | null = null
    let failed = false

    try {
      const email = uniqueEmail('uncertain-marks')
      const name = '不确定标记同学'
      await registerViaUi(page, { email, name })

      // 选用测试开发岗位（保证含多选题，按单选策略可稳定产生“不确定且答错”样本）
      const attemptId = await startAssessmentForRole(page, '测试开发')
      const nav = page.getByRole('navigation', { name: '题号导航' })
      await expect(page.locator('.assessment-legend')).toContainText('不确定')

      const multiNumber = await findQuestionIndexByType(page, 'multiple')
      const singleNumber = await findQuestionIndexByType(page, 'single')
      const thirdNumber = [1, 2, 3, 4].find((num) => num !== multiNumber && num !== singleNumber)
      if (!thirdNumber) throw new Error('Failed to pick a distinct third question number')

      const waitForSave = (targetPage: import('@playwright/test').Page) =>
        targetPage.waitForResponse(
          (resp) => resp.url().includes(`/api/attempts/${attemptId}/answers`) && resp.request().method() === 'PUT',
        )

      // 依次标记多选题、单选题，再对第三题先标记后取消，验证真实 PUT 自动保存与取消逻辑
      await goToQuestion(page, multiNumber)
      const saveMultiMark = waitForSave(page)
      await page.getByRole('button', { name: '标记不确定', exact: true }).click()
      expect((await saveMultiMark).status()).toBe(200)
      await expect(page.getByRole('button', { name: '取消标记' })).toHaveAttribute('aria-pressed', 'true')
      await expect(nav.getByRole('button', { name: new RegExp(`^第 ${multiNumber} 题，.*标记不确定`) })).toBeVisible()

      await goToQuestion(page, singleNumber)
      const saveSingleMark = waitForSave(page)
      await page.getByRole('button', { name: '标记不确定', exact: true }).click()
      expect((await saveSingleMark).status()).toBe(200)
      await expect(page.getByRole('button', { name: '取消标记' })).toHaveAttribute('aria-pressed', 'true')

      await goToQuestion(page, thirdNumber)
      const saveThirdMark = waitForSave(page)
      await page.getByRole('button', { name: '标记不确定', exact: true }).click()
      expect((await saveThirdMark).status()).toBe(200)
      await expect(page.getByRole('button', { name: '取消标记' })).toHaveAttribute('aria-pressed', 'true')

      const saveThirdUnmark = waitForSave(page)
      await page.getByRole('button', { name: '取消标记' }).click()
      expect((await saveThirdUnmark).status()).toBe(200)
      await expect(page.getByRole('button', { name: '标记不确定', exact: true })).toHaveAttribute('aria-pressed', 'false')
      await expect(nav.getByRole('button', { name: new RegExp(`^第 ${thirdNumber} 题，.*标记不确定`) })).toHaveCount(0)

      // 确认不再依赖 sessionStorage 保存标记
      const legacyMarkKeys = await page.evaluate(() =>
        Object.keys(sessionStorage).filter((key) => key.startsWith('assessment-marks:')),
      )
      expect(legacyMarkKeys).toEqual([])

      // 刷新页面验证标记完整恢复
      await page.reload()
      await expect(page.getByRole('heading', { name: '能力测评' })).toBeVisible()
      await expect(nav.getByRole('button', { name: new RegExp(`^第 ${multiNumber} 题，.*标记不确定`) })).toBeVisible()
      await expect(nav.getByRole('button', { name: new RegExp(`^第 ${singleNumber} 题，.*标记不确定`) })).toBeVisible()
      await expect(nav.getByRole('button', { name: new RegExp(`^第 ${thirdNumber} 题，.*标记不确定`) })).toHaveCount(0)

      // 新建独立浏览器上下文模拟跨设备重新登录，验证跨设备恢复与并发冲突不静默覆盖
      deviceTwoContext = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        locale: 'zh-CN',
      })
      const deviceTwo = await deviceTwoContext.newPage()
      collectors.push({ label: 'device-B', read: trackPageDiagnostics(deviceTwo) })

      await deviceTwo.goto('/login')
      await loginViaUi(deviceTwo, { email, name })
      await deviceTwo.getByRole('button', { name: '继续测评' }).click()
      await expect(deviceTwo).toHaveURL(new RegExp(`/attempts/${attemptId}$`))

      const navTwo = deviceTwo.getByRole('navigation', { name: '题号导航' })
      await expect(navTwo.getByRole('button', { name: new RegExp(`^第 ${multiNumber} 题，.*标记不确定`) })).toBeVisible()
      await expect(navTwo.getByRole('button', { name: new RegExp(`^第 ${singleNumber} 题，.*标记不确定`) })).toBeVisible()
      await expect(navTwo.getByRole('button', { name: new RegExp(`^第 ${thirdNumber} 题，.*标记不确定`) })).toHaveCount(0)

      // 设备 B 为第三题添加不确定标记并落库（服务端版本号推进）
      await goToQuestion(deviceTwo, thirdNumber)
      const deviceTwoSave = waitForSave(deviceTwo)
      await deviceTwo.getByRole('button', { name: '标记不确定', exact: true }).click()
      expect((await deviceTwoSave).status()).toBe(200)
      await expect(navTwo.getByRole('button', { name: new RegExp(`^第 ${thirdNumber} 题，.*标记不确定`) })).toBeVisible()

      // 设备 A 持有旧版本取消 singleNumber 标记 -> 触发 409 -> 自动合并设备 B 标记且保留本页取消操作
      await goToQuestion(page, singleNumber)
      const conflictResponse = waitForSave(page)
      await page.getByRole('button', { name: '取消标记' }).click()
      expect((await conflictResponse).status()).toBe(409)

      await expect(page.getByRole('alert')).toContainText('检测到其他端已更新部分题目')
      await expect(page.getByRole('button', { name: '标记不确定', exact: true })).toHaveAttribute('aria-pressed', 'false')
      await expect(nav.getByRole('button', { name: new RegExp(`^第 ${thirdNumber} 题，.*标记不确定`) })).toBeVisible()

      // 点击“保存本页修改”提交合并后的标记，并在设备 B 刷新验证最终结果一致
      const retryMergedSave = waitForSave(page)
      await page.getByRole('button', { name: '保存本页修改' }).click()
      expect((await retryMergedSave).status()).toBe(200)
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.locator('.assessment-sync-text')).toContainText('已保存')

      await deviceTwo.reload()
      await expect(deviceTwo.getByRole('heading', { name: '能力测评' })).toBeVisible()
      await expect(navTwo.getByRole('button', { name: new RegExp(`^第 ${multiNumber} 题，.*标记不确定`) })).toBeVisible()
      await expect(navTwo.getByRole('button', { name: new RegExp(`^第 ${thirdNumber} 题，.*标记不确定`) })).toBeVisible()
      await expect(navTwo.getByRole('button', { name: new RegExp(`^第 ${singleNumber} 题，.*标记不确定`) })).toHaveCount(0)

      await deviceTwoContext.close()
      deviceTwoContext = null

      // 完成全部 18 题并提交，此时最终冻结的不确定标记为 multiNumber（必错多选题）与 thirdNumber
      const reportId = await completeAllQuestionsAndSubmit(page)
      await expect(page.getByRole('heading', { name: '测试开发 · 能力画像' })).toBeVisible()

      // 展开作答复盘并验证分类汇总与全部 6 项筛选按钮
      await page.getByRole('button', { name: '查看本次作答' }).click()
      const reviewSection = page.locator('section.attempt-review')
      await expect(reviewSection.getByRole('status')).toContainText('共 18 道题')

      const summaryText = await reviewSection.locator('.attempt-review__summary').innerText()
      const countsMatch = /复盘分类：不确定但答对 (\d+) 题 · 不确定且答错 (\d+) 题 · 普通错题 (\d+) 题/.exec(summaryText)
      expect(countsMatch).not.toBeNull()
      const uncertainCorrectCount = Number(countsMatch![1])
      const uncertainWrongCount = Number(countsMatch![2])
      const plainWrongCount = Number(countsMatch![3])

      expect(uncertainCorrectCount + uncertainWrongCount).toBe(2)
      expect(uncertainWrongCount).toBeGreaterThanOrEqual(1)

      const reviewList = reviewSection.getByRole('list', { name: '作答明细' })
      const filterGroup = reviewSection.getByRole('group', { name: '题目筛选' })

      // 筛选“不确定题”
      const uncertainBtn = filterGroup.getByRole('button', { name: '不确定题', exact: true })
      await uncertainBtn.click()
      await expect(uncertainBtn).toHaveAttribute('aria-pressed', 'true')
      await expect(reviewSection.getByRole('status')).toContainText('共 2 道题')
      await expect(reviewList.locator('> li')).toHaveCount(2)
      const uncertainText = await reviewList.innerText()
      expect(uncertainText).toContain(`第 ${multiNumber} 题`)
      expect(uncertainText).toContain(`第 ${thirdNumber} 题`)
      expect(uncertainText).not.toContain(`第 ${singleNumber} 题`)

      // 筛选“不确定且答错”
      const uncertainWrongBtn = filterGroup.getByRole('button', { name: '不确定且答错', exact: true })
      await uncertainWrongBtn.click()
      await expect(uncertainWrongBtn).toHaveAttribute('aria-pressed', 'true')
      await expect(reviewSection.getByRole('status')).toContainText(`共 ${uncertainWrongCount} 道题`)
      const uncertainWrongCards = reviewList.locator('article.attempt-review__card')
      await expect(uncertainWrongCards).toHaveCount(uncertainWrongCount)
      for (let i = 0; i < uncertainWrongCount; i += 1) {
        await expect(uncertainWrongCards.nth(i)).toHaveAttribute('data-review-category', 'uncertain_wrong')
        await expect(uncertainWrongCards.nth(i)).toContainText('★ 不确定且答错')
      }
      await expect(reviewList).toContainText(`第 ${multiNumber} 题`)

      // 筛选“不确定但答对”
      const uncertainCorrectBtn = filterGroup.getByRole('button', { name: '不确定但答对', exact: true })
      await uncertainCorrectBtn.click()
      await expect(uncertainCorrectBtn).toHaveAttribute('aria-pressed', 'true')
      await expect(reviewSection.getByRole('status')).toContainText(`共 ${uncertainCorrectCount} 道题`)
      if (uncertainCorrectCount > 0) {
        const cards = reviewList.locator('article.attempt-review__card')
        await expect(cards).toHaveCount(uncertainCorrectCount)
        for (let i = 0; i < uncertainCorrectCount; i += 1) {
          await expect(cards.nth(i)).toHaveAttribute('data-review-category', 'uncertain_correct')
          await expect(cards.nth(i)).toContainText('★ 不确定但答对')
        }
      } else {
        await expect(reviewSection.getByText('本次没有不确定但答对的题目。')).toBeVisible()
      }

      // 筛选“普通错题”
      const plainWrongBtn = filterGroup.getByRole('button', { name: '普通错题', exact: true })
      await plainWrongBtn.click()
      await expect(plainWrongBtn).toHaveAttribute('aria-pressed', 'true')
      await expect(reviewSection.getByRole('status')).toContainText(`共 ${plainWrongCount} 道题`)
      if (plainWrongCount > 0) {
        const cards = reviewList.locator('article.attempt-review__card')
        await expect(cards).toHaveCount(plainWrongCount)
        for (let i = 0; i < plainWrongCount; i += 1) {
          await expect(cards.nth(i)).toHaveAttribute('data-review-category', 'plain_wrong')
          await expect(cards.nth(i)).toContainText('普通错题')
        }
      } else {
        await expect(reviewSection.getByText('本次没有普通错题。')).toBeVisible()
      }

      // 筛选“只看错题”应等于“不确定且答错 + 普通错题”
      const wrongBtn = filterGroup.getByRole('button', { name: '只看错题', exact: true })
      await wrongBtn.click()
      await expect(wrongBtn).toHaveAttribute('aria-pressed', 'true')
      await expect(reviewSection.getByRole('status')).toContainText(`共 ${uncertainWrongCount + plainWrongCount} 道题`)

      // 复测开启新测评实例时标记应清空隔离，且原历史报告标记保持冻结不变
      await page.getByRole('button', { name: '查看历史测评记录' }).click()
      await expect(page).toHaveURL(/\/history$/)
      await page.getByRole('button', { name: '复测该岗位' }).click()
      await expect(page).toHaveURL(/\/attempts\/[^/]+$/)
      await expect(page.getByRole('heading', { name: '能力测评' })).toBeVisible()
      await expect(page.getByRole('navigation', { name: '题号导航' }).getByRole('button', { name: /标记不确定/ })).toHaveCount(0)

      await page.goto(`/reports/${reportId}`)
      await expect(page.getByRole('heading', { name: '测试开发 · 能力画像' })).toBeVisible()
      await page.getByRole('button', { name: '查看本次作答' }).click()
      await reviewSection.getByRole('group', { name: '题目筛选' }).getByRole('button', { name: '不确定题', exact: true }).click()
      await expect(reviewSection.getByRole('status')).toContainText('共 2 道题')
    } catch (error) {
      failed = true
      throw error
    } finally {
      await attachFailureDiagnostics(testInfo, collectors, failed)
      if (deviceTwoContext) {
        await deviceTwoContext.close()
      }
    }
  })
})
