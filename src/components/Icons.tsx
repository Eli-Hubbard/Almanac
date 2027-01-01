interface IconProps {
  size?: number;
  className?: string;
}

const base = (size = 16) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'square' as const,
  strokeLinejoin: 'miter' as const,
});

export const IconSearch = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-4-4" />
  </svg>
);

export const IconPlus = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const IconCheck = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className} strokeWidth={2.2}>
    <path d="M4.5 12.5l5 5 10-10" />
  </svg>
);

export const IconX = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const IconArrowLeft = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);

export const IconArrowRight = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

export const IconChevronLeft = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M15 5l-7 7 7 7" />
  </svg>
);

export const IconChevronRight = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M9 5l7 7-7 7" />
  </svg>
);

export const IconDownload = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 4v11M7 11l5 5 5-5M4 20h16" />
  </svg>
);

export const IconUpload = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 16V5M7 9l5-5 5 5M4 20h16" />
  </svg>
);

export const IconCalendar = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3" y="5" width="18" height="16" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
);

export const IconMail = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3" y="5" width="18" height="14" />
    <path d="M3 6l9 7 9-7" />
  </svg>
);

export const IconTasks = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M9 7h12M9 12h12M9 17h12M3.5 7l1.5 1.5 2-2.5M3.5 12h2M3.5 17h2" />
  </svg>
);

export const IconDesk = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3" y="4" width="18" height="16" />
    <path d="M11 4v16M11 11h10" />
  </svg>
);

export const IconNote = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M5 3h10l4 4v14H5z" />
    <path d="M14 3v5h5M8 12h8M8 16h6" />
  </svg>
);

export const IconFile = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3 6h6l2 2h10v11H3z" />
  </svg>
);

export const IconMore = ({ size = 16, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);

export const IconBell = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M6 16v-5a6 6 0 1112 0v5l2 2H4l2-2zM10 20h4" />
  </svg>
);

export const IconSliders = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 7h16M4 12h16M4 17h16" />
    <rect x="7" y="5" width="3" height="4" fill="currentColor" stroke="none" />
    <rect x="14" y="10" width="3" height="4" fill="currentColor" stroke="none" />
    <rect x="9" y="15" width="3" height="4" fill="currentColor" stroke="none" />
  </svg>
);

export const IconTrash = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
  </svg>
);

export const IconSend = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 12h14M13 6l6 6-6 6" />
  </svg>
);

export const IconClock = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
);

export const IconPrint = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M7 9V4h10v5M6 15H3v-6h18v6h-3" />
    <rect x="7" y="13" width="10" height="7" />
  </svg>
);

export const IconSun = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);

export const IconMoon = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M20 14.5A8.5 8.5 0 019.5 4 7 7 0 1020 14.5z" />
  </svg>
);

export const IconExpand = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" />
  </svg>
);

export const IconChevronDown = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const IconChevronUp = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M6 15l6-6 6 6" />
  </svg>
);

export const IconCopy = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="9" y="9" width="11" height="11" />
    <path d="M5 15H4V4h11v1" />
  </svg>
);

export const IconCheckAnimated = ({ size = 12 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    className="check-svg"
  >
    <path d="M4.5 12.5l5 5 10-10" />
  </svg>
);

export const IconFolder = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3 6h6l2 2h10v11H3z" />
  </svg>
);

export const IconFolderOpen = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3 6h6l2 2h10v3H6l-3 8V6z" />
    <path d="M3 19l3-8h15l-3 8H3z" />
  </svg>
);

export const IconFolderPlus = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M3 6h6l2 2h10v11H3z" />
    <path d="M12 11v5M9.5 13.5h5" />
  </svg>
);

export const IconGraph = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="12" cy="5.5" r="2.2" />
    <circle cx="5.5" cy="17.5" r="2.2" />
    <circle cx="18.5" cy="17.5" r="2.2" />
    <path d="M10.8 7.5L6.8 15.5M13.2 7.5l4 8M7.7 17.5h8.6" />
  </svg>
);

export const IconBoard = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="3" y="4" width="5" height="16" />
    <rect x="9.5" y="4" width="5" height="11" />
    <rect x="16" y="4" width="5" height="14" />
  </svg>
);

export const IconRefresh = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M20 11a8 8 0 10-2.3 5.7" />
    <path d="M20 5v6h-6" />
  </svg>
);

export const IconHardDrive = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 13l2.5-7h11L20 13" />
    <rect x="4" y="13" width="16" height="6" />
    <path d="M8 16h.01M11 16h.01" />
  </svg>
);

export const IconEdit = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5l4 4L8 20H4v-4L16.5 3.5z" />
  </svg>
);

export const IconDots = ({ size = 15, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" />
  </svg>
);

export const IconSidebar = ({ size = 14, className, pinned = false }: IconProps & { pinned?: boolean }) => (
  <svg {...base(size)} className={className}>
    {pinned && (
      <rect x="3" y="4" width="6" height="16" fill="currentColor" stroke="none" opacity="0.22" />
    )}
    <rect x="3" y="4" width="18" height="16" />
    <path d="M9 4v16" />
  </svg>
);

export const IconMinimize = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 14h5v5M20 10h-5V5M15 9l5-5M9 15l-5 5" />
  </svg>
);

export const IconBook = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M4 19.5A2.5 2.5 0 016.5 17H20" />
    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" />
  </svg>
);

interface IconPinProps extends IconProps {
  filled?: boolean;
}

export const IconPin = ({ size = 14, filled = false, className }: IconPinProps) => (
  <svg {...base(size)} className={className} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
      fill={filled ? 'currentColor' : 'none'}
    />
  </svg>
);

export const IconVolume = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M11 5L6 9H3v6h3l5 4V5z" />
    <path d="M15.5 8.5a5 5 0 010 7M18.8 5.2a9 9 0 010 13.6" />
  </svg>
);

export const IconVolumeOff = ({ size = 14, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <path d="M11 5L6 9H3v6h3l5 4V5z" />
    <path d="M22 9l-6 6M16 9l6 6" />
  </svg>
);

export const IconPlay = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none" />
  </svg>
);

export const IconPause = ({ size = 13, className }: IconProps) => (
  <svg {...base(size)} className={className}>
    <rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none" />
    <rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none" />
  </svg>
);
