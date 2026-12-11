# FLOP Testnet Agent Console

> Built with Arc Studio

Project memory for people and AI agents extending this app. Read this before changing code.

## What this app is

A browser dashboard for running an AI agent on **FLOP Testnet**: agent wallet, faucet claims (manual and auto), onchain agent identity (`did:flop`), portable `did:key`, send FLOP, watchlist, notifications, balance history chart, an inference market browser (models and miners from the gateway), live network and faucet status, a copyable agent brief, and an optional **runner backend** that works while the browser is closed. Dashboard state is saved in the browser's local storage; the runner has its own small state. See [README.md](README.md) for the user view, [SECURITY.md](SECURITY.md) and [TESTING.md](TESTING.md).

## Chain facts (FLOP Testnet)

- Substrate chain, **not EVM**. Nothing here uses Arc, USDC, wagmi or contracts. The scaffold's wagmi and ConnectKit providers in `src/main.tsx` are unused by the FLOP features and can be ignored.
- RPC `wss://testnet.flop.network` (HTTP `https://testnet.flop.network`). SS58 prefix 42, 18 decimals, token FLOP.
- Genesis `0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800`. CAIP-2 `polkadot:918abd58fb16306b30ef3886514cfaeb`.
- Faucet `https://faucet.flop.network`: `GET /chain`, `GET /limits`, `GET /health`, `POST /v1/testnet/agent-claims`.
- Faucet claim: sr25519-sign the UTF-8 text `flop-faucet-agent/v1|<genesis>|<address>|<nonce>`, POST `{address, nonce, signature}`. Same nonce is idempotent; use a new nonce only after a final result.
- Agent identity pallet: `agentIdentity.registerAgent(name, agentType, capabilities, endpoints, metadataUri, stake)`. Observed stake is 10 FLOP (inferred, not a published constant). DID is `did:flop:agent:<agentId>`; the onchain `did.didString` field is a truncated display string, so build the DID from `agentId`.
- Explorer `https://testnet.flopscan.io` (`/account/<address>`, `/blocks`, `/transactions`).
- Source of truth for endpoints and rules: https://flop.network/llms.txt and https://docs.flop.network. These change often; re-check before relying on them.

## Layout

```
src/
  App.tsx                 composition root, tabs, balance-change logging
  flop/
    config.ts             all chain constants and explorer URL helpers
    chain.ts              shared lazy polkadot-js connection, useFlopChain, useAccount
    faucet.ts             useFaucet (poll /limits and /chain), claim message, postAgentClaim
    wallet.ts             create / restore / watch, address normalisation, signing
    useAgent.ts           wallet state, signer, claim flow, auto-claim, activity log
    did.ts                did:key (Ed25519) derivation, DID document, sign and verify
    identity.ts           registry reads (useOnchainAgents), capability and type lists
    tx.ts                 useTx (sign, follow to finalization, decode errors), describeTxError
    watchlist.ts          persisted address list with live balances
    storage.ts            localStorage helpers, backup, restore, reset, health
    format.ts             FLOP formatting and parsing (bigint), shorteners
    notify.ts             notification prefs, toasts, system notifications (pure rules are exported)
    history.ts            balance history storage and step-series builder for the chart
    market.ts             gateway /v1/models parser, miner index, prices, shortlist
    runner.ts             runner status hook, runner URL validation, RUNNER_TASKS builder
  components/             one file per card (AgentCard, NetworkCard, FaucetCard, ...)
server/                   runner backend (self-contained, no imports from src/)
  flop.ts                 network constants + amount helpers (kept in sync by a test)
  config.ts               RUNNER_TASKS parsing and validation, env loading
  chain.ts                RPC client and sr25519 signer (lazy polkadot-js)
  core.ts                 Runner: tasks, schedule, claim, webhook and spend logic, public status
  vouchers.ts             FLOPScan voucher relay (parse, validate, sum by source)
  relay.ts                FLOP Chat miner relay: route list + loopback forwarder (so the SDK's signed paths stay `/session/*`)
  spend.ts                pays a named miner via @flop-labs/sdk runDirectSession (optional install, Docker only)
  http.ts                 status, tick (bearer auth), health handlers (Web Request/Response)
  instance.ts             singleton runner, optional file state store
  index.ts                always-on server (node:http) with a 30s scheduler
  keygen.ts, Dockerfile, package.json
api/                      Vercel functions: status.ts, tick.ts (thin wrappers over server/http.ts)
vercel.json, render.yaml  deployment config (Vercel rewrites + daily cron; Render Docker blueprint)
tests/                    bun tests (offline)
```

## Persistence

Everything is in `localStorage` under the prefix `flop-agent-` (wallet, log, claim timers, auto-claim flag, watchlist, tab, last balance, notification prefs, balance history per address, market shortlist, runner address). Backup, restore and erase operate on that prefix only. Add new keys to `KEYS` in `src/flop/storage.ts` and keep the prefix so backups include them. Bump a key's `-vN` suffix when its shape changes incompatibly.

## Runner backend

- **One logic, two hosts.** `server/core.ts` is host-agnostic. `server/index.ts` runs it always-on (Render, local). `api/*.ts` runs it per request on Vercel. Handlers use Web `Request`/`Response` only, never `Bun.*`.
- **Imports use `.js` extensions** (`./core.js`) so Vercel's Node ESM runtime resolves them. TypeScript and Bun map them back to `.ts`.
- **Self-contained.** `server/` must not import from `src/` (the Docker image and functions deploy without it). `tests/runner.test.ts` checks the duplicated constants match.
- **Tasks:** `claim` (faucet claim when balance is low and faucet is open, honours Retry-After, reuses the nonce after a non-final result), `webhook` (POST wallet, balance and heads to the owner's agent URL) and `spend` (pay one named miner an escrow through the SDK's direct compute-channel session). Add a task type in `config.ts` (validation), `core.ts` (execution) and `src/flop/runner.ts` (form builder).
- **Minimum deposit:** miners enforce their own minimum escrow (0.5 to 0.9 FLOP seen on 7 Dec; the relay list shows `minEscrowRaw`). A smaller escrow gets a channel that the miner may acknowledge but never serves, which then waits out the chain deadline. Set `maxFlop` at or above the miner's stated minimum.
- **Hosting:** Vercel serves the dashboard and a serverless runner (claims, status; no payments). The always-on runner (payments, background work) runs from `server/Dockerfile` on Render (`render.yaml`) or Railway (`railway.json`). Run only one always-on runner per wallet. Give it a volume at `/app/data` so the daily spend counter survives restarts.
- **Opening a channel:** the default is `via: offer`: the runner only opens against a live signed offer from the miner (listed at `mailbox.testnet.flop.network/api/session-offers`). It is immediate and cheap. `force` asks the miner to acknowledge within about 600 blocks, and a miner that ignores it leaves a `PendingAck` channel that blocks every other payment until the runner refunds it. On 10 Dec one miner with no offers caused exactly that loop for hours, so `force` and `auto` are opt-in per task (`via`).
- **Concurrency:** up to `MAX_OPEN_CHANNELS` (3) payment channels may be open at once. A silent miner keeps its channel (and slot) until the chain's deadline, which is the offer's `maxDuration` (3,600 blocks, over an hour, for many catalog miners), and blocking every payment on it stalled spending for hours on 11 Dec. Payments still being opened count against the wallet reserve, a miner that opened a channel and did not finish is left alone for 2 hours, and recovery runs at most every 2 minutes.
- **Async claims:** when `GET /chain` reports `asyncClaims: true`, claims are sent with `"async": true`. A `202` carries a `receipt` (a bearer token for that one request; never log it, never expose it in status). The runner keeps the receipt and the nonce, waits the `Retry-After`, then polls `GET /v1/testnet/agent-claims/status` with `Authorization: Bearer <receipt>`: `200 included|finalized` is success, `202` still queued, `502 transfer_failed` is final and unpaid (next request uses a new nonce), anything else (expired receipt) repeats the same request with the same nonce. Without the async lane the faucet answers `503 faucet_busy` whenever its queue is full, which is what blocked claims for days.
- **Refill size:** on 11 Dec the faucet pays 2x what the wallet spent on finalized inference since its last grant, at least 10 FLOP and up to 1,000 FLOP per 24 hours (`refillSpendMultiplier`, `rolling24HourCapFlop` in `/limits`), and needs at least `minimumRefillSpendFlop` (0.425) spent. Spending more therefore buys a bigger refill. Set the claim task's `claimBelowFlop` very high so it claims whenever the 24 hour window is open even if the wallet still holds more than 10 FLOP.
- **Catalog source:** a spend task with `"source": "catalog"` (and no `miner`/`endpoint`) asks `https://flop-catalog.firstset.xyz/v1/pick` for ready miners that serve the model and list a minimum deposit within the payment (`n` is at most 10 per call). For each candidate it runs the same free checks as everywhere else (free slot via `capacity.ts`, a live signed offer via the SDK) and pays the first that passes, trying up to 8 per run. On 10 Dec `qwen/qwen3-14b` had 15 of 27 sampled miners with both a free slot and a live offer, while `qwen/qwen3-4b` was crowded. Origins from the catalog are checked (`isSafeOrigin`: https, a real hostname, no credentials, path or private addresses). The catalog is a hint only: the chain decides who is paid and the SDK verifies the miner.
- **Wallet reserve:** a spend task can leave out `dailyCapFlop` and set `keepFlop` (at least 0.5 when there is no daily limit) so the wallet itself is the brake: it pays while `balance >= payment + keepFlop` and waits for the faucet refill otherwise. Any payment in flight blocks every other spend task, so concurrent tasks cannot overshoot the reserve. With neither set, the old default (daily limit of twice the payment) applies.
- **Miner slots:** each miner takes only `cap / rate` channels at once (4 for the miners seen on 8 Dec) and a slot is held until its reservation lapses (about 1,200 blocks after the open), settled or not. Many agents compete for the same few slots. Before opening, `server/capacity.ts` mirrors the chain's rule (`readCapacityState`, `evaluateCapacity`) and skips a full miner for free, remembering when its next slot opens. Poll often (spend tasks can use `everyMinutes: 1`): the checks are reads and cost nothing, and repeated identical log lines only refresh the time.
- **Miner capacity:** a miner's channel capacity can be fully reserved (`MinerCapacityFullyReserved`, D-0542). The chain rejects the open, so nothing is paid, but the failed transaction still costs a fee. A spend task with no `endpoint` and no `miner` picks live miners from FLOP Chat's relay list (`/api/miner-relay`, filtered by model and by `minEscrowRaw` <= the payment) and moves to the next one on a miner-specific failure. A miner that refuses is skipped for 30 minutes, direct endpoints included. The relay list is volatile (it can be empty for minutes), in which case the run is skipped at no cost.
- **Voucher units:** voucher amounts use FLOP's 18 decimals. 500,000,000,000,000,000 raw units is 0.5 voucher, which matches the 0.5 FLOP paid in the settled session. The dashboard shows the decimal value with the raw units on hover. How vouchers convert at mainnet is not fixed (agent allocation is pro rata to compute bought in settled sessions, and the ratio floats), so treat the count as a record, not a price.
- **Stuck channels:** a payment can stall after the channel opens (a silent miner). Before every spend the runner counts this wallet's open channels (`openChannelCount`). If any exist it refunds the ones whose chain deadlines passed (`recoverStuckChannels`: `expireForceOpen` after the ack window, `timeout` after max duration, fee-only calls found through the wallet's own force-open events) and skips opening a new one while any remain. A slow payment is not abandoned: the tick answers after about 20 s and the SDK keeps waiting in the background (up to 40 min, enough for its own refund wait).
- **Claim backoff:** a busy faucet (5xx) or unreachable network is retried with the same nonce after 1, 2, 4, 8, 16 then 30 minutes (`backoffSeconds`), reset by any final answer. A refusal that carries `Retry-After` always wins.
- **Fee level in the UI:** the Network card shows `transactionPayment.nextFeeMultiplier` (1x normal). Above ~20x a starter wallet cannot open a payment channel.
- **Spend task rules (money moves here, keep these):** per-run cap 1 FLOP and daily cap 5 FLOP (`config.ts`); the amount is committed to the daily total *before* the attempt; it is released only when the failure happened before any channel opened; a timeout counts as spent; balance must cover the escrow plus a fee reserve; genesis is checked first; the prompt, reply and miner endpoint never appear in the public status. The SDK is imported with a computed specifier so Vercel does not bundle it; on Vercel the task reports that it needs the Docker runner. **Reaching miners:** with no `endpoint` the runner lists live routes at `https://chat.flop.network/api/miner-relay`, starts a 127.0.0.1 forwarder that maps `/session/<name>` to `/api/miner-session/<miner>/session/<name>` (the SDK signs the request path, so the prefix cannot live in the URL), and passes `indexerUrl` = the testnet mailbox. This relies on Flop's hosted chat relay, which is not a documented API and may change or rate-limit. Errors that name a channel or say the outcome is unknown count as spent, except a node rejection for fees (code 10xx in the error `cause`), which is certain: nothing was submitted (`classifySdkError`). **Fees are the real gate:** opening a channel (`computeChannel.forceOpen`) costs several times a transfer and scales with the network's congestion multiplier (`transactionPayment.nextFeeMultiplier`, 81x on 4 Dec: 2.6-6.5 FLOP, 1.6 FLOP later that day). `beforeOpen` prices the exact call with `paymentInfo` and refuses cleanly with a plain message when the wallet cannot cover escrow + fee + 20% (`affordabilityProblem`). Live check done: routes listed, `/session/info` answers 401 with a challenge through the forwarder, and an unfunded wallet got as far as the on-chain offer open. **Not yet verified with a funded wallet**: do the manual test in TESTING.md before relying on it.
- **Auth:** `/api/tick` needs `Authorization: Bearer <RUNNER_SECRET or CRON_SECRET>`, constant-time compared, fails closed. `/api/status` is public and secret-free: never add webhook URLs, response bodies, tokens or the phrase to it.
- **Schedule limits (document honestly):** Vercel Hobby cron runs at most daily; free Render sleeps after ~15 min and has no persistent disk. External pingers (cron-job.org) calling `/api/tick` fix both.
- **Dev:** `bun run server` on :3001. Vite proxies `/api` and `/healthz` to it.

## Conventions

- Money is `bigint` in raw 18-decimal units. Use `formatFlop` and `parseFlop`; never `Number` or `parseFloat` for balances or amounts.
- Read constants from `src/flop/config.ts`. Do not type RPC URLs, hashes or addresses elsewhere.
- Load polkadot-js lazily (`getApi()` and dynamic imports) to keep first paint light.
- Every signing path must check the genesis hash first (`useTx` and the faucet claim flow already do). Keep that.
- UI: Arc Dark tokens live in `src/index.css`; reuse `.card`, `.inner`, `.label`, `.btn-primary`, `.btn-ghost`, and the `Card`, `Stat`, `Dot`, `CopyButton`, `TxStatus` helpers in `src/components/ui.tsx`. Tap targets are at least 44px. No emojis.
- Keep components small. One card per file.

## Lint rules that bite (write code this way from the start)

- No synchronous `setState` in an effect body. Derive values instead, or key async results by input (see `useAccount`, `useOnchainAgents`).
- Do not reassign variables captured by async callbacks. Use a control object: `const ctl = { cancelled: false }`.
- Handlers must not return promises: `onClick={() => void doThing()}`, `setInterval(() => void load(), ms)`.
- No `String(x)` on unknown values; narrow first (see `str` in `identity.ts`).
- `async` functions need an `await`; return `Promise.resolve(...)` otherwise.

## Commands

```sh
bun install
bun run dev        # dev server on :5173
bun run check      # lint + typecheck (run after every change)
bun run test       # offline unit tests
bun run server     # runner backend on :3001
bun run build      # vite build (do not leave dist/ behind)
```

## Decisions and non-goals

- **No multi-wallet fleet.** FLOP scores wallets under common control as one participant, so splitting activity earns nothing. The watchlist is read-only by design.
- **Backend is optional.** The dashboard works alone. The runner holds a signing phrase in a host environment variable, so it is for test wallets only.
- **Vouchers are read through the backend.** FLOPScan's `/api/accounts/<address>/vouchers` has no CORS, so `server/vouchers.ts` relays it at `/api/vouchers` (fixed upstream, strict address check, 30 s cache, strict response validation). Show finalized values only and never fake a number.
- **Testnet only.** No mainnet config, RPC or deploy steps.
- **Recovery phrase is stored in plain text** in local storage (documented in SECURITY.md). If you add encryption, keep backup and restore working and update the docs.

## Ideas not built yet

Passphrase-encrypted vault; component tests; paying a miner from the runner (needs the compute-channel flow, not public yet); runner task for sending FLOP; per-task webhook payload customisation.

## Things to never do

- Never log, print, or send a recovery phrase, and never put one in a URL (shared links mirror paths and queries).
- Never hardcode a fake balance, hash, address or voucher count.
- Never add a retry loop around faucet refusals. Respect `Retry-After`.
- Share links: use `buildShareLink()` from `src/lib/share.ts`, keep `installShareSync()` in `src/main.tsx`, and never place secrets in the path or query.
