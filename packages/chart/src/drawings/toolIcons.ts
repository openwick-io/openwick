import type { DrawingType } from '../types';

/**
 * The icons of the drawing tools, drawn by hand on a 24x24 grid: 1.4 stroke, round caps, `currentColor`. Solid dots are the
 * points the user places, faint lines only help to see what it is. At 18 px few strokes read better than an exact picture.
 */
const line = (d: string) => `<path d="${d}"/>`;
const faint = (d: string) => `<path d="${d}" opacity="0.5"/>`;
const dashed = (d: string) => `<path d="${d}" stroke-dasharray="2 2.4" opacity="0.75"/>`;
const bold = (d: string) => `<path d="${d}" stroke-width="2.2"/>`;
/** Only the area, without an outline. */
const area = (d: string) =>
  `<path d="${d}" fill="currentColor" fill-opacity="0.22" stroke="none"/>`;
const solid = (d: string) => `<path d="${d}" fill="currentColor"/>`;
const circle = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
/** dots(x, y, x, y, …) */
const dots = (...at: number[]) => {
  let s = '';
  for (let i = 0; i < at.length; i += 2)
    s += `<circle cx="${at[i]}" cy="${at[i + 1]}" r="1.9" fill="currentColor" stroke="none"/>`;
  return s;
};

const ICONS: Record<DrawingType, string> = {
  // lines
  trend: line('M5 19L19 5') + dots(5, 19, 19, 5),
  ray: line('M4 20L21.5 2.5') + dots(4, 20, 12, 12),
  'info-line': line('M4 20L13 11') + dots(4, 20, 13, 11) + line('M14 3h7v5h-7zM16 5.5h3'),
  extended: line('M2 22L22 2') + dots(8, 16, 16, 8),
  'trend-angle':
    line('M4 19L17 5') +
    faint('M4 19h17') +
    line('M12.5 19a8.5 8.5 0 0 0-2.7-6.2') +
    dots(4, 19, 17, 5),
  hline: line('M2 12h20') + dots(12, 12),
  hray: line('M5 12h17') + dots(5, 12),
  vline: line('M12 2v20') + dots(12, 12),
  cross: line('M12 2v20M2 12h20') + dots(12, 12),

  // channels
  'parallel-channel':
    area('M3 14L16 3l5 7L8 21z') + line('M3 14L16 3M8 21L21 10') + dots(3, 14, 16, 3, 8, 21),
  regression:
    area('M3 13L21 3v8L3 21z') +
    line('M3 13L21 3M3 21L21 11') +
    dashed('M3 17L21 7') +
    dots(3, 17, 21, 7),
  'flat-channel':
    area('M4 14L20 4v16H4z') + line('M4 14L20 4M4 20h16') + dots(4, 14, 20, 4, 20, 20),
  'disjoint-channel':
    area('M4 4l16 5v6L4 20z') + line('M4 4l16 5M4 20l16-5') + dots(4, 4, 20, 9, 4, 20, 20, 15),

  // pitchforks: a handle, a bar and three prongs
  pitchfork: line('M3 21L21 3M5 9l10 10M5 9l6-6M15 19l6-6') + dots(3, 21),
  schiff: line('M3 16.7l18-9M6 7l7 13M6 7l10-5M13 20l8-4') + dashed('M3 21v-4') + dots(3, 21),
  'mod-schiff':
    line('M4.5 14L21 12.3M6 7l7 13M6 7l15-1.5M13 20l8-.8') + dashed('M3 21L6 7') + dots(3, 21),
  'inside-pitchfork':
    line('M5 9l10 10M5 9l6-6M10 14L21 3M15 19l6-6') + dashed('M3 21L5 9M3 21l12-2') + dots(3, 21),

  // fibonacci: levels that are not evenly spaced
  fib: line('M3 4h18M3 10h18M3 14h18M3 20h18') + dashed('M5 20L19 4') + dots(5, 20, 19, 4),
  'fib-extension':
    line('M3 20L7 9l4 6') + line('M14 3h8M14 8h8M14 11.5h8M14 17h8') + dots(3, 20, 7, 9, 11, 15),
  'fib-channel': line('M2 12L12 2M4 17L19 2M6 19L21 4M11 22L22 11') + dots(2, 12, 12, 2, 11, 22),
  'fib-time-zones': line('M3 3v18M6 3v18M10.5 3v18M20 3v18') + dots(3, 12, 6, 12),
  'fib-time-ext':
    line('M2 19L6 7l4 8') + line('M13.5 3v18M17 3v18M22 3v18') + dots(2, 19, 6, 7, 10, 15),
  'fib-fan': faint('M4 4h16v16') + line('M4 20L20 4M4 20L10 4M4 20l16-6') + dots(4, 20, 20, 4),
  'fib-circles': circle(12, 12, 9.5) + circle(12, 12, 5.9) + dots(12, 12),
  'fib-spiral': line(
    'M12.5 12.5c0-1 1.5-1 1.5.5 0 2-3.5 2.5-4.5 0-1.2-3.2 1.5-6 4.5-6 4.5 0 7 3.8 6.5 7.5-.7 5-5 7-9 6.5C6 20.3 3 16.3 3 11.5 3 7 5.5 4 8.5 2.5',
  ),
  'fib-arcs':
    line('M4 13a7 7 0 0 1 7 7M4 8.5A11.5 11.5 0 0 1 15.5 20M4 3a17 17 0 0 1 17 17') + dots(4, 20),
  'fib-wedge':
    line('M3 20L14 3M3 20l18-4M8 12.2a9.2 9.2 0 0 1 4 5.8M11.2 7.3a15 15 0 0 1 5.8 9.6') +
    dots(3, 20, 14, 3, 21, 16),

  // gann
  'gann-box':
    line('M4 4h16v16H4z') + faint('M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16') + dots(4, 20, 20, 4),
  'gann-square':
    line('M4 4h16v16H4zM4 20L20 4') +
    faint('M4 12a8 8 0 0 1 8 8M4 4a16 16 0 0 1 16 16') +
    dots(4, 20, 20, 4),
  'gann-square-fixed':
    line('M4 4h16v16H4zM4 4l16 16M4 20L20 4') + faint('M12 4v16M4 12h16') + dots(4, 20),
  'gann-fan':
    bold('M3 21L20 4') +
    line('M3 21L12.5 2.5M3 21l18.5-9.5') +
    faint('M3 21L6.5 2.5M3 21l18.5-3.5') +
    dots(3, 21),

  // chart patterns
  xabcd:
    area('M3 19L8 5l4 9zM12 14l5-7 4 12z') +
    line('M3 19L8 5l4 9 5-7 4 12') +
    faint('M3 19l9-5 9 5') +
    dots(3, 19, 8, 5, 12, 14, 17, 7, 21, 19),
  cypher:
    area('M3 20L8 9l3 6zM11 15l6-12 4 13z') +
    line('M3 20L8 9l3 6 6-12 4 13') +
    faint('M3 20l8-5 10 1') +
    dots(3, 20, 8, 9, 11, 15, 17, 3, 21, 16),
  abcd:
    line('M4 20L9 7l5 7 6-11') + dashed('M4 20l10-6M9 7l11-4') + dots(4, 20, 9, 7, 14, 14, 20, 3),
  'triangle-pattern': line('M3 3l19 8M3 21l19-8') + line('M4 20.5L8 5.2l4 12 4-8.6 3 5.3'),
  'head-shoulders': line('M2 19l3.5-8L9 16l3-12 3 12 3.5-5L22 19') + dashed('M2 16h20'),
  'three-drives': line('M2 21l4-8 2.5 4L13 8l2.5 4L20 3') + dots(6, 13, 13, 8, 20, 3),

  // elliott waves
  'elliott-impulse':
    line('M2 21l4-7 3 4 6-13 2.5 5L22 2') +
    line('M19.5 14.5h-4v3c3-.8 4.5.3 4.5 2s-2.8 2.8-4.7 1.5'),
  'elliott-correction':
    line('M2 4l5 13 5-7 6 11') + line('M16.5 9L19 2.5l2.5 6.5M17.4 6.700h3.200'),
  'elliott-triangle':
    line('M2 20L6 4l4 13 4-9.5 3.5 7L21 11') + dots(6, 4, 10, 17, 14, 7.5, 17.5, 14.5, 21, 11),
  'elliott-double':
    line('M3 20L9 6l4 7 7-10') + line('M15.5 16c.3-2 4-2 4 .2 0 1.7-3.8 3-4 5.3h4.3'),
  'elliott-triple':
    line('M2 19L6 9l3 5 5-9 2.5 4.5L21 2') +
    line('M15.5 14.5h4l-2.3 2.7c3.5-.3 3.5 4.3.3 4.3-1 0-1.8-.4-2.3-1'),

  // cycles
  'cyclic-lines': line('M3 3v18M9 3v18M15 3v18M21 3v18') + dots(3, 12, 9, 12),
  'time-cycles':
    line('M2 18a5 5 0 0 1 10 0a5 5 0 0 1 10 0') +
    faint('M2 18h20') +
    line('M2 18V6M12 18V6M22 18V6'),
  'sine-line': line('M2 12c2-9 6-9 8 0s6 9 8 0c1-4.5 2.5-6.5 4-6.5') + faint('M2 12h20'),

  // projection and measure
  long:
    area('M3 3h18v11H3z') +
    line('M3 3h18v11H3zM3 14v6h18v-6') +
    line('M12 11.5V6M9.5 8.3L12 5.8l2.5 2.5'),
  short:
    area('M3 10h18v11H3z') +
    line('M3 10h18v11H3zM3 10V4h18v6') +
    line('M12 12.5V18M9.5 15.7l2.5 2.5 2.5-2.5'),
  forecast:
    line('M3 20l6-7') + dashed('M9 13l8-7') + line('M14.5 4.5L19.5 4 19 9') + dots(3, 20, 9, 13),
  'anchored-vwap':
    faint('M5 14l3-6 3 4 4-8 3 4 3-5') +
    bold('M5 18c5 0 9-2.5 16-7') +
    dashed('M5 3v18') +
    dots(5, 18),
  'volume-profile':
    line('M3 2v20') + `<path d="M5 5h6M5 9h11M5 13h15M5 17h9M5 20.5h4" stroke-width="2.4"/>`,
  'date-range': line('M3 3v18M21 3v18M6 12h12M8.5 9.5L6 12l2.5 2.5M15.5 9.5L18 12l-2.5 2.5'),
  'price-range': line('M3 3h18M3 21h18M12 6v12M9.5 8.5L12 6l2.5 2.5M9.5 15.5L12 18l2.5-2.5'),
  'date-price-range':
    line('M3 3h18v18H3z') + line('M8 17V7M5.8 9.2L8 7l2.2 2.2M8 17h10M15.8 14.8L18 17l-2.2 2.2'),
  'bars-pattern': line(
    'M5 8v12M5 17H2.5M5 11h2.5M12 4v12M12 13H9.5M12 7h2.5M19 7v11M19 10h-2.5M19 15h2.5',
  ),
  'ghost-feed':
    line('M3 9h5v8H3zM5.5 6v3M5.5 17v3') +
    `<g opacity="0.5">${line('M10 5h4.5v8H10zM12.2 2v3M12.2 13v3M17 8h4.5v7H17zM19.2 5v3M19.2 15v3')}</g>`,
  measure: line('M15.5 2.5l6 6-13 13-6-6zM12.5 5.5l2.5 2.5M9.5 8.5l1.5 1.5M6.5 11.5L9 14'),

  // brushes and curves
  brush:
    line('M20.5 3.5c-4 1.5-8 5-10.5 9l2 2c4-2.5 7-6.5 8.5-11z') +
    solid('M9 13.5c-3 0-3.5 2-3.8 3.8C5 19 4 20 2.5 20.5c4 1 8.5.5 8.5-4.5z'),
  highlighter:
    line('M9 14l-1-4 8.5-7.5 4.5 5L12.5 15zM9 14l-2.5 3h4l2-2') +
    `<path d="M3 21h18" stroke-width="2.8" opacity="0.6"/>`,
  polyline: line('M3 18l5-12 6 9 7-11') + dots(3, 18, 8, 6, 14, 15, 21, 4),
  path: line('M3 19L8 7l5 8 7-10.5M15 4.3l5.3-.3.5 5.3') + dots(3, 19, 8, 7, 13, 15),
  curve: line('M3 20C4 8 10 3 21 4') + dots(3, 20, 8, 8.5, 21, 4),

  // arrows
  arrow: line('M4 20L20 4M11 4h9v9') + dots(4, 20),
  'arrow-marker': area('M3 18l9-9-4-4h13v13l-4-4-9 9z') + line('M3 18l9-9-4-4h13v13l-4-4-9 9z'),
  'arrow-up': solid('M12 3l8 9h-4.5v9h-7v-9H4z'),
  'arrow-down': solid('M12 21l8-9h-4.5V3h-7v9H4z'),

  // shapes
  rect: area('M3 6h18v12H3z') + line('M3 6h18v12H3z') + dots(3, 18, 21, 6),
  'rotated-rect':
    area('M3 13L14 3l7 8-11 10z') + line('M3 13L14 3l7 8-11 10z') + dots(3, 13, 14, 3, 21, 11),
  circle: circle(12, 12, 9) + faint('M12 12h9') + dots(12, 12, 21, 12),
  ellipse: `<ellipse cx="12" cy="12" rx="10" ry="6"/>` + dots(2, 12, 22, 12, 12, 6),
  triangle: area('M12 4l9 16H3z') + line('M12 4l9 16H3z') + dots(12, 4, 21, 20, 3, 20),
  arc: area('M3 18C5 2 19 2 21 18z') + line('M3 18C5 2 19 2 21 18') + dots(3, 18, 12, 6, 21, 18),

  // text and notes
  text: bold('M5 7.5V5h14v2.5M12 5v14M9.5 19h5'),
  note: line('M4 3h16v12l-6 6H4zM20 15h-6v6M8 8h8M8 12h5'),
  callout: line('M8 3h13v10H13l-9 7 4-7zM11.5 6.5h6M11.5 9.5h4') + dots(4, 20),
  comment: line(
    'M5 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8l-5 5v-5H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7.5 8.5h9M7.5 11.5h5',
  ),
  'price-label': line('M8 6h13v12H8l-6-6zM12 10h6M12 14h4') + dots(7.5, 12),
  flag: area('M6 4h14l-4 4.5 4 4.5H6z') + line('M6 22V4h14l-4 4.5 4 4.5H6'),
  signpost: area('M4 4h12l4 4-4 4H4z') + line('M4 4h12l4 4-4 4H4zM11 12v10M11 4V2M7 22h8'),
  sticker: circle(12, 12, 9.5) + line('M8 14c1.5 3.3 6.5 3.3 8 0') + dots(8.7, 9.5, 15.3, 9.5),
};

/** Inner SVG markup (24x24 viewBox, stroke and fill = currentColor) for a drawing tool. */
export const toolIconSvg = (type: DrawingType): string => ICONS[type];
