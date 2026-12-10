import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Leaf, Sprout, TreePine } from 'lucide-react';
import type { TierSummary } from '@/lib/bank';
import type { TierId } from '@/lib/tiers';

const TIER_ICONS: Record<TierId, typeof Sprout> = {
  seed: Sprout,
  sapling: Leaf,
  totara: TreePine,
};

export function TierIcon({
  tier,
  className = 'size-4',
}: {
  tier: TierId;
  className?: string;
}) {
  const Icon = TIER_ICONS[tier] ?? Sprout;
  return <Icon className={className} />;
}

export function TierSwitcher({
  tiers,
  active,
  onSelect,
}: {
  tiers: TierSummary[];
  active: TierId;
  onSelect: (tier: TierId) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        rootRef.current &&
        event.target instanceof Node &&
        !rootRef.current.contains(event.target)
      )
        setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!tiers.length) return null;
  const current = tiers.find((tier) => tier.id === active) ?? tiers[0];

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Difficulty tier: ${current.label}`}
        className="flex items-center gap-1.5 rounded-lg border border-transparent px-2 py-1 text-xs font-bold text-[#657b6c] transition hover:border-[#dce9df] hover:bg-[#f4f8f5] hover:text-[#173f2b]"
      >
        <TierIcon tier={current.id} className="size-3.5 opacity-80" />
        <span>{current.label}</span>
        <ChevronDown
          className={`size-3 opacity-60 transition ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-40 mt-1.5 w-64 rounded-xl border border-[#d8e7dc] bg-white p-1.5 shadow-[0_12px_30px_rgba(25,61,42,.12)]"
        >
          {tiers.map((tier) => {
            const selected = tier.id === active;
            return (
              <button
                key={tier.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  setOpen(false);
                  onSelect(tier.id);
                }}
                className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                  selected
                    ? 'bg-[#f1f7f2] text-[#173f2b]'
                    : 'text-[#526b5a] hover:bg-[#f7faf7] hover:text-[#173f2b]'
                }`}
              >
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md bg-[#edf3ee] text-[#173f2b]">
                  <TierIcon tier={tier.id} className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-xs font-extrabold">
                    <span>{tier.label}</span>
                    <span className="font-bold text-[#819187]">
                      {tier.count}
                    </span>
                  </span>
                  <span className="block text-[11px] leading-4 text-[#718576]">
                    {tier.subtitle}
                  </span>
                </span>
                {selected && (
                  <Check className="mt-1 size-3.5 shrink-0 text-[#58852e]" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
