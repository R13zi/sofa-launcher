const STROKE = { fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" } as const;

export const FolderIcon = () => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" {...STROKE}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </svg>
);

export const FileIcon = () => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" {...STROKE}>
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
    <path d="M14 3v6h6" />
  </svg>
);

/** Ícones do visual em mosaico. As abas usam o nome da origem. */
const MOSAIC = {
  home: <><path d="M4 11l8-7 8 7v8a1.5 1.5 0 0 1-1.5 1.5h-4V15h-5v5.5h-4A1.5 1.5 0 0 1 4 19z" /></>,
  all: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8" /></>,
  steam: <><circle cx="15.5" cy="8.5" r="4.5" /><circle cx="15.5" cy="8.5" r="1.4" /><circle cx="7.5" cy="16.5" r="3" /><path d="M12 12l-2.4 2.4" /></>,
  epic: <><path d="M5 3.5h14V17l-7 3.8L5 17z" /><path d="M14.5 7.5h-5v7h5M9.5 11h4" /></>,
  cemu: <><rect x="2.5" y="6" width="19" height="12" rx="3" /><rect x="7.5" y="8.8" width="9" height="6.4" rx="1" /></>,
  dolphin: <><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M4 7.5l8 4.5 8-4.5M12 12v9" /></>,
  manual: <><path d="M7 8h10a5 5 0 0 1 4.6 7c-1 2.6-3.4 2.4-4.8.6L15.6 14H8.4l-1.2 1.6c-1.4 1.8-3.8 2-4.8-.6A5 5 0 0 1 7 8z" /><path d="M7.5 10v2.500M6.2 11.200h2.600M16 11.200h.1" /></>,
  install: <><path d="M12 4v11M7.5 11L12 15.5 16.5 11M5 20h14" /></>,
  bag: <><path d="M5 8h14l-1.2 12H6.200zM9 8V6.500a3 3 0 0 1 6 0V8" /></>,
  import: <><path d="M4 8a2 2 0 0 1 2-2h4l2 2.500h6a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><path d="M12 11.500v4.500M9.8 13.700h4.4" /></>,
  play: <><path d="M8 5.500v13l10.5-6.500z" fill="currentColor" /></>,
  star: <><path d="M12 4l2.5 5.2 5.5.8-4 4 .9 5.700L12 17l-4.9 2.7.9-5.7-4-4 5.5-.8z" /></>,
  starOn: <><path fill="currentColor" d="M12 4l2.5 5.2 5.5.8-4 4 .9 5.700L12 17l-4.9 2.7.9-5.7-4-4 5.5-.8z" /></>,
  image: <><rect x="3.5" y="5" width="17" height="14" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="M20 16l-5-4.500L7 19" /></>,
  more: <><path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="4" /></>,
  rpcs3: <><rect x="3" y="7" width="18" height="10" rx="2.5" /><path d="M7 12h4M9 10v4M15.5 12h.01M18 12h.01" /></>,
  hidden: <><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM4 20L20 4" /></>,
  check: <><path d="M5.5 12.5l4.2 4.2 9-9.4" stroke-width="3" /></>,
  sliders: <><path d="M4 7h9M18 7h2M4 17h2M11 17h9" /><circle cx="15.5" cy="7" r="2.3" /><circle cx="8.5" cy="17" r="2.3" /></>,
  palette: <><path d="M12 3.5a8.500 8.500 0 1 0 0 17c1.500 0 2-1 1.600-2.200-.6-1.800.5-3 2.200-3h1.700a3 3 0 0 0 3-3c0-5-3.800-8.800-8.500-8.800z" /><path d="M8 11h.01M11 7.500h.01M15.500 8.500h.01" stroke-width="3" /></>,
  cast: <><path d="M4 9V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3" /><path d="M4 13a6 6 0 0 1 6 6M4 17.500a1.500 1.500 0 0 1 1.500 1.500" /></>,
  folder: <><path d="M4 8a2 2 0 0 1 2-2h4l2 2.500h6a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /></>,
  disc: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.5" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  key: <><circle cx="8" cy="14" r="4" /><path d="M11 11l8-8M16 6l3 3" /></>,
  pin: <><path d="M9 4h6l-1 6 3.500 3.500h-11L10 10zM12 13.500V20" /></>,
  arrows: <><path d="M12 4v16M4 12h16M9.500 6.500L12 4l2.500 2.500M9.500 17.500L12 20l2.500-2.500M6.500 9.500L4 12l2.500 2.500M17.500 9.500L20 12l-2.500 2.500" /></>,
  sideways: <><path d="M4 12h16M7 8.500L3.500 12 7 15.500M17 8.500l3.500 3.500-3.500 3.500" /></>,
  retry: <><path d="M20 12a8 8 0 1 1-2.5-5.800M20 4v4.500h-4.500" /></>,
};

export type MosaicIconName = keyof typeof MOSAIC;

export const MosaicIcon = ({ name }: { name: MosaicIconName }) => (
  <svg class="mosaic-icon" viewBox="0 0 24 24" aria-hidden="true" {...STROKE} stroke-width={2.2}>{MOSAIC[name]}</svg>
);

export const TabIcon = ({ id }: { id: string }) => <MosaicIcon name={id in MOSAIC ? (id as MosaicIconName) : "manual"} />;
