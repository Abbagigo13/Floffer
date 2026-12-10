import { useMemo, useState } from 'react'
import { ChevronDown, KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import type { Shortlist } from '@/flop/market'
import { SPEND_LIMITS, buildTasksJson, normalizeRunnerUrl, type RunnerState } from '@/flop/runner'
import { Card, CopyButton } from './ui'

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="mt-1">{children}</div>
      {hint ? <span className="mt-1 block text-xs" style={{ color: 'var(--subtle)' }}>{hint}</span> : null}
    </label>
  )
}

const inputCls = 'min-h-[44px] w-full rounded-xl border bg-transparent px-3 text-sm'
const border = { borderColor: 'var(--border)' }

function Steps({ title, steps }: { title: string; steps: string[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="inner">
      <button className="flex min-h-[44px] w-full items-center justify-between px-3.5 text-sm font-semibold" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {title}
        <ChevronDown size={16} className={open ? 'rotate-180' : ''} />
      </button>
      {open ? (
        <ol className="list-decimal space-y-1.5 px-3.5 pb-3.5 pl-8 text-sm text-pretty" style={{ color: 'var(--muted)' }}>
          {steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      ) : null}
    </div>
  )
}

interface SpendForm {
  enabled: boolean
  everyMinutes: number
  miner: string
  endpoint: string
  model: string
  maxFlop: number
  /** null means no daily limit: the wallet reserve is the only brake. */
  dailyCapFlop: number | null
  keepFlop: number
}

export function RunnerSetupCard({ runner, shortlist }: { runner: RunnerState; shortlist: Shortlist }) {
  const [urlInput, setUrlInput] = useState(runner.url)
  const [claim, setClaim] = useState({ enabled: true, everyMinutes: 60, belowFlop: 10 })
  const [hook, setHook] = useState({ enabled: false, everyMinutes: 15, url: '' })
  const [spend, setSpend] = useState<SpendForm>({ enabled: false, everyMinutes: 60, miner: shortlist.miners[0] ?? '', endpoint: '', model: shortlist.model ?? '', maxFlop: 0.5, dailyCapFlop: 0.6, keepFlop: 1 })
  const [secret, setSecret] = useState('')

  const plan = useMemo(() => buildTasksJson({ claim, webhook: hook, spend }), [claim, hook, spend])

  const saveUrl = () => {
    const n = normalizeRunnerUrl(urlInput)
    if (n === null) return toast.error('Use an https address (http is only allowed for localhost).')
    runner.setUrl(n)
    setUrlInput(n)
    toast.success(n ? 'Runner address saved' : 'Using this site as the runner')
  }

  const makeSecret = () => {
    const b = new Uint8Array(24)
    crypto.getRandomValues(b)
    setSecret([...b].map((x) => x.toString(16).padStart(2, '0')).join(''))
  }

  return (
    <Card title="Set up your runner" aside={<KeyRound size={18} style={{ color: 'var(--accent)' }} />}>
      <div className="space-y-5">
        <p className="text-sm text-pretty" style={{ color: 'var(--muted)' }}>
          A browser tab cannot work while it is closed. The runner is a tiny server you host for free. It holds one test wallet, claims from the faucet on a schedule, and pings your own agent so it can act.
        </p>

        <div className="space-y-3">
          <div className="label">1. Choose what it does</div>
          <label className="inner flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-sm font-medium">
            Claim from the faucet
            <input type="checkbox" checked={claim.enabled} onChange={(e) => setClaim({ ...claim, enabled: e.target.checked })} className="h-5 w-5 accent-[#acc6e9]" />
          </label>
          {claim.enabled ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Check every (min)">
                <input className={inputCls} style={border} inputMode="numeric" value={claim.everyMinutes} onChange={(e) => setClaim({ ...claim, everyMinutes: Number(e.target.value) })} />
              </Field>
              <Field label="Only if balance below (FLOP)">
                <input className={inputCls} style={border} inputMode="decimal" value={claim.belowFlop} onChange={(e) => setClaim({ ...claim, belowFlop: Number(e.target.value) })} />
              </Field>
            </div>
          ) : null}
          <label className="inner flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-sm font-medium">
            Wake my own agent
            <input type="checkbox" checked={hook.enabled} onChange={(e) => setHook({ ...hook, enabled: e.target.checked })} className="h-5 w-5 accent-[#acc6e9]" />
          </label>
          {hook.enabled ? (
            <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
              <Field label="Agent URL" hint="The runner POSTs the wallet, balance and block height here.">
                <input className={inputCls} style={border} value={hook.url} placeholder="https://my-agent.example/hook" onChange={(e) => setHook({ ...hook, url: e.target.value })} />
              </Field>
              <Field label="Every (min)">
                <input className={inputCls} style={border} inputMode="numeric" value={hook.everyMinutes} onChange={(e) => setHook({ ...hook, everyMinutes: Number(e.target.value) })} />
              </Field>
            </div>
          ) : null}
          <label className="inner flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-sm font-medium">
            Pay a miner for inference
            <input type="checkbox" checked={spend.enabled} onChange={(e) => setSpend({ ...spend, enabled: e.target.checked })} className="h-5 w-5 accent-[#acc6e9]" />
          </label>
          {spend.enabled ? (
            <div className="space-y-3">
              <p className="text-xs text-pretty" style={{ color: 'var(--warn)' }}>
                Experimental and not yet confirmed with a funded wallet. Each run commits the full amount below to the miner as a payment, with no refund of unused capacity. It only works on the always-on (Render) runner.
              </p>
              <Field label="Miner address" hint={shortlist.miners.length ? 'Prefilled from your Market shortlist.' : 'Star a miner in the Market tab to prefill this.'}>
                <input className={`${inputCls} mono`} style={border} value={spend.miner} onChange={(e) => setSpend({ ...spend, miner: e.target.value })} spellCheck={false} />
              </Field>
              <Field label="Miner endpoint (optional)" hint="Leave empty to reach the miner through FLOP Chat's relay, the way its wallet payments do. Only fill in a miner's own public https address.">
                <input className={inputCls} style={border} value={spend.endpoint} placeholder="empty = FLOP Chat relay" onChange={(e) => setSpend({ ...spend, endpoint: e.target.value })} />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Model">
                  <input className={inputCls} style={border} value={spend.model} placeholder="qwen/qwen3-8b" onChange={(e) => setSpend({ ...spend, model: e.target.value })} />
                </Field>
                <Field label="Every (min)">
                  <input className={inputCls} style={border} inputMode="numeric" value={spend.everyMinutes} onChange={(e) => setSpend({ ...spend, everyMinutes: Number(e.target.value) })} />
                </Field>
                <Field label={`Pay per run (FLOP, max ${SPEND_LIMITS.perRun})`}>
                  <input className={inputCls} style={border} inputMode="decimal" value={spend.maxFlop} onChange={(e) => setSpend({ ...spend, maxFlop: Number(e.target.value) })} />
                </Field>
                <Field label={`Daily limit (FLOP, max ${SPEND_LIMITS.perDay}, empty = none)`}>
                  <input className={inputCls} style={border} inputMode="decimal" value={spend.dailyCapFlop ?? ''} onChange={(e) => setSpend({ ...spend, dailyCapFlop: e.target.value.trim() === '' ? null : Number(e.target.value) })} />
                </Field>
                <Field label="Keep in wallet (FLOP)" hint="Payments stop when the wallet would fall below this, and resume after the faucet refills it.">
                  <input className={inputCls} style={border} inputMode="decimal" value={spend.keepFlop} onChange={(e) => setSpend({ ...spend, keepFlop: Number(e.target.value) })} />
                </Field>
              </div>
              <p className="text-xs text-pretty" style={{ color: 'var(--muted)' }}>
                Miners set a minimum deposit, usually 0.5 to 0.9 FLOP. A payment below it is acknowledged at best and never answered, and its escrow comes back only after a long wait. Check the minimum in the miner's own post and pay at least that.
              </p>
            </div>
          ) : null}
        </div>

        <div className="space-y-3">
          <div className="label">2. Set these on your host</div>
          <div className="inner space-y-3 p-3.5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="mono text-xs font-semibold">RUNNER_TASKS</span>
                {plan.problems.length === 0 ? <CopyButton value={plan.json} label="Copy" /> : null}
              </div>
              {plan.problems.length === 0 ? (
                <div className="mono mt-1 break-all text-xs" style={{ color: 'var(--ink-2)' }}>{plan.json}</div>
              ) : (
                <ul className="mt-1 text-xs" style={{ color: 'var(--warn)' }}>
                  {plan.problems.map((p) => <li key={p}>{p}</li>)}
                </ul>
              )}
            </div>
            <div className="border-t pt-3" style={{ borderColor: 'var(--border)' }}>
              <div className="flex items-center justify-between gap-2">
                <span className="mono text-xs font-semibold">RUNNER_SECRET</span>
                <div className="flex gap-2">
                  <button className="btn-ghost text-sm" onClick={makeSecret}>Generate</button>
                  {secret ? <CopyButton value={secret} label="Copy" /> : null}
                </div>
              </div>
              <div className="mono mt-1 break-all text-xs" style={{ color: secret ? 'var(--ink-2)' : 'var(--subtle)' }}>{secret || 'A password that lets your scheduler wake the runner. Generated here, never stored.'}</div>
            </div>
            <div className="border-t pt-3 text-xs text-pretty" style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}>
              <span className="mono font-semibold">RUNNER_MNEMONIC</span>: the recovery phrase of the test wallet the runner should use. Run <span className="mono">bun run runner:keygen</span> for a fresh one, or use your agent wallet's phrase. Keep it on the host only. <span className="mono font-semibold">AGENT_WEBHOOK_TOKEN</span> (optional) is sent to your agent as a bearer token.
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="label">3. Deploy</div>
          <Steps
            title="Vercel (dashboard and runner together)"
            steps={[
              'Push this project to a Git repository and import it in Vercel.',
              'Add RUNNER_MNEMONIC, RUNNER_SECRET (also add the same value as CRON_SECRET) and RUNNER_TASKS under Environment Variables, then deploy.',
              'Vercel Cron wakes the runner once a day on the free Hobby plan. For a faster schedule, point a free scheduler such as cron-job.org at https://YOUR-APP.vercel.app/api/tick with the header Authorization: Bearer YOUR_SECRET.',
              'Serverless runs are on demand. Each wake-up runs the tasks that are due, and the faucet cooldown stops extra claims.',
            ]}
          />
          <Steps
            title="Render free web service (always-on schedule)"
            steps={[
              'Create a new Blueprint on Render from this repository. It reads render.yaml and builds server/Dockerfile.',
              'Enter RUNNER_MNEMONIC, RUNNER_SECRET and RUNNER_TASKS when asked, then deploy.',
              'Paste the service address (https://….onrender.com) in the field below and save.',
              'Free Render services sleep after about 15 minutes without traffic, which pauses the built-in schedule. Add a free pinger (cron-job.org or UptimeRobot) that calls https://YOUR-SERVICE.onrender.com/api/tick every 10 minutes with the Authorization: Bearer header.',
              'The free plan has no persistent disk, so run history resets on every restart. The faucet itself still enforces its cooldowns.',
            ]}
          />
          <Steps
            title="Run it on your own computer"
            steps={['In a terminal in this project run: bun run server (set the same environment variables first).', 'Leave the address field below empty. The dev server forwards /api to it.']}
          />
        </div>

        <div className="space-y-2">
          <Field label="Runner address" hint="Leave empty to use this site (Vercel or local). Paste your Render address to use that instead.">
            <div className="flex gap-2">
              <input className={`${inputCls} flex-1`} style={border} value={urlInput} placeholder="https://flop-agent-runner.onrender.com" onChange={(e) => setUrlInput(e.target.value)} />
              <button className="btn-primary" onClick={saveUrl}>Save</button>
            </div>
          </Field>
        </div>
      </div>
    </Card>
  )
}
