// Small .spa archives for the sandbox tests, without needing a zip tool. Not run on its own.
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** A zip with stored entries. The same files always give the same bytes. */
export function zip(files) {
  const body = [], dir = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(text);
    const head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt32LE(crc(data), 14);
    head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt32LE(crc(data), 16);
    entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    body.push(head, n, data); dir.push(entry, n);
    at += 30 + n.length + data.length;
  }
  const end = Buffer.alloc(22), count = dir.length / 2;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(Buffer.concat(dir).length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, ...dir, end]);
}

/** A whole app as Spotify packs one: a page and the script it loads. `mark` tells copies apart. */
export const spa = (mark) => zip({ 'index.html': '<!DOCTYPE html><html><head></head><body><script defer src="/app.js"></script></body></html>', 'app.js': `// ${mark}\n` });
