import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '../../lib/cn';

interface ArkProgressSvgProps {
  unlockedCount: number;
  newlyUnlockedFrom?: number;
  highlightedLayer?: number | null;
  className?: string;
}

const EASE_BUILD = [0.22, 1, 0.36, 1] as const;

export function ArkProgressSvg({
  unlockedCount,
  newlyUnlockedFrom = unlockedCount,
  highlightedLayer = null,
  className,
}: ArkProgressSvgProps) {
  const prefersReducedMotion = useReducedMotion();

  const isUnlocked = (level: number) => level <= unlockedCount;
  const shouldAnimate = (level: number) =>
    !prefersReducedMotion && level <= unlockedCount && level > newlyUnlockedFrom;

  const layerDimOpacity = (level: number) => {
    if (highlightedLayer === null || highlightedLayer === level) return 1;
    return 0.42;
  };

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-wood-hairline)]',
        className,
      )}
      style={{
        background: 'var(--ark-prog-bg)',
      }}
    >
      <svg
        viewBox="0 0 480 275"
        role="img"
        aria-label={`رسم تقدم بناء الفلك: ${unlockedCount} من 8 طبقات`}
        className="block h-auto w-full select-none"
        fill="none"
      >
        <defs>
          <linearGradient id="ark-prog-sky-glow" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#B9C4E6" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#EDEFF5" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="ark-prog-hull" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#B8683B" />
            <stop offset="58%" stopColor="#9A4F2B" />
            <stop offset="100%" stopColor="#6B341C" />
          </linearGradient>
          <linearGradient id="ark-prog-sail" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFFDF7" />
            <stop offset="100%" stopColor="#F3E7D0" />
          </linearGradient>
        </defs>

        <rect x="0" y="0" width="480" height="190" fill="url(#ark-prog-sky-glow)" />

        {/* Calm blueprint grid lines */}
        <path
          d="M24 190 H456"
          stroke="var(--color-sea-horizon)"
          strokeOpacity="0.34"
          strokeWidth="1.2"
          strokeDasharray="4 4"
        />

        {/* Architectural Blueprint Outline (always faintly visible so next pieces feel anticipated) */}
        <g
          stroke="var(--ark-blueprint-stroke)"
          strokeWidth="1.25"
          strokeDasharray="4 4"
          className="svg-theme-fill"
        >
          {/* Keel & stem/stern outline */}
          <path d="M126 230 H354" />
          {/* Hull outline */}
          <path d="M58 152 Q74 214 132 230 H348 Q406 214 422 152 Q334 162 240 162 Q146 162 58 152 Z" />
          {/* Cabin & roof outline */}
          <path d="M142 152 L156 100 H324 L338 152" />
          <path d="M134 102 L240 84 L346 102" />
          {/* Mast & sail outline */}
          <path d="M240 84 V28" />
          <path d="M190 42 H290" />
          {/* Dove silhouette outline */}
          <circle cx="318" cy="40" r="14" />
        </g>

        {/* Subtle foreground sea ripples */}
        <path
          d="M16 236 Q78 228 140 236 T264 236 T388 236 T464 234"
          stroke="#5C9AA0"
          strokeOpacity="0.55"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M42 250 Q112 243 182 250 T322 250 T438 248"
          stroke="#1F4E5A"
          strokeOpacity="0.4"
          strokeWidth="1.8"
          strokeLinecap="round"
        />

        {/* LAYER 1: KEEL (العارضة السفلية) */}
        {isUnlocked(1) && (
          <motion.g
            style={{ opacity: layerDimOpacity(1), transformOrigin: '240px 230px' }}
            initial={shouldAnimate(1) ? { opacity: 0, y: 8 } : false}
            animate={{ opacity: layerDimOpacity(1), y: 0 }}
            transition={{ duration: 0.48, ease: EASE_BUILD }}
          >
            {/* Heavy bottom keel beam */}
            <motion.path
              d="M126 226 H354 L346 236 H134 Z"
              fill="#6B341C"
              stroke="#472111"
              strokeWidth="2.2"
              strokeLinejoin="round"
              initial={shouldAnimate(1) ? { scaleX: 0.25 } : false}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.55, ease: EASE_BUILD }}
              style={{ transformOrigin: '240px 230px' }}
            />
            {/* Bow & stern rising keel posts */}
            <motion.path
              d="M134 228 Q90 212 64 166"
              stroke="#6B341C"
              strokeWidth="5"
              strokeLinecap="round"
              initial={shouldAnimate(1) ? { pathLength: 0 } : false}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.45, delay: 0.22, ease: EASE_BUILD }}
            />
            <motion.path
              d="M346 228 Q390 212 416 166"
              stroke="#6B341C"
              strokeWidth="5"
              strokeLinecap="round"
              initial={shouldAnimate(1) ? { pathLength: 0 } : false}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.45, delay: 0.28, ease: EASE_BUILD }}
            />
            {/* Brass keel pins */}
            {[160, 200, 240, 280, 320].map((cx, idx) => (
              <motion.circle
                key={cx}
                cx={cx}
                cy="231"
                r="2.2"
                fill="#C99A3E"
                initial={shouldAnimate(1) ? { scale: 0, opacity: 0 } : false}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.25, delay: 0.35 + idx * 0.05 }}
                style={{ transformOrigin: `${cx}px 231px` }}
              />
            ))}
          </motion.g>
        )}

        {/* LAYER 2: RIBS (الضلوع المقوّسة) */}
        {isUnlocked(2) && (
          <motion.g
            style={{ opacity: layerDimOpacity(2) }}
            initial={shouldAnimate(2) ? { opacity: 0 } : false}
            animate={{ opacity: layerDimOpacity(2) }}
            transition={{ duration: 0.35 }}
          >
            {[
              { d: 'M112 158 Q116 196 138 228', delay: 0 },
              { d: 'M154 161 Q158 198 174 229', delay: 0.08 },
              { d: 'M197 162 Q199 199 208 229', delay: 0.16 },
              { d: 'M240 163 V229', delay: 0.24 },
              { d: 'M283 162 Q281 199 272 229', delay: 0.32 },
              { d: 'M326 161 Q322 198 306 229', delay: 0.4 },
              { d: 'M368 158 Q364 196 342 228', delay: 0.48 },
            ].map((rib, idx) => (
              <motion.path
                key={idx}
                d={rib.d}
                stroke="var(--ark-rigging-stroke)"
                strokeWidth="4.2"
                strokeLinecap="round"
                initial={shouldAnimate(2) ? { pathLength: 0, opacity: 0 } : false}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{
                  duration: 0.42,
                  delay: shouldAnimate(2) ? rib.delay : 0,
                  ease: EASE_BUILD,
                }}
              />
            ))}
          </motion.g>
        )}

        {/* LAYER 3: HULL PLANKS (ألواح البدن) */}
        {isUnlocked(3) && (
          <motion.g
            style={{ opacity: layerDimOpacity(3), transformOrigin: '240px 194px' }}
            initial={shouldAnimate(3) ? { opacity: 0, y: 6 } : false}
            animate={{ opacity: layerDimOpacity(3), y: 0 }}
            transition={{ duration: 0.45, ease: EASE_BUILD }}
          >
            <motion.path
              d="M58 152 Q74 214 134 228 H346 Q406 214 422 152 Q334 163 240 163 Q146 163 58 152 Z"
              fill="url(#ark-prog-hull)"
              fillOpacity="0.93"
              stroke="#472111"
              strokeWidth="2.8"
              strokeLinejoin="round"
              initial={shouldAnimate(3) ? { scaleY: 0.35 } : false}
              animate={{ scaleY: 1 }}
              transition={{ duration: 0.55, ease: EASE_BUILD }}
              style={{ transformOrigin: '240px 226px' }}
            />
            {/* Plank strakes */}
            <motion.path
              d="M72 178 Q154 188 240 188 Q326 188 408 178"
              stroke="#6B341C"
              strokeWidth="2"
              strokeLinecap="round"
              initial={shouldAnimate(3) ? { pathLength: 0 } : false}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.5, delay: 0.25 }}
            />
            <motion.path
              d="M89 202 Q162 211 240 211 Q318 211 391 202"
              stroke="#472111"
              strokeWidth="1.9"
              strokeLinecap="round"
              initial={shouldAnimate(3) ? { pathLength: 0 } : false}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.5, delay: 0.36 }}
            />
            {/* Subtle external rib shadows over hull */}
            <path
              d="M114 159 Q119 196 138 226 M198 163 Q200 198 208 227 M282 163 Q280 198 272 227 M366 159 Q361 196 342 226"
              stroke="#472111"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeOpacity="0.65"
            />
          </motion.g>
        )}

        {/* LAYER 4: DECK (سطح الفلك) */}
        {isUnlocked(4) && (
          <motion.g
            style={{ opacity: layerDimOpacity(4), transformOrigin: '240px 156px' }}
            initial={shouldAnimate(4) ? { opacity: 0, y: -6 } : false}
            animate={{ opacity: layerDimOpacity(4), y: 0 }}
            transition={{ duration: 0.48, ease: EASE_BUILD }}
          >
            {/* Upper sheer deck surface */}
            <path
              d="M52 148 Q146 158 240 158 Q334 158 428 148 L422 158 Q332 168 240 168 Q148 168 58 158 Z"
              fill="#B8683B"
              stroke="#472111"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            {/* Bow & stern timber end-caps */}
            <path
              d="M48 144 L61 149 L56 158 L44 152 Z"
              fill="#6B341C"
              stroke="#472111"
              strokeWidth="1.8"
            />
            <path
              d="M432 144 L419 149 L424 158 L436 152 Z"
              fill="#6B341C"
              stroke="#472111"
              strokeWidth="1.8"
            />
            {/* Deck rail stanchions & rail */}
            {[86, 114, 366, 394].map((x, idx) => (
              <motion.line
                key={x}
                x1={x}
                y1="142"
                x2={x}
                y2="152"
                stroke="#472111"
                strokeWidth="2.2"
                initial={shouldAnimate(4) ? { scaleY: 0 } : false}
                animate={{ scaleY: 1 }}
                transition={{ duration: 0.25, delay: 0.2 + idx * 0.05 }}
                style={{ transformOrigin: `${x}px 152px` }}
              />
            ))}
            <motion.path
              d="M78 142 H128 M352 142 H402"
              stroke="#C99A3E"
              strokeWidth="2"
              strokeLinecap="round"
              initial={shouldAnimate(4) ? { pathLength: 0 } : false}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.4, delay: 0.35 }}
            />
          </motion.g>
        )}

        {/* LAYER 5: CABIN (المقصورة) */}
        {isUnlocked(5) && (
          <motion.g
            style={{ opacity: layerDimOpacity(5), transformOrigin: '240px 132px' }}
            initial={shouldAnimate(5) ? { opacity: 0, scaleY: 0.25 } : false}
            animate={{ opacity: layerDimOpacity(5), scaleY: 1 }}
            transition={{ duration: 0.52, ease: EASE_BUILD }}
          >
            <path
              d="M142 152 L156 100 H324 L338 152 Z"
              fill="#9A4F2B"
              stroke="#472111"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
            <path d="M188 103 V149" stroke="#6B341C" strokeWidth="1.5" strokeOpacity="0.6" />
            <path d="M292 103 V149" stroke="#6B341C" strokeWidth="1.5" strokeOpacity="0.6" />
            {/* Center cargo doors */}
            <path
              d="M225 152 V116 Q240 109 255 116 V152 Z"
              fill="#6B341C"
              stroke="#C99A3E"
              strokeWidth="1.6"
            />
            <line x1="240" y1="113" x2="240" y2="151" stroke="#472111" strokeWidth="1.4" />
            {/* Four warm cabin windows */}
            {[166, 198, 266, 298].map((wx, idx) => (
              <motion.rect
                key={wx}
                x={wx}
                y="115"
                width="16"
                height="13"
                rx="2"
                fill="var(--ark-window-fill)"
                stroke="#472111"
                strokeWidth="1.2"
                initial={shouldAnimate(5) ? { scale: 0, opacity: 0 } : false}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.26, delay: 0.28 + idx * 0.06 }}
                style={{ transformOrigin: `${wx + 8}px 121px` }}
              />
            ))}
          </motion.g>
        )}

        {/* LAYER 6: ROOF (السقف) */}
        {isUnlocked(6) && (
          <motion.g
            style={{ opacity: layerDimOpacity(6), transformOrigin: '240px 92px' }}
            initial={shouldAnimate(6) ? { opacity: 0, y: -16 } : false}
            animate={{ opacity: layerDimOpacity(6), y: 0 }}
            transition={{ duration: 0.52, ease: EASE_BUILD }}
          >
            <path
              d="M132 103 L240 82 L348 103 L336 112 H144 Z"
              fill="#6B341C"
              stroke="#472111"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
            <motion.path
              d="M154 102 L240 88 L326 102"
              stroke="#C99A3E"
              strokeWidth="1.5"
              strokeOpacity="0.85"
              initial={shouldAnimate(6) ? { pathLength: 0 } : false}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.45, delay: 0.22 }}
            />
          </motion.g>
        )}

        {/* LAYER 7: MAST & SAIL (الصاري والشراع) */}
        {isUnlocked(7) && (
          <motion.g
            style={{ opacity: layerDimOpacity(7), transformOrigin: '240px 84px' }}
            initial={shouldAnimate(7) ? { opacity: 0 } : false}
            animate={{ opacity: layerDimOpacity(7) }}
            transition={{ duration: 0.35 }}
          >
            {/* Central timber mast */}
            <motion.path
              d="M240 84 V22"
              stroke="var(--ark-mast-stroke)"
              strokeWidth="4.6"
              strokeLinecap="round"
              initial={shouldAnimate(7) ? { pathLength: 0 } : false}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.46, ease: EASE_BUILD }}
            />
            {/* Crossyard spar */}
            <motion.path
              d="M188 38 H292"
              stroke="var(--ark-rigging-stroke)"
              strokeWidth="3.2"
              strokeLinecap="round"
              initial={shouldAnimate(7) ? { scaleX: 0 } : false}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.38, delay: 0.2, ease: EASE_BUILD }}
              style={{ transformOrigin: '240px 38px' }}
            />
            {/* Billowing cream sail */}
            <motion.path
              d="M194 40 Q240 46 286 40 Q276 62 284 78 Q240 72 196 78 Q204 60 194 40 Z"
              fill="url(#ark-prog-sail)"
              stroke="#9A4F2B"
              strokeWidth="1.6"
              strokeLinejoin="round"
              initial={shouldAnimate(7) ? { scaleY: 0, opacity: 0 } : false}
              animate={{ scaleY: 1, opacity: 1 }}
              transition={{ duration: 0.45, delay: 0.32, ease: EASE_BUILD }}
              style={{ transformOrigin: '240px 40px' }}
            />
            {/* Brass scouting fleur/compass crest on sail */}
            <motion.path
              d="M240 50 L244 59 L240 68 L236 59 Z M232 59 H248"
              stroke="#C99A3E"
              strokeWidth="1.8"
              strokeLinecap="round"
              initial={shouldAnimate(7) ? { opacity: 0, scale: 0.5 } : false}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.3, delay: 0.55 }}
              style={{ transformOrigin: '240px 59px' }}
            />
            {/* Rigging stays */}
            <motion.path
              d="M240 24 L112 146 M240 24 L368 146"
              stroke="var(--ark-rigging-stroke)"
              strokeWidth="1.3"
              strokeOpacity="0.65"
              initial={shouldAnimate(7) ? { pathLength: 0 } : false}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.45, delay: 0.38 }}
            />
            {/* Pennant flag at masthead */}
            <motion.path
              d="M240 22 L258 26 L240 31 Z"
              fill="#C99A3E"
              initial={shouldAnimate(7) ? { scaleX: 0 } : false}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.3, delay: 0.62 }}
              style={{ transformOrigin: '240px 26px' }}
            />
          </motion.g>
        )}

        {/* LAYER 8: DOVE WITH OLIVE BRANCH (الحمامة وغصن الزيتون) */}
        {isUnlocked(8) && (
          <motion.g
            style={{ opacity: layerDimOpacity(8), transformOrigin: '322px 42px' }}
            initial={shouldAnimate(8) ? { opacity: 0, x: 34, y: -18, scale: 0.72 } : false}
            animate={{ opacity: layerDimOpacity(8), x: 0, y: 0, scale: 1 }}
            transition={{ duration: 0.72, ease: EASE_BUILD }}
          >
            {/* Subtle golden aura ring */}
            <motion.circle
              cx="320"
              cy="40"
              r="21"
              stroke="#C99A3E"
              strokeOpacity="0.5"
              strokeWidth="1.4"
              strokeDasharray="3 3"
              initial={shouldAnimate(8) ? { scale: 0.6, opacity: 0 } : false}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.55, delay: 0.25 }}
              style={{ transformOrigin: '320px 40px' }}
            />
            {/* Dove wings & body */}
            <path
              d="M306 43 C312 36 319 36 324 41 C330 31 339 27 345 29 C342 35 337 39 332 42 C337 44 340 48 338 51 C329 52 320 50 313 46 L304 49 Z"
              fill="#FFFDF7"
              stroke="#6B341C"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            {/* Upper wing feather accent */}
            <path
              d="M321 38 C326 28 332 23 337 22 C335 28 331 34 326 39"
              fill="#F3E7D0"
              stroke="#6B341C"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            {/* Eye */}
            <circle cx="312" cy="40" r="1.1" fill="#1E2B33" />
            {/* Olive twig in beak */}
            <motion.g
              initial={shouldAnimate(8) ? { opacity: 0, scale: 0.5 } : false}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.35, delay: 0.4 }}
              style={{ transformOrigin: '305px 43px' }}
            >
              <path
                d="M304 43 Q295 45 288 41"
                stroke="#4C7A52"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <ellipse
                cx="297"
                cy="41"
                rx="3"
                ry="1.6"
                transform="rotate(-20 297 41)"
                fill="#4C7A52"
              />
              <ellipse
                cx="291"
                cy="44"
                rx="2.8"
                ry="1.5"
                transform="rotate(15 291 44)"
                fill="#4C7A52"
              />
              <ellipse
                cx="288"
                cy="39"
                rx="2.6"
                ry="1.4"
                transform="rotate(-35 288 39)"
                fill="#5E9165"
              />
            </motion.g>
          </motion.g>
        )}
      </svg>
    </div>
  );
}
