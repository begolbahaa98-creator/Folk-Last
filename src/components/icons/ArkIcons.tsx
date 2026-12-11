import type { IconProps } from './types';

function baseSvgProps({ size = 20, strokeWidth = 1.6, className, ...rest }: IconProps) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': rest['aria-label'] ? undefined : true,
    className,
    ...rest,
  };
}

export function RopeIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <ellipse cx="12" cy="12" rx="6.5" ry="7.5" />
      <ellipse cx="12" cy="12" rx="3" ry="4" />
      <path d="M8 6.5 L10 9.5" />
      <path d="M16 6.5 L14 9.5" />
      <path d="M7 15.5 L9.5 14" />
      <path d="M15.5 17.5 C17.5 19 19 20.5 20.5 21" />
    </svg>
  );
}

export function PoleIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M5 19 L19 5" />
      <path d="M3.5 17.5 L6.5 20.5" />
      <path d="M17.5 3.5 L20.5 6.5" />
      <path d="M9.5 12.5 L11.5 14.5" />
      <path d="M12.5 9.5 L14.5 11.5" />
    </svg>
  );
}

export function NailIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M7.5 4.5 H16.5" />
      <path d="M9.5 4.5 V6.5 H14.5 V4.5" />
      <path d="M12 6.5 V18.5 L12 20.5" />
      <path d="M10.7 17.5 L12 20.5 L13.3 17.5" />
    </svg>
  );
}

export function HammerIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M14.5 4.5 L19.5 9.5 L17 12 L12 7 Z" />
      <path d="M12 7 L9.5 4.5 C8.5 3.5 7 3.5 5.5 4.5 L8.5 7.5 L10.5 8.5" />
      <path d="M13 10.5 L4.5 19 C3.8 19.7 3.8 20.7 4.5 21.4 C5.2 22.1 6.2 22.1 6.9 21.4 L15.4 12.9" />
    </svg>
  );
}

export function CrateIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <rect x="3.5" y="7.5" width="17" height="12.5" rx="1.5" />
      <path d="M3.5 11.5 H20.5" />
      <path d="M3.5 16 H20.5" />
      <path d="M8.5 7.5 V20" />
      <path d="M15.5 7.5 V20" />
      <path d="M9 7.5 V5.5 C9 4.4 9.9 3.5 11 3.5 H13 C14.1 3.5 15 4.4 15 5.5 V7.5" />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16 L20.5 20.5" />
    </svg>
  );
}

export function BackIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M5 12 H19" />
      <path d="M13.5 6.5 L19 12 L13.5 17.5" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M12 5 V19" />
      <path d="M5 12 H19" />
    </svg>
  );
}

export function MinusIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M5 12 H19" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M5 12.5 L9.5 17 L19 7" />
    </svg>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5 V7.5 C8 5.3 9.8 3.5 12 3.5 C14.2 3.5 16 5.3 16 7.5 V10.5" />
      <circle cx="12" cy="15.2" r="1" />
    </svg>
  );
}

export function ScrollIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M6.5 4.5 H16.5 C17.9 4.5 19 5.6 19 7 V17.5 C19 18.9 17.9 20 16.5 20 H7.5 C6.1 20 5 18.9 5 17.5 V7 C5 5.6 5.6 4.5 6.5 4.5 Z" />
      <path d="M5 7 H3.5 C2.9 7 2.5 6.5 2.5 5.8 C2.5 5.1 3.1 4.5 3.8 4.5 H6.5" />
      <path d="M9 9.5 H15" />
      <path d="M9 13 H15" />
      <path d="M9 16.5 H12.5" />
    </svg>
  );
}

export function ArkIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M7.5 10.5 L9 6.5 H15 L16.5 10.5" />
      <path d="M6.5 6.5 L12 4.5 L17.5 6.5" />
      <path d="M2.5 11 C7 12.2 17 12.2 21.5 11 L18.5 17.5 C17.5 18.5 16.2 19 14.8 19 H9.2 C7.8 19 6.5 18.5 5.5 17.5 L2.5 11 Z" />
      <path d="M8.5 11.6 V18.8" />
      <path d="M12 11.8 V19" />
      <path d="M15.5 11.6 V18.8" />
      <path d="M3 21 C5.5 20 7.5 21.8 10 21 C12.5 20 14.5 21.8 17 21 C19 20.3 20.5 21.2 21.5 21" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M6 6 L18 18" />
      <path d="M18 6 L6 18" />
    </svg>
  );
}

export function LogoutIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M15 4 H18.5 C19.6 4 20.5 4.9 20.5 6 V18 C20.5 19.1 19.6 20 18.5 20 H15" />
      <path d="M11 12 H3.5" />
      <path d="M7.5 8 L3.5 12 L7.5 16" />
    </svg>
  );
}

export function TrophyIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M7 4.5 H17 V9.5 C17 12.3 14.8 14.5 12 14.5 C9.2 14.5 7 12.3 7 9.5 V4.5 Z" />
      <path d="M7 6 H4.5 C3.9 6 3.5 6.4 3.5 7 V8.5 C3.5 10.2 4.8 11.5 6.5 11.5 H7.3" />
      <path d="M17 6 H19.5 C20.1 6 20.5 6.4 20.5 7 V8.5 C20.5 10.2 19.2 11.5 17.5 11.5 H16.7" />
      <path d="M12 14.5 V18.5" />
      <path d="M8.5 19.5 H15.5" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M20 11 A8 8 0 0 0 6.3 6.3 L4.5 8.1" />
      <path d="M4.5 4.5 V8.1 H8.1" />
      <path d="M4 13 A8 8 0 0 0 17.7 17.7 L19.5 15.9" />
      <path d="M19.5 19.5 V15.9 H15.9" />
    </svg>
  );
}

export function CopyIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15 H4.5 C3.7 15 3 14.3 3 13.5 V4.5 C3 3.7 3.7 3 4.5 3 H13.5 C14.3 3 15 3.7 15 4.5 V5" />
    </svg>
  );
}

export function QrCodeIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1" />
      <path d="M6.5 6.5 H7.5 V7.5 H6.5 Z" />
      <path d="M16.5 6.5 H17.5 V7.5 H16.5 Z" />
      <path d="M6.5 16.5 H7.5 V17.5 H6.5 Z" />
      <path d="M14 14 H16.5 V16.5" />
      <path d="M19.5 14 V19.5 H14" />
      <path d="M16.5 19.5 V17" />
    </svg>
  );
}

export function PrintIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M7 9 V4.5 H17 V9" />
      <rect x="4" y="9" width="16" height="8" rx="1.5" />
      <path d="M7 14 H17 V20 H7 Z" />
      <path d="M16.5 11.5 H17.5" />
    </svg>
  );
}

export function UploadIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M12 16 V4.5" />
      <path d="M7.5 9 L12 4.5 L16.5 9" />
      <path d="M4 15.5 V18.5 C4 19.3 4.7 20 5.5 20 H18.5 C19.3 20 20 19.3 20 18.5 V15.5" />
    </svg>
  );
}

export function EditIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M4 20 H8.5 L19 9.5 C19.6 8.9 19.6 7.9 19 7.3 L16.7 5 C16.1 4.4 15.1 4.4 14.5 5 L4 15.5 V20 Z" />
      <path d="M12.5 7 L17 11.5" />
    </svg>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3.5 V5.5" />
      <path d="M12 18.5 V20.5" />
      <path d="M3.5 12 H5.5" />
      <path d="M18.5 12 H20.5" />
      <path d="M5.9 5.9 L7.4 7.4" />
      <path d="M16.6 16.6 L18.1 18.1" />
      <path d="M18.1 5.9 L16.6 7.4" />
      <path d="M7.4 16.6 L5.9 18.1" />
    </svg>
  );
}

export function UsersIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <circle cx="9.5" cy="8.5" r="3.2" />
      <path d="M3.5 19.5 C3.5 16.2 6.2 14 9.5 14 C12.8 14 15.5 16.2 15.5 19.5" />
      <circle cx="16.5" cy="9.5" r="2.4" />
      <path d="M16.5 14.5 C18.8 14.7 20.5 16.6 20.5 19.5" />
    </svg>
  );
}

export function CoinIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="5.2" />
      <path d="M12 9 V15" />
      <path d="M10.2 10.5 H13.8" />
    </svg>
  );
}

export function ShieldIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M12 3.5 L19 6.5 V12 C19 16.5 16 19.5 12 20.8 C8 19.5 5 16.5 5 12 V6.5 L12 3.5 Z" />
      <path d="M9.5 12.2 L11.3 14 L15 10" />
    </svg>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M2.5 12 C4.8 8 8.1 6 12 6 C15.9 6 19.2 8 21.5 12 C19.2 16 15.9 18 12 18 C8.1 18 4.8 16 2.5 12 Z" />
      <circle cx="12" cy="12" r="2.8" />
    </svg>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <svg {...baseSvgProps(props)}>
      <path d="M3.5 3.5 L20.5 20.5" />
      <path d="M9.9 6.3 C10.6 6.1 11.3 6 12 6 C15.9 6 19.2 8 21.5 12 C20.4 13.9 19 15.4 17.4 16.4" />
      <path d="M6.4 7.7 C4.8 8.8 3.5 10.3 2.5 12 C4.8 16 8.1 18 12 18 C13.1 18 14.2 17.8 15.2 17.4" />
    </svg>
  );
}
