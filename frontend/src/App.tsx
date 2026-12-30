import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { AppLayout } from './components/layout/AppLayout';
import { ProtectedRoute } from './routes/ProtectedRoute';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { SettingsPage } from './pages/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import { SiteVisitsPage } from './pages/SiteVisitsPage';
import { LeadsPage } from './pages/LeadsPage';
import { LeadDetailPage } from './pages/LeadDetailPage';
import { PropertiesPage } from './pages/PropertiesPage';
import { PropertyDetailPage } from './pages/PropertyDetailPage';
import { CommunicationInboxPage } from './pages/CommunicationInboxPage';
import { AIInsightsPage } from './pages/AIInsightsPage';
import { PublicEnquiryPage } from './pages/PublicEnquiryPage';

function LegacyInboxRedirect() {
  const { search, hash, state } = useLocation();
  return <Navigate to={{ pathname: '/inbox', search, hash }} replace state={state} />;
}

export function App() {
  return <BrowserRouter><Routes>
    <Route path="/enquire/:identifier" element={<PublicEnquiryPage />} />
    <Route path="/*" element={<AuthProvider><Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/communications" element={<LegacyInboxRedirect />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/leads" element={<LeadsPage />} />
          <Route path="/leads/:id" element={<LeadDetailPage />} />
          <Route path="/properties" element={<PropertiesPage />} />
          <Route path="/properties/:id" element={<PropertyDetailPage />} />
          <Route path="/inbox" element={<CommunicationInboxPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/site-visits" element={<SiteVisitsPage />} />
          <Route path="/ai-insights" element={<AIInsightsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Route>
    </Routes></AuthProvider>} />
  </Routes></BrowserRouter>;
}
