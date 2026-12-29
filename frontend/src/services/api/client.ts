import type { ApiResponse, AuthPayload, User, Lead, LeadInput, Pagination, Activity, TimelineEntry, LeadPropertyLink, PropertyMatch, Property, PropertyInput, CommunicationCapabilities, CommunicationEvent, AIInsight, AIInsightType, AIReviewStatus, DashboardAnalytics } from '../../types/api';
import type { CreateTaskInput, Task, TaskAssignee, UpdateTaskInput } from '../../types/api';
import type { ScheduleSiteVisitInput, SiteVisit, SiteVisitSummary, UpdateSiteVisitInput } from '../../types/api';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || 'http://localhost:5000/api/v1';
const ACCESS_TOKEN_KEY = 'estateflow.accessToken';
const REFRESH_TOKEN_KEY = 'estateflow.refreshToken';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

export const tokenStore = {
  getAccessToken: () => sessionStorage.getItem(ACCESS_TOKEN_KEY),
  getRefreshToken: () => sessionStorage.getItem(REFRESH_TOKEN_KEY),
  setTokens: (payload: Pick<AuthPayload, 'accessToken' | 'refreshToken'>) => {
    sessionStorage.setItem(ACCESS_TOKEN_KEY, payload.accessToken);
    sessionStorage.setItem(REFRESH_TOKEN_KEY, payload.refreshToken);
  },
  clear: () => {
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_TOKEN_KEY);
  },
};

const parseResponse = async <T>(response: Response): Promise<ApiResponse<T> | undefined> => {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as ApiResponse<T>;
  } catch {
    return undefined;
  }
};

const refreshAccessToken = async (): Promise<boolean> => {
  const refreshToken = tokenStore.getRefreshToken();
  if (!refreshToken) return false;

  const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  });
  const body = await parseResponse<{ accessToken: string; refreshToken: string }>(response);
  if (!response.ok || !body?.data) {
    tokenStore.clear();
    return false;
  }
  tokenStore.setTokens(body.data);
  return true;
};

const requestEnvelope = async <T>(path: string, options: RequestInit = {}, retry = true): Promise<ApiResponse<T>> => {
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const token = tokenStore.getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  } catch {
    throw new ApiError(0, 'Unable to reach the CRM API. Check that the backend is running.');
  }

  if (response.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshAccessToken()) return requestEnvelope<T>(path, options, false);
    tokenStore.clear();
  }

  const body = await parseResponse<T>(response);
  if (!response.ok) {
    const errorBody = body as (ApiResponse<T> & { error?: { message?: string; code?: string; details?: unknown } }) | undefined;
    throw new ApiError(response.status, errorBody?.error?.message || errorBody?.message || 'The request could not be completed.', errorBody?.error?.code, errorBody?.error?.details);
  }
  return body as ApiResponse<T>;
};

export const apiRequest = async <T>(path: string, options: RequestInit = {}, retry = true): Promise<T> => {
  const body = await requestEnvelope<T>(path, options, retry);
  return body.data as T;
};

const apiRequestWithMeta = async <T>(path: string, options: RequestInit = {}): Promise<{ data: T; pagination?: Pagination }> => {
  const body = await requestEnvelope<T>(path, options);
  return { data: body.data as T, pagination: body.pagination };
};

export const authApi = {
  login: (email: string, password: string) => apiRequest<AuthPayload>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (input: { organizationName: string; name: string; email: string; password: string }) =>
    apiRequest<AuthPayload>('/auth/register', { method: 'POST', body: JSON.stringify(input) }),
  me: () => apiRequest<User>('/auth/me'),
  logout: () => apiRequest<{ message: string }>('/auth/logout', { method: 'POST' }),
};

export const crmApi = {
  getLeads: (query = 'limit=100&sortBy=createdAt&sortOrder=desc') => apiRequest<Lead[]>(`/leads?${query}`),
  listLeads: (query = 'limit=20&sortBy=createdAt&sortOrder=desc') => apiRequestWithMeta<Lead[]>(`/leads?${query}`),
  getLead: (id: string) => apiRequest<Lead>(`/leads/${id}`),
  createLead: (input: LeadInput) => apiRequest<Lead>('/leads', { method: 'POST', body: JSON.stringify(input) }),
  updateLead: (id: string, input: Partial<LeadInput>) => apiRequest<Lead>(`/leads/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  updateLeadStage: (id: string, stage: string, reason?: string) => apiRequest<Lead>(`/leads/${id}/stage`, { method: 'PATCH', body: JSON.stringify({ stage, reason }) }),
  addLeadNote: (id: string, description: string, title = 'Agent note') => apiRequest<Activity>(`/leads/${id}/notes`, { method: 'POST', body: JSON.stringify({ title, description }) }),
  getLeadActivities: (id: string) => apiRequest<Activity[]>(`/leads/${id}/activities`),
  getLeadTimeline: async (id: string) => {
    const entries = await apiRequest<Array<{ kind: string; timestamp: string; data: Record<string, unknown> }>>(`/leads/${id}/timeline`);
    return entries.map((entry, index) => ({
      ...entry.data,
      kind: entry.kind,
      createdAt: entry.timestamp,
      occurredAt: entry.timestamp,
      id: String(entry.data.id ?? `${entry.kind}-${entry.timestamp}-${index}`),
    })) as TimelineEntry[];
  },
  getLeadProperties: (id: string) => apiRequest<LeadPropertyLink[]>(`/leads/${id}/properties`),
  matchLeadProperties: (id: string) => apiRequest<{ lead: Lead; matches: PropertyMatch[] }>(`/properties/match/${id}`),
  listProperties: (query = 'limit=20&page=1&sortBy=createdAt&sortOrder=desc') => apiRequestWithMeta<Property[]>(`/properties?${query}`),
  getProperty: (id: string) => apiRequest<Property>(`/properties/${id}`),
  createProperty: (input: PropertyInput) => apiRequest<Property>('/properties', { method: 'POST', body: JSON.stringify(input) }),
  updateProperty: (id: string, input: Partial<PropertyInput>) => apiRequest<Property>(`/properties/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteProperty: (id: string) => apiRequest<{ message: string }>(`/properties/${id}`, { method: 'DELETE' }),
  linkPropertyToLead: (leadId: string, input: { propertyId: string; status?: string; matchScore?: number; matchReason?: string }) => apiRequest<LeadPropertyLink>(`/leads/${leadId}/properties`, { method: 'POST', body: JSON.stringify(input) }),
  unlinkPropertyFromLead: (leadId: string, propertyId: string) => apiRequest<{ message: string }>(`/leads/${leadId}/properties/${propertyId}`, { method: 'DELETE' }),
  getInbox: (query = 'limit=50&page=1') => apiRequestWithMeta<CommunicationEvent[]>(`/communications/inbox?${query}`),
  getCommunicationCapabilities: () => apiRequest<CommunicationCapabilities>('/communications/capabilities'),
  getLeadCommunicationHistory: (leadId: string) => apiRequest<CommunicationEvent[]>(`/communications/lead/${leadId}`),
  sendWhatsApp: (input: { leadId: string; body: string }) => apiRequest<CommunicationEvent>('/communications/whatsapp/send', { method: 'POST', body: JSON.stringify(input) }),
  sendSms: (input: { leadId: string; body: string }) => apiRequest<CommunicationEvent>('/communications/sms/send', { method: 'POST', body: JSON.stringify(input) }),
  startGmailOAuth: () => apiRequest<{ authorizationUrl: string }>('/communications/email/oauth/start'),
  getGmailStatus: () => apiRequest<{ connected: boolean; emailAddress?: string | null }>('/communications/email/status'),
  sendEmail: (input: { leadId: string; to: string; subject: string; body: string; propertyId?: string }) => apiRequest<CommunicationEvent>('/communications/email/send', { method: 'POST', body: JSON.stringify(input) }),
  getCallRecording: async (callId: string) => {
    const headers = new Headers({ Accept: 'audio/mpeg' }); const token = tokenStore.getAccessToken(); if (token) headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(`${API_BASE_URL}/calls/${callId}/recording`, { headers }); if (!response.ok) throw new ApiError(response.status, 'Call recording is not available.'); return URL.createObjectURL(await response.blob());
  },
  getTasks: (query = 'limit=100&sortOrder=asc') => apiRequest<Task[]>(`/tasks?${query}`),
  listTasks: (query: string) => apiRequestWithMeta<Task[]>(`/tasks?${query}`),
  getTask: (id: string) => apiRequest<Task>(`/tasks/${id}`),
  listTaskAssignees: () => apiRequest<TaskAssignee[]>('/tasks/assignees'),
  createTask: (input: CreateTaskInput) => apiRequest<Task>('/tasks', { method: 'POST', body: JSON.stringify(input) }),
  updateTask: (id: string, input: UpdateTaskInput) => apiRequest<Task>(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  assignTask: (id: string, assignedToId: string) => apiRequest<Task>(`/tasks/${id}/assign`, { method: 'PATCH', body: JSON.stringify({ assignedToId }) }),
  completeTask: (id: string) => apiRequest<Task>(`/tasks/${id}/complete`, { method: 'PATCH' }),
  deleteTask: (id: string) => requestEnvelope<never>(`/tasks/${id}`, { method: 'DELETE' }),
  getSiteVisits: (query = 'limit=100&sortOrder=asc') => apiRequest<SiteVisit[]>(`/site-visits?${query}`),
  listSiteVisits: async (query: string) => {
    const result = await requestEnvelope<SiteVisit[]>(`/site-visits?${query}`) as ApiResponse<SiteVisit[]> & { summary?: SiteVisitSummary };
    return { data: result.data ?? [], pagination: result.pagination, summary: result.summary };
  },
  getSiteVisit: (id: string) => apiRequest<SiteVisit>(`/site-visits/${id}`),
  scheduleSiteVisit: (input: ScheduleSiteVisitInput) => apiRequest<{ visit: SiteVisit; followUpTask: Task | null }>('/site-visits', { method: 'POST', body: JSON.stringify(input) }),
  updateSiteVisit: (id: string, input: UpdateSiteVisitInput) => apiRequest<SiteVisit>(`/site-visits/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  cancelSiteVisit: (id: string, reason?: string) => apiRequest<SiteVisit>(`/site-visits/${id}/cancel`, { method: 'PATCH', body: JSON.stringify({ reason }) }),
  getProperties: (query = 'limit=100&sortBy=createdAt&sortOrder=desc') => apiRequest<import('../../types/api').Property[]>(`/properties?${query}`),
  listAIInsights: (query = 'limit=30') => apiRequest<AIInsight[]>(`/ai/insights?${query}`),
  generateLeadSummary: (leadId: string) => apiRequest<AIInsight>(`/ai/leads/${leadId}/summary`, { method: 'POST' }),
  extractLeadRequirements: (leadId: string) => apiRequest<AIInsight>(`/ai/leads/${leadId}/extract-requirements`, { method: 'POST' }),
  scoreLeadWithAI: (leadId: string) => apiRequest<AIInsight>(`/ai/leads/${leadId}/score`, { method: 'POST' }),
  suggestNextAction: (leadId: string) => apiRequest<AIInsight>(`/ai/leads/${leadId}/next-action`, { method: 'POST' }),
  suggestReply: (leadId: string, input: { channel: 'WHATSAPP' | 'SMS' | 'EMAIL'; language: 'en' | 'hi' | 'hinglish' }) =>
    apiRequest<AIInsight>(`/ai/leads/${leadId}/suggest-reply`, { method: 'POST', body: JSON.stringify(input) }),
  suggestTask: (leadId: string) => apiRequest<AIInsight>(`/ai/leads/${leadId}/suggest-task`, { method: 'POST' }),
  aiMatchProperties: (leadId: string) => apiRequest<AIInsight>(`/ai/leads/${leadId}/match-properties`, { method: 'POST' }),
  reviewAIInsight: (
    id: string,
    input: { decision: 'APPROVE' | 'REJECT' | 'APPLY'; dueAt?: string; title?: string; description?: string }
  ) => apiRequest<AIInsight | { insight: AIInsight; appliedRecord: unknown }>(`/ai/insights/${id}/review`, { method: 'POST', body: JSON.stringify(input) }),
  aiFilterTypes: { types: ['SUMMARY', 'REQUIREMENT_EXTRACTION', 'LEAD_SCORE', 'NEXT_ACTION', 'SUGGESTED_REPLY', 'SUGGESTED_TASK', 'PROPERTY_MATCH'] as AIInsightType[], statuses: ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'APPLIED'] as AIReviewStatus[] },
  getDashboardAnalytics: (query = '') =>
    apiRequest<DashboardAnalytics>(`/dashboard/analytics${query ? `?${query}` : ''}`),
};
