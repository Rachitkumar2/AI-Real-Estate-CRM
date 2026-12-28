import {
  PrismaClient,
  UserRole,
  LeadSource,
  PropertyType,
  LeadIntent,
  Priority,
  LeadStage,
  PropertyAvailability,
  LeadPropertyStatus,
  CommunicationChannel,
  CommunicationDirection,
  CommunicationStatus,
  TaskStatus,
  SiteVisitStatus,
  ActivityType,
} from '@prisma/client';
import bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding PostgreSQL database with synthetic multi-tenant CRM data...');

  // Clean existing data in reverse dependency order for clean re-seeding
  await prisma.activity.deleteMany();
  await prisma.aIInsight.deleteMany();
  await prisma.webhookEvent.deleteMany();
  await prisma.stageHistory.deleteMany();
  await prisma.siteVisit.deleteMany();
  await prisma.task.deleteMany();
  await prisma.callRecording.deleteMany();
  await prisma.call.deleteMany();
  await prisma.communication.deleteMany();
  await prisma.leadProperty.deleteMany();
  await prisma.messageTemplate.deleteMany();
  await prisma.property.deleteMany();
  await prisma.lead.deleteMany();
  await prisma.user.deleteMany();
  await prisma.organization.deleteMany();

  const passwordHash = await bcrypt.hash('Password@123', 10);

  // =========================================================================
  // 1. TWO ISOLATED ORGANIZATIONS
  // =========================================================================
  const orgHorizon = await prisma.organization.create({
    data: {
      name: 'Horizon Estates',
      slug: 'horizon-estates',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
    },
  });

  const orgApex = await prisma.organization.create({
    data: {
      name: 'Apex Realty Group',
      slug: 'apex-realty',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
    },
  });

  // =========================================================================
  // 2. USERS (MANAGER & AGENT ROLES PER ORG)
  // =========================================================================
  const horizonManager = await prisma.user.create({
    data: {
      organizationId: orgHorizon.id,
      name: 'Aarav Sharma',
      email: 'manager@horizon.test',
      passwordHash,
      role: UserRole.MANAGER,
      phone: '+919800000001',
    },
  });

  const horizonAgentA = await prisma.user.create({
    data: {
      organizationId: orgHorizon.id,
      name: 'Neha Verma',
      email: 'agent.a@horizon.test',
      passwordHash,
      role: UserRole.AGENT,
      phone: '+919800000002',
    },
  });

  const horizonAgentB = await prisma.user.create({
    data: {
      organizationId: orgHorizon.id,
      name: 'Rohan Kapoor',
      email: 'agent.b@horizon.test',
      passwordHash,
      role: UserRole.AGENT,
      phone: '+919800000003',
    },
  });

  const apexManager = await prisma.user.create({
    data: {
      organizationId: orgApex.id,
      name: 'Vikram Nair',
      email: 'manager@apex.test',
      passwordHash,
      role: UserRole.MANAGER,
      phone: '+919900000001',
    },
  });

  const apexAgentA = await prisma.user.create({
    data: {
      organizationId: orgApex.id,
      name: 'Sneha Iyer',
      email: 'agent.a@apex.test',
      passwordHash,
      role: UserRole.AGENT,
      phone: '+919900000002',
    },
  });

  // =========================================================================
  // 3. SYNTHETIC PROPERTIES (9 PROPERTIES ACROSS 2 ORGS)
  // =========================================================================
  const horizonProperties = await Promise.all([
    prisma.property.create({
      data: {
        organizationId: orgHorizon.id,
        projectName: 'Demo Residence A',
        title: '3 BHK Ready-to-Move Apartment on Rajpur Road',
        location: 'Rajpur Road, Dehradun',
        propertyType: PropertyType.APARTMENT,
        price: 8500000,
        currency: 'INR',
        sizeSqFt: 1650,
        bedrooms: 3,
        availability: PropertyAvailability.AVAILABLE,
        description: 'Spacious 3 BHK apartment in a gated community with clubhouse and mountain view.',
        brochureUrl: 'https://example.test/brochures/demo-residence-a.pdf',
      },
    }),
    prisma.property.create({
      data: {
        organizationId: orgHorizon.id,
        projectName: 'Demo Residence B',
        title: '3 BHK Premium Corner Flat on Rajpur Road',
        location: 'Rajpur Road, Dehradun',
        propertyType: PropertyType.APARTMENT,
        price: 8800000,
        currency: 'INR',
        sizeSqFt: 1720,
        bedrooms: 3,
        availability: PropertyAvailability.AVAILABLE,
        description: 'Corner 3 BHK unit with modular kitchen, 2 covered parking slots, and 24x7 security.',
        brochureUrl: 'https://example.test/brochures/demo-residence-b.pdf',
      },
    }),
    prisma.property.create({
      data: {
        organizationId: orgHorizon.id,
        projectName: 'Westside Residences',
        title: '2 BHK Gated Community Apartment',
        location: 'Westside, Dehradun',
        propertyType: PropertyType.APARTMENT,
        price: 11000000,
        currency: 'INR',
        sizeSqFt: 1050,
        bedrooms: 2,
        availability: PropertyAvailability.AVAILABLE,
        description: 'Modern 2 BHK apartment in a gated enclave with landscaped gardens.',
        brochureUrl: 'https://example.test/brochures/westside-residences.pdf',
      },
    }),
    prisma.property.create({
      data: {
        organizationId: orgHorizon.id,
        projectName: 'Riverdale Enclave',
        title: '2 BHK Park-Facing Apartment',
        location: 'Westside, Dehradun',
        propertyType: PropertyType.APARTMENT,
        price: 11800000,
        currency: 'INR',
        sizeSqFt: 1080,
        bedrooms: 2,
        availability: PropertyAvailability.AVAILABLE,
        description: 'Park-facing 2 BHK with power backup and gym.',
        brochureUrl: 'https://example.test/brochures/riverdale-enclave.pdf',
      },
    }),
    prisma.property.create({
      data: {
        organizationId: orgHorizon.id,
        projectName: 'Greenview Villas',
        title: '4 BHK Independent Luxury Villa',
        location: 'Sahastradhara Road, Dehradun',
        propertyType: PropertyType.VILLA,
        price: 22000000,
        currency: 'INR',
        sizeSqFt: 3200,
        bedrooms: 4,
        availability: PropertyAvailability.AVAILABLE,
        description: 'Independent 4 BHK villa with private lawn and terrace.',
        brochureUrl: 'https://example.test/brochures/greenview-villas.pdf',
      },
    }),
  ]);

  const apexProperties = await Promise.all([
    prisma.property.create({
      data: {
        organizationId: orgApex.id,
        projectName: 'Lakeview Towers',
        title: '3 BHK Lake-Facing Apartment',
        location: 'Whitefield, Bengaluru',
        propertyType: PropertyType.APARTMENT,
        price: 14500000,
        currency: 'INR',
        sizeSqFt: 1850,
        bedrooms: 3,
        availability: PropertyAvailability.AVAILABLE,
        description: 'High-rise 3 BHK near ITPL with swimming pool and coworking lounge.',
        brochureUrl: 'https://example.test/brochures/lakeview-towers.pdf',
      },
    }),
    prisma.property.create({
      data: {
        organizationId: orgApex.id,
        projectName: 'Maple Grove Plots',
        title: '2400 SqFt Residential Corner Plot',
        location: 'Sarjapur Road, Bengaluru',
        propertyType: PropertyType.PLOT,
        price: 9600000,
        currency: 'INR',
        sizeSqFt: 2400,
        availability: PropertyAvailability.AVAILABLE,
        description: 'BMRDA-approved gated layout plot ready for construction.',
        brochureUrl: 'https://example.test/brochures/maple-grove.pdf',
      },
    }),
    prisma.property.create({
      data: {
        organizationId: orgApex.id,
        projectName: 'Hillcrest Commercial Hub',
        title: 'Grade-A Office Space',
        location: 'Indiranagar, Bengaluru',
        propertyType: PropertyType.COMMERCIAL,
        price: 35000000,
        currency: 'INR',
        sizeSqFt: 2800,
        availability: PropertyAvailability.AVAILABLE,
        description: 'Prime commercial floor plate near metro station.',
        brochureUrl: 'https://example.test/brochures/hillcrest-commercial.pdf',
      },
    }),
    prisma.property.create({
      data: {
        organizationId: orgApex.id,
        projectName: 'Skyline Penthouse',
        title: '4 BHK Duplex Penthouse',
        location: 'Koramangala, Bengaluru',
        propertyType: PropertyType.PENTHOUSE,
        price: 42000000,
        currency: 'INR',
        sizeSqFt: 3800,
        bedrooms: 4,
        availability: PropertyAvailability.RESERVED,
        description: 'Duplex penthouse with private plunge pool.',
        brochureUrl: 'https://example.test/brochures/skyline-penthouse.pdf',
      },
    }),
  ]);

  // =========================================================================
  // 4. SYNTHETIC LEADS (12 LEADS ACROSS 2 ORGS)
  // =========================================================================
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000);
  const daysFromNow = (d: number) => new Date(now.getTime() + d * 24 * 3600 * 1000);
  const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 3600 * 1000);

  const priyaLead = await prisma.lead.create({
    data: {
      organizationId: orgHorizon.id,
      ownerId: horizonAgentA.id,
      fullName: 'Priya Mehta',
      phone: '+919876543001',
      email: 'priya.mehta@example.test',
      source: LeadSource.WHATSAPP,
      location: 'Rajpur Road, Dehradun',
      propertyType: PropertyType.APARTMENT,
      minBudget: 8000000,
      maxBudget: 9000000,
      currency: 'INR',
      intent: LeadIntent.BUY,
      preferences: { bedrooms: 3, readyToMove: true, gatedCommunity: true },
      timeframe: '1-2 months',
      tags: ['hot-lead', 'ready-to-move', '3bhk'],
      leadScore: 82,
      priority: Priority.HIGH,
      stage: LeadStage.SITE_VISIT_SCHEDULED,
      nextFollowUpAt: daysFromNow(1),
      firstResponseAt: hoursAgo(47),
      lastContactAt: hoursAgo(2),
      createdAt: hoursAgo(48),
    },
  });

  const arjunLead = await prisma.lead.create({
    data: {
      organizationId: orgHorizon.id,
      ownerId: horizonAgentA.id,
      fullName: 'Arjun Verma',
      phone: '+919876543002',
      email: 'arjun.verma@example.test',
      source: LeadSource.PORTAL,
      location: 'Westside, Dehradun',
      propertyType: PropertyType.APARTMENT,
      minBudget: 10000000,
      maxBudget: 12000000,
      currency: 'INR',
      intent: LeadIntent.BUY,
      preferences: { bedrooms: 2, gatedCommunity: true },
      timeframe: '2-3 months',
      tags: ['gated-community', '2bhk'],
      leadScore: 76,
      priority: Priority.HIGH,
      stage: LeadStage.QUALIFIED,
      nextFollowUpAt: daysFromNow(2),
      firstResponseAt: hoursAgo(23),
      lastContactAt: hoursAgo(5),
      createdAt: hoursAgo(24),
    },
  });

  const samLead = await prisma.lead.create({
    data: {
      organizationId: orgHorizon.id,
      ownerId: horizonAgentB.id,
      fullName: 'Sam Patel',
      phone: '+919876543003',
      email: 'sam.patel@example.test',
      source: LeadSource.CALL,
      location: 'Sahastradhara Road, Dehradun',
      propertyType: PropertyType.VILLA,
      minBudget: 18000000,
      maxBudget: 23000000,
      currency: 'INR',
      intent: LeadIntent.BUY,
      preferences: { bedrooms: 4, independent: true },
      timeframe: '3-6 months',
      tags: ['villa', 'luxury'],
      leadScore: 68,
      priority: Priority.MEDIUM,
      stage: LeadStage.PROPERTY_SHORTLISTED,
      nextFollowUpAt: daysAgo(1), // overdue follow-up
      firstResponseAt: hoursAgo(70),
      lastContactAt: hoursAgo(30),
      createdAt: hoursAgo(72),
    },
  });

  const kabirLead = await prisma.lead.create({
    data: {
      organizationId: orgHorizon.id,
      ownerId: horizonAgentB.id,
      fullName: 'Kabir Malhotra',
      phone: '+919876543004',
      email: 'kabir.m@example.test',
      source: LeadSource.WEBSITE,
      location: 'Rajpur Road, Dehradun',
      propertyType: PropertyType.APARTMENT,
      minBudget: 7500000,
      maxBudget: 9500000,
      currency: 'INR',
      intent: LeadIntent.BUY,
      timeframe: 'Immediate',
      tags: ['hinglish', 'weekend-visit'],
      leadScore: 74,
      priority: Priority.HIGH,
      stage: LeadStage.CONTACTED,
      nextFollowUpAt: daysFromNow(1),
      firstResponseAt: hoursAgo(10),
      lastContactAt: hoursAgo(6),
      createdAt: hoursAgo(12),
    },
  });

  await prisma.lead.createMany({
    data: [
      {
        organizationId: orgHorizon.id,
        ownerId: horizonAgentA.id,
        fullName: 'Meera Joshi',
        phone: '+919876543005',
        email: 'meera.joshi@example.test',
        source: LeadSource.REFERRAL,
        location: 'Rajpur Road, Dehradun',
        propertyType: PropertyType.APARTMENT,
        minBudget: 8200000,
        maxBudget: 9000000,
        intent: LeadIntent.BUY,
        leadScore: 91,
        priority: Priority.HIGH,
        stage: LeadStage.BOOKED,
        firstResponseAt: daysAgo(9),
        lastContactAt: daysAgo(1),
        createdAt: daysAgo(10),
      },
      {
        organizationId: orgHorizon.id,
        ownerId: horizonAgentB.id,
        fullName: 'Ritu Bansal',
        phone: '+919876543006',
        email: 'ritu.b@example.test',
        source: LeadSource.SOCIAL,
        location: 'Westside, Dehradun',
        propertyType: PropertyType.APARTMENT,
        minBudget: 6000000,
        maxBudget: 7000000,
        intent: LeadIntent.BUY,
        leadScore: 35,
        priority: Priority.LOW,
        stage: LeadStage.LOST,
        lostReason: 'Budget mismatch for Westside 2 BHK inventory',
        firstResponseAt: daysAgo(6),
        lastContactAt: daysAgo(4),
        createdAt: daysAgo(7),
      },
      {
        organizationId: orgHorizon.id,
        ownerId: horizonManager.id,
        fullName: 'Devendra Singh',
        phone: '+919876543007',
        email: 'devendra.s@example.test',
        source: LeadSource.EMAIL,
        location: 'Dehradun',
        propertyType: PropertyType.APARTMENT,
        minBudget: 8000000,
        maxBudget: 10000000,
        intent: LeadIntent.BUY,
        leadScore: 45,
        priority: Priority.MEDIUM,
        stage: LeadStage.NEW,
        createdAt: hoursAgo(3),
      },
    ],
  });

  // Apex Realty Leads (5 leads, completely isolated)
  const ananyaLead = await prisma.lead.create({
    data: {
      organizationId: orgApex.id,
      ownerId: apexAgentA.id,
      fullName: 'Ananya Rao',
      phone: '+919976543001',
      email: 'ananya.rao@example.test',
      source: LeadSource.PORTAL,
      location: 'Whitefield, Bengaluru',
      propertyType: PropertyType.APARTMENT,
      minBudget: 13000000,
      maxBudget: 16000000,
      intent: LeadIntent.BUY,
      tags: ['whitefield', '3bhk'],
      leadScore: 80,
      priority: Priority.HIGH,
      stage: LeadStage.NEGOTIATION,
      nextFollowUpAt: daysFromNow(1),
      firstResponseAt: daysAgo(4),
      lastContactAt: hoursAgo(8),
      createdAt: daysAgo(5),
    },
  });

  await prisma.lead.createMany({
    data: [
      {
        organizationId: orgApex.id,
        ownerId: apexAgentA.id,
        fullName: 'Siddharth Menon',
        phone: '+919976543002',
        email: 'siddharth.m@example.test',
        source: LeadSource.WHATSAPP,
        location: 'Sarjapur Road, Bengaluru',
        propertyType: PropertyType.PLOT,
        minBudget: 9000000,
        maxBudget: 11000000,
        intent: LeadIntent.BUY,
        leadScore: 70,
        priority: Priority.MEDIUM,
        stage: LeadStage.SITE_VISIT_COMPLETED,
        createdAt: daysAgo(6),
      },
      {
        organizationId: orgApex.id,
        ownerId: apexManager.id,
        fullName: 'Kiran Deshmukh',
        phone: '+919976543003',
        email: 'kiran.d@example.test',
        source: LeadSource.EMAIL,
        location: 'Indiranagar, Bengaluru',
        propertyType: PropertyType.COMMERCIAL,
        minBudget: 30000000,
        maxBudget: 38000000,
        intent: LeadIntent.BUY,
        leadScore: 65,
        priority: Priority.MEDIUM,
        stage: LeadStage.QUALIFIED,
        createdAt: daysAgo(3),
      },
      {
        organizationId: orgApex.id,
        ownerId: apexAgentA.id,
        fullName: 'Pooja Kulkarni',
        phone: '+919976543004',
        email: 'pooja.k@example.test',
        source: LeadSource.SMS,
        location: 'Whitefield, Bengaluru',
        propertyType: PropertyType.APARTMENT,
        minBudget: 12000000,
        maxBudget: 15000000,
        intent: LeadIntent.RENT,
        leadScore: 50,
        priority: Priority.LOW,
        stage: LeadStage.FUTURE_PROSPECT,
        createdAt: daysAgo(8),
      },
      {
        organizationId: orgApex.id,
        ownerId: apexAgentA.id,
        fullName: 'Nikhil Gowda',
        phone: '+919976543005',
        email: 'nikhil.g@example.test',
        source: LeadSource.CALL,
        location: 'Koramangala, Bengaluru',
        propertyType: PropertyType.PENTHOUSE,
        minBudget: 40000000,
        maxBudget: 45000000,
        intent: LeadIntent.BUY,
        leadScore: 88,
        priority: Priority.HIGH,
        stage: LeadStage.BOOKED,
        createdAt: daysAgo(12),
      },
    ],
  });

  // =========================================================================
  // 5. LEAD-PROPERTY SHORTLISTS, COMMUNICATIONS, TASKS, VISITS, TEMPLATES
  // =========================================================================
  await prisma.leadProperty.createMany({
    data: [
      {
        organizationId: orgHorizon.id,
        leadId: priyaLead.id,
        propertyId: horizonProperties[0].id,
        status: LeadPropertyStatus.SHORTLISTED,
        matchScore: 96,
        matchReason: 'Exact match: 3 BHK Apartment on Rajpur Road within INR 80–90L budget.',
      },
      {
        organizationId: orgHorizon.id,
        leadId: priyaLead.id,
        propertyId: horizonProperties[1].id,
        status: LeadPropertyStatus.SHARED,
        matchScore: 92,
        matchReason: '3 BHK corner unit on Rajpur Road at INR 88L.',
      },
      {
        organizationId: orgHorizon.id,
        leadId: arjunLead.id,
        propertyId: horizonProperties[2].id,
        status: LeadPropertyStatus.SHARED,
        matchScore: 95,
        matchReason: '2 BHK gated community in Westside within INR 1.2 Cr.',
      },
      {
        organizationId: orgApex.id,
        leadId: ananyaLead.id,
        propertyId: apexProperties[0].id,
        status: LeadPropertyStatus.SHORTLISTED,
        matchScore: 94,
        matchReason: '3 BHK in Whitefield within INR 1.3–1.6 Cr.',
      },
    ],
  });

  await prisma.communication.createMany({
    data: [
      {
        organizationId: orgHorizon.id,
        leadId: priyaLead.id,
        channel: CommunicationChannel.WHATSAPP,
        direction: CommunicationDirection.INBOUND,
        status: CommunicationStatus.RECEIVED,
        provider: 'twilio_whatsapp',
        providerMessageId: 'seed-wa-001',
        body: 'Hi! I am looking for a ready-to-move 3 BHK on Rajpur Road, Dehradun. Budget 80-90 lakh.',
        sentAt: hoursAgo(48),
      },
      {
        organizationId: orgHorizon.id,
        leadId: priyaLead.id,
        userId: horizonAgentA.id,
        channel: CommunicationChannel.WHATSAPP,
        direction: CommunicationDirection.OUTBOUND,
        status: CommunicationStatus.READ,
        provider: 'twilio_whatsapp',
        providerMessageId: 'seed-wa-002',
        body: 'Hello Priya! We have Demo Residence A and B on Rajpur Road in your budget. Sharing the brochure.',
        sentAt: hoursAgo(47),
      },
      {
        organizationId: orgHorizon.id,
        leadId: kabirLead.id,
        channel: CommunicationChannel.WHATSAPP,
        direction: CommunicationDirection.INBOUND,
        status: CommunicationStatus.RECEIVED,
        provider: 'twilio_whatsapp',
        providerMessageId: 'seed-wa-003',
        body: 'Mujhe Rajpur Road, Dehradun mein 3 BHK chahiye, budget 80-90 lakh hai. Sunday ko site visit kar sakta hoon.',
        sentAt: hoursAgo(6),
      },
    ],
  });

  await prisma.task.createMany({
    data: [
      {
        organizationId: orgHorizon.id,
        leadId: priyaLead.id,
        assignedToId: horizonAgentA.id,
        title: 'Confirm site visit & share final property details',
        dueAt: daysFromNow(1),
        priority: Priority.HIGH,
        status: TaskStatus.PENDING,
      },
      {
        organizationId: orgHorizon.id,
        leadId: samLead.id,
        assignedToId: horizonAgentB.id,
        title: 'Follow up on Greenview Villas brochure',
        dueAt: daysAgo(1), // Overdue task for dashboard testing
        priority: Priority.HIGH,
        status: TaskStatus.PENDING,
      },
      {
        organizationId: orgApex.id,
        leadId: ananyaLead.id,
        assignedToId: apexAgentA.id,
        title: 'Send revised pricing sheet for Lakeview Towers',
        dueAt: daysFromNow(1),
        priority: Priority.MEDIUM,
        status: TaskStatus.PENDING,
      },
    ],
  });

  await prisma.siteVisit.create({
    data: {
      organizationId: orgHorizon.id,
      leadId: priyaLead.id,
      propertyId: horizonProperties[0].id,
      assignedToId: horizonAgentA.id,
      scheduledAt: daysFromNow(1),
      status: SiteVisitStatus.SCHEDULED,
    },
  });

  await prisma.stageHistory.createMany({
    data: [
      {
        organizationId: orgHorizon.id,
        leadId: priyaLead.id,
        fromStage: null,
        toStage: LeadStage.NEW,
        changedById: horizonAgentA.id,
        reason: 'Inbound WhatsApp enquiry',
      },
      {
        organizationId: orgHorizon.id,
        leadId: priyaLead.id,
        fromStage: LeadStage.NEW,
        toStage: LeadStage.SITE_VISIT_SCHEDULED,
        changedById: horizonAgentA.id,
        reason: 'Qualified budget and scheduled Demo Residence A visit',
      },
    ],
  });

  await prisma.messageTemplate.createMany({
    data: [
      {
        organizationId: orgHorizon.id,
        name: 'site_visit_reminder',
        channel: CommunicationChannel.WHATSAPP,
        language: 'en',
        body: 'Hi {{name}}, this is a reminder for your site visit at {{property}} scheduled on {{date}}.',
      },
      {
        organizationId: orgHorizon.id,
        name: 'property_brochure_email',
        channel: CommunicationChannel.EMAIL,
        language: 'en',
        subject: 'Shortlisted Properties & Brochure - {{project}}',
        body: 'Dear {{name}},\n\nPlease find the shortlisted property details and brochure attached.\n\nBest regards,\nHorizon Estates',
      },
    ],
  });

  await prisma.activity.create({
    data: {
      organizationId: orgHorizon.id,
      leadId: priyaLead.id,
      userId: horizonAgentA.id,
      type: ActivityType.NOTE,
      title: 'Agent note added',
      description: 'Priya is seriously considering a ready-to-move 3 BHK. Liked Rajpur Road location.',
    },
  });

  console.log('✅ Seed completed: 2 organizations, 5 users, 9 properties, 12 leads.');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
