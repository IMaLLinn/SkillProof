import { useEffect, useState } from 'react'
import { apiRequest } from '../../api'
import { DIMENSION_ORDER, scoreText } from '../../lib/reportUtils'

type Reference = { roleId: string; sampleCount: number; source: string; weight: number; vector: Record<string, number> }
const names = ['程序设计', '算法基础', '数据库', '计算机网络', '操作系统', '软件工程']

export function RoleReference({ roleId }: { roleId: string }) {
  const [data, setData] = useState<Reference>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    apiRequest<Reference>(`/roles/${encodeURIComponent(roleId)}/population`, {
      authenticated: true, signal: controller.signal,
    }).then((value) => {
      if (controller.signal.aborted) return
      if (value.roleId !== roleId || !Number.isInteger(value.sampleCount) || value.sampleCount < 0 ||
        !['preset', 'weighted', 'samples'].includes(value.source) || !value.vector ||
        DIMENSION_ORDER.some((id) => !Number.isFinite(value.vector[id]) || value.vector[id] < 0 || value.vector[id] > 100)) {
        throw new Error('岗位参考数据格式无效')
      }
      setData(value)
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '加载失败')
    })
    return () => controller.abort()
  }, [roleId, retry])
  return <section aria-label="岗位六维参考">
    {error ? <p role="alert">{error} <button type="button" onClick={() => { setError(''); setRetry(retry + 1) }}>重试</button></p>
      : !data ? <p role="status">正在加载岗位参考…</p> : <>
        <h3>{data.source === 'preset' ? '岗位预设参考' : '同岗位群体参考'}</h3>
        <p>实测样本 {data.sampleCount}（每账号仅计最新有效结果）</p>
        <p>{data.source === 'preset' ? `团队暂定参考，用于演示和自查，非实测均值或岗位胜任标准。虚拟样本权重 ${data.weight}，不计入实测样本数。`
          : data.source === 'weighted' ? `预设与实测结果的加权参考，虚拟样本权重 ${data.weight}，不计入实测样本数。` : '按有效测评记录计算的六维均值。'}</p>
        <dl>{DIMENSION_ORDER.map((id, i) => <div key={id}><dt>{names[i]}</dt><dd>{scoreText(data.vector[id])} / 100</dd></div>)}</dl>
      </>}
  </section>
}
