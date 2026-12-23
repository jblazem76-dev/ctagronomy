export const WIDTHS = [480, 800, 1280, 1600];

// Full-width hero photo. Phones are told 62vw on purpose: a 3x screen then picks the 800px file (about 2x density,
// a third of the bytes) instead of the 1280px one.
export const HERO_SIZES = '(min-width:1280px) 1216px, (max-width:600px) 62vw, 100vw';
