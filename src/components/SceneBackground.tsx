import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { cn } from '../lib/cn';
import { useTheme } from '../lib/theme';

interface SceneBackgroundProps {
  className?: string;
  showArk?: boolean;
  variant?: 'default' | 'login';
  surging?: boolean;
}

const STAR_POINTS = [
  { cx: 112, cy: 48, r: 1.4, delay: '0s', fill: '#EDEFF5' },
  { cx: 196, cy: 112, r: 1.1, delay: '0.8s', fill: '#FFF4D1' },
  { cx: 284, cy: 62, r: 1.6, delay: '1.5s', fill: '#FFFFFF' },
  { cx: 368, cy: 138, r: 1.2, delay: '0.4s', fill: '#EDEFF5' },
  { cx: 454, cy: 44, r: 1.5, delay: '2.1s', fill: '#F3E7D0' },
  { cx: 528, cy: 96, r: 1.1, delay: '1.1s', fill: '#FFFFFF' },
  { cx: 618, cy: 54, r: 1.7, delay: '0.2s', fill: '#FFF4D1' },
  { cx: 706, cy: 126, r: 1.2, delay: '1.9s', fill: '#EDEFF5' },
  { cx: 794, cy: 40, r: 1.4, delay: '0.7s', fill: '#FFFFFF' },
  { cx: 882, cy: 108, r: 1.5, delay: '2.4s', fill: '#F3E7D0' },
  { cx: 964, cy: 64, r: 1.1, delay: '1.4s', fill: '#EDEFF5' },
  { cx: 1044, cy: 132, r: 1.4, delay: '0.5s', fill: '#FFF4D1' },
  { cx: 1138, cy: 42, r: 1.3, delay: '1.7s', fill: '#FFFFFF' },
  { cx: 1294, cy: 118, r: 1.5, delay: '0.9s', fill: '#F3E7D0' },
  { cx: 1368, cy: 58, r: 1.2, delay: '2.2s', fill: '#EDEFF5' },
];

const GUIDING_STARS = [
  { x: 240, y: 84, scale: 1.15, delay: '0.3s' },
  { x: 572, y: 74, scale: 0.9, delay: '1.6s' },
  { x: 842, y: 66, scale: 1.25, delay: '0.9s' },
  { x: 1094, y: 92, scale: 0.85, delay: '2.1s' },
  { x: 1326, y: 78, scale: 1.05, delay: '1.2s' },
];

function HighCloudsSvg() {
  return (
    <svg
      viewBox="0 0 1440 220"
      preserveAspectRatio="xMidYMid meet"
      className="h-full w-1/2 shrink-0"
    >
      <path
        d="M120 112 C136 86 174 82 198 100 C218 74 264 76 284 102 C310 96 338 112 338 134 C338 150 322 158 302 158 L132 158 C106 158 98 134 120 112 Z"
        fill="#F7F8FC"
        fillOpacity="0.64"
      />
      <path
        d="M550 92 C564 72 594 70 612 84 C628 64 664 66 680 86 C700 82 722 96 722 114 C722 128 708 136 690 136 L562 136 C540 136 534 112 550 92 Z"
        fill="#FFFFFF"
        fillOpacity="0.5"
      />
      <path
        d="M970 118 C988 90 1030 88 1054 106 C1078 80 1126 84 1148 112 C1172 108 1198 122 1198 144 C1198 158 1182 168 1162 168 L982 168 C954 168 948 140 970 118 Z"
        fill="#F7F8FC"
        fillOpacity="0.58"
      />
    </svg>
  );
}

function LowCloudsSvg() {
  return (
    <svg
      viewBox="0 0 1440 220"
      preserveAspectRatio="xMidYMid meet"
      className="h-full w-1/2 shrink-0"
    >
      <path
        d="M290 140 C304 122 332 120 348 132 C364 114 398 116 412 134 C430 130 448 142 448 158 C448 168 436 174 422 174 L300 174 C278 174 274 156 290 140 Z"
        fill="#FFFFFF"
        fillOpacity="0.46"
      />
      <path
        d="M790 134 C804 118 830 116 846 128 C860 110 892 112 906 130 C922 126 940 138 940 152 C940 164 928 170 914 170 L800 170 C780 170 776 150 790 134 Z"
        fill="#F7F8FC"
        fillOpacity="0.52"
      />
      <path
        d="M1200 148 C1214 132 1238 130 1252 140 C1266 124 1294 126 1306 142 C1320 140 1334 150 1334 164 C1334 174 1324 180 1310 180 L1210 180 C1192 180 1186 162 1200 148 Z"
        fill="#FFFFFF"
        fillOpacity="0.42"
      />
    </svg>
  );
}

function NightStarsSvg({ animated }: { animated: boolean }) {
  return (
    <svg
      viewBox="0 0 1440 280"
      preserveAspectRatio="xMidYMid slice"
      className="h-full w-full overflow-visible"
    >
      {/* Scattered crisp stars */}
      {STAR_POINTS.map((star, idx) => (
        <circle
          key={idx}
          cx={star.cx}
          cy={star.cy + 36}
          r={star.r}
          fill={star.fill}
          className={animated ? 'animate-star-twinkle' : undefined}
          style={{
            transformOrigin: 'center',
            transformBox: 'fill-box',
            ...(animated ? { animationDelay: star.delay } : {}),
          }}
        />
      ))}

      {/* Four-point guiding stars */}
      {GUIDING_STARS.map((star, idx) => (
        <g key={idx} transform={`translate(${star.x}, ${star.y + 36}) scale(${star.scale})`}>
          <path
            d="M0 -8 L1.8 -1.8 L8 0 L1.8 1.8 L0 8 L-1.8 1.8 L-8 0 L-1.8 -1.8 Z"
            fill="#FFF4D1"
            className={animated ? 'animate-star-twinkle' : undefined}
            style={{
              transformOrigin: 'center',
              transformBox: 'fill-box',
              ...(animated ? { animationDelay: star.delay } : {}),
            }}
          />
        </g>
      ))}
    </svg>
  );
}

function NightMoonSvg({ animated }: { animated: boolean }) {
  return (
    <svg viewBox="0 0 260 260" className="h-full w-full overflow-visible">
      <defs>
        <radialGradient id="ark-night-moon-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#F3E7D0" stopOpacity="0.32" />
          <stop offset="45%" stopColor="#B9C4E6" stopOpacity="0.12" />
          <stop offset="78%" stopColor="#B9C4E6" stopOpacity="0.03" />
          <stop offset="96%" stopColor="#B9C4E6" stopOpacity="0" />
          <stop offset="100%" stopColor="#B9C4E6" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="ark-night-moon-body" cx="35%" cy="32%" r="72%">
          <stop offset="0%" stopColor="#FFF9EB" />
          <stop offset="65%" stopColor="#EDE6D3" />
          <stop offset="100%" stopColor="#C9D0E2" />
        </radialGradient>
        <mask id="ark-crescent-mask">
          <rect x="0" y="0" width="260" height="260" fill="white" />
          <circle cx="148" cy="120" r="24" fill="black" />
        </mask>
      </defs>

      {/* Luminous Moon with soft halo fading cleanly to 0 before the SVG boundary */}
      <circle
        cx="130"
        cy="130"
        r="114"
        fill="url(#ark-night-moon-halo)"
        className={animated ? 'animate-moon-glow' : undefined}
        style={{ transformOrigin: 'center', transformBox: 'fill-box' }}
      />
      <circle
        cx="130"
        cy="130"
        r="28"
        fill="url(#ark-night-moon-body)"
        mask="url(#ark-crescent-mask)"
      />
    </svg>
  );
}

export function SceneBackground({
  className,
  showArk = true,
  variant = 'default',
  surging = false,
}: SceneBackgroundProps) {
  const prefersReducedMotion = useReducedMotion();
  const { isNight } = useTheme();
  const { scrollY } = useScroll();

  const skyTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.72, ease: [0.22, 1, 0.36, 1] as const };

  // Subtle GPU-composited vertical parallax on scroll; disabled when reduced motion is preferred.
  const cloudParallaxY = useTransform(scrollY, [0, 800], prefersReducedMotion ? [0, 0] : [0, 26]);
  const arkParallaxY = useTransform(scrollY, [0, 800], prefersReducedMotion ? [0, 0] : [0, 14]);
  const waveMidParallaxY = useTransform(scrollY, [0, 800], prefersReducedMotion ? [0, 0] : [0, 10]);
  const waveFrontParallaxY = useTransform(
    scrollY,
    [0, 800],
    prefersReducedMotion ? [0, 0] : [0, -8],
  );

  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none fixed inset-0 overflow-hidden select-none',
        'z-[var(--z-scene)]',
        className,
      )}
    >
      {/* Day sky gradient: #B9C4E6 at top fading softly to #EDEFF5 at horizon */}
      <div
        className="absolute inset-x-0 top-0 h-[52%]"
        style={{
          background:
            'linear-gradient(180deg, var(--color-sky-top) 0%, #D5DCEE 52%, var(--color-sky-horizon) 100%)',
        }}
      />

      {/* Night sky gradient cross-fading smoothly over day sky */}
      <motion.div
        initial={false}
        animate={{ opacity: isNight ? 1 : 0 }}
        transition={skyTransition}
        className="absolute inset-x-0 top-0 h-[52%]"
        style={{
          background: 'linear-gradient(180deg, #07101C 0%, #0E2236 54%, #1A3A4F 100%)',
        }}
      />

      {/* Soft night-to-dawn horizon glow shown on the login scene */}
      {variant === 'login' && (
        <motion.div
          initial={false}
          animate={{
            opacity: surging ? 0.92 : isNight ? 0.36 : 0.65,
            scale: surging ? 1.08 : 1,
          }}
          transition={skyTransition}
          className="absolute inset-x-0 top-[30%] h-[24%]"
          style={{
            background: isNight
              ? 'radial-gradient(ellipse 72% 70% at 50% 95%, rgba(201,154,62,0.28) 0%, rgba(28,60,82,0.12) 60%, transparent 100%)'
              : 'radial-gradient(ellipse 78% 72% at 50% 95%, rgba(243,231,208,0.88) 0%, rgba(201,154,62,0.24) 52%, transparent 100%)',
          }}
        />
      )}

      {/* Day sea base below horizon */}
      <div
        className="absolute inset-x-0 bottom-0 top-[44%]"
        style={{
          background:
            'linear-gradient(180deg, var(--color-sea-horizon) 0%, var(--color-sea-mid) 36%, var(--color-sea-deep) 100%)',
        }}
      />

      {/* Night sea base cross-fading over day sea */}
      <motion.div
        initial={false}
        animate={{ opacity: isNight ? 1 : 0 }}
        transition={skyTransition}
        className="absolute inset-x-0 bottom-0 top-[44%]"
        style={{
          background: 'linear-gradient(180deg, #1E4654 0%, #122E3A 38%, #091B24 100%)',
        }}
      />

      {/* Drifting clouds gliding upward/out smoothly as Night arrives */}
      <motion.div
        dir="ltr"
        style={{ y: cloudParallaxY }}
        className="absolute inset-x-0 top-14 h-[26%] overflow-hidden will-change-transform"
      >
        <motion.div
          initial={false}
          animate={{
            opacity: isNight ? 0 : 1,
            y: isNight ? -20 : 0,
            scale: isNight ? 0.98 : 1,
          }}
          transition={skyTransition}
          className="relative h-full w-full"
        >
          <div
            className={cn(
              'absolute inset-y-0 left-0 flex w-[200%]',
              !prefersReducedMotion && 'animate-cloud-slow',
            )}
          >
            <HighCloudsSvg />
            <HighCloudsSvg />
          </div>
          <div
            className={cn(
              'absolute inset-y-0 left-0 flex w-[200%]',
              !prefersReducedMotion && 'animate-cloud-mid',
            )}
          >
            <LowCloudsSvg />
            <LowCloudsSvg />
          </div>
        </motion.div>
      </motion.div>

      {/* Night Stars & Crescent Moon fading smoothly into the upper sky without clipping */}
      <motion.div
        dir="ltr"
        style={{ y: cloudParallaxY }}
        className="absolute inset-x-0 top-0 h-[44%] will-change-transform"
      >
        <motion.div
          initial={false}
          animate={{
            opacity: isNight ? 1 : 0,
            y: isNight ? 0 : 18,
            scale: isNight ? 1 : 0.96,
          }}
          transition={skyTransition}
          className="relative h-full w-full"
        >
          <NightStarsSvg animated={!prefersReducedMotion && isNight} />
          <div className="pointer-events-none absolute top-10 right-[5%] h-48 w-48 sm:top-14 sm:right-[9%] sm:h-60 sm:w-60 lg:right-[11%]">
            <NightMoonSvg animated={!prefersReducedMotion && isNight} />
          </div>
        </motion.div>
      </motion.div>

      {/* Wave Layer 1: Distant horizon wave (behind the ark) */}
      <div className="absolute inset-x-0 top-[40%] h-[16%]">
        <svg
          viewBox="0 0 1440 160"
          preserveAspectRatio="none"
          className={cn('h-full w-[114%] -mr-[7%]', !prefersReducedMotion && 'animate-wave-slow')}
        >
          <path
            d="M0 54 Q180 28 360 52 T720 48 T1080 54 T1440 46 L1440 160 L0 160 Z"
            fill="var(--wave-1)"
            fillOpacity="0.92"
            className="svg-theme-fill"
          />
        </svg>
      </div>

      {/* Unified Noah's Ark SVG anchored at the horizon waterline; surges gently forward on login success */}
      {showArk && (
        <motion.div
          style={{ y: arkParallaxY }}
          className={cn(
            'absolute bottom-[49%] w-[270px] sm:w-[340px] lg:w-[400px]',
            variant === 'login'
              ? 'left-1/2 -translate-x-1/2 md:bottom-[48%]'
              : 'left-1/2 -translate-x-1/2 md:left-[18%] md:translate-x-0',
          )}
        >
          <motion.div
            initial={false}
            animate={
              surging && !prefersReducedMotion
                ? {
                    x: 34,
                    y: -14,
                    scale: 1.12,
                    opacity: 0.92,
                  }
                : {
                    x: 0,
                    y: 0,
                    scale: 1,
                    opacity: 1,
                  }
            }
            transition={{ duration: 0.78, ease: [0.16, 1, 0.3, 1] }}
          >
            <svg
              viewBox="0 0 420 205"
              className={cn(
                'h-auto w-full drop-shadow-[0_14px_20px_rgba(31,78,90,0.28)]',
                !prefersReducedMotion && 'animate-ark-rock',
              )}
              fill="none"
            >
              <defs>
                <radialGradient id="ark-lantern-glow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#F5C76B" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#F5C76B" stopOpacity="0" />
                </radialGradient>
              </defs>

              {/* Upper deckhouse / cabin */}
              <path
                d="M110 114 L126 52 L294 52 L310 114 Z"
                fill="var(--ark-cabin-fill)"
                stroke="#6B341C"
                strokeWidth="2.5"
                strokeLinejoin="round"
                className="svg-theme-fill"
              />
              <path d="M156 56 V108" stroke="#6B341C" strokeWidth="1.4" strokeOpacity="0.6" />
              <path d="M264 56 V108" stroke="#6B341C" strokeWidth="1.4" strokeOpacity="0.6" />

              {/* Roof overhang */}
              <path
                d="M102 55 L210 36 L318 55 L306 64 L114 64 Z"
                fill="var(--ark-roof-fill)"
                stroke="#6B341C"
                strokeWidth="2.5"
                strokeLinejoin="round"
                className="svg-theme-fill"
              />
              <path
                d="M126 54 L210 42 L294 54"
                stroke="#D08456"
                strokeWidth="1.2"
                strokeOpacity="0.6"
              />

              {/* Soft lantern halos around windows in Night mode */}
              <g opacity="var(--ark-window-glow)" className="svg-theme-fill">
                <circle cx="150" cy="76" r="18" fill="url(#ark-lantern-glow)" />
                <circle cx="180" cy="76" r="18" fill="url(#ark-lantern-glow)" />
                <circle cx="240" cy="76" r="18" fill="url(#ark-lantern-glow)" />
                <circle cx="270" cy="76" r="18" fill="url(#ark-lantern-glow)" />
              </g>

              {/* Deckhouse windows (dark wood in day -> glowing lantern brass at night) */}
              <rect
                x="142"
                y="70"
                width="16"
                height="13"
                rx="2"
                fill="var(--ark-window-fill)"
                className="svg-theme-fill"
              />
              <rect
                x="172"
                y="70"
                width="16"
                height="13"
                rx="2"
                fill="var(--ark-window-fill)"
                className="svg-theme-fill"
              />
              <rect
                x="232"
                y="70"
                width="16"
                height="13"
                rx="2"
                fill="var(--ark-window-fill)"
                className="svg-theme-fill"
              />
              <rect
                x="262"
                y="70"
                width="16"
                height="13"
                rx="2"
                fill="var(--ark-window-fill)"
                className="svg-theme-fill"
              />

              {/* Center cargo door sitting flush onto the deck */}
              <path
                d="M196 110 L196 71 Q210 64 224 71 L224 110 Z"
                fill="#6B341C"
                stroke="#C99A3E"
                strokeWidth="1.6"
              />
              <path d="M210 68 V108" stroke="#472111" strokeWidth="1.4" />

              {/* Main Ark Hull */}
              <path
                d="M28 96 Q44 166 106 186 L314 186 Q376 166 392 96 Q312 108 210 108 Q108 108 28 96 Z"
                fill="var(--ark-hull-fill)"
                stroke="#472111"
                strokeWidth="3"
                strokeLinejoin="round"
                className="svg-theme-fill"
              />

              {/* Upper sheer strake */}
              <path
                d="M28 96 Q108 108 210 108 Q312 108 392 96 L385 114 Q306 125 210 125 Q114 125 35 114 Z"
                fill="var(--ark-sheer-fill)"
                className="svg-theme-fill"
              />
              <path
                d="M28 96 Q108 108 210 108 Q312 108 392 96"
                stroke="#472111"
                strokeWidth="2.4"
                strokeLinecap="round"
              />

              {/* Lower deep hull shadow */}
              <path
                d="M66 154 Q138 164 210 164 Q282 164 354 154 Q336 179 314 186 L106 186 Q84 179 66 154 Z"
                fill="var(--ark-hull-shadow)"
                className="svg-theme-fill"
              />

              {/* Horizontal plank seams */}
              <path
                d="M44 132 Q126 142 210 142 Q294 142 376 132"
                stroke="#6B341C"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M60 152 Q135 162 210 162 Q285 162 360 152"
                stroke="#472111"
                strokeWidth="1.8"
                strokeLinecap="round"
              />

              {/* Curved external hull ribs */}
              <path
                d="M84 102 Q90 142 108 182"
                stroke="#472111"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path
                d="M126 105 Q130 145 144 184"
                stroke="#472111"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path
                d="M168 107 Q170 146 178 185"
                stroke="#472111"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path
                d="M210 108 L210 185"
                stroke="#472111"
                strokeWidth="3.4"
                strokeLinecap="round"
              />
              <path
                d="M252 107 Q250 146 242 185"
                stroke="#472111"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path
                d="M294 105 Q290 145 276 184"
                stroke="#472111"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path
                d="M336 102 Q330 142 312 182"
                stroke="#472111"
                strokeWidth="3.2"
                strokeLinecap="round"
              />

              {/* Subtle rib highlight edge */}
              <path
                d="M87 104 Q93 142 110 178"
                stroke="#B8683B"
                strokeWidth="1"
                strokeOpacity="0.65"
              />
              <path
                d="M129 107 Q133 145 146 180"
                stroke="#B8683B"
                strokeWidth="1"
                strokeOpacity="0.65"
              />
              <path
                d="M250 109 Q248 146 240 181"
                stroke="#B8683B"
                strokeWidth="1"
                strokeOpacity="0.65"
              />
              <path
                d="M292 107 Q288 145 274 180"
                stroke="#B8683B"
                strokeWidth="1"
                strokeOpacity="0.65"
              />

              {/* Stern & bow timber caps */}
              <path
                d="M24 92 L36 96 L32 106 L20 100 Z"
                fill="#6B341C"
                stroke="#472111"
                strokeWidth="1.8"
              />
              <path
                d="M396 92 L384 96 L388 106 L400 100 Z"
                fill="#6B341C"
                stroke="#472111"
                strokeWidth="1.8"
              />
            </svg>
          </motion.div>
        </motion.div>
      )}

      {/* Wave Layer 2: Mid-back sea swell */}
      <motion.div
        style={{ y: waveMidParallaxY }}
        className="absolute inset-x-0 top-[46%] h-[22%] will-change-transform"
      >
        <svg
          viewBox="0 0 1440 200"
          preserveAspectRatio="none"
          className={cn('h-full w-[116%] -mr-[8%]', !prefersReducedMotion && 'animate-wave-mid')}
        >
          <path
            d="M0 54 C200 18 360 84 560 48 C760 14 920 82 1140 44 C1280 22 1370 50 1440 40 L1440 200 L0 200 Z"
            fill="var(--wave-2)"
            fillOpacity="0.9"
            className="svg-theme-fill"
          />
          <path
            d="M0 54 C200 18 360 84 560 48 C760 14 920 82 1140 44 C1280 22 1370 50 1440 40"
            stroke="var(--wave-crest-1)"
            strokeWidth="2"
            fill="none"
            className="svg-theme-fill"
          />
        </svg>
      </motion.div>

      {/* Wave Layer 3: Mid-front sea wave */}
      <div className="absolute inset-x-0 top-[55%] h-[24%]">
        <svg
          viewBox="0 0 1440 220"
          preserveAspectRatio="none"
          className={cn('h-full w-[118%] -mr-[9%]', !prefersReducedMotion && 'animate-wave-fast')}
        >
          <path
            d="M0 64 C180 96 360 28 540 58 C740 92 940 24 1140 58 C1290 82 1370 48 1440 56 L1440 220 L0 220 Z"
            fill="var(--wave-3)"
            fillOpacity="0.94"
            className="svg-theme-fill"
          />
          <path
            d="M0 64 C180 96 360 28 540 58 C740 92 940 24 1140 58 C1290 82 1370 48 1440 56"
            stroke="var(--wave-crest-2)"
            strokeWidth="2"
            fill="none"
            className="svg-theme-fill"
          />
        </svg>
      </div>

      {/* Wave Layer 4: Foreground deep water */}
      <motion.div
        style={{ y: waveFrontParallaxY }}
        className="absolute inset-x-0 bottom-0 top-[68%] will-change-transform"
      >
        <svg
          viewBox="0 0 1440 260"
          preserveAspectRatio="none"
          className={cn('h-full w-[116%] -mr-[8%]', !prefersReducedMotion && 'animate-wave-mid')}
        >
          <path
            d="M0 44 C240 10 420 74 660 40 C900 8 1080 68 1320 34 C1380 26 1415 32 1440 36 L1440 260 L0 260 Z"
            fill="var(--wave-4)"
            className="svg-theme-fill"
          />
        </svg>
      </motion.div>
    </div>
  );
}
