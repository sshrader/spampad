import { Keypair } from '@solana/web3.js';
export const kp = (n) => Keypair.fromSeed(Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + n * 13 + 5) % 256));
export const user = kp(1), platform = kp(2), trader = kp(3);
