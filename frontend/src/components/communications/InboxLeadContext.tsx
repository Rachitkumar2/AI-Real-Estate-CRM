import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { crmApi } from '../../services/api/client';
import type { AIInsight, Lead, PropertyMatch, Task } from '../../types/api';

export function InboxLeadContext({ leadId }: { leadId: string }) {
  const [context, setContext] = useState<{ lead?: Lead; matches?: PropertyMatch[]; tasks?: Task[]; nextAction?: AIInsight; extraction?: AIInsight; partial?: boolean }>();
  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      crmApi.getLead(leadId),
      crmApi.matchLeadProperties(leadId, true),
      crmApi.listTasks(new URLSearchParams({ leadId, status: 'PENDING', limit: '5' }).toString()),
      crmApi.listAIInsights(new URLSearchParams({ leadId, limit: '25' }).toString()),
    ]).then(([lead, matches, tasks, action]) => {
      if (active) setContext({
        lead: lead.status === 'fulfilled' ? lead.value : undefined,
        matches: matches.status === 'fulfilled' ? matches.value.matches.slice(0, 3) : undefined,
        tasks: tasks.status === 'fulfilled' ? tasks.value.data : undefined,
        nextAction: action.status === 'fulfilled' ? action.value.find(({ type }) => type === 'NEXT_ACTION') : undefined,
        extraction: action.status === 'fulfilled' ? action.value.find(({ type }) => type === 'REQUIREMENT_EXTRACTION') : undefined,
        partial: [lead, matches, tasks, action].some((result) => result.status === 'rejected'),
      });
    });
    return () => { active = false; };
  }, [leadId]);

  if (!context) return <p role="status" className="mt-2 text-xs text-slate-600">Loading lead context…</p>;
  const lead = context.lead;
  const stage = lead?.stage.toLowerCase().replaceAll('_', ' ');
  const requirements = lead ? [lead.location, lead.propertyType?.toLowerCase(), lead.intent?.toLowerCase(), lead.timeframe,
    lead.minBudget || lead.maxBudget ? `${lead.currency ?? ''} ${[lead.minBudget, lead.maxBudget].filter((value) => value != null).map((value) => Number(value).toLocaleString()).join(' to ')}` : undefined].filter(Boolean) : [];
  const action = context.nextAction?.output.recommendedAction;
  const reason = context.nextAction?.output.reason;
  const extracted = ['preferredLocation', 'propertyType', 'timeline', 'siteVisitPreference'].flatMap((key) => {
    const field = context.extraction?.output[key];
    return field && typeof field === 'object' && 'value' in field && typeof field.value === 'string' ? [field.value] : [];
  });
  return <div className="mt-3 space-y-3 text-xs text-slate-700">
    {context.partial && <p role="status">Some lead details are unavailable.</p>}
    {lead && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 wrap-anywhere">
      <dt className="font-semibold">Stage</dt><dd className="capitalize">{stage}</dd>
      <dt className="font-semibold">Owner</dt><dd>{lead.owner?.name ?? 'Unassigned'}</dd>
      <dt className="font-semibold">Requirements</dt><dd>{requirements.length ? requirements.join(' · ') : 'No requirements recorded'}</dd>
    </dl>}
    {context.extraction?.reviewStatus === 'PENDING_REVIEW' && extracted.length > 0 && <p><strong>Extracted requirements awaiting review:</strong> {extracted.join(' · ')}</p>}
    {context.matches && <div><p className="font-semibold">Matching properties</p>
      {context.matches.length ? <ul className="mt-1 space-y-1">{context.matches.map(({ property, matchScore }) => <li key={property.id}>
        <Link className="text-teal-800 underline" to={`/properties/${property.id}`}>{property.title}</Link> · {matchScore}% match</li>)}</ul> : <p>No matching properties.</p>}
    </div>}
    {context.tasks && <div><p className="font-semibold">Open tasks</p>
      {context.tasks.length ? <ul className="mt-1 space-y-1">{context.tasks.map((task) => <li key={task.id}><Link className="text-teal-800 underline" to={`/tasks?taskId=${task.id}`}>{task.title}</Link></li>)}</ul> : <p>No visible open tasks.</p>}
    </div>}
    <div><p className="font-semibold">Next best action</p>
      <p>{typeof action === 'string' ? action : 'No recommendation generated.'}</p>
      {typeof reason === 'string' && <p className="mt-0.5 text-slate-600">{reason}</p>}
    </div>
  </div>;
}
