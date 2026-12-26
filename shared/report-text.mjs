// Strip invisible terminal controls while preserving tabs and line feeds in report bodies.
const INVISIBLE = /[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180d\u3164\ufe00-\ufe0f\uffa0\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;

export const stripInvisible = (text) => String(text ?? '').replace(INVISIBLE, '');

// Health fields contain counters, versions and hashes. The support filter's phone
// rule would erase those. Search a decoded copy and retain only original safe text.
export function cleanHealth(text) {
  return stripInvisible(text).split('\n').map(line => {
    const words = line.split(/(\s+)/u);
    const owner = [];
    const scan = words.map((word, i) => {
      // "91%" is a disk reading. Only an entire numeric token can use
      // this exception, so a malformed escape in a path is still withheld.
      const percent = /^\d+(?:\.\d+)?%$/.test(word);
      let value = word;
      try {
        for (let round = 0; round < 3 && !percent && value.includes('%'); round++) {
          value = stripInvisible(decodeURIComponent(value));
        }
      } catch {
        value = '%';
      }
      // A damaged or deeply encoded token could still contain a home or email.
      if ((!percent && value.includes('%')) || value.includes('@') || /file:\/\/|~[^/\s]/i.test(value)) words[i] = '(withheld)';
      for (let j = 0; j < value.length; j++) owner.push(i);
      return value;
    }).join('').replaceAll('\\', '/');
    // A folder name can include spaces. Only the next slash ends the name.
    // These matches never overlap, so a long line of paths costs one pass.
    for (const match of scan.matchAll(/\/(?:users|home)\/+[^/]+/gi)) {
      for (let i = owner[match.index]; i <= owner[match.index + match[0].length - 1]; i++) {
        words[i] = i === owner[match.index] ? '(withheld)' : '';
      }
    }
    return words.join('');
  }).join('\n');
}
