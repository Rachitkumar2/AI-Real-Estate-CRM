import { Bell, Menu, Search } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

const titles: Record<string, string> = { '/': 'Dashboard', '/leads': 'Leads', '/properties': 'Properties', '/inbox': 'Communication Inbox', '/tasks': 'Tasks', '/site-visits': 'Site Visits', '/ai-insights': 'AI Insights', '/settings': 'Settings' };

export function Topbar({ onOpen }: { onOpen: () => void }) {
  const location = useLocation();
  const { user } = useAuth();
  return <header className="flex h-20 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-8"><div className="flex items-center gap-3"><button onClick={onOpen} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="Open navigation"><Menu size={20} /></button><div><p className="text-lg font-semibold tracking-tight text-slate-900">{titles[location.pathname] ?? 'Workspace'}</p><p className="hidden text-xs text-slate-400 sm:block">Good to see you, {user?.name.split(' ')[0]}</p></div></div><div className="flex items-center gap-2"><button className="hidden rounded-lg p-2.5 text-slate-400 hover:bg-slate-100 sm:block" aria-label="Search"><Search size={19} /></button><button className="relative rounded-lg p-2.5 text-slate-400 hover:bg-slate-100" aria-label="Notifications"><Bell size={19} /><span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-teal-500" /></button></div></header>;
}
