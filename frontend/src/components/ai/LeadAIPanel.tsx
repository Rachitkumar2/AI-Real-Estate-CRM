import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  CalendarCheck2,
  Check,
  Compass,
  FileText,
  Gauge,
  MessageSquareText,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { ApiError, crmApi } from '../../services/api/client';
import type { AIInsight } from '../../types/api';
import { inboxLink } from '../../utils/inboxLink';

interface LeadAIPanelProps {
  leadId: string;
  onLeadUpdated: () => Promise<void>;
  matchingPropertyIds: ReadonlySet<string>;
}

const byType = (insights: AIInsight[], type: AIInsight['type']) =>
  insights.find((item) => item.type === type);

const formatBudget = (min?: number | null, max?: number | null, currency = 'INR') => {
  if (min == null && max == null) return 'Unknown';
  const fmt = (n: number) => n.toLocaleString('en-IN');
  return `${currency} ${min != null ? fmt(min) : '—'} – ${max != null ? fmt(max) : '—'}`;
};

export function LeadAIPanel({ leadId, onLeadUpdated, matchingPropertyIds }: LeadAIPanelProps) {
  const [insights, setInsights] = useState<AIInsight[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [replyChannel, setReplyChannel] = useState<'WHATSAPP' | 'SMS' | 'EMAIL'>('WHATSAPP');
  const [replyLanguage, setReplyLanguage] = useState<'en' | 'hi' | 'hinglish'>('en');
  const savedInsights = useRef<HTMLDetailsElement>(null);
  const [lastFailedAction, setLastFailedAction] = useState<(() => Promise<void>) | null>(null);

  const formatAiError = (cause: unknown): string => {
    if (cause instanceof ApiError) {
      const code = cause.code || '';
      if (cause.status === 503 && code === 'GEMINI_NOT_CONFIGURED') {
        return 'Gemini AI is not configured on the server. Please set GEMINI_API_KEY in backend/.env.';
      }
      if (cause.status === 503 || code === 'GEMINI_TEMPORARILY_UNAVAILABLE') {
        return 'Gemini AI is temporarily experiencing high demand. Your existing insights are preserved — please click Retry in a moment.';
      }
      if (cause.status === 429 || code === 'GEMINI_RATE_LIMIT') {
        return 'Gemini API rate limit or quota reached. Please wait briefly before retrying.';
      }
      if (code === 'GEMINI_AUTH_ERROR') {
        return 'Gemini API authentication failed. Please verify the configured API key and model.';
      }
      if (code === 'GEMINI_INVALID_OUTPUT') {
        return 'The AI response could not be validated cleanly. Please click Retry to generate a fresh result.';
      }
      if (cause.status === 504 || code === 'GEMINI_TIMEOUT') {
        return 'Gemini AI timed out while generating this insight. Please click Retry.';
      }
      return cause.message;
    }
    return 'Unable to complete this AI request. Please try again.';
  };

  const loadInsights = async () => {
    setLoading(true);
    try {
      const data = await crmApi.listAIInsights(`leadId=${leadId}&limit=30`);
      setInsights(data);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Unable to load AI insights.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadInsights();
  }, [leadId]);

  const runAction = async (key: string, fn: () => Promise<unknown>, successText: string) => {
    if (busyAction) return;
    setBusyAction(key);
    setError('');
    setNotice('');
    setLastFailedAction(null);
    try {
      await fn();
      setNotice(successText);
      await loadInsights();
      if (key !== 'reply' && savedInsights.current) savedInsights.current.open = true;
      if (key === 'score') await onLeadUpdated();
    } catch (cause) {
      setError(formatAiError(cause));
      setLastFailedAction(() => () => runAction(key, fn, successText));
    } finally {
      setBusyAction(null);
    }
  };

  const review = async (
    insight: AIInsight,
    decision: 'APPROVE' | 'REJECT' | 'APPLY',
    extra?: { dueAt: string; title: string; description: string }
  ) => {
    if (busyAction) return;
    setBusyAction(`review-${insight.id}`);
    setError('');
    setNotice('');
    try {
      await crmApi.reviewAIInsight(insight.id, { decision, ...extra });
      setNotice(
        decision === 'APPLY'
          ? 'Approved and applied to CRM records.'
          : `Insight marked ${decision.toLowerCase()}.`
      );
      await loadInsights();
      if (decision === 'APPLY') await onLeadUpdated();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Unable to review insight.');
    } finally {
      setBusyAction(null);
    }
  };

  const summary = byType(insights, 'SUMMARY');
  const requirements = byType(insights, 'REQUIREMENT_EXTRACTION');
  const score = byType(insights, 'LEAD_SCORE');
  const nextAction = byType(insights, 'NEXT_ACTION');
  const suggestedReply = byType(insights, 'SUGGESTED_REPLY');
  const draftChannel = suggestedReply?.inputRefs?.channel ?? suggestedReply?.output.channel;
  const canOpenDraft = draftChannel === 'WHATSAPP' || draftChannel === 'SMS' || draftChannel === 'EMAIL';
  const suggestedTask = byType(insights, 'SUGGESTED_TASK');
  const propertyMatch = byType(insights, 'PROPERTY_MATCH');
  const savedMatches = Array.isArray(propertyMatch?.output.matches) ? propertyMatch.output.matches : [];
  const recommendations = savedMatches.filter((match) => matchingPropertyIds.has(match.propertyId));

  const scoreValue = Number(score?.output?.score ?? 0);
  const scoreBand = String(score?.output?.band ?? 'WARM');
  const scoreBarColor =
    scoreValue >= 70 ? 'bg-emerald-600' : scoreValue >= 40 ? 'bg-amber-500' : 'bg-slate-400';

  const actionButtonClass =
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-600 disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <section id="lead-ai" className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4" aria-labelledby="lead-ai-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="lead-ai-title" className="section-title flex items-center gap-2">
          <Sparkles size={17} className="text-teal-700" /> AI assistance
        </h2>
        <button
          type="button"
          className={actionButtonClass}
          disabled={Boolean(busyAction)}
          onClick={() =>
            void runAction('score', () => crmApi.scoreLeadWithAI(leadId), 'Heuristic lead score updated.')
          }
        >
          <Gauge size={16} />
          {busyAction === 'score' ? 'Scoring…' : 'Compute Score'}
        </button>
      </div>

      {error && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-700"
          role="alert"
        >
          <span>{error}</span>
          {lastFailedAction && (
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => void lastFailedAction()}
              className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Retry
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800" role="status">
          {notice}
        </div>
      )}

      {/* AI Action Buttons Grid */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          className={actionButtonClass}
          disabled={Boolean(busyAction)}
          onClick={() =>
            void runAction('summary', () => crmApi.generateLeadSummary(leadId), 'Conversation summary generated.')
          }
        >
          <FileText size={16} className="shrink-0 text-teal-700" />
          <span>{busyAction === 'summary' ? 'Summarizing…' : 'Summarize'}</span>
        </button>

        <button
          type="button"
          className={actionButtonClass}
          disabled={Boolean(busyAction)}
          onClick={() =>
            void runAction('extract', () => crmApi.extractLeadRequirements(leadId), 'Requirements extracted.')
          }
        >
          <SlidersHorizontal size={16} className="shrink-0 text-teal-700" />
          <span>{busyAction === 'extract' ? 'Extracting…' : 'Extract Requirements'}</span>
        </button>

        <button
          type="button"
          className={actionButtonClass}
          disabled={Boolean(busyAction)}
          onClick={() =>
            void runAction('next', () => crmApi.suggestNextAction(leadId), 'Next best action generated.')
          }
        >
          <Compass size={16} className="shrink-0 text-teal-700" />
          <span>{busyAction === 'next' ? 'Thinking…' : 'Next Action'}</span>
        </button>

        <button
          type="button"
          className={actionButtonClass}
          disabled={Boolean(busyAction)}
          onClick={() =>
            void runAction('task', () => crmApi.suggestTask(leadId), 'Follow-up task suggested.')
          }
        >
          <CalendarCheck2 size={16} className="shrink-0 text-teal-700" />
          <span>{busyAction === 'task' ? 'Suggesting…' : 'Suggest Task'}</span>
        </button>

        <button
          type="button"
          className={`${actionButtonClass} col-span-full`}
          disabled={Boolean(busyAction)}
          onClick={() =>
            void runAction('match', () => crmApi.aiMatchProperties(leadId), 'Inventory matches generated.')
          }
        >
          <Building2 size={16} className="shrink-0 text-teal-700" />
          <span>{busyAction === 'match' ? 'Matching…' : 'AI Match Properties'}</span>
        </button>
      </div>

      <details className="rounded-lg border border-slate-200 px-3 py-2">
        <summary className="cursor-pointer text-sm font-semibold text-slate-900">AI Suggested Reply</summary>
        <div className="mt-2 space-y-2">
          <p className="text-xs text-slate-600">Review and edit the draft in Communication Inbox before sending.</p>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Reply channel" className="field w-auto py-1.5!" value={replyChannel}
              onChange={(e) => setReplyChannel(e.target.value as typeof replyChannel)}>
              <option value="WHATSAPP">WhatsApp</option>
              <option value="SMS">SMS</option>
              <option value="EMAIL">Email</option>
            </select>
            <select aria-label="Reply language" className="field w-auto py-1.5!" value={replyLanguage}
              onChange={(e) => setReplyLanguage(e.target.value as typeof replyLanguage)}>
              <option value="en">English</option>
              <option value="hi">Hindi</option>
              <option value="hinglish">Hinglish</option>
            </select>
            <button type="button" className={actionButtonClass} disabled={Boolean(busyAction)}
              onClick={() => void runAction('reply', () => crmApi.suggestReply(leadId, { channel: replyChannel, language: replyLanguage }), 'Reply draft generated for review.')}>
              <MessageSquareText size={15} /> {busyAction === 'reply' ? 'Drafting…' : 'Draft Reply'}
            </button>
          </div>
          {suggestedReply?.output.draftMessage && canOpenDraft && <>
            <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-2 text-sm text-slate-700">{String(suggestedReply.output.draftMessage)}</p>
            <Link className={actionButtonClass} to={inboxLink(leadId, draftChannel)} state={{ draft: {
              body: String(suggestedReply.output.draftMessage), subject: String(suggestedReply.output.subject ?? ''),
            } }}>Review draft in Inbox</Link>
          </>}
        </div>
      </details>
      <details ref={savedInsights} className="rounded-lg border border-slate-200 px-3 py-2">
        <summary className="cursor-pointer text-sm font-semibold text-slate-900">Saved insights</summary>
        {loading ? (
          <p className="mt-2 text-sm text-slate-500">Loading saved AI insights…</p>
        ) : !(score || summary || nextAction || requirements || suggestedTask || propertyMatch) ? (
          <p className="mt-2 text-sm text-slate-500">No saved insights yet.</p>
        ) : (
        <div className="mt-2 space-y-3">
          {/* Prominent Lead Score Card */}
          {score && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-4xl font-bold tracking-tight text-slate-900">
                    {scoreValue}
                  </span>
                  <span className="text-base font-medium text-slate-500">/ 100</span>
                </div>
                <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold tracking-wide text-teal-800">
                  {scoreBand} LEAD
                </span>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Heuristic readiness score
                </p>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all ${scoreBarColor}`}
                    style={{ width: `${Math.max(0, Math.min(100, scoreValue))}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-sm">
                <div className="rounded-lg bg-white p-2.5 border border-slate-200/80">
                  <span className="text-xs text-slate-500">Positive CRM signals</span>
                  <p className="mt-0.5 font-semibold text-emerald-700">
                    {Array.isArray(score.output.signals) ? score.output.signals.length : 0}
                  </p>
                </div>
                <div className="rounded-lg bg-white p-2.5 border border-slate-200/80">
                  <span className="text-xs text-slate-500">Missing-info penalties</span>
                  <p className="mt-0.5 font-semibold text-amber-700">
                    {Array.isArray(score.output.missingInfoPenalties)
                      ? score.output.missingInfoPenalties.length
                      : 0}
                  </p>
                </div>
              </div>

              <p className="text-[15px] leading-relaxed text-slate-700">
                {score.output.explanation}
              </p>
              <p className="text-xs text-slate-500">
                This is a heuristic engagement/readiness score, not a predicted conversion probability.
              </p>
            </div>
          )}

          {/* Conversation Summary */}
          {summary && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <FileText size={16} className="text-teal-700" />
                <h3 className="text-base font-semibold text-slate-900">Conversation Summary</h3>
              </div>
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-700">
                {summary.output.summary}
              </p>
              {Array.isArray(summary.output.referencedEventIds) &&
                summary.output.referencedEventIds.length > 0 && (
                  <p className="text-xs text-slate-500">
                    Referenced records: {summary.output.referencedEventIds.slice(0, 4).join(', ')}
                  </p>
                )}
            </div>
          )}

          {/* Next Best Action */}
          {nextAction && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                  <Compass size={16} className="text-teal-700" /> Next Best Action
                </h3>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                  {nextAction.output.priority} PRIORITY
                </span>
              </div>
              <p className="text-base font-semibold text-teal-800">
                {nextAction.output.recommendedAction}
              </p>
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-700">
                {nextAction.output.reason}
              </p>
            </div>
          )}

          {/* Extracted Requirements */}
          {requirements && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                  <SlidersHorizontal size={16} className="text-teal-700" /> Extracted Requirements
                </h3>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  {requirements.reviewStatus.replaceAll('_', ' ')}
                </span>
              </div>

              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2.5">
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Property Type</span>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {requirements.output.propertyType?.value || 'Unknown'}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Location</span>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {requirements.output.preferredLocation?.value || 'Unknown'}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">Budget</span>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {formatBudget(
                      requirements.output.minBudget?.value,
                      requirements.output.maxBudget?.value,
                      requirements.output.currency?.value || 'INR'
                    )}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <span className="text-xs text-slate-500">BHK / Intent</span>
                  <p className="mt-0.5 text-sm font-semibold text-slate-900">
                    {requirements.output.bhk?.value ? `${requirements.output.bhk.value} BHK` : '—'} ·{' '}
                    {requirements.output.intent?.value || '—'}
                  </p>
                </div>
              </div>

              {requirements.reviewStatus === 'PENDING_REVIEW' && (
                <div className="flex flex-wrap gap-3 pt-1">
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void review(requirements, 'APPLY')}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Check size={16} /> Approve & Apply
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={() => void review(requirements, 'REJECT')}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <X size={16} /> Reject
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Suggested Follow-up Task */}
          {suggestedTask && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                  <CalendarCheck2 size={16} className="text-teal-700" /> Suggested Follow-up Task
                </h3>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  {suggestedTask.reviewStatus.replaceAll('_', ' ')}
                </span>
              </div>
              <p className="text-base font-semibold text-slate-900">{suggestedTask.output.title}</p>
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-700">
                {suggestedTask.output.reason}
              </p>
              {suggestedTask.output.isDateAmbiguous && (
                <p className="rounded-lg bg-amber-50 p-2.5 text-sm text-amber-800">
                  {suggestedTask.output.dateConfirmationPrompt ||
                    'Date is ambiguous — please confirm exact due date before creating.'}
                </p>
              )}
              {['PENDING_REVIEW', 'APPROVED'].includes(suggestedTask.reviewStatus) && (
                <TaskSuggestionForm key={suggestedTask.id} suggestion={suggestedTask} disabled={Boolean(busyAction)}
                  onApply={(details) => void review(suggestedTask, 'APPLY', details)}
                  onReject={() => void review(suggestedTask, 'REJECT')} />
              )}
            </div>
          )}

          {/* Inventory-Grounded Property Match */}
          {propertyMatch && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <Building2 size={16} className="text-teal-700" /> AI Inventory Matches
              </h3>
              {recommendations.length === 0 && <p className="text-sm text-slate-600">No AI recommendations match this lead’s current requirements and inventory.</p>}
              {recommendations.length > 0 && recommendations.length === savedMatches.length && (
                <p className="text-sm text-slate-600">{propertyMatch.output.summary}</p>
              )}
              {recommendations.slice(0, 3).map((m) => (
                  <div key={m.propertyId} className="rounded-xl border border-teal-100 bg-teal-50/70 p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-900">
                      <span>{m.property?.title || m.property?.projectName || m.propertyId}</span>
                      <span className="text-teal-800">{m.matchScore}% match</span>
                    </div>
                    <p className="text-sm leading-relaxed text-slate-700">{m.matchRationale}</p>
                  </div>
                ))}
            </div>
          )}
        </div>
        )}
      </details>
    </section>
  );
}

function TaskSuggestionForm({ suggestion, disabled, onApply, onReject }: {
  suggestion: AIInsight;
  disabled: boolean;
  onApply: (input: { title: string; description: string; dueAt: string }) => void;
  onReject: () => void;
}) {
  const [title, setTitle] = useState(String(suggestion.output.title ?? ''));
  const [description, setDescription] = useState(String(suggestion.output.description ?? ''));
  const [dueAt, setDueAt] = useState(() => {
    const date = new Date(String(suggestion.output.suggestedDueAt ?? ''));
    if (!Number.isFinite(date.getTime())) return '';
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });

  return <form className="space-y-3" onSubmit={(event) => {
    event.preventDefault();
    if (!disabled && title.trim().length >= 2 && dueAt) {
      onApply({ title: title.trim(), description: description.trim(), dueAt: new Date(dueAt).toISOString() });
    }
  }}>
    <fieldset className="space-y-3" disabled={disabled}>
      <label className="block text-sm font-medium">Follow-up title
        <input className="field mt-1" value={title} onChange={(event) => setTitle(event.target.value)} minLength={2} maxLength={200} required />
      </label>
      <label className="block text-sm font-medium">Follow-up details
        <textarea className="field mt-1" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} />
      </label>
      <label className="block text-sm font-medium">Due date and time
        <input type="datetime-local" className="field mt-1" value={dueAt} onChange={(event) => setDueAt(event.target.value)} required />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="button-primary" disabled={title.trim().length < 2 || !dueAt}><Check size={16} /> Approve &amp; Create Task</button>
        <button type="button" className="button-secondary" onClick={onReject}><X size={16} /> Reject</button>
      </div>
    </fieldset>
  </form>;
}
