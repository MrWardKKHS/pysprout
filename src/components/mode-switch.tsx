import { Shovel, Trophy } from 'lucide-react';

const MODES = [
  { id: 'arena', label: 'Arena', href: './', icon: Trophy },
  { id: 'sandbox', label: 'Sandbox', href: './?page=sandbox', icon: Shovel },
] as const;

/** Switches between practising questions (Arena) and stepping through code (Sandbox). */
export function ModeSwitch({ active }: { active: 'arena' | 'sandbox' }) {
  return (
    <nav
      aria-label="Mode"
      className="flex rounded-lg bg-[#edf3ee] p-0.5 text-xs font-extrabold"
    >
      {MODES.map(({ id, label, href, icon: Icon }) => {
        const selected = id === active;
        return (
          <a
            key={id}
            href={selected ? undefined : href}
            aria-current={selected ? 'page' : undefined}
            aria-label={label}
            title={label}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition ${
              selected
                ? 'bg-white text-[#173f2b] shadow-[0_1px_3px_rgba(25,61,42,.12)]'
                : 'text-[#657b6c] hover:text-[#173f2b]'
            }`}
          >
            <Icon className="size-3.5" />
            <span className="hidden sm:inline">{label}</span>
          </a>
        );
      })}
    </nav>
  );
}
