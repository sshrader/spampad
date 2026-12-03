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
const J = 'JDRLKVtvYjq3432REo6XNkiuq954nTj5Dn69cxUEUkBK';
await wait(15000);
console.log('S| platform fees waiting', await platformFees('devnet', base.programId, J));
await wait(20000);
await claimPlatformFees({ ...base, platformId: J, wallet, user: 'BdUs22VXss7Ag6zcEcJn7eA9AYZboJJTr2AhT3p1pU1u' }, step).catch((e) => console.log('E| claim ended:', e.message.slice(0, 300)));
