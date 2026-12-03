// Browser side of SpamPad: builds 1 to 3 Raydium LaunchLab launches, checks them, has the wallet approve them together, sends them.
// Bundled to dist/launch.js by build.mjs and exposed as window.SpamPadLaunch.
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, createCloseAccountInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import {
  Raydium, TxVersion, DEV_API_URLS, LaunchpadConfig, PlatformConfig,
  getPdaLaunchpadConfigId, getPdaPlatformId
} from '@raydium-io/raydium-sdk-v2';
import BN from 'bn.js';
import { checkLaunchTx, MAX_BATCH } from './guard.js';
import { vaultPair, swapKeys, withUpgradedVaults } from './vaults.js';

// Mainnet goes through this site's own /api/rpc/mainnet, so the private RPC address stays on the server.
const CLUSTERS = {
  devnet: { label: 'Devnet', rpc: () => 'https://api.devnet.solana.com', explorer: 'devnet' },
  mainnet: { label: 'Mainnet', rpc: () => window.location.origin + '/api/rpc/mainnet', explorer: null, mainnet: true, priority: 300000 }
};
const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const COST_PER_COIN = 0.03; // rough rent and network fees for one launch, in SOL

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function message(e) {
  if (e && e.code === 4001) return 'You declined the request.';
  let m = (e && e.message) || String(e);
  const logs = e && e.logs;
  if (Array.isArray(logs) && logs.length) m += ' Logs: ' + logs.slice(-3).join(' | ');
  return m;
}
// Runs one named step. fn(done) calls done('ok', detail, href) itself; a throw marks the step as failed.
async function phase(step, label, fn) {
  const done = step(label);
  try { return await fn(done); }
  catch (e) { done('err', message(e)); throw e; }
}
function config(cluster) {
  const base = CLUSTERS[cluster];
  if (!base) throw new Error('Unknown network: ' + cluster);
  return Object.assign({}, base, { rpc: base.rpc() });
}
const explorerTx = (cfg, sig) => 'https://explorer.solana.com/tx/' + sig + (cfg.explorer ? '?cluster=' + cfg.explorer : '');

// Connects and refuses to continue if the RPC is not the network the page says it is.
async function open(cluster) {
  const cfg = config(cluster), conn = new Connection(cfg.rpc, 'confirmed');
  const genesis = await conn.getGenesisHash();
  if (!!cfg.mainnet !== (genesis === MAINNET_GENESIS)) throw new Error('The RPC is not answering as ' + cfg.label + '. Refusing to continue.');
  return { cfg, conn };
}
function loadRaydium(cfg, conn, owner) {
  return Raydium.load(Object.assign(
    { connection: conn, owner, cluster: cfg.mainnet ? 'mainnet' : 'devnet', disableFeatureCheck: true, disableLoadToken: true, blockhashCommitment: 'confirmed' },
    cfg.mainnet ? {} : { urlConfigs: DEV_API_URLS }
  ));
}
const priority = (cfg, units) => (cfg.priority ? { units, microLamports: cfg.priority } : undefined);

// Waits for a transaction by polling, re-sending the same signed bytes now and then (it can only land once).
async function sendAndPoll(conn, raw, lastValidBlockHeight) {
  let sig = null;
  for (let i = 0; i < 6 && !sig; i++) {
    try { sig = await conn.sendRawTransaction(raw, { skipPreflight: i >= 4, preflightCommitment: 'processed' }); }
    catch (e) { if (i === 5 || !/blockhash not found/i.test(String((e && e.message) || e))) throw e; await wait(1200); }
  }
  for (let i = 0; i < 80; i++) {
    let st = null;
    try { st = (await conn.getSignatureStatuses([sig])).value[0]; } catch (e) { /* ask again */ }
    if (st && st.err) throw Object.assign(new Error('Transaction failed: ' + JSON.stringify(st.err)), { signature: sig, failed: true });
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
    if (i > 0 && i % 4 === 0) {
      try { await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }); } catch (e) { /* the first send may have landed */ }
      let height = 0; try { height = await conn.getBlockHeight('confirmed'); } catch (e) { /* ask again */ }
      if (height > lastValidBlockHeight) {
        const last = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
        if (last && !last.err) return sig;
        throw Object.assign(new Error('The transaction expired before it was confirmed.'), { signature: sig, failed: true });
      }
    }
    await wait(1200);
  }
  throw Object.assign(new Error('Still waiting after about 90 seconds. Check the signature on Solana Explorer before launching this coin again.'), { signature: sig });
}

export async function airdrop(address, sol) {
  const { conn } = await open('devnet');
  const latest = await conn.getLatestBlockhash('confirmed');
  const sig = await conn.requestAirdrop(new PublicKey(address), (sol || 1) * LAMPORTS_PER_SOL);
  await conn.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
  return sig;
}

// coins: [{ id, name, symbol, uri, buySol }]. Returns one result per coin: { id, symbol, mint, ok, signature, atomic, error, buyError }.
export async function launchBatch({ cluster, wallet, user, programId, platformId, coins }, step) {
  if (!coins.length || coins.length > MAX_BATCH) throw new Error('A batch holds 1 to ' + MAX_BATCH + ' coins.');
  const userKey = new PublicKey(user), program = new PublicKey(programId), platformKey = new PublicKey(platformId);

  const ctx = await phase(step, 'Network and wallet check', async (done) => {
    const { cfg, conn } = await open(cluster);
    const configId = getPdaLaunchpadConfigId(program, NATIVE_MINT, 0, 0).publicKey; // SOL pairs, constant product curve
    const [conf, plat, bal] = await Promise.all([conn.getAccountInfo(configId), conn.getAccountInfo(platformKey), conn.getBalance(userKey)]);
    if (!conf) throw new Error('The LaunchLab curve settings were not found on ' + cfg.label + '.');
    if (!plat || !plat.owner.equals(program)) throw new Error('The platform account was not found on ' + cfg.label + '. Check PLATFORM_ID.');
    const need = coins.reduce((s, c) => s + c.buySol * 1.03 + COST_PER_COIN, 0);
    if (bal / LAMPORTS_PER_SOL < need) throw new Error('This wallet has ' + (bal / LAMPORTS_PER_SOL).toFixed(3) + ' SOL and the batch needs about ' + need.toFixed(3) + ' SOL.');
    done('ok', cfg.label + ', ' + (bal / LAMPORTS_PER_SOL).toFixed(3) + ' SOL available');
    return { cfg, conn, configId, configInfo: LaunchpadConfig.decode(conf.data), platform: PlatformConfig.decode(plat.data) };
  });
  const { cfg, conn } = ctx;
  const raydium = await loadRaydium(cfg, conn, userKey);

  const built = [];
  for (const coin of coins) {
    await phase(step, 'Build $' + coin.symbol, async (done) => {
      const mint = Keypair.generate();
      const lamports = new BN(Math.round(coin.buySol * LAMPORTS_PER_SOL));
      const out = await raydium.launchpad.createLaunchpad({
        programId: program, platformId: platformKey, mintA: mint.publicKey, decimals: 6,
        name: coin.name, symbol: coin.symbol, uri: coin.uri, migrateType: 'cpmm',
        configId: ctx.configId, configInfo: ctx.configInfo, platformAllowConfig: !!ctx.platform.restrictGlobalConfig,
        txVersion: TxVersion.V0, slippage: new BN(100), buyAmount: lamports, createOnly: lamports.isZero(),
        extraSigners: [mint], computeBudgetConfig: priority(cfg, 400000)
      });
      const txs = out.transactions;
      for (let i = 0; i < txs.length; i++) await checkLaunchTx(conn, txs[i], { user: userKey, mint: mint.publicKey, program, platform: platformKey, lamports, first: i === 0 });
      built.push({ coin, mint, txs, lamports });
      done('ok', (txs.length === 1 ? 'one transaction' : txs.length + ' transactions: the first buy is NOT in the same transaction as the launch') + ', checked');
    });
  }

  await phase(step, 'Dry run', async (done) => {
    const simulate = (tx) => conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
    const pairs = [vaultPair.platform(program, platformKey, NATIVE_MINT), vaultPair.creator(program, userKey, NATIVE_MINT)];
    for (const b of built) {
      let sim = await simulate(b.txs[0]);
      // InvalidInput (6002) on the first buy: this program version wants the newer fee vault addresses.
      if (sim.value.err && /"Custom":6002/.test(JSON.stringify(sim.value.err)) && (sim.value.logs || []).some((l) => /buy_exact_in/.test(l))) {
        const txs = [];
        for (let i = 0; i < b.txs.length; i++) {
          const tx = await withUpgradedVaults(conn, b.txs[i], program, pairs);
          await checkLaunchTx(conn, tx, { user: userKey, mint: b.mint.publicKey, program, platform: platformKey, lamports: b.lamports, first: i === 0 });
          txs.push(tx);
        }
        b.txs = txs;
        sim = await simulate(b.txs[0]);
      }
      if (sim.value.err) throw new Error('$' + b.coin.symbol + ' was rejected: ' + JSON.stringify(sim.value.err) + '. ' + (sim.value.logs || []).slice(-4).join(' | '));
    }
    done('ok', 'The network accepts every launch');
  });

  let latest;
  await phase(step, 'Approve in your wallet', async (done) => {
    if (typeof wallet.signAllTransactions !== 'function') throw new Error('This wallet cannot approve several transactions at once.');
    latest = await conn.getLatestBlockhash('confirmed');
    const all = built.flatMap((b) => b.txs);
    for (const t of all) { t.message.recentBlockhash = latest.blockhash; t.signatures = t.signatures.map(() => new Uint8Array(64)); }
    const signed = await wallet.signAllTransactions(all);
    // The wallet signs first, then each new coin signs its own transaction.
    let n = 0;
    for (const b of built) {
      b.txs = b.txs.map(() => signed[n++]);
      for (const t of b.txs) {
        const signers = t.message.staticAccountKeys.slice(0, t.message.header.numRequiredSignatures);
        if (signers.some((k) => k.equals(b.mint.publicKey))) t.sign([b.mint]);
      }
    }
    done('ok', all.length + ' transaction' + (all.length === 1 ? '' : 's') + ' approved');
  });

  // Coins are sent side by side and succeed or fail on their own. One coin's transactions go in order.
  return await Promise.all(built.map(async (b) => {
    const done = step('Launch $' + b.coin.symbol);
    const res = { id: b.coin.id, symbol: b.coin.symbol, mint: b.mint.publicKey.toBase58(), ok: false, signature: '', atomic: b.txs.length === 1, error: '', buyError: '' };
    for (let i = 0; i < b.txs.length; i++) {
      try {
        const sig = await sendAndPoll(conn, b.txs[i].serialize(), latest.lastValidBlockHeight);
        if (i === 0) { res.ok = true; res.signature = sig; }
      } catch (e) {
        if (i === 0) { res.error = message(e); res.signature = e.signature || ''; res.unknown = !!e.signature && !e.failed; }
        else res.buyError = message(e);
        break;
      }
    }
    if (res.ok) done(res.buyError ? 'warn' : 'ok', res.buyError ? 'Created, but the first buy did not go through: ' + res.buyError : 'Created', explorerTx(cfg, res.signature));
    else done('err', res.error, res.signature ? explorerTx(cfg, res.signature) : '');
    return res;
  }));
}

// ---------- creator fees ----------

const vaultBalance = async (conn, vault) => {
  const info = await conn.getAccountInfo(vault);
  return info ? Number((await conn.getTokenAccountBalance(vault)).value.uiAmountString) : 0;
};

// The upgraded program's vault is used once it exists; otherwise the address the SDK knows.
async function liveVault(conn, pair) { return (await conn.getAccountInfo(pair.upgraded)) ? { key: pair.upgraded, upgraded: true } : { key: pair.sdk, upgraded: false }; }

export async function creatorFees(cluster, programId, address) {
  const { conn } = await open(cluster);
  const v = await liveVault(conn, vaultPair.creator(new PublicKey(programId), new PublicKey(address), NATIVE_MINT));
  return vaultBalance(conn, v.key);
}
export async function platformFees(cluster, programId, platformId) {
  const { conn } = await open(cluster);
  const v = await liveVault(conn, vaultPair.platform(new PublicKey(programId), new PublicKey(platformId), NATIVE_MINT));
  return vaultBalance(conn, v.key);
}

// Dry run, sign, send one legacy transaction.
async function signAndSend(step, conn, cfg, wallet, userKey, tx, what) {
  const latest = await conn.getLatestBlockhash('confirmed');
  tx.feePayer = userKey; tx.recentBlockhash = latest.blockhash;
  await phase(step, 'Dry run (' + what + ')', async (done) => {
    const sim = await conn.simulateTransaction(tx);
    if (sim.value.err) throw new Error('The network rejected it: ' + JSON.stringify(sim.value.err) + '. ' + (sim.value.logs || []).slice(-4).join(' | '));
    done('ok', 'Passed');
  });
  const signed = await phase(step, 'Approve ' + what, async (done) => { const s = await wallet.signTransaction(tx); done('ok', 'Signed'); return s; });
  return await phase(step, 'Send ' + what, async (done) => {
    const sig = await sendAndPoll(conn, signed.serialize(), latest.lastValidBlockHeight);
    done('ok', 'Confirmed', explorerTx(cfg, sig));
    return sig;
  });
}

// Fees arrive as wrapped SOL. Closing that account in the same transaction turns it back into ordinary SOL.
const unwrap = (userKey) => createCloseAccountInstruction(getAssociatedTokenAddressSync(NATIVE_MINT, userKey, false, TOKEN_PROGRAM_ID), userKey, userKey);

export async function claimCreatorFees({ cluster, programId, wallet, user }, step) {
  const { cfg, conn } = await open(cluster);
  const userKey = new PublicKey(user);
  const raydium = await loadRaydium(cfg, conn, userKey);
  const program = new PublicKey(programId), pair = vaultPair.creator(program, userKey, NATIVE_MINT);
  const { transaction } = await raydium.launchpad.claimCreatorFee({ programId: program, mintB: NATIVE_MINT, txVersion: TxVersion.LEGACY });
  if ((await liveVault(conn, pair)).upgraded) swapKeys(transaction.instructions, program, [pair]);
  transaction.add(unwrap(userKey));
  if (cfg.priority) transaction.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: cfg.priority }));
  return signAndSend(step, conn, cfg, wallet, userKey, transaction, 'claim');
}

export async function claimPlatformFees({ cluster, programId, platformId, wallet, user }, step) {
  const { cfg, conn } = await open(cluster);
  const userKey = new PublicKey(user);
  const raydium = await loadRaydium(cfg, conn, userKey);
  const program = new PublicKey(programId), pair = vaultPair.platform(program, new PublicKey(platformId), NATIVE_MINT);
  const { transaction } = await raydium.launchpad.claimVaultPlatformFee({ programId: program, platformId: new PublicKey(platformId), mintB: NATIVE_MINT, txVersion: TxVersion.LEGACY });
  if ((await liveVault(conn, pair)).upgraded) swapKeys(transaction.instructions, program, [pair]);
  transaction.add(unwrap(userKey));
  return signAndSend(step, conn, cfg, wallet, userKey, transaction, 'platform fee claim');
}

// ---------- the owner's one-time platform setup ----------

// Creates SpamPad's own LaunchLab platform account, so the platform fee goes to the signing wallet. Returns its address.
export async function createPlatform({ cluster, programId, wallet, user, web, img, feeBps, creatorFeeBps }, step) {
  const { cfg, conn } = await open(cluster);
  const userKey = new PublicKey(user), program = new PublicKey(programId);
  const platformId = getPdaPlatformId(program, userKey).publicKey;
  if (await conn.getAccountInfo(platformId)) { step('Platform')('ok', 'This wallet already has a platform account'); return platformId.toBase58(); }
  if (!(feeBps >= 0 && feeBps <= 200)) throw new Error('The platform fee must be 0 to 2%.');
  if (!(creatorFeeBps >= 0 && creatorFeeBps <= 50)) throw new Error('The creator fee must be 0 to 0.5%.');
  const raydium = await loadRaydium(cfg, conn, userKey);
  const cpmm = await raydium.api.getCpmmConfigs();
  const first = cpmm.find((c) => c.index === 0) || cpmm[0];
  if (!first) throw new Error('Could not read the CPMM pool settings from Raydium.');
  const { transaction } = await raydium.launchpad.createPlatformConfig({
    programId: program, platformAdmin: userKey, platformClaimFeeWallet: userKey, platformLockNftWallet: userKey, platformVestingWallet: userKey,
    cpConfigId: new PublicKey(first.id), transferFeeExtensionAuth: userKey,
    // At graduation 90% of the pool's liquidity is burned and 10% is locked for the platform.
    migrateCpLockNftScale: { platformScale: new BN(100000), creatorScale: new BN(0), burnScale: new BN(900000) },
    feeRate: new BN(Math.round(feeBps * 100)), creatorFeeRate: new BN(Math.round(creatorFeeBps * 100)),
    name: 'SpamPad', web, img, txVersion: TxVersion.LEGACY
  });
  await signAndSend(step, conn, cfg, wallet, userKey, transaction, 'platform setup');
  return platformId.toBase58();
}
