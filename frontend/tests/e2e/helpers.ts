import crypto from 'node:crypto'
import { expect, type Page, type TestInfo } from '@playwright/test'

export const DEFAULT_PASSWORD = 'PlaywrightPass123!'

export function uniqueEmail(prefix: string): string {
  return `e2e-${prefix}-${crypto.randomUUID().slice(0, 8)}@example.invalid`
}

export function trackPageDiagnostics(page: Page): () => string[] {
  const entries: string[] = []

  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      entries.push(`[console.${message.type()}] ${message.text()}`)
    }
  })

  page.on('pageerror', (error) => {
    entries.push(`[pageerror] ${error.message}`)
  })

  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText ?? 'unknown'
    entries.push(`[requestfailed] ${request.method()} ${request.url()} (${failure})`)
  })

  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      entries.push(`[api ${response.status()}] ${response.request().method()} ${response.url()}`)
    }
  })

  return () => entries
}

export async function attachFailureDiagnostics(
  testInfo: TestInfo,
  collectors: Array<{ label: string; read: () => string[] }>,
  failed = testInfo.status !== testInfo.expectedStatus,
): Promise<void> {
  if (!failed) return
  const sections = collectors.map(({ label, read }) => {
    const lines = read()
    return `=== ${label} ===\n${lines.length ? lines.join('\n') : '(no console/page/API error logs)'}`
  })
  await testInfo.attach('browser-diagnostics.txt', {
    body: Buffer.from(sections.join('\n\n'), 'utf-8'),
    contentType: 'text/plain',
  })
}

export async function registerViaUi(
  page: Page,
  account: { email: string; name: string; password?: string },
): Promise<void> {
  const password = account.password ?? DEFAULT_PASSWORD
  await page.goto('/register')
  await expect(page.getByRole('heading', { name: '创建账号' })).toBeVisible()
  await page.getByLabel('邮箱').fill(account.email)
  await page.getByLabel('姓名').fill(account.name)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '注册', exact: true }).click()
  await expect(page.getByRole('heading', { name: '个人首页' })).toBeVisible()
  await expect(page.getByRole('main').getByText(`你好，${account.name}`)).toBeVisible()
}

export async function loginViaUi(
  page: Page,
  account: { email: string; password?: string; name?: string },
): Promise<void> {
  const password = account.password ?? DEFAULT_PASSWORD
  await expect(page.getByRole('heading', { name: '欢迎回来' })).toBeVisible()
  await page.getByLabel('邮箱').fill(account.email)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('heading', { name: '个人首页' })).toBeVisible()
  if (account.name) {
    await expect(page.getByRole('main').getByText(`你好，${account.name}`)).toBeVisible()
  }
}

export async function openJobsAndSelectRole(page: Page, roleName: string): Promise<void> {
  const startFromHome = page.getByRole('button', { name: '开始测评' })
  if (await startFromHome.isVisible()) {
    await startFromHome.click()
  }
  await expect(page.getByRole('heading', { name: '选择目标岗位' })).toBeVisible()
  const roleCard = page.locator('article.job-card', {
    has: page.getByRole('heading', { name: roleName, exact: true }),
  })
  await expect(roleCard).toBeVisible()
  await roleCard.getByRole('button', { name: /选择该岗位|已选择/ }).click()
  await expect(page.getByRole('status').filter({ hasText: `已选择：${roleName}` })).toBeVisible()
}

export async function startAssessmentForRole(page: Page, roleName: string): Promise<string> {
  await openJobsAndSelectRole(page, roleName)
  await page.getByRole('button', { name: '开始 / 继续测评' }).click()
  await expect(page).toHaveURL(/\/attempts\/[^/]+$/)
  await expect(page.getByRole('heading', { name: '能力测评' })).toBeVisible()
  await expect(page.getByRole('region', { name: '当前题目' })).toBeVisible()
  const match = /\/attempts\/([^/]+)$/.exec(page.url())
  if (!match) throw new Error(`Expected attempt URL, got: ${page.url()}`)
  return decodeURIComponent(match[1])
}

export async function getCurrentQuestionType(page: Page): Promise<'single' | 'multiple'> {
  const currentSection = page.getByRole('region', { name: '当前题目' })
  if (await currentSection.getByText('多选题', { exact: true }).isVisible()) {
    return 'multiple'
  }
  await expect(currentSection.getByText('单选题', { exact: true })).toBeVisible()
  return 'single'
}

export async function goToQuestion(page: Page, number: number): Promise<void> {
  const nav = page.getByRole('navigation', { name: '题号导航' })
  const button = nav.getByRole('button', { name: new RegExp(`^第 ${number} 题，`) })
  await button.click()
  await expect(button).toHaveAttribute('aria-current', 'step')
}

export async function findQuestionIndexByType(
  page: Page,
  targetType: 'single' | 'multiple',
  total = 18,
): Promise<number> {
  for (let number = 1; number <= total; number += 1) {
    await goToQuestion(page, number)
    const type = await getCurrentQuestionType(page)
    if (type === targetType) return number
  }
  throw new Error(`No ${targetType} question found in this ${total}-question attempt`)
}

export async function completeAllQuestionsAndSubmit(page: Page, total = 18): Promise<string> {
  const currentSection = page.getByRole('region', { name: '当前题目' })
  let selectedMultipleCount = 0

  for (let number = 1; number <= total; number += 1) {
    await goToQuestion(page, number)
    const type = await getCurrentQuestionType(page)
    const inputs = currentSection.locator('fieldset input')
    const checkedCount = await currentSection.locator('fieldset input:checked').count()
    if (checkedCount === 0) {
      if (type === 'single') {
        await inputs.nth(0).check()
      } else {
        // Selecting only one option on multiple-choice questions is guaranteed wrong in the published bank
        // (every published multiple-choice question has >= 2 correct options), ensuring wrongbook coverage.
        // On a second multiple-choice question, select all options (also guaranteed wrong) to exercise multi-check.
        if (selectedMultipleCount === 0) {
          await inputs.nth(0).check()
        } else {
          const count = await inputs.count()
          for (let i = 0; i < count; i += 1) {
            await inputs.nth(i).check()
          }
        }
        selectedMultipleCount += 1
      }
    }
  }

  await expect(page.getByText(`已答 ${total} 题`)).toBeVisible()
  await expect(page.getByText('未答 0 题')).toBeVisible()
  await expect(page.getByText('已全部作答')).toBeVisible()

  await page.getByRole('button', { name: '提交测评' }).click()
  await expect(page).toHaveURL(/\/reports\/[^/]+$/)
  await expect(page.getByRole('heading', { name: /能力画像$/ })).toBeVisible()

  const match = /\/reports\/([^/]+)$/.exec(page.url())
  if (!match) throw new Error(`Expected report URL, got: ${page.url()}`)
  return decodeURIComponent(match[1])
}
