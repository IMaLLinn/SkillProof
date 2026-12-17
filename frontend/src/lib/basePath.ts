export function withBasePath(path: string): string {
  return `${import.meta.env.BASE_URL.replace(/\/$/, '')}${path}`
}

export function stripBasePath(pathname: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '')
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : '/'
}
