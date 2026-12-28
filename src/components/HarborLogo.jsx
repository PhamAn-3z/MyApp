// Logo động bằng SVG + CSS thuần (siêu nhẹ, không cần thư viện ngoài)
export default function HarborLogo() {
  return (
    <svg
      className="harbor-logo"
      width="44"
      height="44"
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="logo-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0b4f6c" />
          <stop offset="55%" stopColor="#0f766e" />
          <stop offset="100%" stopColor="#14b8a6" />
        </linearGradient>
        <linearGradient id="logo-sea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0d6e6e" />
          <stop offset="100%" stopColor="#083344" />
        </linearGradient>
        <clipPath id="logo-rounded">
          <rect width="128" height="128" rx="28" />
        </clipPath>
      </defs>

      <g clipPath="url(#logo-rounded)">
        <rect width="128" height="128" fill="url(#logo-sky)" />

        {/* Vầng nắng dịu nhẹ nhấp nháy */}
        <circle className="logo-sun-glow" cx="80" cy="48" r="18" fill="#fef3c7" />
        <circle cx="80" cy="48" r="11" fill="#fde68a" fillOpacity="0.9" />

        {/* Chùm đèn hải đăng tỏa nhẹ */}
        <path
          className="logo-beam"
          d="M56 42L20 26v32l36-16z"
          fill="#fef9c3"
        />

        {/* Ngọn hải đăng */}
        <path d="M53 78L57 44h10l4 34H53z" fill="#ffffff" />
        <rect x="55.5" y="54" width="13" height="6" fill="#0f766e" />
        <rect className="logo-lamp" x="56" y="40" width="12" height="5" rx="1.5" fill="#fde68a" />
        <path d="M55 40l7-7 7 7H55z" fill="#083344" />

        {/* Mỏm đảo xanh */}
        <path
          d="M18 82c10-9 28-11 44-9 18 2 34 4 48 9v10H18V82z"
          fill="#0f5132"
          fillOpacity="0.55"
        />

        {/* Lớp sóng biển chuyển động nhẹ */}
        <path
          d="M0 84c18-6 34-6 52 0s34 6 52 0 18-4 24-2v46H0V84z"
          fill="url(#logo-sea)"
        />
        <g className="logo-wave-1">
          <path
            d="M-12 96c14-4 28-4 42 0s28 4 42 0 28-4 42 0 28 4 42 0"
            stroke="#99f6e4"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeOpacity="0.72"
          />
        </g>
        <g className="logo-wave-2">
          <path
            d="M-8 108c12-3 24-3 36 0s24 3 36 0 24-3 36 0 24 3 36 0"
            stroke="#ccfbf1"
            strokeWidth="3"
            strokeLinecap="round"
            strokeOpacity="0.48"
          />
        </g>
      </g>
    </svg>
  );
}
