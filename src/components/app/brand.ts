/**
 * Official Mendeez logo files in public/brand/ (supplied artwork, cropped to its bounds; never redraw or recolour).
 *  - LOGO_SRC: dark wordmark on transparent, for light surfaces.
 *  - LOGO_WHITE_SRC: white wordmark on transparent, for dark surfaces and the primary-colour panel.
 * There is no square mark yet. When one is supplied, add it as public/brand/mendeez-mark.png and set LOGO_MARK_SRC.
 * No "use client" here so server files can import these constants.
 */
export const LOGO_SRC = '/brand/mendeez-logo.png'
export const LOGO_WHITE_SRC = '/brand/mendeez-logo-white.png'
/** Intrinsic width / height of each file. */
export const LOGO_ASPECT = 497 / 40
export const LOGO_WHITE_ASPECT = 614 / 46
export const LOGO_MARK_SRC = '/brand/mendeez-mark.png'
