// Runs the real browser launch code against a local validator holding copies of the devnet pump.fun programs.
import assert from 'node:assert';
import BN from 'bn.js';
import { ComputeBudgetProgram, Connection, PublicKey, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { PUMP_SDK, OnlinePumpSdk, getBuyTokenAmountFromSolAmount, feeSharingConfigPda, creatorVaultPda } from '@pump-fun/pump-sdk';
import { NATIVE_MINT } from '@solana/spl-token';
import { launchPumpBatch, pumpCoinFees, payOutPumpFees, pumpCreatorFees, claimPumpCreatorFees } from '../src/pump.js';
import { user, platform, trader } from './keys.mjs';
const chain = require('../chain.js');

const URL_ = 'http://127.0.0.1:8899';
globalThis.SPAMPAD_TEST_RPC = URL_;
const store = {}; globalThis.localStorage = { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } };
const signed = [];
const wallet = (kp) => ({
  signTransaction: async (t) => { if (t.version === undefined) t.partialSign(kp); else t.sign([kp]); signed.push(1); return t; },
  signAllTransactions: async (ts) => { ts.forEach((t) => t.sign([kp])); signed.push(ts.length); return ts; },
});
const step = (label) => { console.log('  >', label); return (s, d) => console.log('    ', label, '->', s, d || ''); };
const sol = (n) => (n / LAMPORTS_PER_SOL).toFixed(6);

(async () => {
  const conn = new Connection(URL_, 'confirmed');
  for (const k of [user, platform, trader]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 20 * LAMPORTS_PER_SOL), 'confirmed');
  await new Promise((r) => setTimeout(r, 20000)); // lookup tables need a finalized slot
  const plat = { wallet: platform.publicKey.toBase58(), bps: 100 };
  const coin = (n, buy) => ({ id: String(n), name: 'Test Coin Number ' + n + ' Long Name', symbol: 'TESTSYM' + n, uri: 'https://trenchos-production.up.railway.app/metadata/0123456789abcde' + n + '.json', buySol: buy });
  const launch = (kp, coins) => launchPumpBatch({ cluster: 'devnet', wallet: wallet(kp), user: kp.publicKey.toBase58(), platform: plat, coins }, step);

  console.log('--- batch of three');
  const res = await launch(user, [coin(1, 0.1), coin(2, 0), coin(3, 0.5)]);
  console.log(JSON.stringify(res), 'approvals', JSON.stringify(signed));
  assert(res.every((r) => r.ok), 'every coin launched');
  for (const r of res) {
    const cfg = PUMP_SDK.decodeSharingConfig(await conn.getAccountInfo(feeSharingConfigPda(new PublicKey(r.mint))));
    const shares = cfg.shareholders.map((s) => s.address.toBase58() + ':' + s.shareBps);
    console.log(r.symbol, 'shares', shares.join(' '), 'locked', cfg.adminRevoked);
    assert.deepStrictEqual(shares, [user.publicKey.toBase58() + ':9900', platform.publicKey.toBase58() + ':100']);
  }

  console.log('--- someone else buys 2 SOL of coin 1');
  const online = new OnlinePumpSdk(conn), mint = new PublicKey(res[0].mint);
  const global = await online.fetchGlobal(); let feeConfig = null; try { feeConfig = await online.fetchFeeConfig(); } catch (e) {}
  const TOKEN_2022 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
  const st = await online.fetchBuyState(mint, trader.publicKey, TOKEN_2022);
  const lamports = new BN(2 * LAMPORTS_PER_SOL);
  const amount = getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount: lamports, quoteMint: st.quoteMint });
  const ixs = await PUMP_SDK.buyV2Instructions({ global, bondingCurveAccountInfo: st.bondingCurveAccountInfo, bondingCurve: st.bondingCurve, associatedUserAccountInfo: st.associatedUserAccountInfo, mint, user: trader.publicKey, amount, quoteAmount: lamports, slippage: 1, tokenProgram: TOKEN_2022, quoteTokenProgram: st.quoteTokenProgram });
  await sendAndConfirmTransaction(conn, new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400000 }), ...ixs), [trader]);
  const curve = await online.fetchBondingCurve(mint);
  console.log('curve fields', Object.keys(curve).join(), 'creator', curve.creator.toBase58(), 'config', feeSharingConfigPda(mint).toBase58());
  const waiting = await pumpCoinFees('devnet', res[0].mint);
  console.log('waiting', waiting, 'vault lamports', await conn.getBalance(creatorVaultPda(feeSharingConfigPda(mint))));
  assert(waiting > 0, 'fees are waiting');

  console.log('--- pay out');
  const [u0, p0] = await Promise.all([conn.getBalance(user.publicKey), conn.getBalance(platform.publicKey)]);
  await payOutPumpFees({ cluster: 'devnet', wallet: wallet(user), user: user.publicKey.toBase58(), mint: res[0].mint }, step);
  const [u1, p1] = await Promise.all([conn.getBalance(user.publicKey), conn.getBalance(platform.publicKey)]);
  console.log('dev got (after network fee)', sol(u1 - u0), 'platform got', sol(p1 - p0), 'platform share', ((p1 - p0) / (waiting * LAMPORTS_PER_SOL) * 100).toFixed(2) + '%', 'left waiting', await pumpCoinFees('devnet', res[0].mint));
  assert(p1 > p0, 'platform was paid');

  console.log('--- own creator vault');
  const own = await pumpCreatorFees('devnet', user.publicKey.toBase58());
  console.log('own vault', own);
  if (own > 0) await claimPumpCreatorFees({ cluster: 'devnet', wallet: wallet(user), user: user.publicKey.toBase58() }, step);

  console.log('--- second batch reuses the table');
  signed.length = 0;
  const again = await launch(user, [coin(4, 0.05)]);
  assert(again[0].ok); console.log('approvals', JSON.stringify(signed));

  console.log('--- platform wallet launches its own coin');
  const mine = await launch(platform, [coin(5, 0.05)]);
  assert(mine[0].ok);

  console.log('--- coin page numbers');
  const rpc = async (method, params) => { const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result; };
  const oc = await chain.coinChain(rpc, res[0].mint, user.publicKey.toBase58(), URL_, chain.PUMP);
  console.log(JSON.stringify(oc));
  assert(oc.pool && oc.holders.some((h) => h.isCurve));
  console.log('END TO END PASSED');
  process.exit(0);
})().catch((e) => { console.error(e); if (e.logs) console.error(e.logs.join('\n')); process.exit(1); });
