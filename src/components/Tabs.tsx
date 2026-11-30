interface Props<T extends string> {
  tabs: ReadonlyArray<{ id: T; label: string }>
  value: T
  onChange: (id: T) => void
}

export function Tabs<T extends string>({ tabs, value, onChange }: Props<T>) {
  return (
    <div role="tablist" className="card flex gap-1 overflow-x-auto p-1.5">
      {tabs.map((t) => {
        const on = t.id === value
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={on}
            onClick={() => onChange(t.id)}
            className="min-h-[44px] flex-1 whitespace-nowrap rounded-xl px-4 text-sm font-semibold transition-colors"
            style={{ background: on ? 'var(--accent)' : 'transparent', color: on ? '#0d1b2f' : 'var(--muted)' }}
          >
            {t.label}
          </button>
        )
      })}
    </div>
  )
}
