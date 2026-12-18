import { render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import SiteFooter from '../src/components/SiteFooter'

afterEach(() => vi.unstubAllEnvs())

test('uses the configured filing numbers and query links', () => {
  vi.stubEnv('VITE_ICP_NUMBER', '冀ICP备2026049150号')
  vi.stubEnv('VITE_ICP_URL', 'https://beian.miit.gov.cn/')
  vi.stubEnv('VITE_PUBLIC_SECURITY_NUMBER', '公安联网备案示例')
  vi.stubEnv('VITE_PUBLIC_SECURITY_URL', 'https://beian.mps.gov.cn/#/query/webSearch')
  render(<SiteFooter />)

  expect(screen.getByRole<HTMLAnchorElement>('link', { name: '冀ICP备2026049150号' }).href).toBe('https://beian.miit.gov.cn/')
  expect(screen.getByRole<HTMLAnchorElement>('link', { name: '公安联网备案示例' }).href).toBe('https://beian.mps.gov.cn/#/query/webSearch')
})

test('hides filings with missing settings or invalid query URLs', () => {
  vi.stubEnv('VITE_ICP_NUMBER', 'ICP')
  vi.stubEnv('VITE_ICP_URL', undefined)
  vi.stubEnv('VITE_PUBLIC_SECURITY_NUMBER', '公安联网备案示例')
  vi.stubEnv('VITE_PUBLIC_SECURITY_URL', 'javascript:void(0)')
  const { rerender } = render(<SiteFooter />)
  expect(screen.queryByRole('link')).toBeNull()

  vi.stubEnv('VITE_ICP_NUMBER', '  ')
  vi.stubEnv('VITE_ICP_URL', 'https://beian.miit.gov.cn/')
  vi.stubEnv('VITE_PUBLIC_SECURITY_URL', 'invalid URL')
  rerender(<SiteFooter />)
  expect(screen.queryByRole('link')).toBeNull()
})
