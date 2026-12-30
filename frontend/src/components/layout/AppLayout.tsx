import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  return <div className="crm-shell min-h-screen lg:flex">
    <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
    <div className="min-w-0 flex-1">
      <Topbar onOpen={() => setSidebarOpen(true)} />
      <main className="crm-main mx-auto max-w-[1600px] p-4 sm:p-6 xl:p-8"><Outlet /></main>
    </div>
  </div>;
}
