const DIMENSIONS = [
  { text: '程序设计', x: 150, y: 26, anchor: 'middle' as const },
  { text: '算法基础', x: 224, y: 70, anchor: 'start' as const },
  { text: '数据库', x: 224, y: 148, anchor: 'start' as const, weak: true },
  { text: '计算机网络', x: 150, y: 192, anchor: 'middle' as const },
  { text: '操作系统', x: 76, y: 148, anchor: 'end' as const },
  { text: '软件工程', x: 76, y: 70, anchor: 'end' as const },
]

export default function AuthShowcase() {
  return (
    <div className="paper-stack" aria-hidden="true">
      {/* Second exam sheet peeking out behind the main report */}
      <div className="paper-sheet-back">
        <div className="paper-back-lines">
          <span />
          <span />
          <span />
        </div>
      </div>

      {/* Main annotated assessment report sheet */}
      <div className="paper-sheet-main">
        {/* Brushed metallic paperclip pinned at top-left */}
        <svg className="paperclip-svg" viewBox="0 0 32 60" fill="none" role="presentation">
          <defs>
            <linearGradient id="clipMetal" x1="6" y1="4" x2="26" y2="54" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#9A98A4" />
              <stop offset="45%" stopColor="#5D5B67" />
              <stop offset="100%" stopColor="#8A8894" />
            </linearGradient>
          </defs>
          {/* Soft shadow cast on paper */}
          <path
            d="M 20 17 L 20 43 C 20 49.5, 11 49.5, 11 43 L 11 13 C 11 6, 24 6, 24 13 L 24 39 C 24 42.5, 15.5 42.5, 15.5 39 L 15.5 19"
            stroke="rgba(34, 34, 34, 0.14)"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="translate(1.2, 1.8)"
          />
          {/* Main metallic wire */}
          <path
            d="M 20 16 L 20 42 C 20 48.5, 11 48.5, 11 42 L 11 12 C 11 5, 24 5, 24 12 L 24 38 C 24 41.5, 15.5 41.5, 15.5 38 L 15.5 18"
            stroke="url(#clipMetal)"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Subtle specular highlight along top loop */}
          <path
            d="M 11.4 13 C 11.4 7, 22.8 6.8, 23.6 12"
            stroke="rgba(255, 255, 255, 0.55)"
            strokeWidth="0.9"
            strokeLinecap="round"
          />
        </svg>

        {/* Printed report header */}
        <div className="paper-head">
          <div className="paper-meta">
            <span className="paper-tag">能力测评报告 · 示例</span>
            <strong className="paper-role">后端开发方向</strong>
          </div>

          {/* Handwritten score 78 with hand-drawn purple circle */}
          <div className="paper-score-wrap">
            <span className="paper-score-num">78</span>
            <svg className="score-circle-svg" viewBox="0 0 74 52" fill="none" role="presentation">
              <path
                className="pen-draw pen-draw--circle"
                d="M 48 6 C 24 3, 6 14, 7 29 C 8 43, 28 49, 50 45 C 67 42, 71 25, 62 14 C 55 6, 39 5, 29 9"
                stroke="#6354B8"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </div>

        {/* Center radar + purple pen underline under 数据库 */}
        <div className="paper-body">
          <svg className="paper-radar-svg" viewBox="0 0 300 206" fill="none" role="presentation">
            {/* Concentric hex grid */}
            <polygon points="150,38 209,72 209,140 150,174 91,140 91,72" stroke="#DFDDE4" strokeWidth="1" />
            <polygon points="150,61 189,83.5 189,128.5 150,151 111,128.5 111,83.5" stroke="#E8E6EC" strokeWidth="1" />
            <polygon points="150,84 169.5,95 169.5,117 150,128 130.5,117 130.5,95" stroke="#EFEFF3" strokeWidth="1" />

            {/* Spokes */}
            <line x1="150" y1="38" x2="150" y2="174" stroke="#E8E6EC" strokeWidth="1" />
            <line x1="91" y1="72" x2="209" y2="140" stroke="#E8E6EC" strokeWidth="1" />
            <line x1="209" y1="72" x2="91" y2="140" stroke="#E8E6EC" strokeWidth="1" />

            {/* Expanding ability polygon */}
            <g className="paper-radar-expand">
              <polygon
                points="150,46 196,81 175,121 150,160 103,133 108,83"
                fill="#E5E0FA"
                fillOpacity="0.72"
                stroke="#6354B8"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
              <circle cx="150" cy="46" r="2.8" fill="#6354B8" />
              <circle cx="196" cy="81" r="2.8" fill="#6354B8" />
              <circle cx="175" cy="121" r="3.4" fill="#FFFFFF" stroke="#6354B8" strokeWidth="2" />
              <circle cx="150" cy="160" r="2.8" fill="#6354B8" />
              <circle cx="103" cy="133" r="2.8" fill="#6354B8" />
              <circle cx="108" cy="83" r="2.8" fill="#6354B8" />
            </g>

            {/* Printed dimension labels */}
            {DIMENSIONS.map((d) => (
              <text
                key={d.text}
                x={d.x}
                y={d.y}
                textAnchor={d.anchor}
                className={d.weak ? 'paper-dim-label paper-dim-label--weak' : 'paper-dim-label'}
              >
                {d.text}
              </text>
            ))}

            {/* Hand-drawn purple underline beneath "数据库" */}
            <path
              className="pen-draw pen-draw--weak-line"
              d="M 222 154 C 234 152.5, 247 155, 260 153"
              stroke="#6354B8"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </div>

        {/* Footer: concrete sample stats matching 18-question blueprint + quiet mini retest line */}
        <div className="paper-foot">
          <div className="paper-stats">
            <span className="paper-stat-item">答对 <strong>14 / 18</strong> 题</span>
            <span className="paper-stat-item">薄弱项：<strong className="paper-stat-weak">数据库</strong></span>
          </div>

          <div className="paper-trend">
            <span className="paper-trend-label">复测记录</span>
            <svg className="paper-trend-svg" viewBox="0 0 88 26" fill="none" role="presentation">
              <path d="M 4 22 L 84 22" stroke="#DCDAD4" strokeWidth="1" />
              <path
                d="M 10 18 C 26 17, 36 13, 46 11 C 58 9, 68 7, 78 5"
                stroke="#39373F"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <circle cx="10" cy="18" r="2.1" fill="#FFFFFF" stroke="#39373F" strokeWidth="1.4" />
              <circle cx="46" cy="11" r="2.1" fill="#FFFFFF" stroke="#39373F" strokeWidth="1.4" />
              <circle cx="78" cy="5" r="2.5" fill="#6354B8" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  )
}
