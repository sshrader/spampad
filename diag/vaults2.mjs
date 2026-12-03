// Tries the vault addresses a successful devnet launch used, inside SpamPad's own transaction. Simulation only.
import { Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import { Raydium, TxVersion, DEV_API_URLS, LaunchpadConfig, getPdaLaunchpadConfigId, getPdaPlatformVault, getPdaCreatorVault, getPdaPlatformFeeVaultAuth, getPdaCreatorFeeVaultAuth, getPdaLaunchpadAuth } from '@raydium-io/raydium-sdk-v2';
import BN from 'bn.js';
const c = new Connection('https://api.devnet.solana.com', 'confirmed');
const P = (s) => new PublicKey(s), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const prog = P('DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6');
const platform = P('Fa4wFR6927wHqV8jut9XvZgbhW8EmHTT6LyEpcctRsr5'), user = P('Ck4UguLu6njktQ9VXhZtNZo3eDEZ6S8nYkw7eiJtxYZg');
const theirs = { p: P('5HX9i3wagSuTPLgmCd3AmVLgJSQE29ngEHgowke1YYZL'), c: P('AkxpNo21vx2j4nmF37GBWbmDci1unpSEEyNpAiAgrded') };
const ours = { p: getPdaPlatformVault(prog, platform, NATIVE_MINT).publicKey, c: getPdaCreatorVault(prog, user, NATIVE_MINT).publicKey };
console.log('A| platformFeeVaultAuth', getPdaPlatformFeeVaultAuth(prog).publicKey.toBase58(), 'creatorFeeVaultAuth', getPdaCreatorFeeVaultAuth(prog).publicKey.toBase58(), 'poolAuth', getPdaLaunchpadAuth(prog).publicKey.toBase58());
for (const [k, v] of Object.entries(ours)) { const i = await c.getParsedAccountInfo(v); console.log('A| sdk vault', k, v.toBase58(), i.value ? JSON.stringify(i.value.data.parsed?.info?.owner) : 'does not exist'); }
console.log('A| payer balance', (await c.getBalance(user)) / 1e9);
// How were their vaults created?
for (const [k, v] of Object.entries(theirs)) {
  const sigs = await c.getSignaturesForAddress(v, { limit: 1000 }); const first = sigs[sigs.length - 1];
  const t = await c.getTransaction(first.signature, { maxSupportedTransactionVersion: 0 });
  console.log('A| their vault', k, 'uses', sigs.length, 'first', new Date(first.blockTime * 1000).toISOString(), (t?.meta.logMessages || []).filter((l) => /Instruction:/.test(l)).slice(0, 12).join(' / '));
  await wait(500);
}
const configId = getPdaLaunchpadConfigId(prog, NATIVE_MINT, 0, 0).publicKey;
const configInfo = LaunchpadConfig.decode((await c.getAccountInfo(configId)).data);
const raydium = await Raydium.load({ connection: c, owner: user, cluster: 'devnet', urlConfigs: DEV_API_URLS, disableFeatureCheck: true, disableLoadToken: true, blockhashCommitment: 'confirmed' });
const out = await raydium.launchpad.createLaunchpad({ programId: prog, platformId: platform, mintA: Keypair.generate().publicKey, decimals: 6, name: 'SpamPad', symbol: 'SPAMPAD', uri: 'https://trenchos-production.up.railway.app/m/test.json', migrateType: 'cpmm', configId, configInfo, txVersion: TxVersion.V0, slippage: new BN(100), buyAmount: new BN(100000000), createOnly: false });
const tx = out.transactions[0], tables = [];
for (const l of tx.message.addressTableLookups) tables.push((await c.getAddressLookupTable(l.accountKey)).value);
for (const [label, p, cr] of [['sdk vaults', ours.p, ours.c], ['their platform vault', theirs.p, ours.c], ['their creator vault', ours.p, theirs.c], ['both theirs', theirs.p, theirs.c], ['swapped sdk', ours.c, ours.p], ['swapped theirs', theirs.c, theirs.p]]) {
  const m = TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: tables });
  const buy = m.instructions.filter((i) => i.programId.equals(prog)).pop();
  buy.keys[16] = { ...buy.keys[16], pubkey: p }; buy.keys[17] = { ...buy.keys[17], pubkey: cr };
  const sim = await c.simulateTransaction(new VersionedTransaction(m.compileToV0Message(tables)), { sigVerify: false, replaceRecentBlockhash: true });
  console.log('R|', label, JSON.stringify(sim.value.err), (sim.value.logs || []).filter((l) => /AnchorError/.test(l)).join(' ').replace('Program log: ', '').slice(0, 200));
  await wait(700);
}
