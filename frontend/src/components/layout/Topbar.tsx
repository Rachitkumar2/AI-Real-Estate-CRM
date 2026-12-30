import { ChevronRight, Menu } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

const titles: Record<string, string> = { '/': 'Dashboard', '/leads': 'Leads', '/properties': 'Properties', '/inbox': 'Communication Inbox', '/tasks': 'Tasks', '/site-visits': 'Site Visits', '/ai-insights': 'AI Insights', '/settings': 'Settings' };

export function Topbar({ onOpen }: { onOpen: () => void }) {
  const location = useLocation();
  const { organization } = useAuth();
  const section = location.pathname.startsWith('/leads/') ? 'Lead details' :
    location.pathname.startsWith('/properties/') ? 'Property details' : titles[location.pathname] ?? 'Workspace';
  return <header className="border-b border-slate-200 bg-white">
    <div className="mx-auto flex min-h-14 max-w-[1600px] items-center gap-2 px-4 sm:px-6 xl:px-8">
      <button type="button" onClick={onOpen} className="rounded-lg p-2 text-slate-700 hover:bg-slate-100 lg:hidden" aria-label="Open navigation"><Menu size={20} aria-hidden /></button>
      {organization?.name && <span className="hidden max-w-48 truncate text-xs font-medium text-slate-600 sm:inline">{organization.name}</span>}
      {organization?.name && <ChevronRight className="hidden shrink-0 text-slate-400 sm:block" size={14} aria-hidden />}
      <p className="truncate text-sm font-semibold text-slate-900">{section}</p>
    </div>
  </header>;
}
