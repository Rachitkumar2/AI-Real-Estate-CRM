import { NavLink } from 'react-router-dom';
import { BarChart3, Building2, CalendarDays, CheckSquare2, Inbox, Lightbulb, LogOut, Settings, UsersRound, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { UserRole } from '../../types/api';

const navigation: { label: string; to: string; icon: typeof BarChart3; roles: UserRole[] }[] = [
  { label: 'Dashboard', to: '/', icon: BarChart3, roles: ['MANAGER', 'AGENT'] },
  { label: 'Leads', to: '/leads', icon: UsersRound, roles: ['MANAGER', 'AGENT'] },
  { label: 'Properties', to: '/properties', icon: Building2, roles: ['MANAGER', 'AGENT'] },
  { label: 'Communication Inbox', to: '/inbox', icon: Inbox, roles: ['MANAGER', 'AGENT'] },
  { label: 'Tasks', to: '/tasks', icon: CheckSquare2, roles: ['MANAGER', 'AGENT'] },
  { label: 'Site Visits', to: '/site-visits', icon: CalendarDays, roles: ['MANAGER', 'AGENT'] },
  { label: 'AI Insights', to: '/ai-insights', icon: Lightbulb, roles: ['MANAGER', 'AGENT'] },
  { label: 'Settings', to: '/settings', icon: Settings, roles: ['MANAGER', 'AGENT'] },
];

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, organization, logout } = useAuth();
  return (
    <>
      {open ? <button className="fixed inset-0 z-30 bg-slate-950/30 lg:hidden" onClick={onClose} aria-label="Close navigation" /> : null}
      <aside className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-64 shrink-0 flex-col overflow-hidden bg-slate-950 text-slate-100 motion-safe:transition-transform lg:sticky lg:top-0 lg:visible lg:translate-x-0 ${open ? 'visible translate-x-0' : 'invisible -translate-x-full'}`}>
        <div className="flex min-h-16 shrink-0 items-center justify-between border-b border-white/10 px-4">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-xl bg-teal-300 text-sm font-bold text-slate-950">EF</div>
            <div>
              <p className="font-semibold tracking-tight text-white">EstateFlow</p>
            </div>
          </div>
          <button type="button" className="rounded-lg p-2 text-slate-300 hover:bg-white/10 lg:hidden" onClick={onClose} aria-label="Close navigation"><X size={18} aria-hidden /></button>
        </div>
        <div className="mx-3 mt-4 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
          <p className="truncate text-sm font-semibold text-white">{organization?.name}</p>
          <p className="mt-0.5 text-xs text-slate-300">{user?.role === 'MANAGER' ? 'Manager workspace' : 'Agent workspace'}</p>
        </div>
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Main navigation">
          {navigation.filter((item) => user && item.roles.includes(user.role)).map((item) => {
            const Icon = item.icon;
            return <NavLink key={item.to} to={item.to} end={item.to === '/'} onClick={onClose} className={({ isActive }) => `flex items-center gap-3 rounded-lg border-l-2 px-3 py-2.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-teal-300 ${isActive ? 'border-teal-300 bg-teal-300/15 text-teal-100' : 'border-transparent text-slate-300 hover:bg-white/10 hover:text-white'}`}><Icon size={17} strokeWidth={1.8} aria-hidden /><span>{item.label}</span></NavLink>;
          })}
        </nav>
        <div className="shrink-0 space-y-2 border-t border-white/10 p-3">
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <div className="grid size-8 shrink-0 place-items-center rounded-full bg-teal-800 text-xs font-semibold text-white">{user?.name.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase()}</div>
            <div className="min-w-0"><p className="truncate text-sm font-semibold text-white">{user?.name}</p><p className="truncate text-xs text-slate-300">{user?.email}</p></div>
          </div>
          <button type="button" onClick={() => void logout()} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-sm font-medium text-slate-300 hover:bg-white/10 hover:text-white"><LogOut size={17} aria-hidden /> Sign out</button>
        </div>
      </aside>
    </>
  );
}
