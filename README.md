# Fastest Log Secret Redactor

A single-file Node.js entry for the "Fastest Log Secret Redactor: Mask PII & Keys" bounty. It applies the three required JavaScript `replace` passes (keys, then emails, then cards) byte-for-byte on the whole file, using only the Node.js standard library.

## Approach

**Byte-exact latin1 view.** The input is read with `readFileSync(path, 'latin1')` and written with `writeFileSync(path, str, 'latin1')`. Every byte becomes one string character, so byte offsets and string indices coincide, UTF-8 decode/encode work is avoided, and every non-ASCII byte (`>= 0x80`) is neither an ASCII pattern character nor a JavaScript `\w`/word character. Because all three patterns contain only ASCII characters and `\b` is ASCII word-oriented in non-`u` regexes, matches and replacements are identical to running the patterns on the UTF-8 decoded text.

**Pass 1 — keys.** Run only if the literal `k_` occurs (all three key prefixes end in `k_`). `/(?:sk|pk|mfk)_[\w-]{12,}/g` replaces matches with `[KEY]`; `\w` is `[A-Za-z0-9_]` without `/u`, and the regex has no word boundary so it still matches inside words (`disk_usage_bytes_total` -> `di[KEY]`).

**Pass 2 — emails (the main bottleneck of the naive code).** The brief's
`[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}` has the local-part character class repeated with `+`. On long runs of local-part characters without an `@` (keys, long tokens, near-misses), the regex engine tries at each position, consumes the run, backtracks, and advances one character, giving quadratic behavior. On the 1.82 MiB practice log the naive email pass alone cost ~45 ms of CPU in-process.

The replacement pattern is linearized as

```js
/(^|[^\w.%+-])((?:[\w.%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})+)/g
```

The leading `^` or non-local character (preserved in the output) means the engine only starts trying the local part at the beginning of a local-character run; positions inside the run fail the one-character prefix check immediately. The repeated `+` group after the prefix keeps the exact left-to-right semantics for adjacent emails that the plain global regex finds at the end of a previous match (for example `a@b.com.x@y.org` and `a@b.com1x@d.com` are chains of two emails). A single callback returns the preserved prefix plus `[EMAIL]` repeated once per email in the chain (each email contains exactly one `@`), so one pass still produces exactly the same bytes as the three-original-passes semantics. Pass 2 runs only when `@` occurs.

**Pass 3 — cards.** Run only if a digit occurs anywhere. `/\b\d{4}(?:[- ]?\d{4}){3}\b/g` replaces with `[CARD]`. This is equivalent to `/\b(?:\d{4}[- ]?){3}\d{4}\b/g` (same four groups of four digits, each gap empty or one `-` or one space, ASCII `\b` boundaries). Ordering is preserved: key replacement can expose card boundaries, and email replacement can expose cards (e.g. `alice@example.com4532111122223333` -> `[EMAIL][CARD]`).

**I/O.** One `readdirSync` to find the single input file, one `readFileSync`, one `writeFileSync`; no `path` or other modules, no network, no temp files, deterministic output.

## How to run

```sh
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

Defaults are `/input` and `/output`. The single `<id>.in` file in the input directory is read and `<id>.out` is written to the output directory.

## Validation

All checks were run locally outside the submitted entry directory; no kit CLI, wallet, key, network, or GitHub operation was used.

1. **Kit examples**: all 4 (`ex1-brief`, `ex2-edges`, `ex3-blank-lines`, `p1-practice`) compare byte-for-byte with `examples/reference/*.out`.
2. **File-level fuzz vs naive reference**: 20 batches of 400 adversarial generated strings (8,000 cases) plus a 13-case tricky file, compared byte-for-byte through the real `entry/main.ts` against a naive UTF-8 three-`replace` implementation: **31/31 test files passed**, including all kit examples, the 8,013 fuzz cases, 5 synthetic ~1.2–1.8 MB logs (dense, sparse, mixed, CRLF, one-line), and a 1 MB multi-byte boundary file with `é` placed across power-of-two/round byte offsets. Outputs matched byte-for-byte; 0 failures.
3. **In-process fuzz vs naive reference**: 200,000 random full-transform strings (mixing keys, short/case-wrong/dash keys, valid/invalid emails, digits-after-TLD, double-`@`, `%40`, bracketed IPs, all card gap variants, 5-group cards, dotted/double-gap cards, 15/17+ digit runs, glued digits/letters/underscores, UUIDs, phones, multi-byte non-ASCII, CRLF, glued key/email/card cases) plus 300,000 email-only random strings: **0 mismatches**.
4. **4 MiB stress inputs** (all-`a`, all-digits, repeated `a@`, glued cards, dense keys, dense emails, dense mixed): `entry/main.ts` completed in ~104–176 ms wall time, well below the 1.5 s cap. These stress inputs were timed only (the naive reference's email regex is quadratic and does not finish promptly on the artificial extreme long-local-run file), so they are not byte-compared against the naive reference; correctness of the same transform was checked on the fuzz corpora above.

## Benchmarks

Measured locally on Node v24.22.1 (the grader uses Node 22 in its own image, so absolute numbers will differ; relative work reductions are what the optimization targets). Each run is a fresh process reading the input file and writing the output with `MAKEFUN_INPUT_DIR/MAKEFUN_OUTPUT_DIR`; CPU time is the child's user+system CPU measured with `wait4` rusage. 1 warm-up + 9 timed reps, medians/bests below. `entry/main.ts` pays Node 24's fixed TypeScript-strip startup overhead (~40 ms); `ref.ts` is the naive reference (`text.replace(keys).replace(emails).replace(cards)` on UTF-8) in the same `.ts` entry form; `empty main.ts` is a do-nothing `.ts` entry used to subtract start-up for the net comparison.

| Log (size) | entry/main.ts CPU best / median (ms) | naive ref.ts CPU best / median (ms) | total CPU speedup (median) | work net of empty main.ts (entry vs ref) |
|---|---:|---:|---:|---:|
| p1-practice (1.82 MB) | 132.72 / 141.37 | 174.49 / 180.35 | 1.28x | 32.0 vs 71.0 ms (2.22x) |
| dense (1.20 MB) | 125.41 / 131.05 | 144.84 / 154.50 | 1.18x | 18.3 vs 41.8 ms (2.28x) |
| sparse (1.60 MB) | 126.82 / 135.71 | 155.28 / 161.46 | 1.19x | 28.8 vs 54.5 ms (1.90x) |
| one-line (1.66 MB) | 127.90 / 135.12 | 156.23 / 162.56 | 1.20x | 27.4 vs 54.8 ms (2.00x) |
| crlf (1.80 MB) | 131.80 / 137.41 | 160.75 / 169.42 | 1.23x | 30.8 vs 62.8 ms (2.04x) |
| mixed (1.50 MB) | 129.08 / 132.18 | 154.51 / 159.06 | 1.20x | 26.6 vs 53.4 ms (2.01x) |
| **sum of medians** | **812.85 ms** | **987.36 ms** | **1.22x** | **163.8 vs 338.3 ms (2.07x)** |

The fixed TypeScript-strip startup dominates the raw `.ts` totals, which is why the net-of-startup comparison is the meaningful one for the CPU ranking. As a cross-check, with the identical implementation and the naive reference both as plain `.mjs` (removing TypeScript-strip differences), 7 reps gave summed medians: implementation 533.16 ms vs naive reference 715.45 ms vs do-nothing 399.52 ms, i.e. **133.6 ms vs 315.9 ms work net of startup (2.36x less CPU)**; the earlier naive-latin1 variant (latin1 view but the original three regexes) summed to 662.11 ms (262.6 ms net), so most of the work saving comes from the linearized email pass.

## Files

- `main.ts` — the entry program (standard library only)
- `README.md` — this file
- `LICENSE` — MIT, copyright cafor01
