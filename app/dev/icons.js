// SPDX-License-Identifier: AGPL-3.0-or-later
// Icons from openGym's icon set (frontend/src/components/Icon.jsx, AGPL-3.0, https://github.com/DuarteSantos8/openGym):
// 24x24, stroke-based, currentColor. Only the glyphs LiftIQ uses; rendered as an SVG string.

const P = {
  house: "<path d=\"M3.5 10.7 12 3.8l8.5 6.9M5.9 9.4V19a1.4 1.4 0 0 0 1.4 1.4h9.4A1.4 1.4 0 0 0 18.1 19V9.4\" />",
  calendar: "<rect x=\"3.4\" y=\"5.2\" width=\"17.2\" height=\"15.4\" rx=\"3.2\" /><path d=\"M8.2 3.4v3.4M15.8 3.4v3.4M3.4 10.2h17.2\" />",
  dumbbell: "<rect x=\"5.9\" y=\"7.9\" width=\"3.2\" height=\"8.2\" rx=\"1.3\" /><rect x=\"14.9\" y=\"7.9\" width=\"3.2\" height=\"8.2\" rx=\"1.3\" /><path d=\"M9.1 12h5.8M3.6 9.9v4.2M20.4 9.9v4.2\" />",
  machine: "<path d=\"M12 3.6v3.1\" /><rect x=\"6.6\" y=\"6.7\" width=\"10.8\" height=\"12.9\" rx=\"1.9\" /><path d=\"M9 10.1h6M9 13.2h6M9 16.3h6\" />",
  play: "<path d=\"M8.4 5.6 18 12l-9.6 6.4Z\" />",
  pause: "<path d=\"M9.4 5.8v12.4M14.6 5.8v12.4\" />",
  check: "<path d=\"m4.8 12.6 4.8 4.8L19.2 6.8\" />",
  plus: "<path d=\"M12 5.2v13.6M5.2 12h13.6\" />",
  minus: "<path d=\"M5.2 12h13.6\" />",
  xmark: "<path d=\"M6.2 6.2 17.8 17.8M17.8 6.2 6.2 17.8\" />",
  chevronRight: "<path d=\"m9.6 5.6 6.6 6.4-6.6 6.4\" />",
  chevronLeft: "<path d=\"m14.4 5.6-6.6 6.4 6.6 6.4\" />",
  chevronDown: "<path d=\"m5.6 9.4 6.4 6.2 6.4-6.2\" />",
  more: "<circle cx=\"5.5\" cy=\"12\" r=\"1.6\" fill=\"currentColor\" stroke=\"none\" /><circle cx=\"12\" cy=\"12\" r=\"1.6\" fill=\"currentColor\" stroke=\"none\" /><circle cx=\"18.5\" cy=\"12\" r=\"1.6\" fill=\"currentColor\" stroke=\"none\" />",
  trash: "<path d=\"M4.8 6.6h14.4M9.4 6.6V4.8a1.2 1.2 0 0 1 1.2-1.2h2.8a1.2 1.2 0 0 1 1.2 1.2v1.8\" /><path d=\"M6.6 6.6 7.4 19a1.6 1.6 0 0 0 1.6 1.4h6a1.6 1.6 0 0 0 1.6-1.4l.8-12.4\" /><path d=\"M10.4 10.2v6.4M13.6 10.2v6.4\" />",
  pencil: "<path d=\"M17.1 3.9a2.1 2.1 0 0 1 3 3l-9.9 9.9-4 1 1-4Z\" /><path d=\"m15.1 5.9 3 3\" />",
  timer: "<circle cx=\"12\" cy=\"13.4\" r=\"7.2\" /><path d=\"M12 9.6v3.8h2.8M9.6 3.4h4.8\" />",
  clock: "<circle cx=\"12\" cy=\"12\" r=\"8.2\" /><path d=\"M12 7.4V12l3.1 1.9\" />",
  person: "<circle cx=\"12\" cy=\"8\" r=\"3.8\" /><path d=\"M4.8 20.4a7.2 7.2 0 0 1 14.4 0\" />",
  bolt: "<path d=\"M13.4 3.4 5.6 13.6h5.2l-.2 7 7.8-10.2h-5.2Z\" />",
  gauge: "<path d=\"M4.2 16.6a8 8 0 1 1 15.6 0\" /><path d=\"m12 14.4 3.6-4.6\" /><circle cx=\"12\" cy=\"14.6\" r=\"1.2\" />",
  stopwatch: "<circle cx=\"12\" cy=\"13.4\" r=\"7.2\" /><path d=\"M12 9.6v3.8M9.6 3.4h4.8M18 7.2l1.4-1.4\" />",
  download: "<path d=\"M12 3.8v11.4M7.6 11.2 12 15.6l4.4-4.4M4.6 19.4h14.8\" />",
  history: "<path d=\"M4.5 12.2a7.6 7.6 0 1 0 2.5-5.6\" /><path d=\"M4.1 4.4v4.3h4.3\" /><path d=\"M12 8.3v4.2l3.1 1.9\" />",
  info: "<circle cx=\"12\" cy=\"12\" r=\"8.2\" /><path d=\"M12 11v5.4\" /><circle cx=\"12\" cy=\"7.9\" r=\".9\" fill=\"currentColor\" stroke=\"none\" />",
  warning: "<path d=\"M12 3.4 21.2 19.4H2.8Z\" /><path d=\"M12 9.6v4.4\" /><circle cx=\"12\" cy=\"16.6\" r=\".9\" fill=\"currentColor\" stroke=\"none\" />",
  repeat: "<path d=\"m17.6 4.4 2.4 2.4-2.4 2.4\" /><path d=\"M4.4 11.6V10a3.2 3.2 0 0 1 3.2-3.2H20\" /><path d=\"m6.4 19.6-2.4-2.4 2.4-2.4\" /><path d=\"M19.6 12.4V14a3.2 3.2 0 0 1-3.2 3.2H4\" />",
  chartLine: "<path d=\"M3.6 20.2V4.4M3.6 20.2h16.8M6.4 16.4l3.9-4.8 3.1 2.7 5.2-6.6\" />",
  palette: "<path d=\"M12 3.6a8.4 8.4 0 0 0 0 16.8c1.2 0 1.8-.7 1.8-1.6 0-1.1-.9-1.4-.9-2.4 0-.9.7-1.5 1.6-1.5h2.2a3.6 3.6 0 0 0 3.6-3.6c0-4.3-3.8-7.7-8.3-7.7Z\" /><circle cx=\"8\" cy=\"11.2\" r=\"1.1\" /><circle cx=\"11\" cy=\"7.6\" r=\"1.1\" /><circle cx=\"15.2\" cy=\"8.4\" r=\"1.1\" />",
  sun: "<circle cx=\"12\" cy=\"12\" r=\"4.4\" /><path d=\"M12 3.6v2M12 18.4v2M20.4 12h-2M5.6 12h-2M17.94 6.06l-1.42 1.42M7.48 16.52l-1.42 1.42M17.94 17.94l-1.42-1.42M7.48 7.48 6.06 6.06\" />",
  moon: "<path d=\"M19.4 14.2A7.8 7.8 0 0 1 9.8 4.6a8.2 8.2 0 1 0 9.6 9.6Z\" />",
  gear: "<path d=\"M20.48 10.59 20.48 13.41 18.58 13.72 17.87 15.43 19 17 17 19 15.43 17.87 13.72 18.58 13.41 20.48 10.59 20.48 10.28 18.58 8.57 17.87 7 19 5 17 6.13 15.43 5.42 13.72 3.52 13.41 3.52 10.59 5.42 10.28 6.13 8.57 5 7 7 5 8.57 6.13 10.28 5.42 10.59 3.52 13.41 3.52 13.72 5.42 15.43 6.13 17 5 19 7 17.87 8.57 18.58 10.28Z\" /><circle cx=\"12\" cy=\"12\" r=\"3.1\" />",
  magnifier: "<circle cx=\"11\" cy=\"11\" r=\"7\" /><path d=\"m20.5 20.5-4.4-4.4\" />",
};

/** An icon as SVG markup ('' for an unknown name). size: px, or omitted to follow the font size (1em). */
export function icon(name, { size, cls = "" } = {}) {
  const d = P[name];
  if (!d) return "";
  const dim = size ? ` width="${size}" height="${size}"` : "";
  return `<svg class="icn${cls ? ` ${cls}` : ""}" data-icon="${name}" viewBox="0 0 24 24"${dim} aria-hidden="true" focusable="false">${d}</svg>`;
}

export const ICON_NAMES = Object.keys(P);
