// Runs SpamPad's real launch code on devnet up to the wallet approval, which is refused. Nothing is signed or sent.
import { Connection, PublicKey } from '@solana/web3.js';
import { launchBatch, claimPlatformFees, platformFees } from '../src/launch.js';
const c = new Connection('https://api.devnet.solana.com', 'confirmed'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function funded() {
  const slot = await c.getSlot('finalized');
  for (let s = slot; s > slot - 30; s--) {
    const b = await c.getBlock(s, { maxSupportedTransactionVersion: 0, transactionDetails: 'accounts', rewards: false }).catch(() => null);
    for (const t of (b && b.transactions) || []) {
      if (t.meta.postBalances[0] > 3e9) { const k = new PublicKey(t.transaction.accountKeys[0].pubkey), a = await c.getAccountInfo(k); if (a && a.owner.equals(PublicKey.default) && !a.data.length) return k; }
    }
    await wait(300);
  }
  throw new Error('no funded address');
}
const step = (t) => (s, d) => console.log('S|', t, '|', s, '|', (d || '').slice(0, 400));
const stop = async () => { throw new Error('STOP before signing'); };
const wallet = { signAllTransactions: stop, signTransaction: stop };
const base = { cluster: 'devnet', programId: 'DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6', platformId: '2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a' };
const user = (await funded()).toBase58();
const coin = (n, buySol) => ({ id: String(n), name: 'SpamPad ' + n, symbol: 'SPAMPAD' + n, uri: 'https://trenchos-production.up.railway.app/m/test.json', buySol });
await launchBatch({ ...base, wallet, user, coins: [coin(1, 0.1), coin(2, 0), coin(3, 0.5)] }, step).catch((e) => console.log('E| launch ended:', e.message.slice(0, 300)));
const J = 'JDRLKVtvYjq3432REo6XNkiuq954nTj5Dn69cxUEUkBK';
console.log('S| platform fees waiting', await platformFees('devnet', base.programId, J));
await claimPlatformFees({ ...base, platformId: J, wallet, user: 'BdUs22VXss7Ag6zcEcJn7eA9AYZboJJTr2AhT3p1pU1u' }, step).catch((e) => console.log('E| claim ended:', e.message.slice(0, 300)));
