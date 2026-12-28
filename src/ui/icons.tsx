import type { ComponentChildren } from 'preact';
import type { WorkKind } from '../core/types';

function Icon({ children, size = 22 }: { children: ComponentChildren; size?: number }) {
  return (
    <svg
      class="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const sprout = 'M12 15V9m0 1c0-2.6-1.9-4.2-5-4.2C7 8.600 8.900 10 12 10Zm0-1c0-2.200 1.700-3.700 4.600-3.700 0 2.500-1.700 3.700-4.600 3.700Z';

const activityPaths: Record<WorkKind, ComponentChildren> = {
  indoor_sow: <path d={`${sprout}M6.500 15h11l-1.300 5H7.800Z`} />,
  direct_sow: <path d="M4 16h16M7 20h.010M12 20h.010M17 20h.010M12 4v7m0 0-3-3m3 3 3-3" />,
  prick_out: <path d="M3 19h6m6 0h6M6 16v-3m0 0c-1.700 0-2.600-.900-2.600-2.400C5.100 10.600 6 11.500 6 13Zm0 0c1.700 0 2.600-.900 2.600-2.400C6.900 10.600 6 11.500 6 13Zm12 3v-3m0 0c-1.700 0-2.600-.900-2.600-2.400 1.700 0 2.600.900 2.600 2.400Zm0 0c1.700 0 2.600-.900 2.600-2.400-1.700 0-2.600.900-2.600 2.400ZM8 6.500C10.500 4 13.500 4 16 6.500m0 0V4m0 2.500h-2.500" />,
  harden_off: <path d="M12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7ZM12 3v2m0 14v2M3 12h2m14 0h2M5.600 5.600 7 7m10 10 1.400 1.400m0-12.800L17 7M7 17l-1.400 1.400" />,
  transplant: <path d={`${sprout}M3.500 15.500c2 0 2 1.500 4.200 1.500S10 15.500 12 15.500s2 1.500 4.200 1.500 2.300-1.500 4.300-1.500M5 20.500h14`} />,
  harvest: <path d="M4 10h16l-1.600 9.500H5.600ZM8 10c0-3.300 1.500-5.500 4-5.500s4 2.200 4 5.500M9.500 13.500v3m5-3v3" />,
  succession_sow: <path d="M19 12a7 7 0 1 1-2.100-5M19 3.500V7h-3.500M12 15v-3m0 0c0-1.700-1.200-2.700-3-2.700 0 1.800 1.200 2.700 3 2.700Zm0 0c0-1.500 1-2.400 2.800-2.400 0 1.600-1.100 2.400-2.800 2.400Z" />,
  succession_clear: <path d="M12 3v11M6.500 14h11M6.500 14v5m3.700-5v5m3.600-5v5m3.700-5v5" />,
  own: <path d="M5 5h14v14H5ZM8.500 12l2.500 2.500 4.500-5" />,
};

export function ActivityIcon({ kind, size }: { kind: WorkKind; size?: number }) {
  return <Icon size={size}>{activityPaths[kind]}</Icon>;
}

const paths = {
  plan: 'M4 6.500 9.500 4l5 2.500L20 4v13.500L14.500 20l-5-2.500L4 20ZM9.500 4v13.500m5-11V20',
  calendar: 'M4.500 6h15v13.500h-15ZM4.500 10.500h15M8.500 3.500V7m7-3.500V7',
  harvest: 'M4 10h16l-1.600 9.500H5.600ZM8 10c0-3.300 1.500-5.500 4-5.500s4 2.200 4 5.500',
  plus: 'M12 5v14M5 12h14',
  check: 'M5.500 12.500 10 17l8.500-9.500',
  task: 'M5 5h14v14H5ZM8.500 12l2.500 2.500 4.500-5',
  back: 'M14.500 5.500 8 12l6.500 6.500',
  next: 'M9.500 5.500 16 12l-6.500 6.500',
  down: 'M6 9.500 12 15l6-5.500',
  close: 'M6 6l12 12M18 6 6 18',
  sync: 'M19.500 11A7.600 7.600 0 0 0 5.800 7.800L4 9.500M4 5v4.500h4.500M4.500 13a7.600 7.600 0 0 0 13.700 3.200l1.800-1.700m0 4.500v-4.500h-4.500',
  share: 'M12 15V4m0 0L8 8m4-4 4 4M5 13v6.500h14V13',
  drive: 'M8.500 4h7l5 9-3.500 6.500H7L3.500 13ZM8.500 4l5 9h7M3.500 13h10M7 19.500l3.200-6.500',
  file: 'M6 3.500h8l4 4v13H6ZM14 3.500v4h4',
  alert: 'M12 8v5m0 3.500h.010M12 3.500 2.800 19.500h18.400Z',
  leaf: 'M5 19C4 10 9.500 4.500 19.500 4.500c0 10-5.500 14-12 12.500M5 19c1.500-4 4.500-7 8.500-8.500',
  journal: 'M6 3.500h12.500v17H6ZM9.500 3.500v17M12.500 8h3M12.500 11.500h3M4 7.500h3M4 12h3M4 16.500h3',
  trouble: 'M12 7.500c2.800 0 4.500 2.300 4.500 5.700 0 3.800-1.900 6.300-4.500 6.300s-4.500-2.500-4.500-6.300c0-3.400 1.700-5.700 4.500-5.700ZM12 7.500v12M9.300 8.200 7.500 4.500m7.200 3.700 1.800-3.700M7.500 13.500H4m13.500 0H20M8 17l-3 2m11-2 3 2M8 10 5 8.500m11 1.500 3-1.500',
  note: 'M12 20.500c-3.700-4-6-7.200-6-10.300a6 6 0 1 1 12 0c0 3.100-2.300 6.300-6 10.300ZM12 8.200a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  camera: 'M4 8h3.500L9 5.500h6L16.500 8H20v11H4ZM12 10a3.200 3.200 0 1 0 0 6.400 3.200 3.200 0 0 0 0-6.400Z',
  picture: 'M4 5h16v14H4ZM4 16l4.500-4.500 4 4 2.500-2.500 5 5M15 8.500h.010',
  trash: 'M5 7h14M9.500 7V4.500h5V7M7 7l.800 12.500h8.400L17 7',
} as const;

export function UiIcon({ name, size }: { name: keyof typeof paths; size?: number }) {
  return (
    <Icon size={size}>
      <path d={paths[name]} />
    </Icon>
  );
}
