import { useEffect, useState } from 'react';
import { crmApi } from '../../services/api/client';
import type { SiteVisitStatus } from '../../types/api';

export const visitStatusLabels: Record<SiteVisitStatus, string> = {
  SCHEDULED: 'Scheduled', RESCHEDULED: 'Rescheduled', COMPLETED: 'Completed', CANCELLED: 'Cancelled', NO_SHOW: 'No show',
};
export const isOpenVisit = (status: SiteVisitStatus) => status === 'SCHEDULED' || status === 'RESCHEDULED';
export const visitDate = (date: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(date));
export const visitTime = (date: string) => new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(new Date(date));

export function localVisitDateTime(value: string) {
  const date = new Date(value);
  const pad = (number: number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface VisitChoice {
  id: string;
  label: string;
}

export function VisitRecordPicker({ kind, value, onChange, required = false }: {
  kind: 'lead' | 'property';
  value: VisitChoice | null;
  onChange: (selection: VisitChoice | null) => void;
  required?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<VisitChoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const label = kind === 'lead' ? 'Lead' : 'Property';

  useEffect(() => {
    let current = true;
    setLoading(true); setError('');
    const timer = window.setTimeout(async () => {
      const query = new URLSearchParams({ limit: '25' });
      if (search.trim()) query.set('search', search.trim());
      try {
        const results = kind === 'lead'
          ? (await crmApi.getLeads(query.toString())).map((lead) => ({ id: lead.id, label: `${lead.fullName} · ${lead.phone}` }))
          : (await crmApi.listProperties(query.toString())).data.map((property) => ({
              id: property.id, label: `${property.title} · ${property.projectName}`,
            }));
        if (current) setOptions(results);
      } catch (cause) {
        if (current) {
          setOptions([]);
          setError(cause instanceof Error ? cause.message : `Unable to load ${kind} options.`);
        }
      } finally {
        if (current) setLoading(false);
      }
    }, 200);
    return () => { current = false; window.clearTimeout(timer); };
  }, [kind, search, retry]);

  return <div className="space-y-2">
    <label className="block text-sm font-medium">Find a {kind}
      <input className="field mt-1" type="search" maxLength={150} placeholder={kind === 'lead' ? 'Name, phone, or email' : 'Property title or project'}
        value={search} onChange={(event) => setSearch(event.target.value)} />
    </label>
    <label className="block text-sm font-medium">{label}
      <select className="field mt-1" required={required} value={value?.id ?? ''}
        onChange={(event) => onChange(options.find((option) => option.id === event.target.value) ?? null)}>
        <option value="">{loading ? 'Searching…' : required ? (options.length ? `Select a ${kind}` : `No matching ${kind} records`) : 'All properties'}</option>
        {value && !options.some((option) => option.id === value.id) && <option value={value.id}>{value.label}</option>}
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
    {error && <p role="alert" className="text-sm text-red-700">{error} <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>Retry</button></p>}
  </div>;
}
