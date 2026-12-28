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

export interface Task {
  id: string;
  title: string;
  description?: string | null;
  dueAt: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH';
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED';
  lead?: { id: string; fullName: string } | null;
}

export interface SiteVisit {
  id: string;
  scheduledAt: string;
  status: string;
  lead?: { id: string; fullName: string } | null;
  property?: { id: string; title: string; projectName?: string } | null;
}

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
