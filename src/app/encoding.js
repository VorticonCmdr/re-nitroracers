// DOS / Windows text decoding. TextDecoder has no CP437, so the high half is tabled here.
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

export function decodeCp437(bytes) {
  let s = '';
  const CH = 8192;
  for (let i = 0; i < bytes.length; i += CH) {
    const part = bytes.subarray(i, i + CH);
    let chunk = '';
    for (let j = 0; j < part.length; j++) {
      const c = part[j];
      chunk += c < 0x80 ? String.fromCharCode(c) : CP437_HIGH[c - 0x80];
    }
    s += chunk;
  }
  return s;
}

const w1252 = new TextDecoder('windows-1252');
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Guess the encoding of a DOS-era text file: 'utf-8' if valid and multi-byte, 'cp437' if it uses
 * box-drawing / DOS accented letters (0x80-0xDF heavy, no 1252-only punctuation), else 'windows-1252'.
 */
export function detectEncoding(bytes) {
  let high = 0, box = 0, w = 0;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c < 0x80) continue;
    high++;
    if (c >= 0xb0 && c <= 0xdf) box++;
    if (c >= 0x91 && c <= 0x97) w++; // smart quotes/dashes in 1252 (in 437 these are æ Æ ô ö ò û ù)
  }
  if (!high) return 'ascii';
  try { utf8.decode(bytes); return 'utf-8'; } catch { /* not utf-8 */ }
  if (box > high * 0.3) return 'cp437';
  if (w > high * 0.3) return 'windows-1252';
  return 'cp437';
}

export function decodeText(bytes, encoding = 'auto') {
  const enc = encoding === 'auto' ? detectEncoding(bytes) : encoding;
  if (enc === 'cp437') return { text: decodeCp437(bytes), encoding: enc };
  if (enc === 'utf-8') return { text: new TextDecoder('utf-8').decode(bytes), encoding: enc };
  return { text: w1252.decode(bytes), encoding: enc === 'ascii' ? 'ascii' : 'windows-1252' };
}
