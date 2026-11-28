// The eight materials of Arunika Upside, plus air. Every name, colour and behaviour below belongs
// to this game; none of it is taken from another block game.

export const AIR = 0;

/**
 * The palette. `top`, `side` and `bottom` are the three shades a cube face can take, so a single
 * vertex-coloured mesh reads as a lit block without any textures.
 */
export const BLOCKS = [
  { id: 0, key: 'air', name: 'Air', hex: 0x000000, solid: false, mineable: false },
  { id: 1, key: 'mossgrove', name: 'Mossgrove', hex: 0x7f9c63, solid: true, top: 0x93ad72, side: 0x768f5d, bottom: 0x6a8054 },
  { id: 2, key: 'duskloam', name: 'Duskloam', hex: 0x5b4666, solid: true, top: 0x695273, side: 0x54405f, bottom: 0x4a3854 },
  { id: 3, key: 'palevault', name: 'Palevault', hex: 0x93a4b6, solid: true, top: 0xa6b6c6, side: 0x8b9cae, bottom: 0x7f90a2 },
  { id: 4, key: 'emberlode', name: 'Emberlode', hex: 0xd9763f, solid: true, top: 0xf08b4c, side: 0xd0703c, bottom: 0xb85f31, glow: 0xffb070 },
  { id: 5, key: 'skyglass', name: 'Skyglass', hex: 0x9adfe8, solid: true, transparent: true, top: 0xb4eef5, side: 0x92d6e1, bottom: 0x86c9d6 },
  { id: 6, key: 'cloudbark', name: 'Cloudbark', hex: 0xd9c39a, solid: true, top: 0xe6d3ae, side: 0xcbb488, bottom: 0xbfa87e },
  { id: 7, key: 'bloomstone', name: 'Bloomstone', hex: 0xd98bb8, solid: true, top: 0xeaa1c9, side: 0xd086b1, bottom: 0xbd76a0, glow: 0xffb8dc },
  { id: 8, key: 'nightbrick', name: 'Nightbrick', hex: 0x41456f, solid: true, top: 0x4d527f, side: 0x3c406a, bottom: 0x343759 },
];

export const BLOCK_COUNT = BLOCKS.length;

/** Everything the hotbar can hold: the solid materials, in id order. */
export const PLACEABLE = BLOCKS.filter((block) => block.solid);

export const BLOCK_HEX = BLOCKS.map((block) => block.hex);
export const BLOCK_TOP = BLOCKS.map((block) => block.top ?? block.hex);
export const BLOCK_SIDE = BLOCKS.map((block) => block.side ?? block.hex);
export const BLOCK_BOTTOM = BLOCKS.map((block) => block.bottom ?? block.hex);

export function blockName(id) {
  return BLOCKS[id]?.name ?? 'Unknown';
}

export function isSolid(id) {
  return id !== AIR && BLOCKS[id]?.solid === true;
}

export function isTransparent(id) {
  return id === AIR || BLOCKS[id]?.transparent === true;
}

/** A CSS colour for HUD swatches, drawn from the same palette the world renders. */
export function swatchCss(id) {
  const block = BLOCKS[id];
  if (!block) return '#000';
  const value = block.top ?? block.hex;
  return `#${value.toString(16).padStart(6, '0')}`;
}
