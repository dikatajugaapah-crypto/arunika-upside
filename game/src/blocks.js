// The eight blocks of ARUNIKA UPSIDE, plus the sunwater that gathers in its hollows.
//
// Everything here is original: the names, the palettes and the little descriptions are written for
// this world only. Top, side and underside each carry their own colour, so a voxel reads as a solid
// cube under a moving sun rather than a flat tile.

export const AIR = 0;
export const WATER = 9;

const def = (id, key, name, top, side, bottom, accent, extra = {}) => ({
  id,
  key,
  name,
  top,
  side,
  bottom,
  accent,
  solid: true,
  transparent: false,
  placeable: true,
  glow: false,
  ...extra,
});

export const BLOCKS = [
  def(0, 'air', 'Sky', 0x000000, 0x000000, 0x000000, 0x000000, {
    solid: false, transparent: true, placeable: false, blurb: '',
  }),
  def(1, 'mossgrove', 'Mossgrove', 0x86c34f, 0x7a5c3c, 0x5d442c, 0xa9dd6c, {
    blurb: 'The living turf of the low isle.',
  }),
  def(2, 'claystone', 'Claystone', 0xd08a58, 0xb06f45, 0x835034, 0xe7a878, {
    blurb: 'Warm bands of river clay.',
  }),
  def(3, 'deepstone', 'Deepstone', 0x6d7a92, 0x59657c, 0x3f4960, 0x94a2b8, {
    blurb: 'Cold grey bone of the isle.',
  }),
  def(4, 'emberlode', 'Emberlode', 0x7d3524, 0x5b271b, 0x391811, 0xffab5c, {
    glow: true,
    blurb: 'Ore that still remembers fire.',
  }),
  def(5, 'skyglass', 'Skyglass', 0xc9f2ff, 0xa9e4f8, 0x82c6e0, 0xe8fbff, {
    transparent: true,
    blurb: 'Cloud pressed thin until it shines.',
  }),
  def(6, 'cloudbark', 'Cloudbark', 0xf0dcaf, 0xc9a97c, 0x9c7f57, 0xfaecc9, {
    blurb: 'Pale wood that grows both ways.',
  }),
  def(7, 'bloomleaf', 'Bloomleaf', 0xc98cf0, 0xa566d8, 0x7743ae, 0xe7b8ff, {
    blurb: 'Violet canopy, always in flower.',
  }),
  def(8, 'nightbrick', 'Nightbrick', 0x404c86, 0x323b6c, 0x21274b, 0x7a8bd4, {
    blurb: 'Cut from the inverted isle.',
  }),
  def(WATER, 'sunwater', 'Sunwater', 0x4fcbdd, 0x3fb4c9, 0x2f8fa8, 0x9af1fb, {
    solid: false, transparent: true, placeable: false, blurb: 'Melted sky, cold and bright.',
  }),
];

export const HOTBAR = [1, 2, 3, 4, 5, 6, 7, 8];

export function block(id) {
  return BLOCKS[id] ?? BLOCKS[0];
}

export function blockName(id) {
  return block(id).name;
}

export function isSolid(id) {
  return block(id).solid === true;
}

export function isTransparent(id) {
  return block(id).transparent === true;
}
