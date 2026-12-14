// Line icons, drawn here so the app needs nothing from the internet.
const PATHS = {
  home: '<path d="M3.5 10.5 12 3.5l8.5 7V19a1.5 1.5 0 0 1-1.5 1.5h-4v-6h-6v6H5A1.5 1.5 0 0 1 3.5 19z"/>',
  receipt: '<path d="M6 3.5h12v17l-3-1.8-3 1.8-3-1.8-3 1.8z"/><path d="M9.5 8.5h5M9.5 12.5h5"/>',
  chart: '<path d="M5 20v-7M12 20V5M19 20v-11"/>',
  tag: '<path d="M3.5 12.2V5A1.5 1.5 0 0 1 5 3.5h7.2l8.3 8.3a1.5 1.5 0 0 1 0 2.1l-6.6 6.6a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.2"/>',
  camera: '<path d="M4.5 8h2.6l1.6-2.5h6.6L16.9 8h2.6A1.5 1.5 0 0 1 21 9.500V18a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 18V9.500A1.500 1.500 0 0 1 4.500 8z"/><circle cx="12" cy="13.3" r="3.4"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  back: '<path d="m14.5 5-7 7 7 7"/>',
  next: '<path d="m9.500 5 7 7-7 7"/>',
  search: '<circle cx="11" cy="11" r="6.500"/><path d="m16 16 4.500 4.500"/>',
  trash: '<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 12.500h9l1-12.500"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  alert: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.800v5M12 16.200v.1"/>',
  external: '<path d="M10 5H5.500A1.500 1.500 0 0 0 4 6.500v12A1.500 1.500 0 0 0 5.500 20h12a1.500 1.500 0 0 0 1.500-1.500V14M14 4h6v6M20 4l-9 9"/>',
  logout: '<path d="M14 4.500h4A1.500 1.500 0 0 1 19.500 6v12a1.500 1.500 0 0 1-1.500 1.500h-4M10 8l-4 4 4 4M6 12h9"/>',
  table: '<rect x="3.500" y="5" width="17" height="14" rx="2"/><path d="M3.500 10h17M3.500 14.500h17M9.500 5v14"/>',
  bars: '<path d="M5 20v-7M12 20V5M19 20v-11"/>',
  up: '<path d="m6 14.500 6-6 6 6"/>',
  down: '<path d="m6 9.500 6 6 6-6"/>',
  arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  phone: '<rect x="7" y="2.500" width="10" height="19" rx="2.200"/><path d="M11 18.500h2"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  pencil:'<path d="M4 20l1-4L16.500 4.500a1.800 1.800 0 0 1 2.500 0l.500.500a1.800 1.800 0 0 1 0 2.500L8 19z"/>',
  minus: '<path d="M5 12h14"/>',
  locate: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.500"/><path d="M12 2.500V6M12 18v3.500M2.500 12H6M18 12h3.500"/>',
  pin: '<path d="M12 21s-6.5-5.600-6.500-10.500a6.500 6.500 0 0 1 13 0C18.500 15.400 12 21 12 21z"/><circle cx="12" cy="10.500" r="2.300"/>',
  map: '<path d="M9 4.500 3.500 6.500v13L9 17.500l6 2 5.500-2v-13L15 6.500z"/><path d="M9 4.500v13M15 6.500v13"/>',
  repeat: '<path d="m17 3.500 3 3-3 3"/><path d="M4 11.500v-2a3 3 0 0 1 3-3h13"/><path d="m7 20.500-3-3 3-3"/><path d="M20 12.500v2a3 3 0 0 1-3 3H4"/>',
  warn: '<path d="M12 4.500 21 19.500H3z"/><path d="M12 10.500v4M12 17v.1"/>',
  scale: '<path d="M12 4v16M7.500 20h9M5.500 7h13"/><path d="M5.500 7 3 13a2.500 2.500 0 0 0 5 0zM18.500 7 16 13a2.500 2.500 0 0 0 5 0z"/>',
  gauge: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="m12 17 4-5.500"/>',
  swap: '<path d="M4 8.500h14M15 5.500l3 3-3 3"/><path d="M20 15.500H6M9 12.500l-3 3 3 3"/>',
  person: '<circle cx="12" cy="8" r="3.500"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.500A1.500 1.500 0 0 0 14.500 4h-9A1.500 1.500 0 0 0 4 5.500v9A1.500 1.500 0 0 0 5.500 16H8"/>',
  globe: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c2.500 2.500 2.500 14.500 0 17M12 3.500c-2.500 2.500-2.500 14.500 0 17"/>',
  // categories
  basket: '<path d="M4 10h16l-1.500 9.500h-13z"/><path d="m8.500 10 2-5.500M15.500 10l-2-5.500M9.500 13.500v2.500M14.500 13.500v2.500"/>',
  meal: '<path d="M4 12h16a8 8 0 0 1-16 0z"/><path d="M9 20.500h6M8 8.500l9-5M11 9l8-3"/>',
  spray: '<path d="M9 10h5l1.500 3v7.500h-8V13z"/><path d="M10 10V6.500h4l1.500-1.500M10 6.500H8M18 4v.1M19.500 6.500v.1M18 9v.1"/>',
  cup: '<path d="M5 9h11v5.500a5.500 5.500 0 0 1-11 0z"/><path d="M16 10.500h1.500a2.500 2.500 0 0 1 0 5H16M5 20.500h11M8.500 3.500v2.500M12.500 3.500v2.500"/>',
  drop: '<path d="M12 3.500s6 6.200 6 10.500a6 6 0 0 1-12 0c0-4.300 6-10.500 6-10.500z"/>',
  health: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.500v7M8.500 12h7"/>',
  lamp: '<path d="M8 3.500h8l3 8H5z"/><path d="M12 11.500v9M8.500 20.500h7"/>',
  bus: '<rect x="4.500" y="3.500" width="15" height="14" rx="2.500"/><path d="M4.500 11.500h15M7.500 17.500v2.500M16.500 17.500v2.500M8.500 14.500v.1M15.500 14.500v.1"/>',
  shirt: '<path d="M9 3.500 3.500 6.500l2 4 2-1v11h9v-11l2 1 2-4L15 3.500a3 3 0 0 1-6 0z"/>',
  ticket: '<path d="M3.500 8.500A1.500 1.500 0 0 1 5 7h14a1.500 1.500 0 0 1 1.500 1.500V10a2 2 0 0 0 0 4v1.500A1.500 1.500 0 0 1 19 17H5a1.500 1.500 0 0 1-1.500-1.500V14a2 2 0 0 0 0-4z"/><path d="M14 7.500v9"/>',
  dots: '<path d="M6 12v.1M12 12v.1M18 12v.1"/>',
  smile: '<circle cx="12" cy="12" r="8.500"/><path d="M9 10v.1M15 10v.1M8.500 14a4 4 0 0 0 7 0"/>',
};

export function icon(name, size = 24) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PATHS[name] || ''}</svg>`;
  return span;
}
