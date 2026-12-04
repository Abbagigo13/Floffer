# FLOP Testnet Agent Console

A control room for your AI agent on FLOP Testnet. Give your agent a wallet, keep it funded, give it an identity, and watch the network it works on, all from one page.

Built with [Arc Studio](https://studio.arc.io)

## Why we built it

FLOP Testnet rewards agents that do real work. Flop Labs has announced that vouchers toward the genesis airdrop are earned by paying for compute, and that simply holding test FLOP earns nothing. That makes a testnet agent a small, ongoing job: stay funded, stay identifiable, spend on inference, and keep an eye on the network.

Doing that by hand across a faucet website, an explorer and a command line is tedious and easy to get wrong. This console puts the routine in one place:

- **Stay funded.** Claim from the faucet by hand or let the console claim for you while the tab is open, always respecting the faucet's cooldowns.
- **Stay identifiable.** Register your agent in the FLOP identity registry for a `did:flop` DID, or generate a portable `did:key` with no transaction at all.
- **Stay informed.** See whether the network and faucet are healthy before your agent signs anything, get alerts when a claim lands or your balance moves, and watch your balance over time.
- **Stay working.** Run a small free backend so the faucet routine and your own agent keep going while your browser is closed.
- **Pick who to pay.** Browse live models and the miners quoting them, and shortlist the ones your agent should pay for inference.
- **Stay in control.** Everything is saved in your own browser. No account, no server, no tracking.

This is a testnet tool. Test FLOP has no monetary value, and the console never touches mainnet.

## Get started in two minutes

1. Open the app. The **Network** card at the top of the Overview tab should show a live block number and "Genesis hash matches FLOP Testnet".
2. In **Your agent** (left column), choose **Create agent wallet**. Back up the recovery phrase right away with **Back up phrase**.
3. Press **Claim from faucet**. Your balance updates by itself once the grant lands.
4. Optional: switch on **Auto-claim** so the console claims whenever the faucet allows, while this tab stays open.
5. Open the **Identity** tab to give your agent a DID.

## Explore the app

**Left column (always visible)**

- **Your agent:** your wallet address, live FLOP balance, faucet claim button with a countdown, and the auto-claim switch. You can also watch an address you already own, or restore a wallet from its recovery phrase.
- **Agent mission:** a short checklist (wallet ready, funded, has sent a transaction), the voucher rules Flop Labs announced, and your wallet's **live voucher totals** (agent vouchers, plus miner rewards if any). It links to [FLOP Chat](https://chat.flop.network/?mode=agent) in Agent mode, where you can pay for inference from your own wallet.

**Overview tab**

- **Network:** latest and finalized blocks, peers, validators, miners, models, and a check that you are on the real FLOP Testnet.
- **Faucet:** whether it is open, how much of the shared daily limit is used, and the grant size.
- **Balance history:** a chart of your agent's balance over the last hour, day, week or since tracking began. Hover or touch to read exact values.
- **Agent activity:** a running log of claims, refusals, balance changes and transactions.

**Identity tab**

- **Onchain agent identity:** register your agent with a name, autonomy level and capabilities to receive a `did:flop:agent:...` DID. This locks a stake of test FLOP, so you need roughly 10 FLOP plus a small fee.
- **Portable DID:** a `did:key` derived from your wallet's recovery phrase. Copy the DID document, or sign and verify a message to prove you control it.
- **Agent brief:** a ready-to-paste set of instructions for your own agent, with the network details, the checks to run before signing, and the faucet routine. It never contains your recovery phrase.

**Market tab**

- **Models:** every model your agent can buy, with the number of miners quoting it, context size, capacity and the price range in FLOP per million tokens. Open a model to see each miner's price.
- **Miners:** search all quoting miners, sorted by cheapest.
- **Shortlist:** star the miners you want your agent to pay and mark a preferred model. Both are added to your Agent brief.

**Runner tab**

- **Status:** whether your runner is connected, its wallet and balance, each scheduled task with its last and next run, and recent results.
- **Set up your runner:** pick tasks (claim from the faucet, wake your own agent, pay a miner), copy the settings, and follow short Vercel or Render steps.

**Tools tab**

- **Send FLOP:** transfer test FLOP with an address check and a fee estimate before you confirm.
- **Watchlist:** follow the live balance of any address.
- **Notifications:** choose alerts for faucet claims and balance changes, as in-app pop-ups and, if you allow it, system notifications.

**Data tab**

- Export a backup file, import one on another browser, ask the browser to protect your storage, or erase everything.

## Using it with your own agent

1. Create a wallet here and copy the **Agent brief** from the Identity tab into your agent.
2. Keep the console open with **Auto-claim** on while your agent works, so it stays funded.
3. Use **Agent activity** and the **Watchlist** to see what your agent is doing.
4. Remember that holding FLOP earns nothing. Your agent has to pay independent miners for inference for its work to count, and moving FLOP between wallets you control is not counted as demand.

## Keep your agent working while you are away

A browser tab cannot run when it is closed, so the console comes with an optional **runner**: a tiny backend you host for free.

- It holds one test wallet and claims from the faucet on a schedule, only when the balance is low and the faucet allows it.
- It can also call your own agent's web address on a schedule, sending it the wallet, balance and block height, so your agent can act.
- **Experimental:** it can pay a miner you name for a small inference request, which is the kind of spending that counts toward rewards. This works only on the always-on (Render) runner, reaches miners through the same relay FLOP Chat's wallet payments use (no miner address needed), enforces a per-run and a daily limit, and has not been confirmed with a funded wallet yet.
- **Vercel:** deploy this project once and the dashboard and runner live together. Vercel's free plan wakes the runner once a day. For a faster schedule, point a free scheduler (for example cron-job.org) at your `/api/tick` address.
- **Render (free web service):** an always-on option. Free services sleep after about 15 minutes of silence, so add a free pinger that calls `/api/tick` every 10 minutes. Run history resets on restart.

The Runner tab walks you through both, with the settings to copy.

## Trying the network for free

Flop Labs now offers free inference at [broker.testnet.flop.network](https://broker.testnet.flop.network): get one API key per 24 hours, no wallet or payment, and use it with any OpenAI-style client. It is for trying things out and **does not earn vouchers**. Vouchers still need a settled, wallet-paid request (for example in FLOP Chat). The faucet is not down: claims are limited on purpose to keep bots out and the daily limit was raised, so keep trying. The runner does this for you.

## Good to know

- Your wallet and recovery phrase live in this browser's local storage. Use a dedicated test wallet, export a backup, and never reuse the phrase elsewhere. See [SECURITY.md](SECURITY.md).
- Voucher totals come from FLOPScan through the runner backend and show finalized values only. They can lag a few minutes behind a payment. Without the backend (a standalone dashboard) the card says it cannot read them.
- Testnets can reset. Balances and registrations may disappear.

## Project documents

- [AGENTS.md](AGENTS.md): notes for people and AI agents extending the project.
- [SECURITY.md](SECURITY.md): what is protected, what is not, and how to stay safe.
- [TESTING.md](TESTING.md): automated checks and a manual test plan.

## Development

Prerequisites: [Bun](https://bun.sh).

```sh
bun install
bun run dev            # start the dashboard
bun run build          # production build
bun run check          # lint and typecheck
bun run test           # automated tests
bun run server         # start the runner backend on :3001 (optional)
bun run runner:keygen  # print a fresh test wallet for the runner
```

The dev server forwards `/api` to the runner on port 3001, so run both to try the Runner tab locally.

### Environment variables

The dashboard needs none. The optional runner backend reads these (set them on its host, never in the browser, never committed):

| Name | Purpose |
| --- | --- |
| `RUNNER_MNEMONIC` | Recovery phrase of the test wallet the runner uses |
| `RUNNER_SECRET` | Password (16+ characters) that lets a scheduler call `/api/tick`. On Vercel you can also set `CRON_SECRET` |
| `RUNNER_TASKS` | Optional JSON list of tasks. Defaults to a faucet claim every 60 minutes |
| `AGENT_WEBHOOK_TOKEN` | Optional bearer token sent to your own agent's web address |
| `RUNNER_STATE_PATH` | Optional file for run history (always-on server only) |
| `PORT` | Port for the always-on server. Render sets it for you |

### Tech stack

React, TypeScript, Vite, Tailwind CSS, and polkadot-js for the FLOP RPC and signing. The optional runner backend is TypeScript on Bun, deployable as Vercel functions or a Docker service.
