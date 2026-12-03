/**
 * Band join codes on screen (#420).
 *
 * The backend derives a new band's code from its name (`band_code_base` in
 * band_ops.py: 4 to 6 lowercase letters and digits, "Swing Kings" -> `swing`)
 * and stores and matches it lowercase; `bandApi.lookup` / `bandApi.join`
 * lowercase whatever is typed or arrives in a `/join/:code` link. Bands made
 * before #420 keep their three-word slugs and go through the same paths.
 *
 * Display is the one place case is a choice: `BAND_CODE_DISPLAY_UPPERCASE`
 * decides how Settings → Bands shows a code (uppercase, `SWING`, so a short
 * code reads as a code). What travels — the copied code, the invite text, the
 * join link and the QR — is always the lowercase stored code.
 */

/** true: show `SWING`; false: show `swing`. */
export const BAND_CODE_DISPLAY_UPPERCASE = true;

export const BAND_CODE_COPY = {
  /** Example in the Join Band code field. */
  joinPlaceholder: 'e.g., SWING',
};

export function displayBandCode(code: string): string {
  return BAND_CODE_DISPLAY_UPPERCASE ? code.toUpperCase() : code.toLowerCase();
}

/** The code as it travels: trimmed, lowercase. */
function travellingBandCode(code: string): string {
  return code.trim().toLowerCase();
}

export function bandJoinUrl(origin: string, code: string): string {
  return `${origin}/join/${travellingBandCode(code)}`;
}

export function bandInviteText(name: string, code: string, origin: string): string {
  return `Join my band "${name}" on MusicForge!\n\nCode: ${travellingBandCode(code)}\n\n${bandJoinUrl(origin, code)}`;
}
