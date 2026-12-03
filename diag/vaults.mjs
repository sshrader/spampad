// Works out which fee vault addresses the devnet program really uses.
import { Connection, PublicKey } from '@solana/web3.js';
const c = new Connection('https://api.devnet.solana.com', 'confirmed');
const P = (s) => new PublicKey(s);
const prog = P('DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6'), sol = P('So11111111111111111111111111111111111111112');
const tok = P('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), ata = P('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const platform = P('Fa4wFR6927wHqV8jut9XvZgbhW8EmHTT6LyEpcctRsr5'), creator = P('Ck4UguLu6njktQ9VXhZtNZo3eDEZ6S8nYkw7eiJtxYZg');
const config = P('7ZR4zD7PYfY2XxoG1Gxcy2EgEeGYrpxrwzPuwdUBssEt'), pool = P('pmqvy41PYgFYwQ2UyV9HhvM6mHwNMadHAoHqLKXCYiQ'), mint = P('2HJFscw4vBfbw2FfZad7gDwzVKVAubGu4Sm4ryUnbNpB');
const want = { platformVault: '5HX9i3wagSuTPLgmCd3AmVLgJSQE29ngEHgowke1YYZL', creatorVault: 'AkxpNo21vx2j4nmF37GBWbmDci1unpSEEyNpAiAgrded' };
for (const [k, v] of Object.entries(want)) {
  const i = await c.getParsedAccountInfo(P(v));
  console.log('V|', k, v, i.value ? 'owner ' + i.value.owner.toBase58() + ' ' + JSON.stringify(i.value.data.parsed ? i.value.data.parsed.info : i.value.data.length) : 'missing');
}
const names = { platform, creator, config, pool, mint, sol, claim: P('Ei7WREhfwQffoAekvAcdy8qpXukzHqaMQa55mtiin4HG') };
for (const s of ['platform_fee_vault_auth_seed', 'creator_fee_vault_auth_seed', 'vault_auth_seed']) names[s] = PublicKey.findProgramAddressSync([Buffer.from(s)], prog)[0];
const find = (addr) => Object.entries(want).find(([, v]) => v === addr.toBase58());
const keys = Object.entries(names);
for (const [an, a] of keys) {
  for (const [bn, b] of keys) {
    const tries = { ['pda[' + an + ',' + bn + ']']: [a.toBuffer(), b.toBuffer()] };
    for (const s of ['platform_vault', 'creator_vault', 'platform_fee_vault', 'creator_fee_vault', 'pool_vault', 'fee_vault']) tries['pda[' + s + ',' + an + ',' + bn + ']'] = [Buffer.from(s), a.toBuffer(), b.toBuffer()];
    for (const [label, seeds] of Object.entries(tries)) { const h = find(PublicKey.findProgramAddressSync(seeds, prog)[0]); if (h) console.log('M|', h[0], '=', label); }
    const h = find(PublicKey.findProgramAddressSync([a.toBuffer(), tok.toBuffer(), b.toBuffer()], ata)[0]);
    if (h) console.log('M|', h[0], '= ata(owner ' + an + ', mint ' + bn + ')');
  }
}
console.log('V| done');
