// Anonymous recovery pages must render even when the organization store is offline.
export const publicPalette = Object.freeze({primary: '#ad4700', heading: '#003761'});

// Both accent roles sit beside white labels or backgrounds. Compare the
// unrounded sRGB ratio so the editor and profile API agree at the boundary.
export const minimumAccentContrast = 4.5;

export function contrastAgainstWhite(hex) {
  if (typeof hex !== 'string' || !/^#[\da-fA-F]{6}$/.test(hex)) return null;
  const [r, g, b] = [1, 3, 5].map(start => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

export const isAccessibleAccent = hex => (contrastAgainstWhite(hex) ?? 0) >= minimumAccentContrast;
