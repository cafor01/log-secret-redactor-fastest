import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const files = readdirSync(inDir);
let name = files[0];
for (let i = 0; i < files.length; i++) {
  if (files[i].endsWith('.in')) { name = files[i]; break; }
}
const id = name.endsWith('.in') ? name.slice(0, -3) : name;

// Work on bytes viewed as latin1: every byte is one char, ASCII pattern chars
// are unchanged, and all non-ASCII UTF-8 bytes are >= 0x80 (never word chars).
let s = readFileSync(inDir + '/' + name, 'latin1');

// Pass 1: keys (case-sensitive prefixes, can start inside a word).
if (s.indexOf('k_') !== -1) {
  s = s.replace(/(?:sk|pk|mfk)_[\w-]{12,}/g, '[KEY]');
}

// Pass 2: emails. The leading non-local char (preserved by $1/prefix) means
// the engine only attempts the local part at the start of a run, keeping this
// linear instead of quadratic, while the repeated group handles adjacent
// emails that a plain global search would find at a previous match's end.
if (s.indexOf('@') !== -1) {
  s = s.replace(/(^|[^\w.%+-])((?:[\w.%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})+)/g,
    (m, pre, chain) => {
      const at1 = chain.indexOf('@');
      if (chain.indexOf('@', at1 + 1) === -1) return pre + '[EMAIL]';
      return pre + '[EMAIL]'.repeat(chain.split('@').length - 1);
    });
}

// Pass 3: cards.
if (/\d/.test(s)) {
  s = s.replace(/\b\d{4}(?:[- ]?\d{4}){3}\b/g, '[CARD]');
}

writeFileSync(outDir + '/' + id + '.out', s, 'latin1');
