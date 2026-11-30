import { useCallback, useEffect, useState } from 'react'
import { getApi } from './chain'
import { KEYS, lsRead, lsWrite } from './storage'
import { normalizeAddress } from './wallet'

export interface WatchItem {
  address: string
  label: string
}

export function useWatchlist() {
  const [items, setItems] = useState<WatchItem[]>(() => lsRead<WatchItem[]>(KEYS.watch, []))
  const [balances, setBalances] = useState<Record<string, bigint>>({})

  const add = useCallback(async (address: string, label: string) => {
    const addr = await normalizeAddress(address)
    setItems((cur) => {
      if (cur.some((i) => i.address === addr)) return cur
      const next = [...cur, { address: addr, label: label.trim().slice(0, 32) }]
      lsWrite(KEYS.watch, next)
      return next
    })
  }, [])

  const remove = useCallback((address: string) => {
    setItems((cur) => {
      const next = cur.filter((i) => i.address !== address)
      lsWrite(KEYS.watch, next)
      return next
    })
  }, [])

  const key = items.map((i) => i.address).join(',')
  useEffect(() => {
    if (!key) return
    const addresses = key.split(',')
    const ctl: { cancelled: boolean; off?: () => void } = { cancelled: false }
    getApi()
      .then(async (api) => {
        const off = await api.query.system.account.multi(addresses, (infos: unknown[]) => {
          if (ctl.cancelled) return
          const next: Record<string, bigint> = {}
          infos.forEach((info, i) => {
            next[addresses[i]] = (info as { data: { free: { toBigInt(): bigint } } }).data.free.toBigInt()
          })
          setBalances(next)
        })
        if (ctl.cancelled) off()
        else ctl.off = off
      })
      .catch(() => undefined)
    return () => {
      ctl.cancelled = true
      ctl.off?.()
    }
  }, [key])

  return { items, balances, add, remove }
}
