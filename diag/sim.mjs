// Simulates one SpamPad launch on devnet. Nothing is signed or sent.
import fs from 'fs';
import { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction, SystemProgram } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { Raydium, TxVersion, DEV_API_URLS, LaunchpadConfig, PlatformConfig, getPdaLaunchpadConfigId } from '@raydium-io/raydium-sdk-v2';
import BN from 'bn.js';

const program = new PublicKey('DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6');
const platformKey = new PublicKey('2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a');
const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The version actually installed, and how it lays out the buy.
console.log('sdk', JSON.parse(fs.readFileSync('node_modules/@raydium-io/raydium-sdk-v2/package.json')).version);

async function payer(conn) {
  const slot = await conn.getSlot('finalized');
  for (let s = slot; s > slot - 30; s--) {
    const b = await conn.getBlock(s, { maxSupportedTransactionVersion: 0, transactionDetails: 'accounts', rewards: false }).catch(() => null);
    for (const t of (b && b.transactions) || []) {
      const i = 0, bal = t.meta.postBalances[i], k = new PublicKey(t.transaction.accountKeys[i].pubkey);
      if (bal > 3e9) { const a = await conn.getAccountInfo(k); if (a && a.owner.equals(PublicKey.default) && a.data.length === 0) return k; }
    }
    await wait(300);
  }
  throw new Error('no funded address found');
}

const user = await payer(conn);
console.log('simulating as a funded devnet address');
const configId = getPdaLaunchpadConfigId(program, NATIVE_MINT, 0, 0).publicKey;
const [conf, plat] = await Promise.all([conn.getAccountInfo(configId), conn.getAccountInfo(platformKey)]);
const configInfo = LaunchpadConfig.decode(conf.data), platform = PlatformConfig.decode(plat.data);
console.log('config', JSON.stringify({ curveType: configInfo.curveType, maxShare: String(configInfo.maxShareFeeRate), trade: String(configInfo.tradeFeeRate) }));
console.log('platform', JSON.stringify({ fee: String(platform.feeRate), creator: String(platform.creatorFeeRate), restrictGlobalConfig: platform.restrictGlobalConfig, restrictCurveParam: platform.restrictCurveParam }));
const raydium = await Raydium.load({ connection: conn, owner: user, cluster: 'devnet', urlConfigs: DEV_API_URLS, disableFeatureCheck: true, disableLoadToken: true, blockhashCommitment: 'confirmed' });

async function run(label, extra) {
  const mint = Keypair.generate();
  const lamports = new BN(extra.lamports ?? 100000000);
  try {
    const out = await raydium.launchpad.createLaunchpad(Object.assign({
      programId: program, platformId: platformKey, mintA: mint.publicKey, decimals: 6,
      name: 'SpamPad', symbol: 'SPAMPAD', uri: 'https://trenchos-production.up.railway.app/m/test.json', migrateType: 'cpmm',
      configId, configInfo, platformAllowConfig: !!platform.restrictGlobalConfig,
      txVersion: TxVersion.V0, slippage: new BN(100), buyAmount: lamports, createOnly: lamports.isZero(), extraSigners: [mint]
    }, extra.args));
    for (const [n, tx] of out.transactions.entries()) {
      const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
      console.log('\n== ' + label + ' tx ' + n + ': ' + JSON.stringify(sim.value.err));
      const keys = tx.message.staticAccountKeys.map(String);
      tx.message.compiledInstructions.forEach((ix, i) => console.log(' ix' + i, keys[ix.programIdIndex], 'data', Buffer.from(ix.data).toString('hex').slice(0, 96), 'accounts', ix.accountKeyIndexes.map((a) => keys[a] || '(table ' + a + ')').join(',')));
      console.log((sim.value.logs || []).filter((l) => /Error|Instruction:|failed|log:/.test(l)).join('\n'));
    }
  } catch (e) { console.log('\n== ' + label + ' threw: ' + e.message); }
}
// Same transaction with the buy's trailing accounts rearranged, to see what this program expects.
async function variants(net, c, r, who, prog, plat, cfgId, cfgInfo, platInfo) {
  const mint = Keypair.generate(), lamports = new BN(100000000);
  const out = await r.launchpad.createLaunchpad({ programId: prog, platformId: plat, mintA: mint.publicKey, decimals: 6, name: 'SpamPad', symbol: 'SPAMPAD', uri: 'https://trenchos-production.up.railway.app/m/test.json', migrateType: 'cpmm', configId: cfgId, configInfo: cfgInfo, platformAllowConfig: !!platInfo.restrictGlobalConfig, txVersion: TxVersion.V0, slippage: new BN(100), buyAmount: lamports, createOnly: false, extraSigners: [mint] });
  const tx = out.transactions[0];
  const tables = [];
  for (const l of tx.message.addressTableLookups) tables.push((await c.getAddressLookupTable(l.accountKey)).value);
  const sys = SystemProgram.programId;
  const meta = (pubkey, w = false) => ({ pubkey, isSigner: false, isWritable: w });
  const cases = {
    'as built': (k) => k,
    'no system program': (k) => k.filter((x, i) => i !== 15),
    'system program twice': (k) => [...k.slice(0, 15), meta(sys), ...k.slice(15)],
    'system program last': (k) => [...k.slice(0, 15), ...k.slice(16), meta(sys)],
    'vaults twice': (k) => [...k, k[16], k[17]],
    'extra slot before system (program id)': (k) => [...k.slice(0, 15), meta(prog), ...k.slice(15)],
    'extra slot after vaults (system)': (k) => [...k, meta(sys)],
  };
  for (const [label, fn] of Object.entries(cases)) {
    const m = TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: tables });
    const buy = m.instructions.filter((i) => i.programId.equals(prog)).pop();
    buy.keys = fn(buy.keys);
    try {
      const sim = await c.simulateTransaction(new VersionedTransaction(m.compileToV0Message(tables)), { sigVerify: false, replaceRecentBlockhash: true });
      console.log(net + ' | ' + label + ' | ' + JSON.stringify(sim.value.err) + ' | ' + (sim.value.logs || []).filter((l) => /AnchorError/.test(l)).join(' ').replace('Program log: ', ''));
    } catch (e) { console.log(net + ' | ' + label + ' | threw ' + e.message.slice(0, 200)); }
    await wait(700);
  }
}
// Is it the platform? Run the same launch on platforms whose buys succeeded on devnet today, and compare their settings.
import('@raydium-io/raydium-sdk-v2').then(() => {});
const dump = (c) => Object.entries(c).filter(([k, v]) => !['name', 'web', 'img', 'padding'].includes(k) && (typeof v !== 'object' || BN.isBN(v) || v instanceof PublicKey || Array.isArray(v))).map(([k, v]) => k + '=' + (Array.isArray(v) ? '[' + v.length + ']' : String(v))).join(' ');
for (const [label, id] of [['default 2Jx4', '2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a'], ['Fa4w (create+buy ok)', 'Fa4wFR6927wHqV8jut9XvZgbhW8EmHTT6LyEpcctRsr5'], ['JDRL (buy ok)', 'JDRLKVtvYjq3432REo6XNkiuq954nTj5Dn69cxUEUkBK']]) {
  const key = new PublicKey(id), info = await conn.getAccountInfo(key), p = PlatformConfig.decode(info.data);
  console.log('P| ' + label + ' bytes=' + info.data.length + ' ' + dump(p));
  for (const [shape, extra] of [['create+buy', { buyAmount: new BN(100000000), createOnly: false }], ['platformAllow', { buyAmount: new BN(100000000), createOnly: false, platformAllowConfig: true }]]) {
    if (shape === 'platformAllow' && !p.restrictGlobalConfig) continue;
    const mint = Keypair.generate();
    try {
      const out = await raydium.launchpad.createLaunchpad(Object.assign({ programId: program, platformId: key, mintA: mint.publicKey, decimals: 6, name: 'SpamPad', symbol: 'SPAMPAD', uri: 'https://trenchos-production.up.railway.app/m/test.json', migrateType: 'cpmm', configId, configInfo, platformAllowConfig: !!p.restrictGlobalConfig, txVersion: TxVersion.V0, slippage: new BN(100), extraSigners: [mint] }, extra));
      if (label.startsWith('default') ) { const m0 = out.transactions[0].message; console.log('OURINIT data', Buffer.from(m0.compiledInstructions[0].data).toString('hex')); console.log('OURINIT config', configId.toBase58()); }
      const sim = await conn.simulateTransaction(out.transactions[0], { sigVerify: false, replaceRecentBlockhash: true });
      console.log('R| ' + label + ' | ' + shape + ' | ' + JSON.stringify(sim.value.err) + ' | ' + (sim.value.logs || []).filter((l) => /AnchorError/.test(l)).join(' ').slice(0, 220));
    } catch (e) { console.log('R| ' + label + ' | threw ' + e.message.slice(0, 200)); }
    await wait(800);
  }
}
