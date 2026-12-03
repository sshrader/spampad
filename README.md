# SpamPad

Launch **1 to 3 coins at once** on **Raydium LaunchLab**, from your own wallet. One wallet approval covers the batch; each coin succeeds or fails on its own.

Status: first build. **Not yet run against a live network.** Test on devnet before mainnet.

## Run

    npm install
    npm run build     # bundles src/launch.js into dist/launch.js
    npm start         # http://localhost:3000
    npm test          # server tests, no packages needed

## Settings (environment variables)

| Name | Meaning |
|---|---|
| `CLUSTER` | `mainnet`, anything else is devnet |
| `RPC_URL` | private mainnet RPC, kept on the server |
| `DEVNET_RPC_URL` | optional devnet RPC for the server |
| `PUBLIC_URL` | the site's https address, used in coin metadata |
| `DATA_DIR` | where launches, images and metadata are kept (`/data` if present) |
| `PLATFORM_ID` | SpamPad's own LaunchLab platform account (create it on `/admin`) |
| `FOUNDER_WALLET` | its mainnet launches open GMGN |
| `ADMIN_TOKEN` | password for `/admin` |
| `TOKEN_CA`, `BLOCKED_WORDS` | optional |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | turn on AI ideas with Cloudflare Workers AI (free daily allowance) |
| `OPENAI_API_KEY` | turns on AI ideas with OpenAI, used only if the Cloudflare pair is not set |
| `CLOUDFLARE_TEXT_MODEL`, `CLOUDFLARE_IMAGE_MODEL` | default Llama 3.3 70B (fast) and FLUX.1 schnell |
| `AI_DAILY_IDEAS`, `AI_DAILY_LOGOS` | site-wide daily caps, default 300 and 100 |
| `AI_TEXT_MODEL`, `AI_IMAGE_MODEL` | OpenAI models, default `gpt-6-luna` and `gpt-image-2.5-flare` |

## Fees

LaunchLab charges a protocol fee, a platform fee and a creator fee on each trade. Without `PLATFORM_ID`, launches use Raydium's own platform and SpamPad earns nothing. To earn the platform fee, connect your wallet on `/admin`, press **Create platform** (once per network), set `PLATFORM_ID` to the address shown and restart. Creator fees collect in one SOL vault per creator wallet and are claimed on the Creator Fees tab.

## How a batch works

1. The wallet signs a free sign-in message; the server opens a launch session for up to 3 coins.
2. Each coin's image and details are saved.
3. The browser builds each launch with the Raydium SDK and checks it (`src/guard.js`): only this coin, this platform, and no more SOL than the first buy.
4. Every launch is dry run, then the wallet approves them all together.
5. The server reads each launch from the chain before listing it.
