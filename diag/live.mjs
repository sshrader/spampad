// Reads recent successful buys of the LaunchLab programs, to see which accounts they really pass.
import { Connection, PublicKey } from '@solana/web3.js';
import { getPdaPlatformVault, getPdaCreatorVault, getPdaLaunchpadPoolId } from '@raydium-io/raydium-sdk-v2';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BUY = 'faea0d7bd59c13ec'; // buy_exact_in
async function look(net, url, program) {
  const c = new Connection(url, 'confirmed'), p = new PublicKey(program);
  const sigs = (await c.getSignaturesForAddress(p, { limit: 200 })).filter((s) => !s.err);
  console.log(net, 'successful recent signatures', sigs.length, sigs.length ? new Date(sigs[0].blockTime * 1000).toISOString() : '');
  let found = 0, withInit = 0, looked = 0;
  for (const s of sigs) {
    if (withInit >= 3 || looked > 190) break;
    looked++; await wait(net === 'mainnet' ? 900 : 350);
    const t = await c.getTransaction(s.signature, { maxSupportedTransactionVersion: 0 }).catch(() => null);
    if (!t) continue;
    const logs = (t.meta.logMessages || []).join('\n');
    if (!/Instruction: BuyExactIn/.test(logs)) continue;
    const init = /Instruction: Initialize(V2|WithToken2022)/.test(logs);
    if (init ? withInit >= 3 : true) continue;
    const msg = t.transaction.message, keys = msg.getAccountKeys({ accountKeysFromLookups: t.meta.loadedAddresses });
    const all = msg.compiledInstructions.map((i) => ({ ...i, top: true }));
    for (const g of t.meta.innerInstructions || []) for (const i of g.instructions) {
      const bs58 = i.data; all.push({ programIdIndex: i.programIdIndex, accountKeyIndexes: i.accounts, data: decode(bs58), top: false });
    }
    for (const ix of all) {
      const hex = Buffer.from(ix.data).toString('hex');
      if (!keys.get(ix.programIdIndex).equals(p) || !hex.startsWith(BUY)) continue;
      console.log(net, init ? 'CREATE+BUY' : 'BUY', ix.top ? 'top-level' : 'inner', s.signature.slice(0, 20), 'data', hex, 'n', ix.accountKeyIndexes.length);
      const K = ix.accountKeyIndexes.map((a) => keys.get(a));
      K.forEach((k, i) => console.log(net, '   #' + i, k.toBase58()));
      if (init) {
        const first = msg.compiledInstructions.find((i) => keys.get(i.programIdIndex).equals(p) && !Buffer.from(i.data).toString('hex').startsWith(BUY));
        if (first) { console.log(net, '   INIT data', Buffer.from(first.data).toString('hex')); console.log(net, '   INIT accounts', first.accountKeyIndexes.map((a) => keys.get(a).toBase58()).join(',')); }
        console.log(net, '   derived platformVault', getPdaPlatformVault(p, K[3], K[10]).publicKey.toBase58(), 'creatorVault', getPdaCreatorVault(p, K[0], K[10]).publicKey.toBase58(), 'pool', getPdaLaunchpadPoolId(p, K[9], K[10]).publicKey.toBase58());
      }
      console.log(net, '   payer', keys.get(0).toBase58(), 'platform', keys.get(ix.accountKeyIndexes[3]).toBase58(), 'programs', [...new Set(msg.compiledInstructions.map((i) => keys.get(i.programIdIndex).toBase58()))].join(','));
      if (init) withInit++; else found++;
      break;
    }
  }
  console.log(net, 'looked at', looked);
}
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function decode(s) { let n = 0n; for (const ch of s) n = n * 58n + BigInt(A.indexOf(ch)); let h = n.toString(16); if (h.length % 2) h = '0' + h; let z = 0; while (s[z] === '1') z++; return Buffer.concat([Buffer.alloc(z), n ? Buffer.from(h, 'hex') : Buffer.alloc(0)]); }
await look('devnet', 'https://api.devnet.solana.com', 'DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6').catch((e) => console.log('devnet threw', e.message.slice(0, 200)));
if (0) await look('mainnet', 'https://api.mainnet-beta.solana.com', 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj').catch((e) => console.log('mainnet threw', e.message.slice(0, 200)));
