import type { Transition, Variants } from 'framer-motion';

export const ARK_EASE = [0.16, 1, 0.3, 1] as const;

export const arkTransitionFast: Transition = {
  duration: 0.16,
  ease: ARK_EASE,
};

export const arkTransitionNormal: Transition = {
  duration: 0.24,
  ease: ARK_EASE,
};

export const pageTransitionVariants: Variants = {
  initial: {
    opacity: 0,
    y: 8,
  },
  animate: {
    opacity: 1,
    y: 0,
    transition: {
      duration: 0.26,
      ease: ARK_EASE,
    },
  },
  exit: {
    opacity: 0,
    y: -6,
    transition: {
      duration: 0.16,
      ease: ARK_EASE,
    },
  },
};

export const modalBackdropVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.18 } },
  exit: { opacity: 0, transition: { duration: 0.14 } },
};

export const modalPanelVariants: Variants = {
  initial: { opacity: 0, scale: 0.97, y: 8 },
  animate: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { duration: 0.2, ease: ARK_EASE },
  },
  exit: {
    opacity: 0,
    scale: 0.98,
    y: 6,
    transition: { duration: 0.14, ease: ARK_EASE },
  },
};
