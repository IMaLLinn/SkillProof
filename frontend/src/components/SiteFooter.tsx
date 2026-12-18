function filingLink(number: string | undefined, url: string | undefined) {
  const label = number?.trim()
  if (!label || !url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? { label, url: parsed.href } : null
  } catch {
    return null
  }
}

export default function SiteFooter() {
  const icp = filingLink(import.meta.env.VITE_ICP_NUMBER, import.meta.env.VITE_ICP_URL)
  const publicSecurity = filingLink(
    import.meta.env.VITE_PUBLIC_SECURITY_NUMBER,
    import.meta.env.VITE_PUBLIC_SECURITY_URL,
  )

  return (
    <footer className="site-footer">
      <span>SkillProof</span>
      {icp && <a href={icp.url} target="_blank" rel="noopener noreferrer">{icp.label}</a>}
      {publicSecurity && <a href={publicSecurity.url} target="_blank" rel="noopener noreferrer">{publicSecurity.label}</a>}
    </footer>
  )
}
