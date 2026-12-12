import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '../lib/cn';
import { useTheme } from '../lib/theme';

interface SkyThemeToggleProps {
  size?: 'sm' | 'md';
  className?: string;
}

export function SkyThemeToggle({ size = 'sm', className }: SkyThemeToggleProps) {
  const { isNight, toggleTheme } = useTheme();
  const prefersReducedMotion = useReducedMotion();

  const isMedium = size === 'md';
  const trackWidth = isMedium ? 84 : 68;
  const trackHeight = isMedium ? 42 : 34;
  const orbSize = isMedium ? 32 : 26;
  const padding = isMedium ? 5 : 4;
  const travelDistance = trackWidth - orbSize - padding * 2;

  const springTransition = prefersReducedMotion
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 240, damping: 24, mass: 0.9 };

  const fadeTransition = prefersReducedMotion
    ? { duration: 0 }
    : { duration: 0.48, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isNight}
      aria-label={isNight ? 'التبديل إلى المشهد النهاري' : 'التبديل إلى المشهد الليلي'}
      title={isNight ? 'الوضع الليلي' : 'الوضع النهاري'}
      onClick={toggleTheme}
      dir="ltr"
      style={{
        width: `${trackWidth}px`,
        height: `${trackHeight}px`,
      }}
      className={cn(
        'group relative inline-flex shrink-0 cursor-pointer items-center overflow-hidden rounded-full select-none',
        'border border-[rgba(201,154,62,0.52)] shadow-[inset_0_2px_6px_rgba(12,24,38,0.34),0_2px_8px_rgba(30,43,51,0.16)]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brass)]',
        className,
      )}
    >
      {/* Day sky background */}
      <span
        aria-hidden="true"
        className="absolute inset-0 rounded-full"
        style={{
          background: 'linear-gradient(180deg, #6FA2CE 0%, #9EC3E4 58%, #E1ECF6 100%)',
        }}
      />

      {/* Night sky background cross-fade */}
      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{ opacity: isNight ? 1 : 0 }}
        transition={fadeTransition}
        className="absolute inset-0 rounded-full"
        style={{
          background: 'linear-gradient(180deg, #091423 0%, #142B47 58%, #1E3E60 100%)',
        }}
      />

      {/* Atmospheric halo rings tracking behind the celestial orb with smooth opacity cross-fade */}
      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{
          x: isNight ? travelDistance : 0,
        }}
        transition={springTransition}
        style={{
          left: `${padding}px`,
          width: `${orbSize}px`,
          height: `${orbSize}px`,
        }}
        className="pointer-events-none absolute flex items-center justify-center"
      >
        <motion.span
          initial={false}
          animate={{ opacity: isNight ? 0 : 1 }}
          transition={fadeTransition}
          className="absolute inset-0 flex items-center justify-center"
        >
          <span
            className="absolute rounded-full"
            style={{
              width: `${orbSize * 2.15}px`,
              height: `${orbSize * 2.15}px`,
              background: 'radial-gradient(circle, rgba(255,245,205,0.34) 0%, transparent 72%)',
            }}
          />
          <span
            className="absolute rounded-full"
            style={{
              width: `${orbSize * 1.55}px`,
              height: `${orbSize * 1.55}px`,
              background: 'radial-gradient(circle, rgba(255,240,180,0.42) 0%, transparent 72%)',
            }}
          />
        </motion.span>
        <motion.span
          initial={false}
          animate={{ opacity: isNight ? 1 : 0 }}
          transition={fadeTransition}
          className="absolute inset-0 flex items-center justify-center"
        >
          <span
            className="absolute rounded-full"
            style={{
              width: `${orbSize * 2.15}px`,
              height: `${orbSize * 2.15}px`,
              background: 'radial-gradient(circle, rgba(243,231,208,0.16) 0%, transparent 72%)',
            }}
          />
          <span
            className="absolute rounded-full"
            style={{
              width: `${orbSize * 1.55}px`,
              height: `${orbSize * 1.55}px`,
              background: 'radial-gradient(circle, rgba(243,231,208,0.2) 0%, transparent 72%)',
            }}
          />
        </motion.span>
      </motion.span>

      {/* Daytime clouds gliding smoothly out at night */}
      <motion.svg
        aria-hidden="true"
        viewBox="0 0 84 42"
        initial={false}
        animate={{
          y: isNight ? 16 : 0,
          opacity: isNight ? 0 : 1,
        }}
        transition={fadeTransition}
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        <path
          d="M36 44 C36 35 43 30 50 32 C53 25 63 24 69 30 C74 27 81 30 83 36 C86 38 86 44 84 44 Z"
          fill="#DDE9F6"
          fillOpacity="0.72"
        />
        <path
          d="M44 44 C44 37 50 33 56 35 C59 29 68 29 73 34 C78 32 84 35 85 40 L85 44 Z"
          fill="#FFFFFF"
          fillOpacity="0.94"
        />
      </motion.svg>

      {/* Nighttime custom SVG stars gliding smoothly into view */}
      <motion.svg
        aria-hidden="true"
        viewBox="0 0 84 42"
        initial={false}
        animate={{
          y: isNight ? 0 : -14,
          opacity: isNight ? 1 : 0,
          scale: isNight ? 1 : 0.7,
        }}
        transition={fadeTransition}
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {/* 4-point guiding star */}
        <path
          d="M19 9 L20.4 12.6 L24 14 L20.4 15.4 L19 19 L17.6 15.4 L14 14 L17.6 12.6 Z"
          fill="#FFF4D1"
        />
        {/* Smaller companion 4-point star */}
        <path
          d="M35 22 L35.9 24.1 L38 25 L35.9 25.9 L35 28 L34.1 25.9 L32 25 L34.1 24.1 Z"
          fill="#F3E7D0"
          fillOpacity="0.92"
        />
        {/* Fine pinpoint stars */}
        <circle cx="11" cy="25" r="1.1" fill="#EDEFF5" fillOpacity="0.88" />
        <circle cx="29" cy="11" r="1" fill="#FFF4D1" fillOpacity="0.82" />
        <circle cx="43" cy="13" r="1.2" fill="#EDEFF5" fillOpacity="0.78" />
        <circle cx="24" cy="31" r="0.95" fill="#F3E7D0" fillOpacity="0.76" />
      </motion.svg>

      {/* Celestial Orb (Sun morphing smoothly into Moon with craters) */}
      <motion.span
        aria-hidden="true"
        initial={false}
        animate={{
          x: isNight ? travelDistance : 0,
          rotate: isNight ? 20 : 0,
        }}
        transition={springTransition}
        style={{
          left: `${padding}px`,
          width: `${orbSize}px`,
          height: `${orbSize}px`,
        }}
        className="relative z-10 inline-flex items-center justify-center rounded-full shadow-[0_2px_6px_rgba(12,24,38,0.36),inset_0_1px_2px_rgba(255,255,255,0.6)]"
      >
        {/* Golden Sun sphere */}
        <motion.span
          initial={false}
          animate={{ opacity: isNight ? 0 : 1, scale: isNight ? 0.85 : 1 }}
          transition={fadeTransition}
          className="absolute inset-0 rounded-full"
          style={{
            background: 'radial-gradient(circle at 34% 30%, #FFF2B2 0%, #E7BA4F 52%, #C99A3E 100%)',
          }}
        />

        {/* Silver Moon sphere with custom SVG craters */}
        <motion.svg
          viewBox="0 0 32 32"
          initial={false}
          animate={{ opacity: isNight ? 1 : 0, scale: isNight ? 1 : 0.82 }}
          transition={fadeTransition}
          className="absolute inset-0 h-full w-full rounded-full"
        >
          <defs>
            <radialGradient id="ark-switch-moon-grad" cx="35%" cy="30%" r="72%">
              <stop offset="0%" stopColor="#FCF9F0" />
              <stop offset="60%" stopColor="#E4E7F0" />
              <stop offset="100%" stopColor="#C1C8D8" />
            </radialGradient>
          </defs>
          <circle cx="16" cy="16" r="16" fill="url(#ark-switch-moon-grad)" />
          <circle cx="11.5" cy="14" r="3.4" fill="#B2BACB" fillOpacity="0.65" />
          <circle cx="20.5" cy="10.5" r="2.1" fill="#B2BACB" fillOpacity="0.58" />
          <circle cx="18.5" cy="21" r="2.7" fill="#B2BACB" fillOpacity="0.6" />
        </motion.svg>
      </motion.span>
    </button>
  );
}
