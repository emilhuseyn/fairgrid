// X Layer (chain 196) access for TapeOut processors: plain JSON-RPC, no library.
import { toHex, fromHex } from './circuit.js';

export const CHAIN = {
  id: 196,
  hex: '0xc4',
  name: 'X Layer',
  symbol: 'OKB',
  explorer: 'https://www.oklink.com/x-layer',
  readRpcs: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com', 'https://xlayer.drpc.org'],
  simRpc: 'https://xlayer.drpc.org', // supports eth_simulateV1
  walletRpc: 'https://rpc.xlayer.tech',
};
export const FACTORY = '0x1f09daefa827f02cbb40967cc91b259763760761';
// Public TapeOut processor used for FairGrid rules: free NAND mint (protocol fee only), large supply.
export const DEFAULT_PROCESSOR = '0xaa13ae45b0b2d52f210ad7ef12997113a0ebaf21';

const SEL = {
  eval: '934d06ea',
  circuitInfo: '084d60f1',
  nextId: '61b8ce8c',
  transistors: '6fbd1719',
  TAPEOUT_FEE: 'adfb2b69',
  protocolFee: 'b0e21e8a',
  mintPrice: '6817c76c',
  supplyCap: '8f770ad0',
  minted: '4f02c420',
  cpuName: '700ed104',
  balanceOf: '00fdd58e',
  mint: '1b2ef1ca',
  tapeout: '7bd3ac1d',
  ownerOf: '6352211e',
  isCPU: '5f5a364f',
};
export const TOPIC_TAPED_OUT = '0xc11215e417669c143c8a07aeb778034c0a0a85ebdf305d64a629b19a7a9ce031';

let rpcId = 1;
export async function rpc(method, params, urls = CHAIN.readRpcs) {
  let lastErr;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
      });
      const j = await res.json();
      if (j.error) {
        const e = new Error(j.error.message || 'rpc error');
        e.rpc = j.error;
        if (j.error.code === 3 || /revert/i.test(j.error.message || '')) throw e; // a real revert: do not retry elsewhere
        lastErr = e;
        continue;
      }
      return j.result;
    } catch (e) {
      if (e.rpc && (e.rpc.code === 3 || /revert/i.test(e.message))) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('all RPC endpoints failed');
}

// ---- ABI helpers (only the shapes TapeOut needs) ----
const pad32 = (hex) => hex.padStart(64, '0');
export const encUint = (v) => pad32(BigInt(v).toString(16));
export const encAddr = (a) => pad32(a.toLowerCase().replace(/^0x/, ''));
function encBytesTail(bytes) {
  const h = toHex(bytes).slice(2);
  const padded = h.padEnd(Math.ceil(h.length / 64) * 64, '0');
  return encUint(bytes.length) + padded;
}
export function dataEval(id, inputBytes) {
  return '0x' + SEL.eval + encUint(id) + encUint(64) + encBytesTail(inputBytes);
}
export function dataTapeout(netlist, nIn, nOut) {
  return '0x' + SEL.tapeout + encUint(96) + encUint(nIn) + encUint(nOut) + encBytesTail(netlist);
}
export function dataMint(id, amount) {
  return '0x' + SEL.mint + encUint(id) + encUint(amount);
}
const word = (hex, i) => hex.slice(2 + i * 64, 2 + (i + 1) * 64);
export const decUint = (hex, i = 0) => BigInt('0x' + (word(hex, i) || '0'));
export const decAddr = (hex, i = 0) => '0x' + word(hex, i).slice(24);
export function decBytes(hex, i = 0) {
  const off = Number(decUint(hex, i)) / 32;
  const len = Number(decUint(hex, off));
  const start = 2 + (off + 1) * 64;
  return fromHex('0x' + hex.slice(start, start + len * 2));
}
function decString(hex) {
  return new TextDecoder().decode(decBytes(hex));
}
export function decodeTapeoutInput(input) {
  if (!input.startsWith('0x' + SEL.tapeout)) throw new Error('transaction is not a direct tapeout() call');
  const body = '0x' + input.slice(10);
  return { netlist: decBytes(body, 0), nIn: Number(decUint(body, 1)), nOut: Number(decUint(body, 2)) };
}

export const call = (to, data, block = 'latest') => rpc('eth_call', [{ to, data }, block]);

export async function evalCircuit(processor, id, inputBytes) {
  return decBytes(await call(processor, dataEval(id, inputBytes)));
}

export async function circuitInfo(processor, id) {
  const h = await call(processor, '0x' + SEL.circuitInfo + encUint(id));
  return { nIn: Number(decUint(h, 0)), nOut: Number(decUint(h, 1)), nState: Number(decUint(h, 2)), gateCount: Number(decUint(h, 3)) };
}

export async function readProcessor(processor) {
  const isCpu = decUint(await call(FACTORY, '0x' + SEL.isCPU + encAddr(processor))) === 1n;
  const transistors = decAddr(await call(processor, '0x' + SEL.transistors));
  const [fee, next, name, price, pfee, cap, minted] = await Promise.all([
    call(processor, '0x' + SEL.TAPEOUT_FEE),
    call(processor, '0x' + SEL.nextId),
    call(transistors, '0x' + SEL.cpuName),
    call(transistors, '0x' + SEL.mintPrice),
    call(transistors, '0x' + SEL.protocolFee),
    call(transistors, '0x' + SEL.supplyCap),
    call(transistors, '0x' + SEL.minted),
  ]);
  return {
    processor, transistors, isCpu,
    tapeoutFee: decUint(fee), nextId: decUint(next), name: decString(name),
    mintPrice: decUint(price), protocolFee: decUint(pfee), supplyCap: decUint(cap), minted: decUint(minted),
  };
}

export function publishCost(info, nNand) {
  const mint = info.mintPrice * BigInt(nNand) + info.protocolFee;
  return { mint, tapeout: info.tapeoutFee, total: mint + info.tapeoutFee };
}

export function fmtOkb(wei, digits = 5) {
  const s = Number(wei) / 1e18;
  return `${s.toFixed(digits)} OKB`;
}

// Dry run on live X Layer state: mint the NAND, tape out, then eval the new circuit, all inside one
// eth_simulateV1 block. Nothing is signed or sent. The sender is a throwaway address given a balance override.
export async function dryRunPublish(processor, netlist, nIn, nOut, nNand, vectors) {
  const info = await readProcessor(processor);
  const from = '0x00000000000000000000000000000000fa1c0de5';
  const base = [
    { from, to: info.transistors, data: dataMint(0, nNand), value: '0x' + (info.mintPrice * BigInt(nNand) + info.protocolFee).toString(16) },
    { from, to: processor, data: dataTapeout(netlist, nIn, nOut), value: '0x' + info.tapeoutFee.toString(16) },
  ];
  const simulate = (calls) => rpc('eth_simulateV1', [{
    blockStateCalls: [{ stateOverrides: { [from]: { balance: '0x' + (10n ** 21n).toString(16) } }, calls }],
    validation: false,
  }, 'latest'], [CHAIN.simRpc]);
  const first = (await simulate(base))[0].calls;
  if (first[0].status !== '0x1') throw new Error('simulated NAND mint reverted');
  if (first[1].status !== '0x1') throw new Error('simulated tapeout reverted: ' + JSON.stringify(first[1].error || {}));
  const id = decUint(first[1].returnData);
  const evals = vectors.map((v) => ({ from, to: processor, data: dataEval(id, v) }));
  const res = (await simulate([...base, ...evals]))[0].calls;
  if (decUint(res[1].returnData) !== id) throw new Error('another circuit was taped out meanwhile; run again');
  return {
    info,
    circuitId: id,
    mintGas: Number(res[0].gasUsed),
    tapeoutGas: Number(res[1].gasUsed),
    outputs: res.slice(2).map((c) => ({ ok: c.status === '0x1', bytes: c.status === '0x1' ? decBytes(c.returnData) : null, gas: Number(c.gasUsed) })),
  };
}

// Reads a published rule back from the chain: the tapeout transaction carries the exact netlist bytes.
export async function readPublished(processor, id, txHash) {
  const [tx, rcpt] = await Promise.all([
    rpc('eth_getTransactionByHash', [txHash]),
    rpc('eth_getTransactionReceipt', [txHash]),
  ]);
  if (!tx || !rcpt) throw new Error('transaction not found');
  if ((tx.to || '').toLowerCase() !== processor.toLowerCase()) throw new Error('transaction was not sent to this processor');
  if (rcpt.status !== '0x1') throw new Error('tapeout transaction failed');
  const log = rcpt.logs.find((l) => l.address.toLowerCase() === processor.toLowerCase() && l.topics[0] === TOPIC_TAPED_OUT);
  if (!log) throw new Error('no TapedOut event in this transaction');
  const loggedId = BigInt(log.topics[1]);
  if (loggedId !== BigInt(id)) throw new Error(`transaction taped out circuit #${loggedId}, not #${id}`);
  const author = '0x' + log.topics[2].slice(26);
  const dec = decodeTapeoutInput(tx.input);
  const block = await rpc('eth_getBlockByNumber', [rcpt.blockNumber, false]);
  const info = await circuitInfo(processor, id);
  return { ...dec, author, blockNumber: Number(rcpt.blockNumber), timestamp: Number(block.timestamp), info, from: tx.from };
}

export function explorerTx(h) { return `${CHAIN.explorer}/tx/${h}`; }
export function explorerAddr(a) { return `${CHAIN.explorer}/address/${a}`; }

// ---- Wallet publishing (EIP-1193). The user's own wallet signs; FairGrid never holds keys. ----
export async function walletPublish(processor, netlist, nIn, nOut, nNand, onStep = () => {}) {
  const eth = globalThis.ethereum;
  if (!eth) throw new Error('No browser wallet found. Install OKX Wallet or MetaMask.');
  const [account] = await eth.request({ method: 'eth_requestAccounts' });
  try {
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN.hex }] });
  } catch (e) {
    if (e.code === 4902) {
      await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: CHAIN.hex, chainName: CHAIN.name, nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: [CHAIN.walletRpc], blockExplorerUrls: [CHAIN.explorer] }] });
    } else throw e;
  }
  const info = await readProcessor(processor);
  const have = decUint(await call(info.transistors, '0x' + SEL.balanceOf + encAddr(account) + encUint(0)));
  const need = BigInt(nNand) > have ? BigInt(nNand) - have : 0n;
  const send = async (tx) => {
    const hash = await eth.request({ method: 'eth_sendTransaction', params: [{ from: account, ...tx }] });
    for (let i = 0; i < 90; i++) {
      const r = await rpc('eth_getTransactionReceipt', [hash]);
      if (r) { if (r.status !== '0x1') throw new Error('transaction reverted: ' + hash); return { hash, r }; }
      await new Promise((res) => setTimeout(res, 2000));
    }
    throw new Error('no receipt after 3 minutes: ' + hash);
  };
  if (need > 0n) {
    onStep('mint', { need });
    await send({ to: info.transistors, data: dataMint(0, need), value: '0x' + (info.mintPrice * need + info.protocolFee).toString(16) });
  }
  onStep('tapeout', {});
  const { hash, r } = await send({ to: processor, data: dataTapeout(netlist, nIn, nOut), value: '0x' + info.tapeoutFee.toString(16) });
  const log = r.logs.find((l) => l.address.toLowerCase() === processor.toLowerCase() && l.topics[0] === TOPIC_TAPED_OUT);
  return { account, txHash: hash, circuitId: log ? BigInt(log.topics[1]) : null, blockNumber: Number(r.blockNumber) };
}
