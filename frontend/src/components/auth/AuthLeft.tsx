import AuthShowcase from './AuthShowcase'
import Brand from './Brand'

export default function AuthLeft() {
  return (
    <aside className="left-panel">
      <header className="left-header">
        <Brand />
      </header>

      <div className="left-content">
        <div className="left-heading">
          <h1>
            学了这么多，<br />
            到底
            <span className="headline-emphasis">
              掌握了多少
              <svg className="headline-underline" viewBox="0 0 184 14" fill="none" aria-hidden="true">
                <path
                  className="pen-draw pen-draw--headline"
                  d="M 3 9 C 46 4.5, 134 4, 181 8.5"
                  stroke="#6354B8"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            ？
          </h1>
          <p className="left-desc">选一个目标岗位，测测自己的计算机基础。</p>
        </div>

        <AuthShowcase />
      </div>
    </aside>
  )
}
