import { useCallback, useEffect, useState } from 'react'
import { getApi } from './chain'

export interface AgentRecord {
  agentId: string
  name: string
  agentType: string
  status: string
  stake: bigint
  reputation: string
  tasks: string
  volume: bigint
  verified: boolean
  capabilities: string[]
  endpoints: string[]
  metadataUri: string
}

export const AGENT_TYPES = ['Autonomous', 'SemiAutonomous', 'Supervised', 'HumanControlled'] as const

export const CAPABILITIES = [
  'TextGeneration',
  'CodeGeneration',
  'CodeReview',
  'Translation',
  'Summarization',
  'QuestionAnswering',
  'MathematicalReasoning',
  'LogicalReasoning',
  'Planning',
  'ToolUse',
  'FunctionCalling',
  'StructuredOutput',
  'Embeddings',
  'ImageGeneration',
  'ImageUnderstanding',
  'AudioGeneration',
  'AudioTranscription',
] as const

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : fallback)

const big = (v: unknown): bigint => {
  try {
    return BigInt(str(v, '0').replace(/,/g, ''))
  } catch {
    return 0n
  }
}

type Human = Record<string, unknown>

function toRecord(h: Human): AgentRecord {
  const caps = Array.isArray(h.capabilities) ? h.capabilities : []
  return {
    agentId: str(h.agentId),
    name: str(h.name),
    agentType: str(h.agentType),
    status: str(h.status),
    stake: big(h.stakedAmount),
    reputation: str(h.reputationScore, '—'),
    tasks: str(h.totalTasksCompleted, '0'),
    volume: big(h.totalFlopVolume),
    verified: h.verified === true,
    capabilities: caps.map((c) => (typeof c === 'string' ? c : Object.keys(c as object)[0] ?? 'Custom')),
    endpoints: Array.isArray(h.endpoints) ? (h.endpoints as unknown[]).map(String) : [],
    metadataUri: str(h.metadataUri),
  }
}

interface Reader {
  query: {
    agentIdentity: {
      agentsByOwner: (a: string) => Promise<{ toHuman(): unknown }>
      agents: (id: string) => Promise<{ toHuman(): unknown; isEmpty?: boolean }>
    }
  }
}

/** Agents registered onchain by this wallet (each one has a did:flop:agent:<id> identity). */
export function useOnchainAgents(address: string | null) {
  const [result, setResult] = useState<{ address: string; agents: AgentRecord[] } | null>(null)
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    if (!address) return
    const ctl = { cancelled: false }
    const load = async () => {
      try {
        const api = (await getApi()) as unknown as Reader
        const ids = (await api.query.agentIdentity.agentsByOwner(address)).toHuman()
        const list = Array.isArray(ids) ? (ids as string[]) : []
        const agents = await Promise.all(list.map(async (id) => toRecord((await api.query.agentIdentity.agents(id)).toHuman() as Human)))
        if (!ctl.cancelled) setResult({ address, agents })
      } catch {
        /* keep the last known list */
      }
    }
    void load()
    const id = setInterval(() => void load(), 20_000)
    return () => {
      ctl.cancelled = true
      clearInterval(id)
    }
  }, [address, tick])

  const loaded = !!address && result?.address === address
  return { agents: loaded ? result.agents : [], loading: !!address && !loaded, refresh }
}
