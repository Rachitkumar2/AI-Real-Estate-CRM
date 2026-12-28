import { Construction } from 'lucide-react';
import { EmptyState } from '../components/ui/EmptyState';

export function FoundationPage({ title, description }: { title: string; description: string }) {
  return <div className="space-y-8"><div><p className="eyebrow">Workspace module</p><h1 className="page-title">{title}</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">{description}</p></div><div className="card"><EmptyState title="Foundation ready" description="This module is reserved for the next implementation phase. No fabricated records or provider events are shown here." icon={<Construction size={28} />} /></div></div>;
}
