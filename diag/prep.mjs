// Lists every devnet account the launch, buy, split and payout touch, so a local validator can copy them.
import fs from 'node:fs';
import BN from 'bn.js';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PUMP_SDK, OnlinePumpSdk } from '@pump-fun/pump-sdk';
import { instructionsFor, shareholdersFor } from '../src/pump.js';
import { user, platform } from './keys.mjs';

(async () => {
  const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
  const online = new OnlinePumpSdk(conn);
  const global = await online.fetchGlobal();
  let feeConfig = null; try { feeConfig = await online.fetchFeeConfig(); } catch (e) { console.log('no fee config', e.message); }
  const keys = new Set(['TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ', 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA']);
  const shareholders = shareholdersFor(user.publicKey.toBase58(), { wallet: platform.publicKey.toBase58(), bps: 100 });
  const mint = Keypair.generate().publicKey;
  for (let i = 0; i < 250; i++) {
    const ixs = await instructionsFor({ global, feeConfig, userKey: user.publicKey, mint, coin: { name: 'x', symbol: 'x', uri: 'x' }, lamports: new BN(1000000), shareholders });
    for (const ix of ixs) { keys.add(ix.programId.toBase58()); for (const k of ix.keys) keys.add(k.pubkey.toBase58()); }
  }
  const add = (k) => { if (!k || k.equals(PublicKey.default)) return; keys.add(k.toBase58()); keys.add(getAssociatedTokenAddressSync(NATIVE_MINT, k, true, TOKEN_PROGRAM_ID).toBase58()); };
  add(global.feeRecipient); (global.feeRecipients || []).forEach(add); (global.reservedFeeRecipients || []).forEach(add); add(global.reservedFeeRecipient); (global.buybackFeeRecipients || []).forEach(add);
  const list = [...keys];
  const flags = [], skip = /^(11111111111111111111111111111111|ComputeBudget|Sysvar|So1111111111|AddressLookupTab|ATokenGPv|TokenkegQ|BPFLoader|NativeLoader)/;
  for (let i = 0; i < list.length; i += 100) {
    const part = list.slice(i, i + 100), infos = await conn.getMultipleAccountsInfo(part.map((k) => new PublicKey(k)));
    infos.forEach((info, j) => {
      if (!info || skip.test(part[j])) return;
      if (info.executable && info.owner.toBase58() === 'BPFLoaderUpgradeab1e11111111111111111111111') flags.push('--clone-upgradeable-program', part[j]);
      else flags.push('--clone', part[j]);
    });
  }
  console.log('copying', flags.length / 2, 'accounts of', list.length);
  fs.writeFileSync('/tmp/clone.txt', flags.join(' '));
})().catch((e) => { console.error(e); process.exit(1); });
