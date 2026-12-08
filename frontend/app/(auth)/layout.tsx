import { Logo } from '@/components/shell/logo';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <aside className="relative hidden overflow-hidden bg-sidebar p-10 text-sidebar-fg lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-32 -top-32 size-[28rem] rounded-full bg-teal-500/10 blur-3xl" aria-hidden />
        <Logo />
        <div className="relative max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight text-white">Your AI receptionist, customers and bookings — in one workspace.</h2>
          <ul className="mt-8 space-y-3 text-[15px] text-sidebar-fg/80">
            <li className="flex gap-3"><span className="mt-2 size-1.5 rounded-full bg-teal-400" aria-hidden />Answer customers instantly with grounded knowledge</li>
            <li className="flex gap-3"><span className="mt-2 size-1.5 rounded-full bg-teal-400" aria-hidden />Book, reschedule and remind without double-booking</li>
            <li className="flex gap-3"><span className="mt-2 size-1.5 rounded-full bg-teal-400" aria-hidden />Hand over to your team the moment it matters</li>
          </ul>
        </div>
        <p className="relative text-xs text-sidebar-muted">© ORBIN AI</p>
      </aside>
      <main className="flex items-center justify-center px-5 py-12 sm:px-8">
        <div className="w-full max-w-[400px]">
          <div className="mb-8 lg:hidden">
            <Logo dark={false} />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
