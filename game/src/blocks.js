// The material table for Arunika Upside: eight original block types plus empty sky.
//
// Each cube face is tinted from one of three shades (sun-facing top, side, underside), so the
// world renders lit without any texture files. Names, colours and behaviour are this game's own.

export const AIR = 0;

const MATERIALS = [
  // key          name         solid  notes
  { key: 'air', name: '', solid: false, hidden: true },

  {
    key: 'mossgrove',
    name: 'Mossgrove',
    solid: true,
    shades: [0x93ad72, 0x768f5d, 0x6a8054],
  },
  {
    key: 'duskloam',
    name: 'Duskloam',
    solid: true,
    shades: [0x695273, 0x54405f, 0x4a3854],
  },
  {
    key: 'palevault',
    name: 'Palevault',
    solid: true,
    shades: [0xa6b6c6, 0x8b9cae, 0x7f90a2],
  },
  {
    key: 'emberlode',
    name: 'Emberlode',
    solid: true,
    shades: [0xf08b4c, 0xd0703c, 0xb85f31],
    glow: 0xffb070,
  },
  {
    key: 'skyglass',
    name: 'Skyglass',
    solid: true,
    transparent: true,
    shades: [0xb4eef5, 0x92d6e1, 0x86c9d6],
  },
  {
    key: 'cloudbark',
    name: 'Cloudbark',
    solid: true,
    shades: [0xe6d3ae, 0xcbb488, 0xbfa87e],
  },
  {
    key: 'bloomstone',
    name: 'Bloomstone',
    solid: true,
    shades: [0xeaa1c9, 0xd086b1, 0xbd76a0],
    glow: 0xffb8dc,
  },
  {
    key: 'nightbrick',
    name: 'Nightbrick',
    solid: true,
    shades: [0x4d527f, 0x3c406a, 0x343759],
  },
];

/** The palette in id order. Index 0 is air; the hotbar uses ids 1 through 8. */
export const BLOCKS = MATERIALS.map((material, id) => {
  const [top, side, bottom] = material.shades ?? [0x000000, 0x000000, 0x000000];
  return {
    id,
    key: material.key,
    name: material.name,
    hex: material.shades ? side : 0x000000,
    solid: material.solid === true,
    transparent: material.transparent === true,
    glow: material.glow ?? null,
    top,
    side,
    bottom,
  };
});

export const BLOCK_COUNT = BLOCKS.length;

/** Everything the hotbar can hold, in id order. */
export const PLACEABLE = BLOCKS.filter((block) => block.solid);

export const BLOCK_HEX = BLOCKS.map((block) => block.hex);
export const BLOCK_TOP = BLOCKS.map((block) => block.top);
export const BLOCK_SIDE = BLOCKS.map((block) => block.side);
export const BLOCK_BOTTOM = BLOCKS.map((block) => block.bottom);

export function blockName(id) {
  return BLOCKS[id] ? BLOCKS[id].name : 'Unknown';
}

export function isSolid(id) {
  return id !== AIR && BLOCKS[id] !== undefined && BLOCKS[id].solid;
}

export function isTransparent(id) {
  return id === AIR || (BLOCKS[id] !== undefined && BLOCKS[id].transparent);
}

/** A CSS colour for the HUD, taken from the palette the world is drawn with. */
export function swatchCss(id) {
  const block = BLOCKS[id];
  if (!block || !block.solid) return '#000';
  return `#${block.top.toString(16).padStart(6, '0')}`;
}
