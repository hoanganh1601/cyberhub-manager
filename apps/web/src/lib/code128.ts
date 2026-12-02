/**
 * Genuine ISO/IEC 15417 Code 128B barcode encoder (Start-B, ASCII 32..126, Mod-103 checksum, Stop).
 * Produces exact 1..4x integer module widths with 10-module quiet zones so real USB laser
 * scanners and mobile barcode apps decode invoice & order codes instantaneously.
 */

const CODE128_PATTERNS: readonly string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];

const START_B = 104;
const STOP_CODE = 106;
const QUIET_ZONE = 10;

export interface EncodedCode128 {
  text: string;
  totalModules: number;
  bars: { x: number; w: number }[];
}

export function encodeCode128B(raw: string): EncodedCode128 {
  const text =
    (raw || "")
      .trim()
      .split("")
      .filter((ch) => {
        const code = ch.charCodeAt(0);
        return code >= 32 && code <= 126;
      })
      .join("") || "CYBERHUB";

  const values: number[] = [];
  let sum = START_B;
  for (let i = 0; i < text.length; i += 1) {
    const val = text.charCodeAt(i) - 32;
    values.push(val);
    sum += (i + 1) * val;
  }
  const checksum = sum % 103;
  const codes = [START_B, ...values, checksum, STOP_CODE];

  let x = QUIET_ZONE;
  const bars: { x: number; w: number }[] = [];
  for (const sym of codes) {
    const pattern = CODE128_PATTERNS[sym];
    for (let i = 0; i < pattern.length; i += 1) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        bars.push({ x, w });
      }
      x += w;
    }
  }
  return {
    text,
    totalModules: x + QUIET_ZONE,
    bars,
  };
}
