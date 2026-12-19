# Fastest Log Secret Redactor
[![make.fun · u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)
[![rank](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/cafor01/log-secret-redactor-fastest/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)
[![reward](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/cafor01/log-secret-redactor-fastest/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)

A single-file Node.js entry for the "Fastest Log Secret Redactor: Mask PII & Keys" bounty. It applies the three required JavaScript `replace` passes (keys, then emails, then cards) byte-for-byte on the whole file, using only the Node.js standard library.

## Approach

**Byte-exact latin1 view.** The input is read with `readFileSync(path, 'latin1')` and written with `writeFileSync(path, str, 'latin1')`. Every byte becomes one string character, so byte offsets and string indices coincide, UTF-8 decode/encode work is avoided, and every non-ASCII byte (`>= 0x80`) is neither an ASCII pattern character nor a JavaScript `\w`/word character. Because all three patterns contain only ASCII characters and `\b` is ASCII word-oriented in non-`u` regexes, matches and replacements are identical to running the patterns on the UTF-8 decoded text.

**Pass 1 — keys.** `/(?:sk|pk|mfk)_[\w-]{12,}/g` replaces matches with `[KEY]`; `\w` is `[A-Za-z0-9_]` without `/u`, and the regex has no word boundary so it still matches inside words (`disk_usage_bytes_total` -> `di[KEY]`).

**Pass 2 — emails (the main bottleneck of the naive code).** The brief's
`[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}` has the local-part character class repeated with `+`. On long runs of local-part characters without a valid `@domain`, the regex engine retries from every position, giving quadratic behavior. On the 1.82 MiB practice log the naive email pass alone cost ~45 ms of CPU in-process.

The scan is linearized as

```js
/(^|[^\w.%+-])((?:[\w.%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})+)/g
```

The leading `^` or non-local character (preserved in the output) means the engine only attempts the local part at the start of a local-character run. The repeated group lets the scan immediately continue with adjacent emails that the reference's global replace finds right after a previous match (for example `a@b.com.x@y.org` and `a@b.com1x@d.com`).

**Email-callback fix.** The callback handles a chain in two cases:

- If the chain contains only one `@`, it is exactly one email match, so the callback returns `pre + '[EMAIL]'`.
- Otherwise (a chain with multiple `@`), it applies the **reference email regex itself** to the chain substring: `pre + chain.replace(EMAIL_RE, '[EMAIL]')`.

The reported semantic edge `a@b.co.xy@y.org` must produce `[EMAIL]@y.org` (the reference greedily matches `a@b.co.xy` and then leaves `@y.org`). In fact the previous callback already returned that for this input on Node (the greedy repeated group did not backtrack the first email), but replacing the `@`-count shortcut for multi-`@` chains with the reference regex makes the callback safe by construction independent of that engine backtracking detail: a chain with two `@` such as `a@b.co.xy@y.org` now yields one replacement for the matched email and leaves the unmatched `@y.org` alone, while genuine adjacent chains like `a@b.com.x@y.org` still yield `[EMAIL][EMAIL]`. The chain region starts at an `L`-run start and ends after the last maximal email match, so applying the reference regex inside it gives the same bytes as the global reference replacement.

**Pass 3 — cards.** `/\b\d{4}(?:[- ]?\d{4}){3}\b/g` replaces with `[CARD]`. This is equivalent to `/\b(?:\d{4}[- ]?){3}\d{4}\b/g` (four groups of four digits, gaps empty or one `-` or one space, ASCII `\b` boundaries). Ordering is preserved: key replacement can expose card boundaries, and email replacement can expose cards (`alice@example.com4532111122223333` -> `[EMAIL][CARD]`).

**Prechecks removed after measurement.** The earlier version ran `indexOf('k_')`, `indexOf('@')` and `/\d/.test()` guards before the passes. A repeated in-process full-transform benchmark showed the extra full-text scans cost about 0.2–1.1 ms on match-heavy and typical sparse logs (and only helped a synthetic no-digit log); they were removed. All three passes now always run.

**I/O.** One `readdirSync` to find the single input file, one `readFileSync`, one `writeFileSync`; no `path` or other modules, no network, no temp files, deterministic output.

## How to run

```sh
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

Defaults are `/input` and `/output`. The single `<id>.in` file in the input directory is read and `<id>.out` is written to the output directory.

## Validation

All checks were run locally outside the submitted entry directory; no kit CLI, wallet, key, network, or GitHub operation was used.

1. **Kit examples**: all 4 (`ex1-brief`, `ex2-edges`, `ex3-blank-lines`, `p1-practice`) compare byte-for-byte with `examples/reference/*.out`; `ex2-edges` includes the exact tricky edge cases and `a@b.co.xy@y.org` is covered by the new fuzz tests below.
2. **File-level fuzz vs naive UTF-8 three-`replace` reference**: 20 batches of 400 adversarial generated strings (8,000 cases) + 13-case tricky file + synthetic logs (dense, sparse, mixed, CRLF, one-line, bigoffset, sparse2, nomatch, nodigit) + 4 kit examples: **34/34 files passed byte-for-byte** through the actual `entry/main.ts` vs the naive reference.
3. **Strong email semantic fuzz**: **12,654,747** strings compared against the reference email regex with **0 failures**, including:
   - exhaustive over alphabet `a@.1` up to length 11 (4,194,303 strings),
   - exhaustive over `ab.@1-` up to length 7 (279,936), `a@._%1` up to length 7 (279,936), `a@.b` up to length 9 (262,143),
   - the counterexample shape family: `a@b.co.xy@y.org` variants with label lengths 1–4, digits in labels, multiple `@`, chains, surrounding separators, and 2,000,000 random multi-`@` shapes,
   - 4,000,000 random 8-char-alphabet strings (length 8–14) over `ab.@1-_%` / `ab.@1` / `a@.1-` / `ab@.12` / `a@.b.-_%+123` / `ab.@1-_%+`.
4. **Strong full-transform fuzz** (all three passes, keys/emails/cards): **10,207,200** strings compared against the naive reference with **0 failures**, including exhaustive small alphabets (`a@.1` up to length 10, `a@.1s_`, `a@.1k-` up to length 7, `a@.1s_-` up to length 6), 5,000,000 random strings over 10-char alphabets including digits/key/card/email symbols, and 3,000,000 token-piece strings mixing keys, emails, all card gap variants, near-misses, UUIDs/phones and non-ASCII.
5. **4 MiB stress inputs** (timed; byte-compared against the naive reference where it finishes within a 3 s timeout): max wall time was **526 ms** on 4 MiB of `a@b.co` repeated (a single huge adjacent-email chain), and **147–339 ms** on all-`a`, `a`+`@`, long valid local parts, `a@b.` repeated, `a@` repeated and dense 4 MiB logs — all well inside the 1.5 s cap. The naive reference finished and matched byte-for-byte on 13 of 20 stress files (including `at_chain`, `emails_dense`, `keys`, `mixed_dense`, `long_a_10k`, `long_a_50k`, `long_a_valid_1m`, `long_a_valid_4m`, `repeat_*`); it timed out (>3 s) on the 7 files with very long local runs without `@` or with pathological glued near-misses (`all_a`, `cards_glued`, `digits`, `long_a_100k`, `long_a_1m`, `long_a_4m`, `long_a_at_4m`), where the fixed entry completed in 111–260 ms wall. Those 7 were not byte-compared because the reference did not finish; the same transform logic was byte-compared on the exhaustive fuzz corpora above.

## Benchmarks

Measured locally on Node v24.22.1 (the grader uses Node 22 in its own image, so absolute numbers will differ; relative work reductions are what the optimization targets). Each run is a fresh process reading the input file and writing the output with `MAKEFUN_INPUT_DIR/MAKEFUN_OUTPUT_DIR`; CPU time is the child's user+system CPU measured with `wait4` rusage. 1 warm-up + 9 timed reps for the `.ts` table (best/median ms). `entry/main.ts` pays Node 24's fixed TypeScript-strip startup overhead (~40 ms); `ref.ts` is the naive reference (`text.replace(keys).replace(emails).replace(cards)` on UTF-8) in the same `.ts` entry form; empty `main.ts` is a do-nothing `.ts` entry used to subtract start-up for the net comparison.

| Log (size) | entry/main.ts CPU best / median (ms) | naive ref.ts CPU best / median (ms) | total CPU speedup (median) | work net of empty main.ts (entry vs ref) |
|---|---:|---:|---:|---:|
| p1-practice (1.82 MB) | 133.43 / 140.82 | 172.91 / 177.94 | 1.26x | 36.4 vs 73.5 ms (2.02x) |
| dense (1.20 MB) | 124.73 / 131.69 | 144.95 / 151.65 | 1.15x | 27.8 vs 47.8 ms (1.72x) |
| sparse (1.60 MB) | 128.76 / 139.22 | 158.79 / 160.08 | 1.15x | 35.5 vs 56.4 ms (1.59x) |
| one-line (1.66 MB) | 130.04 / 134.48 | 158.12 / 162.11 | 1.21x | 29.6 vs 57.2 ms (1.93x) |
| crlf (1.80 MB) | 129.54 / 136.83 | 159.74 / 165.60 | 1.21x | 31.4 vs 60.1 ms (1.92x) |
| mixed (1.50 MB) | 127.67 / 132.42 | 152.01 / 156.01 | 1.18x | 21.7 vs 45.3 ms (2.09x) |
| **sum of medians** | **815.46 ms** | **973.38 ms** | **1.19x** | **182.3 vs 340.2 ms (1.87x)** |

**`.mjs` cross-check (same implementation and naive variants as plain modules, 7 timed reps):**

| Variant | sum of medians CPU (ms) | net of do-nothing (ms) | net speedup vs UTF-8 naive |
|---|---:|---:|---:|
| fixed entry | 527.26 | 117.71 | 2.58x |
| naive UTF-8 reference (`ref.mjs`) | 713.35 | 303.80 | 1.00x |
| naive latin1 + original 3 regexes | 661.50 | 251.95 | 1.21x |
| do-nothing (`null.mjs`) | 409.55 | — | — |

The latin1 view alone (naive latin1) cuts ~52 ms of the naive reference's ~304 ms net work; the linearized email pass and callback fix take net work down to ~118 ms (2.58x less than the UTF-8 naive reference, 2.14x less than naive latin1). The fixed callback's multi-`@` path uses the reference regex per chain; on normal logs chains with more than one email are rare, so the measured speed is essentially unchanged from the previous callback.

**Precheck removal benchmark** (in-process full transform, 25 reps after 5 warm-ups, average CPU ms; `pre` = old `k_`/`@`/`\d` guards, `nopre` = fixed entry):

| Log | pre avg (ms) | nopre avg (ms) | delta (pre - nopre) |
|---|---:|---:|---:|
| p1-practice | 15.690 | 14.615 | +1.075 |
| dense (match-heavy) | 9.300 | 8.614 | +0.686 |
| sparse (near-miss heavy) | 12.432 | 13.743 | -1.311 (noisy; minima ~equal) |
| sparse2 (few matches) | 11.393 | 11.183 | +0.210 |
| nomatch (digits but no matches) | 8.985 | 8.751 | +0.234 |
| nodigit (synthetic, no digits) | 4.474 | 7.635 | -3.162 (pre wins only here) |
| one-line | 12.511 | 11.417 | +1.094 |

Prechecks were removed because they measured slower/neutral on the match-heavy and realistic sparse logs (hidden logs carry timestamps/digits); only the synthetic no-digit log favored them.

## Files

- `main.ts` — the entry program (standard library only)
- `README.md` — this file
- `LICENSE` — MIT, copyright cafor01
