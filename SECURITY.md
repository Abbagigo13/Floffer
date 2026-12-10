# Security

This console manages **test wallets on FLOP Testnet**. Test FLOP has no monetary value, and the project is not built or reviewed for mainnet or real funds. Do not point it at mainnet, and do not put a phrase from a wallet that holds real value into it.

## What the app does and does not do

- The dashboard runs entirely in your browser. There is no account and no analytics.
- It talks to these public services: the FLOP Testnet RPC, the FLOP faucet, the FLOP inference gateway (read-only model list), and the FLOPScan explorer (links only). It also loads fonts from Google Fonts.
- The **runner backend is optional** and covered in its own section below. Without it, nothing leaves your browser except requests to those public services.
- It never sends your recovery phrase anywhere. Signing happens locally; only signatures and public addresses leave the browser.

## Where your secrets live

| Item | Where | Notes |
| --- | --- | --- |
| Recovery phrase | Browser local storage, plain text | Needed so the wallet survives a reload and auto-claim can sign |
| Wallet address, activity log, watchlist, timers | Browser local storage | Not secret, but they identify you |
| Backup file | Wherever you save it | Contains the recovery phrase if you leave "Include recovery phrase" ticked |

**Implication:** anyone who can run script on this page's origin, use your unlocked browser profile, or read the backup file can control the wallet. Local storage is not encrypted.

## The optional runner backend

The runner is a small server you host (Vercel functions, or a Docker service on Render). It exists so a faucet routine and your own agent can keep running while your browser is closed. That requires it to hold a signing key.

| Item | Where | Notes |
| --- | --- | --- |
| `RUNNER_MNEMONIC` | Host environment variable only | Never in the repository, the browser, the status endpoint or logs. Use a dedicated **test** wallet |
| `RUNNER_SECRET` / `CRON_SECRET` | Host environment variable | At least 16 characters. Protects `/api/tick` |
| `AGENT_WEBHOOK_TOKEN` | Host environment variable | Sent only to the agent URL you configured |

**What is protected**
- `/api/tick` requires `Authorization: Bearer <secret>`, compared in constant time. With no secret set it refuses every request, so a missing configuration never leaves it open.
- `/api/status` is public by design (the dashboard reads it) and contains only public onchain facts and task summaries: wallet address, balance, block height, task names, last and next run, and short result lines. It never includes webhook URLs, webhook response bodies, tokens or the phrase.
- Webhook URLs must be `https` (plain `http` only for localhost) and must not contain credentials. They come from your own environment, never from a request, so a caller cannot make the runner contact an address of their choosing.
- The runner checks the RPC's genesis hash before signing and checks the faucet's chain identity before claiming. A mismatch stops the task.
- Claims never loop: after a refusal the runner waits for the faucet's `Retry-After` time, and a claim without a final result is retried with the same nonce.
- Concurrent ticks share one run, and each webhook call times out after 10 seconds.

**The voucher relay**
- `/api/vouchers?address=` is public and read-only. It only accepts a well-formed FLOP address, always calls the same FLOPScan host, refuses redirects, validates the reply, and caches for 30 seconds. It is not an open proxy.

**The payment task (`spend`) moves money**
- It pays a miner an escrow, and a cooperative settlement pays the miner all of it with no refund of unused capacity. Treat every run as a payment.
- Hard limits, enforced by the runner and not just the form: at most 1 FLOP per run and 5 FLOP per UTC day. The amount is counted against the daily limit before the attempt, so a crash cannot exceed it. It is given back only when nothing was opened on chain. A timeout is counted as spent.
- It needs balance for the escrow plus the network fee. Opening a channel can cost several FLOP when the network is busy, so before submitting anything the runner prices the exact transaction and stops if the wallet cannot cover it. It also checks the chain identity before signing.
- With no endpoint set, session traffic goes through FLOP Chat's hosted relay (`chat.flop.network`), through a loopback forwarder inside the runner that carries one miner and one path shape only and never forwards cookies or origin headers. You are trusting that relay to deliver your requests honestly. It cannot take more than the escrow you set, but it can refuse service or change without notice. If you give a miner's own https endpoint instead, you trust that miner's server.
- Pay only miners you trust, and check the address on FLOPScan.
- It has not been tested with real funds. Start with the smallest amount.
- The prompt, the miner's reply and the endpoint address are never shown in the public status.

**Limitations**
- Anyone who can read your host's environment variables can control the runner wallet. Use a wallet that only ever holds test FLOP.
- The wallet address and balance are visible to anyone who knows the status URL. Onchain data is public anyway, but it links the URL to the wallet.
- The secret is a shared password sent in a header. Always use the https address.
- Free hosting trade-offs: Render's free plan has no persistent disk and sleeps, so run history resets; Vercel's free cron is daily. Neither is a security issue, but a restart makes the runner forget its last claim time and it may make one extra faucet request, which the faucet refuses.
- Third-party schedulers you add (for example cron-job.org) will hold your `RUNNER_SECRET` in their request settings. Use a secret you can rotate.
- Your own agent receives the runner wallet address and balance at the URL you set. Only point it at an endpoint you control.

## Notifications and local data

- Notification settings, balance history, the market shortlist and the runner address are stored in local storage with the rest of the app's data and included in backups.
- System notifications show short text such as "Balance up 1 FLOP". They do not include your phrase or keys. Anyone looking at your screen or lock screen can read them, so switch them off on shared devices.

## Safe-use rules

1. Use a dedicated test wallet. Never reuse a phrase that exists on another network.
2. Treat the backup file like a password. Untick "Include recovery phrase" if you only want settings and the watchlist.
3. Use a private browser profile, and do not install untrusted extensions in it.
4. Only import backups you exported yourself. A backup is checked for format, but its contents are trusted as yours.
5. Do not paste your phrase into chat, tickets or other tools. The console never needs it pasted anywhere except its own restore box.
6. Use **Remove** in the Your agent card (or **Erase all** in the Data tab) on shared machines.

## Protections built in

- **Chain identity checks.** Before the console signs a faucet claim, it confirms the faucet reports FLOP Testnet's genesis hash. Before it signs a transaction (send, register), it confirms the connected RPC reports the same genesis hash. On a mismatch nothing is signed.
- **Domain-separated claims.** The faucet claim message includes the genesis hash, so a signature for another network is not valid here.
- **No retry loops.** Auto-claim makes at most one attempt per allowed window. After a refusal it waits for the faucet's `Retry-After` time. A claim that did not reach a final result is retried with the same nonce, so it cannot pay twice.
- **Input validation.** Addresses are decoded and re-encoded before use, amounts are parsed with exact integer math (no floating point), and amounts above the wallet balance are blocked before signing.
- **Output safety.** All text from the faucet, RPC and chain is rendered as plain text. The app uses no raw HTML injection, no `eval`, and opens external links with `noopener noreferrer`.
- **Scoped storage.** Backup, restore and erase only touch keys that start with `flop-agent-`, and restore ignores any other key in a file.

## Known limitations

- **Plain-text phrase storage** (above). A passphrase-encrypted vault is a good future improvement.
- **The RPC is trusted for chain data.** A malicious RPC could lie about balances or genesis hash. The app uses the official public endpoint; the FLOP docs tell you to confirm block zero independently if you doubt it.
- **Browser storage can be cleared** by the browser or by you. Keep a backup. "Protect storage" asks the browser not to evict it but cannot guarantee it.
- **Auto-claim only runs while the tab is open.**
- **Registration stake** (about 10 FLOP) is inferred from existing agents, not a published constant. The chain rejects a stake that is too low.
- **Third-party code.** The console depends on npm packages (notably polkadot-js). Keep dependencies updated and review lockfile changes.
- **Gateway data is trusted for display.** Model names, prices and miner addresses come from the public gateway. A bad entry could mislead your choice of miner; check an address on FLOPScan before relying on it. The console never sends funds to a miner on its own.

## Reporting a vulnerability

Please report security issues privately to the maintainer of this project rather than in a public issue. Include steps to reproduce, the browser, and what an attacker could gain. Do not include real recovery phrases in a report.

If you believe a **FLOP Network** component (RPC, faucet, runtime) is vulnerable, report it through Flop Labs' own channels, not here.

## Third-party miner catalog

Optionally the runner asks the community miner catalog (flop-catalog.firstset.xyz) which miners are ready and where they answer. The catalog can only name an address and a web address. It cannot move funds: payments are channels on chain that only the named miner can settle, the FLOP SDK verifies the miner's identity, and the runner refuses any endpoint that is not plain https on a public hostname. A bad or hostile listing can waste one small payment (the deposit and a fee) at worst.

## Recovering stuck payment channels

If a miner never answers, the escrow stays reserved until the chain's own deadline. The runner then sends the chain's public refund calls (`timeout` or `expireForceOpen`) for channels this wallet opened itself. They only return escrow to the wallet and cost a normal network fee. Nothing else is signed, and no channel is touched before its deadline.

## Faucet tricks and third-party snippets

Guides circulate that ask you to export your wallet and identity key into a keystore file, upload it to a third-party page and paste a snippet into the FLOP Chat developer console. Do not do this. Code pasted into that console runs with full access to that site (its passkey wallet, gateway keys and saved chats), the page serving it can change at any time, and the keystore is your signing key. The faucet only accepts browser claims from chat.flop.network, so this app cannot claim from your browser either: use the always-on runner or FLOP Chat's own claim. Rapid polling also works against limits the faucet applies on purpose.
