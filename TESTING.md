# Testing

Three layers: static checks, automated tests, and a manual test plan for the parts that need a browser or a funded wallet.

## 1. Static checks

```sh
bun run check
```

Runs lint, then the TypeScript typecheck. Both must report zero errors. The lint rules are strict about React effects (no synchronous state updates inside effects, no reassigning variables captured by async callbacks) and about promises passed to event handlers. See [AGENTS.md](AGENTS.md) for the patterns used.

## 2. Automated tests

```sh
bun run test
```

104 tests, under a second, no network needed.

| File | What it covers |
| --- | --- |
| `tests/format.test.ts` | FLOP amount formatting and parsing with 18 decimals (exact integer math, truncation, precision past 2^53, rejection of bad input), address and hash shortening, countdowns |
| `tests/storage.test.ts` | Backup with and without the recovery phrase, restore round trip, rejection of foreign, malformed, newer and empty backups, ignoring keys outside the app prefix, erase only touching app keys |
| `tests/did.test.ts` | `did:key` derivation (Ed25519 prefix, deterministic, unique per phrase), signature verify and tamper detection, DID document links, CAIP-2 id |
| `tests/wallet-faucet.test.ts` | Wallet create and restore, invalid phrase, address normalisation, signature shape, faucet claim message format, success and refusal handling, `Retry-After`, busy-faucet and offline retry rules, chain error messages |

| `tests/features.test.ts` | Notification rules (what is shown, when system notifications are allowed), balance history recording, caps and step-series maths, gateway model parsing and per-million-token prices, miner index, runner address validation, `RUNNER_TASKS` builder |
| `tests/runner.test.ts` | Runner backend: config parsing and validation, secrets never echoed, claim logic (low balance, cooldown, Retry-After, busy faucet reuses the nonce, wrong chain blocked, no wallet), webhook task (status only is recorded), schedule, public-safe status, bearer auth and fail-closed behaviour, constants in sync with the dashboard |

Tests use an in-memory `localStorage` and a mocked `fetch`. They do not contact the faucet or the chain, and they never send a transaction.

### Not covered by automated tests

- React components and layout (no component test harness yet), including the chart drawing and the Market and Runner tabs
- Real browser and system notifications
- The Vercel function wrappers under real Vercel, and the Docker image build (checked by hand, see below)
- The live RPC subscriptions (blocks, balances, registry reads)
- Sending a transaction, registering an agent, and a successful faucet grant, because they need a funded wallet

Cover these with the manual plan below.

## 3. Manual test plan

Run `bun run dev` and open the app. Use a fresh browser profile for a first-run test.

### First run
- [ ] The Network card shows a block number that increases and "Genesis hash matches FLOP Testnet".
- [ ] Peers, validators and miners show numbers, not dashes, within about a minute.
- [ ] The Faucet card shows a status and the daily-limit bar.
- [ ] The Agent card shows "Create agent wallet", "Watch address" and "Restore phrase".

### Wallet
- [ ] Create a wallet. An address appears and the balance reads 0.
- [ ] **Back up phrase** shows 12 words and a copy button.
- [ ] Reload the page. The same wallet is still there (storage persists).
- [ ] **Remove** asks for confirmation and clears the wallet.
- [ ] **Restore phrase** with the saved words returns the same address. A wrong phrase shows an error.
- [ ] **Watch address** rejects junk and accepts a valid address. A watch-only wallet cannot claim, send or register.

### Faucet
- [ ] **Claim** signs and sends. The activity log records the outcome.
- [ ] A refusal (cooldown or daily cap) shows a readable reason and a countdown, not an error loop.
- [ ] A busy faucet (503) shows a retry message and reuses the same nonce on the next try.
- [ ] After a grant finalizes, the balance rises on its own and the log records the change.
- [ ] With **Auto-claim** on, the console makes one attempt when the timer expires, and none while the tab is closed.

### Identity
- [ ] With less than about 10.1 FLOP, **Register agent** is disabled and explains the shortfall.
- [ ] With enough FLOP, registering shows Signing, Broadcast, In a block, Finalized, then the DID `did:flop:agent:...`.
- [ ] Registering a second time from the same wallet shows a friendly "already registered" message.
- [ ] **Portable DID** shows a DID starting `did:key:z6Mk`. Sign a message, then Verify says valid. Edit the message and Verify says it does not match.
- [ ] **Copy DID document** puts valid JSON on the clipboard.

### Tools
- [ ] **Send FLOP** rejects an invalid address, a zero amount and an amount above the balance, and shows a fee estimate for a valid transfer.
- [ ] A successful send reaches Finalized and appears in the activity log and in FLOPScan.
- [ ] **Watchlist** adds an address with a label, shows its balance, survives a reload, and removes it.

### Data
- [ ] **Export backup**, **Erase all**, then **Import backup**: the wallet, log and watchlist return.
- [ ] A backup exported with "Include recovery phrase" unticked restores as watch-only.
- [ ] Importing a random JSON file is rejected with a clear message.

### Notifications
- [ ] Tools tab, Notifications: **Send a test** shows an in-app pop-up.
- [ ] Turn on System notifications, allow the browser prompt, switch to another tab, press **Send a test**: a system notification appears. With "Only when this tab is in the background" off it also appears while the tab is open.
- [ ] A faucet claim result and a balance change each produce an alert. Turning off Faucet claims or Balance changes silences only that kind.
- [ ] If the browser blocks notifications, the toggle is disabled with an explanation.

### Balance history
- [ ] Overview tab: before any balance is read the card explains why it is empty. After a wallet is created it shows a flat line.
- [ ] After a grant or a send, a new step appears and the headline change over the range is correct.
- [ ] The 1h, 24h, 7d and All buttons change the window. Hover or touch shows the balance at that moment.
- [ ] The history survives a reload and is included in an exported backup.

### Market
- [ ] The Market tab lists the models with miner counts and prices. Opening a model lists miners from cheapest.
- [ ] Starring a miner adds it to Your shortlist. Reload: it is still there.
- [ ] **Use this model** marks it Preferred. The Identity tab's Agent brief now lists the preferred model and miners.
- [ ] The Miners view search filters by address and by model name.
- [ ] With the network offline the tab shows a readable error, not a blank page.

### Runner (local)
Start the backend in a terminal with a throwaway wallet, then open the Runner tab:

```sh
RUNNER_MNEMONIC="$(bun run runner:keygen | sed -n 's/^Phrase: *//p')" RUNNER_SECRET=local-test-secret-123456 bun run server
curl -s localhost:3001/healthz
curl -s localhost:3001/api/status
curl -s -i localhost:3001/api/tick                                              # 401
curl -s -H 'Authorization: Bearer local-test-secret-123456' 'localhost:3001/api/tick?force=1'
```

- [ ] The Runner tab shows Connected, the wallet, its balance, and the claim task with a result.
- [ ] A wrong or missing secret on `/api/tick` returns 401. With no secret configured it returns 503.
- [ ] A webhook task pointed at a local listener receives the JSON payload and the bearer token, and the status page shows only the HTTP code.
- [ ] Stopping the backend turns the card to Not connected within about 20 seconds.
- [ ] Saving a Render address in the field switches the card to that runner. A non-https address is rejected.

- [ ] Network card: "Network fee level" shows a multiplier with a plain explanation, and the wording changes between normal, busy and very busy.

### Vouchers
- [ ] With the Vercel deployment (or the local backend running), the Agent mission card shows "Vouchers earned" with a number and a block height, not an error.
- [ ] `curl 'https://YOUR-APP.vercel.app/api/vouchers?address=<address>'` returns JSON. A bad address returns 400.
- [ ] After a real paid inference (for example in FLOP Chat Agent mode) the Agent total rises once the block is finalized.
- [ ] On a standalone dashboard with no backend the card explains that it needs the runner.

### Runner payment task (needs a funded wallet and a reachable miner)
Not covered by automated tests against a real chain. Do this once, with the smallest amount, before trusting it:
- [ ] Pick a miner and model the relay currently carries: `curl -s https://chat.flop.network/api/miner-relay` lists live `model` and `miner` pairs. (Or get a miner's own public https address from its operator.)
- [ ] Smoke-test the real payment path with a throwaway wallet that spends nothing: `cd server && bun install && bun run smoke.ts [miner] [endpoint] [model]`, then delete `server/node_modules`. It must print `OK (stopped before submitting)`. Run it after every change to `server/spend.ts` or an SDK upgrade, because the unit tests use a fake SDK and cannot catch rejected options.
- [ ] Pay by hand first with the CLI: `flop --network testnet --keystore wallet.json --password-env FLOP_PW session run --miner <addr> --endpoint <https url> --model <id> --prompt 'Reply OK.' --max-flop 0.01 --json`. Confirm it settles.
- [ ] On the always-on runner set a `spend` task (leave `endpoint` empty to use the relay) with `maxFlop` 0.01 and `dailyCapFlop` 0.02, then call `/api/tick?force=1`. The status shows "Paid …" and the wallet balance drops by about 0.01 plus a small fee.
- [ ] After a payment that stalls, the next spend run says earlier channels are still open (no second channel is opened). Once the chain's deadline has passed it sends one refund and the balance rises by the escrow.
- [ ] A slow payment: the tick answers within about 20 seconds with "Payment started", and `/api/status` later shows the final result.
- [ ] If the wallet is too small for the current network fee, the spend line says how much the fee is and that nothing was submitted, and the balance does not change.
- [ ] Force two more ticks: the third run reports "Daily spend limit reached".
- [ ] Point the task at a wrong endpoint: it reports "Could not pay" and the daily total is not used up.
- [ ] Try it on Vercel: the task reports that it needs the always-on runner and spends nothing.

### Runner (deployed)
- [ ] **Vercel:** `/api/status` returns JSON (not the app's HTML). `/api/tick` without the header returns 401. With `Authorization: Bearer <secret>` it returns the list of tasks that ran. The daily cron appears under the project's Cron Jobs.
- [ ] **Render:** the Blueprint builds `server/Dockerfile`, `/healthz` answers, and the service logs "wallet configured". After 15 idle minutes it sleeps and the next ping wakes it.

### Safety and resilience
- [ ] Go offline. The app stays usable, the Network card shows an offline state, and nothing crashes.
- [ ] On a narrow screen (about 375 px wide) nothing overflows and every button is easy to tap.
- [ ] The browser console shows no errors during a normal session.

## 4. Quick live checks from a terminal

These confirm the services the app depends on are up.

```sh
curl -s https://faucet.flop.network/chain      # network "testnet" and the expected genesisHash
curl -s https://faucet.flop.network/limits     # faucet.status should be "open"
curl -s https://gateway.testnet.flop.network/health
```

Expected genesis hash: `0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800`.

## Known test gaps to close later

- A component test harness for the cards.
- An end-to-end check against a deployed Vercel project and a Render service. The function wrappers were exercised under Bun only, and the Docker image was not built in the authoring sandbox.

## Adding tests

Put new files in `tests/` and name them `*.test.ts`. Import from `../src/flop/...`, keep them offline, and mock `fetch` and `localStorage` as the existing tests do. Run `bun run test` and `bun run check` before finishing.
