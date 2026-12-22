type BrandProps = {
  size?: 'sm' | 'md'
}

export default function Brand({ size = 'md' }: BrandProps) {
  return (
    <span className={`brand${size === 'sm' ? ' brand--sm' : ''}`}>
      <span className="brand-mark" aria-hidden="true"><i /><i /></span>
      <span>SkillProof</span>
    </span>
  )
}
