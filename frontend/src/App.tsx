import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { AppLayout } from './components/layout/AppLayout';
import { ProtectedRoute } from './routes/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { FoundationPage } from './pages/FoundationPage';
import { LeadsPage } from './pages/LeadsPage';
import { LeadDetailPage } from './pages/LeadDetailPage';
import { PropertiesPage } from './pages/PropertiesPage';
import { PropertyDetailPage } from './pages/PropertyDetailPage';

export function App() {
 return <BrowserRouter><AuthProvider><Routes><Route path="/login" element={<LoginPage />} /><Route element={<ProtectedRoute />}><Route element={<AppLayout />}><Route path="/" element={<DashboardPage />} /><Route path="/leads" element={<LeadsPage />} /><Route path="/leads/:id" element={<LeadDetailPage />} /><Route path="/properties" element={<PropertiesPage />} /><Route path="/properties/:id" element={<PropertyDetailPage />} /><Route path="/inbox" element={<FoundationPage title="Communication Inbox" description="WhatsApp, SMS, and voice conversations will come together here in the next module." />} /><Route path="/tasks" element={<FoundationPage title="Tasks" description="Follow-ups and assignments will be managed here using the existing task APIs." />} /><Route path="/site-visits" element={<FoundationPage title="Site Visits" description="Site visit scheduling and outcomes will be surfaced here next." />} /><Route path="/ai-insights" element={<FoundationPage title="AI Insights" description="Approved AI-assisted insights will be added here after the intelligence APIs are available." />} /><Route path="/settings" element={<FoundationPage title="Settings" description="Organization and workspace settings will be added here." />} /></Route></Route></Routes></AuthProvider></BrowserRouter>;
}
