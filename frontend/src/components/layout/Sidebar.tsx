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
  { label: 'Settings', to: '/settings', icon: Settings, roles: ['MANAGER'] },
];

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, organization, logout } = useAuth();
  return (
    <>
      {open ? <button className="fixed inset-0 z-30 bg-slate-950/30 lg:hidden" onClick={onClose} aria-label="Close navigation" /> : null}
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-200 bg-white transition-transform lg:static lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex h-20 items-center justify-between border-b border-slate-100 px-6">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-teal-700 text-sm font-bold text-white">EF</div>
            <div>
              <p className="font-semibold tracking-tight text-slate-900">EstateFlow</p>
              <p className="text-xs text-slate-400">CRM workspace</p>
            </div>
          </div>
          <button className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 lg:hidden" onClick={onClose} aria-label="Close navigation"><X size={18} /></button>
        </div>
        <div className="border-b border-slate-100 px-5 py-5">
          <p className="truncate text-sm font-semibold text-slate-800">{organization?.name}</p>
          <p className="mt-1 text-xs uppercase tracking-[0.14em] text-slate-400">{user?.role === 'MANAGER' ? 'Manager workspace' : 'Agent workspace'}</p>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-5" aria-label="Main navigation">
          {navigation.filter((item) => user && item.roles.includes(user.role)).map((item) => {
            const Icon = item.icon;
            return <NavLink key={item.to} to={item.to} end={item.to === '/'} onClick={onClose} className={({ isActive }) => `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive ? 'bg-teal-50 text-teal-800' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'}`}><Icon size={18} strokeWidth={1.8} /><span>{item.label}</span></NavLink>;
          })}
        </nav>
        <div className="border-t border-slate-100 p-4">
          <div className="mb-3 flex items-center gap-3 rounded-xl bg-slate-50 p-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-900 text-xs font-semibold text-white">{user?.name.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase()}</div>
            <div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{user?.name}</p><p className="truncate text-xs text-slate-400">{user?.email}</p></div>
          </div>
          <button onClick={() => void logout()} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-500 hover:bg-rose-50 hover:text-rose-700"><LogOut size={18} /> Sign out</button>
        </div>
      </aside>
    </>
  );
}
