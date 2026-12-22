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

test.describe('桌面端完整测评与错题闭环回归', () => {
  test('完整18题作答提交、能力画像、作答复盘、错题重练与掌握状态', async ({ page }, testInfo) => {
    const readLogs = trackPageDiagnostics(page)
    let failed = false
    try {
      const email = uniqueEmail('full-wrongbook')
      await registerViaUi(page, { email, name: '全流程测试同学' })

      // 选择测试开发岗位（保证包含多选题，按单选策略可稳定产生错题供错题本验证）
      await startAssessmentForRole(page, '测试开发')

      // 未答完直接提交时应给出未作答题数提示并定位到未答题
      await goToQuestion(page, 1)
      await page.getByRole('region', { name: '当前题目' }).locator('fieldset input').nth(0).check()
      await page.getByRole('button', { name: '提交测评' }).click()
      await expect(page.getByRole('alert')).toContainText('还有 17 题未作答')

      // 完成全部 18 题并提交，进入能力画像报告页
      const reportId = await completeAllQuestionsAndSubmit(page)
      await expect(page.getByRole('heading', { name: '测试开发 · 能力画像' })).toBeVisible()
      await expect(page.getByText('18 道')).toBeVisible()
      await expect(page.getByRole('heading', { name: '六维知识表现' })).toBeVisible()
      await expect(page.getByRole('heading', { name: '薄弱维度与优先提升方向' })).toBeVisible()
      await expect(page.getByRole('heading', { name: '学习建议' })).toBeVisible()

      // 校验维度得分明细包含全部六个维度
      const scoreTable = page.getByRole('table', { name: '六个知识维度的答对数与维度分' })
      for (const dim of ['程序设计', '算法基础', '数据库', '计算机网络', '操作系统', '软件工程']) {
        await expect(scoreTable.getByRole('rowheader', { name: dim })).toBeVisible()
      }

      // 切换个人/群体对比
      const compareToggle = page.getByRole('button', { name: '切换为群体对比' })
      await compareToggle.click()
      await expect(page.getByRole('table', { name: '个人与同岗位群体六维对比' })).toBeVisible()

      // 展开作答复盘，验证全题 18 题与只看错题筛选
      await page.getByRole('button', { name: '查看本次作答' }).click()
      const reviewSection = page.locator('section.attempt-review')
      await expect(reviewSection.getByRole('status')).toContainText('共 18 道题')
      await reviewSection.getByRole('button', { name: '只看错题' }).click()
      const wrongListItems = reviewSection.getByRole('list', { name: '作答明细' }).locator('> li')
      const wrongCount = await wrongListItems.count()
      expect(wrongCount).toBeGreaterThan(0)
      await expect(wrongListItems.first()).toContainText('答错')
      await expect(wrongListItems.first()).toContainText('解析')

      // 进入错题本，校验待复习数量、打开详情、按页面解析中的正确答案重练并验证掌握状态
      await page.getByRole('button', { name: '查看错题本' }).click()
      await expect(page).toHaveURL(/\/wrongbook$/)
      await expect(page.getByRole('heading', { name: '错题本' })).toBeVisible()

      const wrongListRegion = page.getByRole('region', { name: '错题列表' })
      await expect(wrongListRegion.getByRole('status')).toContainText(`共${wrongCount}条`)

      const filters = page.getByRole('form', { name: '筛选错题' })
      const roleFilter = filters.getByLabel('岗位')
      for (const role of ['后端开发', '前端开发', '算法方向', '测试开发']) {
        await expect(roleFilter.getByRole('option', { name: role })).toHaveCount(1)
      }
      await roleFilter.selectOption({ label: '后端开发' })
      await expect(wrongListRegion.getByRole('status')).toContainText('共0条')
      await filters.getByRole('button', { name: '清除筛选' }).click()
      await expect(wrongListRegion.getByRole('status')).toContainText(`共${wrongCount}条`)

      const firstRecord = wrongListRegion.locator('button.wb-record').first()
      await firstRecord.click()

      const detailRegion = page.getByRole('region', { name: '错题详情' })
      await expect(detailRegion.getByRole('heading', { name: '答案解析' })).toBeVisible()
      await expect(detailRegion.getByText('待复习', { exact: true })).toBeVisible()

      // 从页面详情读取当前错题的正确答案，避免依赖随机抽题内容
      const answerText = await detailRegion.getByText(/原测评答案：.*；正确答案：/).innerText()
      const correctAnswerText = answerText.split('；正确答案：')[1]
      const correctOptionIds = correctAnswerText
        .split('、')
        .map((item) => item.trim())
        .filter(Boolean)
      expect(correctOptionIds.length).toBeGreaterThan(0)

      // 发起重练并提交正确答案
      await detailRegion.getByRole('button', { name: '重练这道题' }).click()
      const practiceForm = detailRegion.getByRole('form', { name: '错题重练' })
      for (const optionId of correctOptionIds) {
        await practiceForm.locator(`input[value="${optionId}"]`).check()
      }
      await practiceForm.getByRole('button', { name: '提交重练答案' }).click()
      await expect(detailRegion.getByRole('status')).toContainText('本次重练回答正确')
      await expect(detailRegion.getByRole('status')).toContainText('已重练1次')
      await expect(detailRegion.getByText('重练记录（1 次）')).toBeVisible()

      // 重练答对不自动变更掌握状态，手动标记为已掌握并验证刷新持久化
      await expect(detailRegion.getByText('待复习', { exact: true })).toBeVisible()
      await detailRegion.getByRole('button', { name: '标记为已掌握' }).click()
      await expect(detailRegion.getByText('已掌握', { exact: true })).toBeVisible()
      await expect(detailRegion.getByRole('button', { name: '移回待复习' })).toBeVisible()

      await page.reload()
      await expect(page.getByRole('heading', { name: '错题本' })).toBeVisible()
      await page.getByRole('navigation', { name: '错题状态' }).getByRole('button', { name: /^已掌握 1$/ }).click()
      await expect(wrongListRegion.getByRole('status')).toContainText('共1条')
      await wrongListRegion.locator('button.wb-record').first().click()
      await expect(detailRegion.getByText('重练记录（1 次）')).toBeVisible()
      await detailRegion.getByRole('button', { name: '查看原报告' }).click()
      await expect(page).toHaveURL(new RegExp(`/reports/${reportId}$`))
    } catch (error) {
      failed = true
      throw error
    } finally {
      await attachFailureDiagnostics(testInfo, [{ label: 'desktop', read: readLogs }], failed)
    }
  })
})
