import { useId, useState } from 'react';
import { cn } from '../../lib/cn';
import { sanitizeImageUrl } from '../../lib/safeUrl';

interface ProductIllustrationProps {
  imageKey: string;
  imageUrl?: string | null;
  alt: string;
  className?: string;
}

function renderSvgArtwork(imageKey: string) {
  switch (imageKey) {
    case 'rope-coiled':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <ellipse
            cx="100"
            cy="88"
            rx="46"
            ry="24"
            fill="#F3E7D0"
            stroke="#9A4F2B"
            strokeWidth="3.5"
          />
          <ellipse
            cx="100"
            cy="78"
            rx="46"
            ry="24"
            fill="none"
            stroke="#B8683B"
            strokeWidth="3.5"
          />
          <ellipse
            cx="100"
            cy="68"
            rx="44"
            ry="22"
            fill="none"
            stroke="#9A4F2B"
            strokeWidth="3.5"
          />
          <ellipse
            cx="100"
            cy="68"
            rx="24"
            ry="11"
            fill="none"
            stroke="#6B341C"
            strokeWidth="2.4"
          />
          <path
            d="M144 82 Q158 96 142 110 Q124 120 98 118"
            fill="none"
            stroke="#9A4F2B"
            strokeWidth="4"
          />
          <path d="M78 48 L84 94 M122 48 L116 94" stroke="#C99A3E" strokeWidth="2.6" />
        </g>
      );

    case 'rope-sisal':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path
            d="M44 96 C58 58 90 58 100 78 C110 98 142 98 156 60"
            fill="none"
            stroke="#9A4F2B"
            strokeWidth="7"
          />
          <path
            d="M44 96 C58 58 90 58 100 78 C110 98 142 98 156 60"
            fill="none"
            stroke="#F3E7D0"
            strokeWidth="2"
            strokeDasharray="5 7"
          />
          <circle cx="100" cy="78" r="16" fill="#F3E7D0" stroke="#6B341C" strokeWidth="3" />
          <path d="M88 78 H112 M100 66 V90" stroke="#9A4F2B" strokeWidth="3" />
        </g>
      );

    case 'rope-lashing':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <rect
            x="66"
            y="40"
            width="68"
            height="12"
            rx="4"
            fill="#9A4F2B"
            stroke="#6B341C"
            strokeWidth="2.5"
          />
          <rect
            x="66"
            y="104"
            width="68"
            height="12"
            rx="4"
            fill="#9A4F2B"
            stroke="#6B341C"
            strokeWidth="2.5"
          />
          <rect
            x="76"
            y="52"
            width="48"
            height="52"
            fill="#F3E7D0"
            stroke="#B8683B"
            strokeWidth="2.5"
          />
          <path
            d="M76 62 H124 M76 72 H124 M76 82 H124 M76 92 H124"
            stroke="#C99A3E"
            strokeWidth="2.4"
          />
          <path d="M124 88 Q152 88 154 110" fill="none" stroke="#9A4F2B" strokeWidth="3" />
        </g>
      );

    case 'pole-long':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <g transform="rotate(-18 100 78)">
            <rect
              x="26"
              y="62"
              width="148"
              height="14"
              rx="5"
              fill="#B8683B"
              stroke="#6B341C"
              strokeWidth="2.5"
            />
            <rect
              x="26"
              y="84"
              width="148"
              height="14"
              rx="5"
              fill="#9A4F2B"
              stroke="#472111"
              strokeWidth="2.5"
            />
            <path d="M52 62 V76 M146 62 V76" stroke="#C99A3E" strokeWidth="3" />
            <path d="M52 84 V98 M146 84 V98" stroke="#C99A3E" strokeWidth="3" />
          </g>
        </g>
      );

    case 'pole-short':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {[56, 84, 112, 140].map((x, idx) => (
            <g key={x} transform={`translate(0, ${idx % 2 === 0 ? -4 : 4})`}>
              <path
                d={`M${x - 8} 44 H${x + 8} V98 L${x} 118 L${x - 8} 98 Z`}
                fill={idx % 2 === 0 ? '#B8683B' : '#9A4F2B'}
                stroke="#6B341C"
                strokeWidth="2.4"
              />
              <path d={`M${x - 8} 54 H${x + 8}`} stroke="#C99A3E" strokeWidth="2" />
            </g>
          ))}
        </g>
      );

    case 'plank-deck':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path
            d="M34 62 L148 44 L168 62 L54 80 Z"
            fill="#B8683B"
            stroke="#6B341C"
            strokeWidth="2.5"
          />
          <path d="M34 62 L54 80 V94 L34 76 Z" fill="#6B341C" stroke="#472111" strokeWidth="2.2" />
          <path d="M54 80 L168 62 V76 L54 94 Z" fill="#9A4F2B" stroke="#472111" strokeWidth="2.2" />
          <path
            d="M34 94 L148 76 L168 94 L54 112 Z"
            fill="#B8683B"
            stroke="#6B341C"
            strokeWidth="2.5"
          />
          <path
            d="M54 112 L168 94 V106 L54 124 Z"
            fill="#9A4F2B"
            stroke="#472111"
            strokeWidth="2.2"
          />
          <path d="M74 62 L134 52" stroke="#F3E7D0" strokeWidth="1.4" strokeOpacity="0.6" />
        </g>
      );

    case 'hammer-carpenter':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <g transform="rotate(-32 100 78)">
            <rect
              x="93"
              y="62"
              width="14"
              height="74"
              rx="5"
              fill="#B8683B"
              stroke="#6B341C"
              strokeWidth="2.6"
            />
            <path
              d="M66 42 H122 Q138 42 142 54 L126 58 Q116 54 106 60 H72 V64 H60 V48 Z"
              fill="#1E2B33"
              stroke="#1E2B33"
              strokeWidth="2.4"
            />
            <rect
              x="54"
              y="45"
              width="12"
              height="22"
              rx="2"
              fill="#5C9AA0"
              stroke="#1E2B33"
              strokeWidth="2.2"
            />
            <path d="M96 96 V126" stroke="#C99A3E" strokeWidth="2" />
          </g>
        </g>
      );

    case 'saw-hand':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <g transform="rotate(-14 100 80)">
            <path
              d="M30 62 L134 52 L134 86 L124 80 L114 87 L104 80 L94 87 L84 80 L74 87 L64 80 L54 87 L44 80 L30 84 Z"
              fill="#D5DCEE"
              stroke="#1E2B33"
              strokeWidth="2.4"
            />
            <path
              d="M134 48 H164 Q172 48 172 56 V88 Q172 96 164 96 H134 Z"
              fill="#9A4F2B"
              stroke="#6B341C"
              strokeWidth="2.6"
            />
            <rect
              x="145"
              y="60"
              width="14"
              height="24"
              rx="4"
              fill="#F3E7D0"
              stroke="#6B341C"
              strokeWidth="2"
            />
            <circle cx="140" cy="56" r="2.2" fill="#C99A3E" />
            <circle cx="140" cy="88" r="2.2" fill="#C99A3E" />
          </g>
        </g>
      );

    case 'mallet-wood':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <g transform="rotate(-24 100 78)">
            <rect
              x="93"
              y="68"
              width="14"
              height="68"
              rx="4"
              fill="#9A4F2B"
              stroke="#6B341C"
              strokeWidth="2.5"
            />
            <rect
              x="60"
              y="38"
              width="80"
              height="34"
              rx="6"
              fill="#B8683B"
              stroke="#6B341C"
              strokeWidth="2.8"
            />
            <path d="M74 38 V72 M126 38 V72" stroke="#C99A3E" strokeWidth="2.4" />
          </g>
        </g>
      );

    case 'nails-box':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <rect
            x="56"
            y="64"
            width="88"
            height="54"
            rx="6"
            fill="#9A4F2B"
            stroke="#6B341C"
            strokeWidth="2.6"
          />
          <rect
            x="74"
            y="80"
            width="52"
            height="22"
            rx="3"
            fill="#F3E7D0"
            stroke="#C99A3E"
            strokeWidth="1.8"
          />
          {[76, 92, 108, 124].map((x) => (
            <g key={x}>
              <path d={`M${x} 40 V64`} stroke="#1E2B33" strokeWidth="3.2" />
              <path d={`M${x - 6} 40 H${x + 6}`} stroke="#1E2B33" strokeWidth="3.2" />
            </g>
          ))}
        </g>
      );

    case 'brackets-brass':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path
            d="M54 44 H74 V88 H122 V108 H54 Z"
            fill="#C99A3E"
            stroke="#6B341C"
            strokeWidth="2.6"
          />
          <circle cx="64" cy="58" r="3.2" fill="#F3E7D0" stroke="#6B341C" strokeWidth="1.5" />
          <circle cx="64" cy="76" r="3.2" fill="#F3E7D0" stroke="#6B341C" strokeWidth="1.5" />
          <circle cx="88" cy="98" r="3.2" fill="#F3E7D0" stroke="#6B341C" strokeWidth="1.5" />
          <circle cx="108" cy="98" r="3.2" fill="#F3E7D0" stroke="#6B341C" strokeWidth="1.5" />
          <path
            d="M94 48 H148 V94 H130 V66 H94 Z"
            fill="#E3BE6E"
            stroke="#6B341C"
            strokeWidth="2.4"
          />
        </g>
      );

    case 'bolts-set':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <rect
            x="64"
            y="46"
            width="24"
            height="14"
            rx="3"
            fill="#C99A3E"
            stroke="#1E2B33"
            strokeWidth="2.4"
          />
          <rect
            x="70"
            y="60"
            width="12"
            height="54"
            rx="2"
            fill="#8FA9BA"
            stroke="#1E2B33"
            strokeWidth="2.4"
          />
          <path d="M70 74 H82 M70 84 H82 M70 94 H82 M70 104 H82" stroke="#1E2B33" strokeWidth="2" />
          <polygon
            points="126,64 144,74 144,94 126,104 108,94 108,74"
            fill="#C99A3E"
            stroke="#1E2B33"
            strokeWidth="2.4"
          />
          <circle cx="126" cy="84" r="8" fill="#F3E7D0" stroke="#1E2B33" strokeWidth="2" />
        </g>
      );

    case 'compass-nav':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <circle cx="100" cy="82" r="38" fill="#C99A3E" stroke="#6B341C" strokeWidth="2.8" />
          <circle cx="100" cy="82" r="30" fill="#F3E7D0" stroke="#6B341C" strokeWidth="2" />
          <circle cx="100" cy="38" r="6" fill="none" stroke="#6B341C" strokeWidth="2.6" />
          <polygon
            points="100,56 108,82 100,76 92,82"
            fill="#9A4F2B"
            stroke="#6B341C"
            strokeWidth="1.6"
          />
          <polygon
            points="100,108 108,82 100,88 92,82"
            fill="#1F4E5A"
            stroke="#1E2B33"
            strokeWidth="1.6"
          />
          <circle cx="100" cy="82" r="3.5" fill="#C99A3E" stroke="#1E2B33" strokeWidth="1.5" />
        </g>
      );

    case 'lantern-oil':
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <path d="M84 48 Q100 32 116 48" fill="none" stroke="#6B341C" strokeWidth="2.8" />
          <path d="M78 52 H122 L114 64 H86 Z" fill="#C99A3E" stroke="#6B341C" strokeWidth="2.4" />
          <rect
            x="80"
            y="64"
            width="40"
            height="40"
            rx="6"
            fill="#FFF4D1"
            stroke="#6B341C"
            strokeWidth="2.4"
          />
          <path
            d="M100 74 Q108 84 100 94 Q92 84 100 74 Z"
            fill="#C99A3E"
            stroke="#9A4F2B"
            strokeWidth="1.6"
          />
          <path d="M76 104 H124 L128 118 H72 Z" fill="#6B341C" stroke="#472111" strokeWidth="2.4" />
        </g>
      );

    default:
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <rect
            x="56"
            y="50"
            width="88"
            height="62"
            rx="6"
            fill="#B8683B"
            stroke="#6B341C"
            strokeWidth="2.6"
          />
          <path
            d="M56 70 H144 M56 92 H144 M80 50 V112 M120 50 V112"
            stroke="#6B341C"
            strokeWidth="2"
          />
          <path d="M62 56 L138 106" stroke="#C99A3E" strokeWidth="2.6" />
        </g>
      );
  }
}

export function ProductIllustration({
  imageKey,
  imageUrl,
  alt,
  className,
}: ProductIllustrationProps) {
  const haloId = useId();
  const [imageFailed, setImageFailed] = useState(false);
  const safeImageUrl = sanitizeImageUrl(imageUrl);

  if (safeImageUrl && !imageFailed) {
    return (
      <div
        className={cn(
          'relative flex items-center justify-center overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]/60',
          className,
        )}
      >
        <img
          src={safeImageUrl}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImageFailed(true)}
          className="h-full w-full object-contain p-3"
        />
      </div>
    );
  }

  return (
    <div
      role="img"
      aria-label={alt}
      className={cn(
        'relative flex items-center justify-center overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-wood-hairline)] bg-[var(--surface-cream-muted)]/55',
        className,
      )}
    >
      <svg viewBox="0 0 200 150" className="h-full w-full" fill="none">
        <defs>
          <radialGradient id={haloId} cx="50%" cy="52%" r="50%">
            <stop offset="0%" stopColor="#C99A3E" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#C99A3E" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="100" cy="78" r="58" fill={`url(#${haloId})`} />
        {renderSvgArtwork(imageKey)}
      </svg>
    </div>
  );
}
