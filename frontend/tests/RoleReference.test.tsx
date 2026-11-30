import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { RoleReference } from '../src/components/reports/RoleReference'
import { DIMENSION_ORDER } from '../src/lib/reportUtils'
import { stubFetch } from './stubFetch'

test('shows zero measured samples separately from preset and retries errors', async () => {
  stubFetch().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json({
    roleId: 'frontend', sampleCount: 0, source: 'preset', weight: 0,
    vector: Object.fromEntries(DIMENSION_ORDER.map((id) => [id, 75])),
  }))
  render(<RoleReference roleId="frontend" />)
  expect((await screen.findByRole('alert')).textContent).toContain('无法连接服务器')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(await screen.findByRole('heading', { name: '岗位预设参考' })).toBeTruthy()
  expect(screen.getByText(/实测样本 0/)).toBeTruthy()
  expect(screen.getAllByText('75 / 100')).toHaveLength(6)
})
