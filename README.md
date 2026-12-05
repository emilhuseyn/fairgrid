# FairGrid

**Pay rules your employees can check.** FairGrid turns an employer's pay structure into a TapeOut circuit on X Layer. The circuit has no input for gender, it cannot be changed once published, and anyone can run it for free. Employees check their own pay in a minute; HR gets a gap report that separates what the rule explains from pay that sits outside it.

- **Live:** https://fairgrid-xlayer.vercel.app (no wallet needed to try it)
- **Built for:** X Layer TapeOut Accelerate 2026 (OKX Build X Series), December 2026
- **Status:** working prototype. The demo employer (Harbor & Co.) and its payroll are fictional. No customers or revenue yet.

## The problem

EU Directive 2023/970 (pay transparency) had to be in national law by 7 June 2026. Employers must make their pay and progression criteria available, answer a worker's request for pay information within two months (Article 7), and base pay on objective, gender-neutral criteria. Employers with 150+ workers report gender pay gaps from June 2027 (Article 9). A gap of 5% or more in a category of workers that such criteria do not justify, and that is not fixed within six months, triggers a joint pay assessment (Article 10). In a dispute the burden of proof is on the employer (Article 18).

Pay grids live in HR spreadsheets: they change quietly, employees cannot run them, and nobody can later prove which one was in force.

## What FairGrid does

| Page | Who | What it does |
|---|---|---|
| [Studio](https://fairgrid-xlayer.vercel.app/studio.html) | HR | Edit an 8 x 8 grade-by-step grid, a performance add-on and a working-conditions allowance. FairGrid compiles it to a NAND circuit, checks all 1,024 inputs against the table, shows the publish cost read live from X Layer, runs a **dry run on live X Layer state**, and publishes with HR's own wallet. |
| [Check my pay](https://fairgrid-xlayer.vercel.app/check.html) | Employees | Verifies the published circuit against the rule byte-for-byte, then asks X Layer what the rule pays for a grade, step, band and tier. Compares with the payslip and drafts an Article 7 information request. |
| [Gap report](https://fairgrid-xlayer.vercel.app/report.html) | HR | Loads a payroll CSV in the browser (never uploaded), computes the rule pay for every person from the circuit, and splits the gender pay gap into "explained by the rule" and "pay outside the rule". Flags grades at 5%+, lists everyone paid off-rule, gives Article 9-style indicators, and re-checks every position on X Layer. |

## Why a circuit

- **Gender-blind by construction.** The circuit has exactly 10 input pins: grade (3 bits), step (3), performance band (2), conditions tier (2). `circuitInfo()` on chain reports the pin count. Gender, age, nationality, part-time status and leave are not inputs, so the rule's answer cannot depend on them.
- **Frozen and timestamped.** A taped-out circuit cannot be modified. A new rule version is a new circuit with its own block time.
- **Free for anyone to run.** `eval()` is a read call. All 1,024 inputs are also simulated in the browser on the bytes read from the chain.

## How it uses TapeOut and X Layer

| Piece | Address / call | Used for |
|---|---|---|
| TapeOut factory | `0x1f09daefa827f02cbb40967cc91b259763760761` | `isCPU()` confirms the processor is genuine before anything is shown or signed |
| TapeOut processor (default) | `0xaa13ae45b0b2d52f210ad7ef12997113a0ebaf21` ("LoteGate", public, free NAND mint) | Each rule version is taped out here with `tapeout(bytes,uint32,uint32)`; `eval(uint256,bytes)` answers employees; `circuitInfo()` proves the pin count |
| Its transistor contract (ERC-1155) | read live via `transistors()` | `mint(0, n)` mints the rule's NAND transistors, burned at tapeout |
| Tapeout transaction calldata | per published rule | Holds the exact netlist; employees' browsers read it back and compare byte-for-byte with the recompiled rule |
| X Layer RPC `eth_simulateV1` | `https://xlayer.drpc.org` | Dry run: mint, tapeout and eval executed on live state, nothing signed or sent |

Not used: DeWEB, FabX, TapeCode, TapeKit, TapeSend.

Publishing the demo rule costs **0.00196 OKB** plus gas (0.00066 OKB protocol fee for the NAND mint + 0.0013 OKB tapeout fee), read live from the processor.

**Published demo rule:** _not yet published (needs a wallet with about 0.003 OKB). When it is, the processor, circuit ID and transaction go here and in `app/js/config.js`._

## The circuit

- Grade x step grid: a 64-entry read-only memory built as a shared decision diagram of multiplexers (variable order searched, 720 permutations).
- Performance + conditions: a 16-entry memory.
- One ripple-carry adder; constants are folded and identical gates are shared.
- Outputs go through a final buffer layer, because a TapeOut processor reads outputs from the last `nOut` signals.
- Demo rule: **341 NAND gates, 2,387 bytes, 10 output bits** (pay in units of EUR 10). Eval costs about 820k gas, paid by nobody: it is a read.
- Netlist format and evaluation order follow the TapeOut processor: NAND = opcode 0 + two u24 signal indices; signal 0 = 0, signal 1 = 1, signals 2-11 = inputs; inputs and outputs packed LSB-first.

## Check it yourself

```bash
npm test                     # local: 1,024/1,024 on the demo rule, 25 random rules, codec round trip, demo report
node tests/run.mjs --chain   # also live on X Layer: eval on a third-party adder circuit, processor checks,
                             # and a full mint + tapeout + eval dry run of the demo rule (no keys, no transactions)
```

Last run (5 Dec 2026):

```
PASS  sample rule: 1024/1024 inputs match the table (341 NAND gates, 2387 bytes, 10 output bits)
PASS  netlist decode/encode round trip is byte-exact
PASS  rule -> link -> rule recompiles to identical bytes
PASS  25 random rules (grids up to 4,000 units) verify 1024/1024 each; largest circuit 371 gates
PASS  demo payroll: 120 rows, 9 paid off-rule, raw gap 14.5%, off-rule gap 1.6%
PASS  live eval on X Layer: 200 + 100 = 300 (third-party adder circuit #1 on 0x1900801e311184063b9d9c119c9d98aa4950e12c)
PASS  processor "LoteGate" is registered with the TapeOut factory; publish cost 0.00196 OKB (mint 0.00066 OKB + tapeout 0.00130 OKB)
PASS  dry run on X Layer state: tapeout would create circuit #7 (tapeout gas 1,186,273); 40/40 on-chain evals equal the table; eval gas up to 821,615
```

## Who it is for, and the planned revenue model

- HR and reward teams at EU employers with about 100-1,000 staff; payroll providers and HR consultancies (white-label); employees, works councils and unions; auditors and employment lawyers.
- Employees: free. Team: EUR 1 per employee per month (minimum EUR 49) for the Studio, rule versions, gap reports and audit export, with on-chain cost passed through. Partner: revenue share for payroll providers.

## Run locally

Static site, no build step and no dependencies:

```bash
py -m http.server 8817 --directory app     # or any static server
```

## Files

- `app/js/circuit.js` - gate builder (constant folding, shared gates), TapeOut netlist codec, simulator
- `app/js/payrule.js` - rule format, compiler, exhaustive check, rule links
- `app/js/chain.js` - X Layer JSON-RPC, TapeOut calls, dry run, wallet publish, reading a published rule back
- `app/js/report.js` - gap decomposition and indicators
- `scripts/make-demo-payroll.mjs` - generates the synthetic demo payroll (fixed seed)
- `tests/run.mjs` - tests

## Limits

- One rule shape (8 grades x 8 steps, 4 bands, 4 tiers). Larger structures need more pins; the compiler is general.
- A circuit proves what the rule computes, not that grades were assigned fairly. The report shows how much of the gap rests on the grading and reviews.
- Not legal advice. National implementations of the directive differ.
