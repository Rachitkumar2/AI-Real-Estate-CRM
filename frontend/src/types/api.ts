export type UserRole = 'MANAGER' | 'AGENT';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  phone?: string | null;
  isActive?: boolean;
  organizationId: string;
  organization?: Organization;
}

export interface AuthPayload {
  user: User;
  organization: Organization;
  accessToken: string;
  refreshToken: string;
}

export interface Lead {
  id: string;
  fullName: string;
  phone: string;
  email?: string | null;
  priority: 'LOW' | 'MEDIUM' | 'HIGH';
  stage: string;
  source?: string | null;
  leadScore: number;
  ownerId?: string | null;
  owner?: User | null;
  location?: string | null;
  propertyType?: string | null;
  minBudget?: string | number | null;
  maxBudget?: string | number | null;
  currency?: string | null;
  intent?: string | null;
  timeframe?: string | null;
  tags?: string[];
  lastContactAt?: string | null;
  nextFollowUpAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeadInput {
  fullName: string;
  phone: string;
  email?: string | null;
  source?: string;
  location?: string | null;
  propertyType?: string | null;
  minBudget?: number | null;
  maxBudget?: number | null;
  currency?: string;
  intent?: string | null;
  timeframe?: string | null;
  tags?: string[];
  priority?: 'LOW' | 'MEDIUM' | 'HIGH';
  nextFollowUpAt?: string | null;
}

export interface Activity {
  id: string;
  type: string;
  title?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
  user?: { id: string; name: string; email?: string } | null;
}

export interface TimelineEntry {
  kind: 'ACTIVITY' | 'COMMUNICATION' | 'CALL' | 'TASK' | 'SITE_VISIT' | 'STAGE_HISTORY' | string;
  id: string;
  createdAt?: string;
  occurredAt?: string;
  type?: string;
  title?: string | null;
  description?: string | null;
  stage?: string;
  fromStage?: string | null;
  toStage?: string | null;
  user?: { id: string; name: string; email?: string } | null;
  [key: string]: unknown;
}

export interface LeadPropertyLink {
  id: string;
  property: Property;
  status?: string;
  matchScore?: number | null;
  matchReason?: string | null;
  createdAt?: string;
}

export interface PropertyMatch {
  property: Property;
  matchScore: number;
  reasons: string[];
}

export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH';
export type TaskStatus = 'PENDING' | 'COMPLETED' | 'CANCELLED';

export interface TaskAssignee {
  id: string;
  name: string;
  role: UserRole;
}

export interface Task {
  id: string;
  title: string;
  description?: string | null;
  leadId: string;
  assignedToId: string | null;
  dueAt: string;
  priority: TaskPriority;
  status: TaskStatus;
  completedAt: string | null;
  lead?: { id: string; fullName: string; phone?: string } | null;
  assignedTo?: { id: string; name: string; email: string } | null;
}

export type TaskFields = Pick<Task, 'title' | 'description' | 'dueAt' | 'priority'>;
export type CreateTaskInput = TaskFields & { leadId: string; assignedToId?: string };
export type UpdateTaskInput = Partial<TaskFields & Pick<Task, 'status'>>;

export type SiteVisitStatus = 'SCHEDULED' | 'RESCHEDULED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

export interface SiteVisitSummary {
  total: number;
  scheduled: number;
  completed: number;
  cancelled: number;
  upcoming: number;
  today: number;
}

export interface SiteVisit {
  id: string;
  leadId: string;
  propertyId: string;
  assignedToId: string | null;
  scheduledAt: string;
  status: SiteVisitStatus;
  customerFeedback: string | null;
  createdAt: string;
  updatedAt: string;
  lead?: { id: string; fullName: string; phone?: string } | null;
  property?: { id: string; title: string; projectName?: string; location?: string } | null;
  assignedTo?: { id: string; name: string } | null;
  history?: Array<{
    id: string; title: string; description: string | null; createdAt: string; user: { name: string } | null;
  }>;
}

export type ScheduleSiteVisitInput = Pick<SiteVisit, 'leadId' | 'propertyId' | 'scheduledAt'> & {
  assignedToId?: string;
  customerFeedback?: string | null;
  createFollowUpTask?: boolean;
};
export type UpdateSiteVisitInput = Partial<Pick<SiteVisit, 'scheduledAt' | 'customerFeedback' | 'status'>> & { assignedToId?: string };

export interface Property {
  id: string;
  projectName: string;
  title: string;
  location: string;
  propertyType: string;
  price: string | number;
  currency: string;
  sizeSqFt?: number | null;
  bedrooms?: number | null;
  availability: string;
  description?: string | null;
  brochureUrl?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface PropertyInput {
  projectName: string;
  title: string;
  location: string;
  propertyType: string;
  price: number;
  currency?: string;
  sizeSqFt?: number | null;
  bedrooms?: number | null;
  availability?: string;
  description?: string | null;
  brochureUrl?: string | null;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  pagination?: Pagination;
  message?: string;
}

export type CommunicationChannel = 'WHATSAPP' | 'SMS' | 'EMAIL' | 'CALL' | 'ACTIVITY';
export interface CommunicationCapabilities { whatsappConfigured: boolean; smsConfigured: boolean; exotelConfigured: boolean; gmailConfigured: boolean; gmailConnected: boolean; gmailAddress?: string | null; }
export interface CommunicationEvent {
  kind: 'COMMUNICATION' | 'CALL' | 'ACTIVITY' | string;
  id: string;
  lead?: { id: string; fullName: string; phone?: string | null; email?: string | null } | null;
  channel: CommunicationChannel | string;
  direction?: string;
  status?: string;
  provider?: string;
  providerMessageId?: string | null;
  threadId?: string | null;
  subject?: string | null;
  body?: string | null;
  fromAddress?: string | null;
  toAddress?: string | null;
  timestamp: string;
  durationSeconds?: number | null;
  recording?: { id: string; status: string; durationSeconds?: number | null; consentObtained?: boolean } | null;
  type?: string;
  metadata?: Record<string, unknown> | null;
  linkedCommunicationId?: string | null;
  conversationKey?: string;
}

export type AIInsightType =
  | 'SUMMARY'
  | 'REQUIREMENT_EXTRACTION'
  | 'LEAD_SCORE'
  | 'NEXT_ACTION'
  | 'SUGGESTED_REPLY'
  | 'SUGGESTED_TASK'
  | 'PROPERTY_MATCH';

export type AIReviewStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'APPLIED';

export interface AIInsight {
  id: string;
  organizationId: string;
  leadId: string;
  type: AIInsightType;
  model: string;
  promptVersion: string;
  inputRefs?: Record<string, unknown> | null;
  output: Record<string, any>;
  reviewStatus: AIReviewStatus;
  reviewedById?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  lead?: { id: string; fullName: string; stage?: string; phone?: string | null } | null;
  reviewedBy?: { id: string; name: string; role: string } | null;
}

export interface DashboardAnalytics {
  kpis: {
    totalLeads: number;
    newLeads: number;
    qualifiedLeads: number;
    activeLeads: number;
    bookedLeads: number;
    lostLeads: number;
    highPriorityLeads: number;
    pendingTasks: number;
    overdueTasks: number;
    completedSiteVisits: number;
    upcomingSiteVisits: number;
    availableProperties: number;
    conversionRate: number;
    avgFirstResponseMinutes: number | null;
    respondedLeadCount: number;
  };
  conversion: {
    eligibleCohortCount: number;
    bookedCount: number;
    conversionRate: number;
    formula: string;
    trends: Array<{ date: string; leadsCreated: number; booked: number }>;
  };
  funnel: Array<{
    stage: string;
    count: number;
    percentage: number;
    dropOffPct: number | null;
  }>;
  leadsBySource: Array<{ source: string; count: number; percentage: number }>;
  leadsByLocation: Array<{ location: string; count: number; percentage: number }>;
  propertiesByLocation: Array<{ location: string; count: number }>;
  communications: {
    totals: { whatsapp: number; sms: number; email: number; calls: number };
    trends: Array<{
      date: string;
      whatsapp: number;
      sms: number;
      email: number;
      calls: number;
      total: number;
    }>;
  };
  agentPerformance: Array<{
    agentId: string;
    name: string;
    role: string;
    leadsAssigned: number;
    leadsContacted: number;
    tasksCompleted: number;
    overdueTasks: number;
    siteVisitsHandled: number;
    bookingsAchieved: number;
    conversionRate: number;
  }>;
  followUps: {
    upcomingTasks: Array<{
      id: string;
      title: string;
      dueAt: string;
      priority: string;
      lead?: { id: string; fullName: string } | null;
    }>;
    overdueTasks: Array<{
      id: string;
      title: string;
      dueAt: string;
      priority: string;
      lead?: { id: string; fullName: string } | null;
    }>;
    upcomingSiteVisits: Array<{
      id: string;
      scheduledAt: string;
      status: string;
      lead?: { id: string; fullName: string } | null;
      property?: { id: string; projectName: string; title: string } | null;
    }>;
    recentActivities: Array<{
      id: string;
      type: string;
      title: string;
      description?: string | null;
      createdAt: string;
      lead?: { id: string; fullName: string } | null;
    }>;
  };
  aiInsights: {
    neglectedLeads: Array<{
      leadId: string;
      fullName: string;
      stage: string;
      priority: string;
      lastContactAt: string | null;
      reason: string;
    }>;
    highPriorityAttentionCount: number;
    recentInsights: AIInsight[];
  };
  filterOptions: {
    agents: Array<{ id: string; name: string; role: string }>;
    sources: string[];
    locations: string[];
  };
}
