import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CalendarCheck2,
  Check,
  Compass,
  FileText,
  Gauge,
  MessageSquareText,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, crmApi } from '../services/api/client';
import type { AIInsight, AIInsightType, AIReviewStatus } from '../types/api';
import { LoadingState } from '../components/ui/LoadingState';
import { EmptyState } from '../components/ui/EmptyState';

const pretty = (value?: string | null) => (value ? value.replaceAll('_', ' ') : '—');

const TYPE_META: Record<AIInsightType, { label: string; icon: typeof Sparkles }> = {
  SUMMARY: { label: 'Conversation Summary', icon: FileText },
  REQUIREMENT_EXTRACTION: { label: 'Requirement Extraction', icon: SlidersHorizontal },
  LEAD_SCORE: { label: 'Lead Readiness Score', icon: Gauge },
  NEXT_ACTION: { label: 'Next Best Action', icon: Compass },
  SUGGESTED_REPLY: { label: 'Suggested Reply', icon: MessageSquareText },
  SUGGESTED_TASK: { label: 'Suggested Task', icon: CalendarCheck2 },
  PROPERTY_MATCH: { label: 'Property Match', icon: Building2 },
};

const STATUS_STYLE: Record<AIReviewStatus, string> = {
  PENDING_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  APPLIED: 'bg-teal-50 text-teal-800 border-teal-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
};

const formatPrimaryHeadline = (item: AIInsight): string => {
  const out = item.output || {};
  switch (item.type) {
    case 'LEAD_SCORE':
      return `${out.score ?? 0} / 100 — ${out.band ?? 'WARM'} LEAD`;
    case 'NEXT_ACTION':
      return out.recommendedAction || 'Recommended next action';
    case 'SUGGESTED_TASK':
      return out.title || 'Suggested follow-up task';
    case 'REQUIREMENT_EXTRACTION': {
      const parts = [
        out.propertyType?.value,
        out.preferredLocation?.value,
        out.bhk?.value ? `${out.bhk.value} BHK` : null,
      ].filter(Boolean);
      return parts.length ? parts.join(' · ') : 'Extracted customer requirements';
    }
    case 'PROPERTY_MATCH':
      return `${Array.isArray(out.matches) ? out.matches.length : 0} matching inventory option(s)`;
    case 'SUGGESTED_REPLY':
      return `${pretty(out.channel)} draft (${out.language || 'en'})`;
    default:
      return 'Conversation summary';
  }
};

const formatPrimaryBody = (item: AIInsight): string => {
  const out = item.output || {};
  return (
    out.summary ||
    out.explanation ||
    out.reason ||
    out.draftMessage ||
    out.description ||
    'Structured AI output ready for agent review.'
  );
};

export function AIInsightsPage() {
  const [insights, setInsights] = useState<AIInsight[]>([]);
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (typeFilter) params.set('type', typeFilter);
      if (statusFilter) params.set('reviewStatus', statusFilter);
      const data = await crmApi.listAIInsights(params.toString());
      setInsights(data);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Unable to load AI insights.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [typeFilter, statusFilter]);

  const pendingCount = useMemo(
    () => insights.filter((item) => item.reviewStatus === 'PENDING_REVIEW').length,
    [insights]
  );

  const hasActiveFilters = Boolean(typeFilter || statusFilter);

  const handleReview = async (insight: AIInsight, decision: 'APPROVE' | 'REJECT') => {
    if (busyId) return;
    setBusyId(insight.id);
    setError('');
    setNotice('');
    try {
      await crmApi.reviewAIInsight(insight.id, { decision });
      setNotice(`Insight marked as ${decision === 'APPROVE' ? 'approved' : 'rejected'}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Unable to update insight status.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="space-y-1.5">
          <p className="eyebrow">Gemini Intelligence</p>
          <h1 className="page-title">AI Insights</h1>
          <p className="text-sm text-slate-600">
            Review AI-generated recommendations and manage agent approvals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm">
            <span className="text-slate-500">Total Insights: </span>
            <span className="font-semibold text-slate-900">{insights.length}</span>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-sm">
            <span className="text-amber-800">Pending Review: </span>
            <span className="font-semibold text-amber-900">{pendingCount}</span>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="card">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:max-w-2xl">
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Category
              <select
                className="field mt-1.5 h-11 py-2"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
              >
                <option value="">All categories</option>
                {crmApi.aiFilterTypes.types.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_META[t]?.label || pretty(t)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Review Status
              <select
                className="field mt-1.5 h-11 py-2"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All review statuses</option>
                {crmApi.aiFilterTypes.statuses.map((s) => (
                  <option key={s} value={s}>
                    {pretty(s)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setTypeFilter('');
                setStatusFilter('');
              }}
              className="inline-flex h-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="card border-rose-200 bg-rose-50 text-sm text-rose-700" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="card border-emerald-200 bg-emerald-50 text-sm text-emerald-800" role="status">
          {notice}
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading AI insights" />
      ) : insights.length === 0 ? (
        <EmptyState
          title="No AI insights yet"
          description="Open a lead in Customer 360° to generate summaries, scores, next actions, or property matches."
          icon={<Sparkles size={28} />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {insights.map((item) => {
            const meta = TYPE_META[item.type] || { label: pretty(item.type), icon: Sparkles };
            const Icon = meta.icon;
            const statusClass =
              STATUS_STYLE[item.reviewStatus] || 'bg-slate-100 text-slate-700 border-slate-200';
            const isBusy = busyId === item.id;

            return (
              <article
                key={item.id}
                className="card flex flex-col justify-between gap-4 transition hover:border-slate-300"
              >
                <div className="space-y-4">
                  {/* Top metadata row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-800">
                      <Icon size={14} />
                      {meta.label}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusClass}`}
                    >
                      {pretty(item.reviewStatus)}
                    </span>
                  </div>

                  {/* Lead name & date */}
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
                    {item.lead ? (
                      <Link
                        to={`/leads/${item.lead.id}`}
                        className="text-base font-semibold text-slate-900 hover:text-teal-700"
                      >
                        {item.lead.fullName}
                      </Link>
                    ) : (
                      <span className="text-base font-semibold text-slate-900">Lead record</span>
                    )}
                    <time className="text-xs text-slate-500">
                      {new Date(item.createdAt).toLocaleString()}
                    </time>
                  </div>

                  {/* Main AI Result */}
                  <div className="space-y-2">
                    <h2 className="text-lg font-semibold leading-snug text-slate-900">
                      {formatPrimaryHeadline(item)}
                    </h2>
                    <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-700">
                      {formatPrimaryBody(item)}
                    </p>
                  </div>

                  {/* Supporting details */}
                  {item.type === 'NEXT_ACTION' && Array.isArray(item.output?.supportingSignals) && (
                    <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
                      {item.output.supportingSignals.map((sig: string, idx: number) => (
                        <li key={idx}>{sig}</li>
                      ))}
                    </ul>
                  )}

                  {item.type === 'REQUIREMENT_EXTRACTION' && (
                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-sm">
                      <div>
                        <span className="text-xs text-slate-500">Budget</span>
                        <p className="font-medium text-slate-800">
                          {item.output?.minBudget?.value ?? '—'} – {item.output?.maxBudget?.value ?? '—'}{' '}
                          {item.output?.currency?.value ?? ''}
                        </p>
                      </div>
                      <div>
                        <span className="text-xs text-slate-500">Timeframe</span>
                        <p className="font-medium text-slate-800">
                          {item.output?.timeframe?.value || 'Unknown'}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Subtle expandable technical metadata */}
                  <details className="text-xs text-slate-500">
                    <summary className="cursor-pointer select-none font-medium text-slate-500 hover:text-slate-700">
                      AI details
                    </summary>
                    <div className="mt-2 space-y-1 rounded-lg bg-slate-50 p-3 text-slate-600">
                      <p>Model: {item.model}</p>
                      <p>Prompt version: {item.promptVersion}</p>
                      <p>Insight ID: {item.id}</p>
                    </div>
                  </details>
                </div>

                {/* Review Actions */}
                {item.reviewStatus === 'PENDING_REVIEW' && (
                  <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
                    <button
                      type="button"
                      disabled={isBusy || Boolean(busyId)}
                      onClick={() => void handleReview(item, 'APPROVE')}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 focus:outline-none focus:ring-4 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Check size={16} /> {isBusy ? 'Saving…' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || Boolean(busyId)}
                      onClick={() => void handleReview(item, 'REJECT')}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 focus:outline-none focus:ring-4 focus:ring-rose-500/15 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <X size={16} /> Reject
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
