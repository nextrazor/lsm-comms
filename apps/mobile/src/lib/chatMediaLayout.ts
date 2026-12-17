export interface MediaBoxSize {
  width: number;
  height: number;
}

interface CollageTileLayout {
  index: number;
  width: number;
  height: number;
  overflowCount: number;
  topLeftRadius: number;
  topRightRadius: number;
  bottomLeftRadius: number;
  bottomRightRadius: number;
}

export interface CollageRowLayout {
  tiles: CollageTileLayout[];
}

const SINGLE_MIN_ASPECT = 0.62;
const SINGLE_MAX_ASPECT = 1.85;
const COLLAGE_GAP = 2;
const OUTER_RADIUS = 14;
const INNER_RADIUS = 3;

/**
 * Computes responsive aspect-preserving dimensions for a single photo attachment,
 * clamping extreme portrait/landscape ratios so tall screenshots stay generous without
 * taking over the screen and wide images don't collapse to slivers.
 */
export function computeSingleImageDimensions(
  naturalW: number | null | undefined,
  naturalH: number | null | undefined,
  maxWidth: number,
): MediaBoxSize {
  const safeMaxW = Math.max(160, Math.round(maxWidth));
  if (!naturalW || !naturalH || !Number.isFinite(naturalW) || !Number.isFinite(naturalH)) {
    return { width: safeMaxW, height: Math.round(safeMaxW * 0.72) };
  }
  const rawRatio = naturalW / naturalH;
  const clampedRatio = Math.max(SINGLE_MIN_ASPECT, Math.min(SINGLE_MAX_ASPECT, rawRatio));
  if (clampedRatio < 1) {
    const width = Math.min(safeMaxW, Math.round(safeMaxW * 0.88));
    const height = Math.round(width / clampedRatio);
    return { width, height: Math.min(height, Math.round(safeMaxW * 1.42)) };
  }
  const height = Math.max(110, Math.round(safeMaxW / clampedRatio));
  return { width: safeMaxW, height };
}

/**
 * Computes a Telegram-style multi-photo collage without blank orphan holes:
 * - 2 photos: 2 equal side-by-side tiles
 * - 3 photos: 1 wide hero tile on top + 2 equal tiles below
 * - 4+ photos: 2x2 grid (4th tile displays `+N` scrim when > 4) OR 2 top + 3 bottom (up to 5+)
 */
export function computeCollageLayout(count: number, totalWidth: number): CollageRowLayout[] {
  const safeCount = Math.max(0, Math.floor(count));
  const w = Math.max(180, Math.round(totalWidth));
  if (safeCount === 0) return [];
  if (safeCount === 1) {
    const box = computeSingleImageDimensions(4, 3, w);
    return [
      {
        tiles: [
          {
            index: 0,
            width: box.width,
            height: box.height,
            overflowCount: 0,
            topLeftRadius: OUTER_RADIUS,
            topRightRadius: OUTER_RADIUS,
            bottomLeftRadius: OUTER_RADIUS,
            bottomRightRadius: OUTER_RADIUS,
          },
        ],
      },
    ];
  }

  const halfW = Math.floor((w - COLLAGE_GAP) / 2);

  if (safeCount === 2) {
    const h = Math.round(halfW * 0.88);
    return [
      {
        tiles: [
          {
            index: 0,
            width: halfW,
            height: h,
            overflowCount: 0,
            topLeftRadius: OUTER_RADIUS,
            topRightRadius: INNER_RADIUS,
            bottomLeftRadius: OUTER_RADIUS,
            bottomRightRadius: INNER_RADIUS,
          },
          {
            index: 1,
            width: w - COLLAGE_GAP - halfW,
            height: h,
            overflowCount: 0,
            topLeftRadius: INNER_RADIUS,
            topRightRadius: OUTER_RADIUS,
            bottomLeftRadius: INNER_RADIUS,
            bottomRightRadius: OUTER_RADIUS,
          },
        ],
      },
    ];
  }

  if (safeCount === 3) {
    const topH = Math.round(w * 0.56);
    const botH = Math.round(w * 0.44);
    return [
      {
        tiles: [
          {
            index: 0,
            width: w,
            height: topH,
            overflowCount: 0,
            topLeftRadius: OUTER_RADIUS,
            topRightRadius: OUTER_RADIUS,
            bottomLeftRadius: INNER_RADIUS,
            bottomRightRadius: INNER_RADIUS,
          },
        ],
      },
      {
        tiles: [
          {
            index: 1,
            width: halfW,
            height: botH,
            overflowCount: 0,
            topLeftRadius: INNER_RADIUS,
            topRightRadius: INNER_RADIUS,
            bottomLeftRadius: OUTER_RADIUS,
            bottomRightRadius: INNER_RADIUS,
          },
          {
            index: 2,
            width: w - COLLAGE_GAP - halfW,
            height: botH,
            overflowCount: 0,
            topLeftRadius: INNER_RADIUS,
            topRightRadius: INNER_RADIUS,
            bottomLeftRadius: INNER_RADIUS,
            bottomRightRadius: OUTER_RADIUS,
          },
        ],
      },
    ];
  }

  if (safeCount === 4) {
    const cellH = Math.round(halfW * 0.92);
    const rightW = w - COLLAGE_GAP - halfW;
    return [
      {
        tiles: [
          {
            index: 0,
            width: halfW,
            height: cellH,
            overflowCount: 0,
            topLeftRadius: OUTER_RADIUS,
            topRightRadius: INNER_RADIUS,
            bottomLeftRadius: INNER_RADIUS,
            bottomRightRadius: INNER_RADIUS,
          },
          {
            index: 1,
            width: rightW,
            height: cellH,
            overflowCount: 0,
            topLeftRadius: INNER_RADIUS,
            topRightRadius: OUTER_RADIUS,
            bottomLeftRadius: INNER_RADIUS,
            bottomRightRadius: INNER_RADIUS,
          },
        ],
      },
      {
        tiles: [
          {
            index: 2,
            width: halfW,
            height: cellH,
            overflowCount: 0,
            topLeftRadius: INNER_RADIUS,
            topRightRadius: INNER_RADIUS,
            bottomLeftRadius: OUTER_RADIUS,
            bottomRightRadius: INNER_RADIUS,
          },
          {
            index: 3,
            width: rightW,
            height: cellH,
            overflowCount: 0,
            topLeftRadius: INNER_RADIUS,
            topRightRadius: INNER_RADIUS,
            bottomLeftRadius: INNER_RADIUS,
            bottomRightRadius: OUTER_RADIUS,
          },
        ],
      },
    ];
  }

  // 5+ photos: 2 larger tiles on top + 3 tiles below (5th tile shows +N if > 5)
  const topH = Math.round(w * 0.48);
  const botH = Math.round(w * 0.34);
  const rightW = w - COLLAGE_GAP - halfW;
  const thirdW = Math.floor((w - COLLAGE_GAP * 2) / 3);
  const lastThirdW = w - COLLAGE_GAP * 2 - thirdW * 2;
  const overflow = safeCount > 5 ? safeCount - 5 : 0;

  return [
    {
      tiles: [
        {
          index: 0,
          width: halfW,
          height: topH,
          overflowCount: 0,
          topLeftRadius: OUTER_RADIUS,
          topRightRadius: INNER_RADIUS,
          bottomLeftRadius: INNER_RADIUS,
          bottomRightRadius: INNER_RADIUS,
        },
        {
          index: 1,
          width: rightW,
          height: topH,
          overflowCount: 0,
          topLeftRadius: INNER_RADIUS,
          topRightRadius: OUTER_RADIUS,
          bottomLeftRadius: INNER_RADIUS,
          bottomRightRadius: INNER_RADIUS,
        },
      ],
    },
    {
      tiles: [
        {
          index: 2,
          width: thirdW,
          height: botH,
          overflowCount: 0,
          topLeftRadius: INNER_RADIUS,
          topRightRadius: INNER_RADIUS,
          bottomLeftRadius: OUTER_RADIUS,
          bottomRightRadius: INNER_RADIUS,
        },
        {
          index: 3,
          width: thirdW,
          height: botH,
          overflowCount: 0,
          topLeftRadius: INNER_RADIUS,
          topRightRadius: INNER_RADIUS,
          bottomLeftRadius: INNER_RADIUS,
          bottomRightRadius: INNER_RADIUS,
        },
        {
          index: 4,
          width: lastThirdW,
          height: botH,
          overflowCount: overflow,
          topLeftRadius: INNER_RADIUS,
          topRightRadius: INNER_RADIUS,
          bottomLeftRadius: INNER_RADIUS,
          bottomRightRadius: OUTER_RADIUS,
        },
      ],
    },
  ];
}
