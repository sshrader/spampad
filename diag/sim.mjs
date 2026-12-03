// Simulates one SpamPad launch on devnet. Nothing is signed or sent.
import fs from 'fs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { Raydium, TxVersion, DEV_API_URLS, LaunchpadConfig, PlatformConfig, getPdaLaunchpadConfigId } from '@raydium-io/raydium-sdk-v2';
import BN from 'bn.js';

const program = new PublicKey('DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6');
const platformKey = new PublicKey('2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a');
const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The version actually installed, and how it lays out the buy.
console.log('sdk', JSON.parse(fs.readFileSync('node_modules/@raydium-io/raydium-sdk-v2/package.json')).version);

async function payer() {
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

const user = await payer();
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
await run('as launched (0.1 SOL)', { args: {} });
await run('create only', { lamports: 0, args: {} });
await run('no minimum', { args: { slippage: undefined, minMintAAmount: new BN(1) } });
await run('1 SOL', { lamports: 1000000000, args: {} });
