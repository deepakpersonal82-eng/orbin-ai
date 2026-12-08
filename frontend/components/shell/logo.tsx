import { cn } from '@/components/ui/cn';

export function Logo({ className, dark = true }: { className?: string; dark?: boolean }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <span className="grid size-7 place-items-center rounded-lg bg-gradient-to-br from-teal-400 to-teal-700 text-[13px] font-bold text-white shadow-sm" aria-hidden>
        O
      </span>
      <span className={cn('text-[15px] font-semibold tracking-tight', dark ? 'text-white' : 'text-fg')}>
        orbin<span className="text-teal-400">.ai</span>
      </span>
    </span>
  );
}
