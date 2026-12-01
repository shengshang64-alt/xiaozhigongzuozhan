import { FILL_MODE_HINT, FILL_MODE_LABEL, FILL_MODE_REQUIRED_HINT, type DeckFillMode } from "@/pages/PptQuote/deckFillMode"

type FillModePickerProps = {
  value: DeckFillMode | null
  onChange: (mode: DeckFillMode) => void
  disabled?: boolean
  id?: string
}

export function FillModePicker({ value, onChange, disabled, id = "fill-mode" }: FillModePickerProps) {
  return (
    <div className="rounded-md border border-border bg-muted/40 p-3" data-testid={id}>
      <p className="text-xs font-semibold text-foreground">生成方式（必选）</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        开始生成前请先选择：是在对上的场景模版原版式上填内容，还是不按该模版另行生成。
      </p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {(["template", "free"] as const).map((mode) => {
          const selected = value === mode
          return (
            <button
              key={mode}
              type="button"
              disabled={disabled}
              data-testid={`${id}-${mode}`}
              onClick={() => onChange(mode)}
              className={
                selected
                  ? "rounded-md border border-primary bg-primary/10 px-3 py-2 text-left text-xs text-foreground"
                  : "rounded-md border border-border bg-background px-3 py-2 text-left text-xs text-foreground hover:border-primary/60 disabled:opacity-60"
              }
            >
              <span className="block font-semibold">{FILL_MODE_LABEL[mode]}</span>
              <span className="mt-1 block text-[11px] leading-relaxed text-muted-foreground">{FILL_MODE_HINT[mode]}</span>
            </button>
          )
        })}
      </div>
      {!value ? <p className="mt-2 text-[11px] text-destructive">{FILL_MODE_REQUIRED_HINT}</p> : null}
    </div>
  )
}
