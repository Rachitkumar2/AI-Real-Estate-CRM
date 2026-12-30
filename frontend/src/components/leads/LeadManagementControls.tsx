import { useEffect, useState } from 'react';
import { ApiError, crmApi, settingsApi } from '../../services/api/client';
import type { Lead, TeamMember } from '../../types/api';

export function LeadManagementControls({ lead, isManager, onChanged }: {
  lead: Lead; isManager: boolean; onChanged: (lead: Lead) => void;
}) {
  const [agents, setAgents] = useState<TeamMember[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!isManager) return;
    let active = true;
    void settingsApi.listUsers()
      .then((users) => { if (active) setAgents(users.filter((agent) => agent.isActive)); })
      .catch(() => { if (active) setError('Team assignments could not be loaded.'); });
    return () => { active = false; };
  }, [lead.id, isManager]);

  if (!isManager) return null;

  const assign = async (ownerId: string) => {
    setBusy(true); setError(''); setNotice('');
    try { const updated = await crmApi.assignLead(lead.id, ownerId); onChanged(updated); setNotice('Lead assignment updated.'); }
    catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Lead assignment could not be updated.'); }
    finally { setBusy(false); }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4" aria-labelledby="lead-management-heading">
      <h2 id="lead-management-heading" className="section-title">Lead assignment</h2>
      <label className="grid max-w-sm gap-1.5 text-sm font-medium">
        Assigned agent
        <select className="field" value={lead.ownerId ?? ''} disabled={busy} onChange={(event) => { if (event.target.value) void assign(event.target.value); }}>
          <option value="" disabled>{lead.owner?.name ?? 'Choose an agent'}</option>
          {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {agent.role.toLowerCase()}</option>)}
        </select>
      </label>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-teal-800">{notice}</p>}
    </section>
  );
}
