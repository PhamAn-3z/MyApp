// Logo động cầu vồng & hải đăng bằng SVG + CSS thuần (0 thư viện ngoài)
export default function HarborLogo() {
  return (
    <svg
      className="harbor-logo"
      width="46"
      height="46"
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="logo-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="55%" stopColor="#bae6fd" />
          <stop offset="100%" stopColor="#fef3c7" />
        </linearGradient>
        <linearGradient id="logo-sea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0ea5e9" />
          <stop offset="100%" stopColor="#0369a1" />
        </linearGradient>
        <clipPath id="logo-rounded">
          <rect width="128" height="128" rx="28" />
        </clipPath>
      </defs>

      <g clipPath="url(#logo-rounded)">
        <rect width="128" height="128" fill="url(#logo-sky)" />

        {/* Cầu vồng rực rỡ dịu mắt */}
        <g className="logo-rainbow">
          <circle cx="64" cy="86" r="56" stroke="#fb7185" strokeWidth="5.5" strokeOpacity="0.88" />
          <circle cx="64" cy="86" r="50.5" stroke="#fbbf24" strokeWidth="5.5" strokeOpacity="0.9" />
          <circle cx="64" cy="86" r="45" stroke="#34d399" strokeWidth="5.5" strokeOpacity="0.85" />
          <circle cx="64" cy="86" r="39.5" stroke="#60a5fa" strokeWidth="5.5" strokeOpacity="0.85" />
          <circle cx="64" cy="86" r="34" stroke="#c084fc" strokeWidth="5.5" strokeOpacity="0.82" />
        </g>

        {/* Mặt trời vàng ấm tỏa sáng */}
        <circle className="logo-sun-glow" cx="96" cy="40" r="16" fill="#fef08a" />
        <circle cx="96" cy="40" r="9.5" fill="#fde047" />

        {/* Chùm sáng đèn hải đăng */}
        <path className="logo-beam" d="M56 42L20 26v32l36-16z" fill="#fef9c3" />

        {/* Ngọn hải đăng trắng sáng */}
        <path d="M53 80L57 44h10l4 36H53z" fill="#ffffff" />
        <rect x="55.5" y="54" width="13" height="6" fill="#fb7185" />
        <rect x="54.2" y="66" width="15.6" height="5" fill="#38bdf8" />
        <rect className="logo-lamp" x="56" y="40" width="12" height="5" rx="1.5" fill="#fde047" />
        <path d="M54 40l8-8 8 8H54z" fill="#f43f5e" />

        {/* Mỏm đảo xanh tươi */}
        <path d="M16 84c12-10 30-12 48-9 18 3 34 4 48 9v10H16V84z" fill="#22c55e" />

        {/* Sóng biển xanh trong chuyển động */}
        <path d="M0 84c18-6 34-6 52 0s34 6 52 0 18-4 24-2v46H0V84z" fill="url(#logo-sea)" />
        <g className="logo-wave-1">
          <path
            d="M-12 97c14-4 28-4 42 0s28 4 42 0 28-4 42 0 28 4 42 0"
            stroke="#e0f2fe"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeOpacity="0.85"
          />
        </g>
        <g className="logo-wave-2">
          <path
            d="M-8 110c12-3 24-3 36 0s24 3 36 0 24-3 36 0 24 3 36 0"
            stroke="#bae6fd"
            strokeWidth="3"
            strokeLinecap="round"
            strokeOpacity="0.65"
          />
        </g>
      </g>
    </svg>
  );
}
