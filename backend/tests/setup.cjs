process.env.NODE_ENV = 'test';

// Provider integrations in Jest use fixture credentials and mocked sends.
for (const name of Object.keys(process.env)) {
  if (/^(TWILIO_|EXOTEL_|GMAIL_|GEMINI_|WEBHOOK_BASE_URL$|INBOUND_PROVIDER_ROUTES$|PUBLIC_ENQUIRY_ROUTES$|SITE_VISIT_REMINDERS_ENABLED$)/.test(name)) {
    delete process.env[name];
  }
}
