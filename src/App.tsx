/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import type { ChromaConnectionStatus, Investigation } from './types/investigation.ts';
import { fetchChromaSettings } from './lib/api.ts';
import { LayoutShell } from './components/LayoutShell.tsx';
import type { NavSection } from './components/LayoutShell.tsx';
import { OverviewPage } from './components/OverviewPage.tsx';
import { NewInvestigationPage } from './components/NewInvestigationPage.tsx';
import { InvestigationHistoryPage } from './components/InvestigationHistoryPage.tsx';
import { InvestigationDetailsPage } from './components/InvestigationDetailsPage.tsx';
import { FailureAnalyticsPage } from './components/FailureAnalyticsPage.tsx';
import { KnowledgeBasePage } from './components/KnowledgeBasePage.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [selectedInvestigationId, setSelectedInvestigationId] = useState<string | null>(null);
  const [selectedBreadcrumbLabel, setSelectedBreadcrumbLabel] = useState<string | undefined>(undefined);
  const [chromaStatus, setChromaStatus] = useState<ChromaConnectionStatus | null>(null);

  useEffect(() => {
    let active = true;
    fetchChromaSettings()
      .then((res) => {
        if (active) setChromaStatus(res.status);
      })
      .catch(() => {
        // Non-fatal if status fetch fails during initial boot
      });
    return () => {
      active = false;
    };
  }, []);

  const handleNavigate = (section: NavSection) => {
    setActiveSection(section);
    if (section !== 'details') {
      setSelectedBreadcrumbLabel(undefined);
    }
  };

  const handleOpenInvestigation = (id: string) => {
    setSelectedInvestigationId(id);
    setSelectedBreadcrumbLabel(id);
    setActiveSection('details');
  };

  const handleInvestigationCreated = (investigation: Investigation) => {
    setSelectedInvestigationId(investigation.id);
    setSelectedBreadcrumbLabel(investigation.filename);
    setActiveSection('details');
  };

  return (
    <LayoutShell
      activeSection={activeSection}
      onNavigate={handleNavigate}
      breadcrumbDetail={activeSection === 'details' ? selectedBreadcrumbLabel : undefined}
      chromaStatus={chromaStatus}
    >
      {activeSection === 'overview' && (
        <OverviewPage
          onOpenInvestigation={handleOpenInvestigation}
          onNavigate={handleNavigate}
        />
      )}

      {activeSection === 'new' && (
        <NewInvestigationPage
          onInvestigationCreated={handleInvestigationCreated}
          chromaStatus={chromaStatus}
          onNavigate={handleNavigate}
        />
      )}

      {activeSection === 'history' && (
        <InvestigationHistoryPage
          onOpenInvestigation={handleOpenInvestigation}
          onNavigate={handleNavigate}
        />
      )}

      {activeSection === 'details' && selectedInvestigationId && (
        <InvestigationDetailsPage
          investigationId={selectedInvestigationId}
          onBack={() => handleNavigate('history')}
          onNavigate={handleNavigate}
        />
      )}

      {activeSection === 'analytics' && (
        <FailureAnalyticsPage
          onOpenInvestigation={handleOpenInvestigation}
          onNavigate={handleNavigate}
        />
      )}

      {activeSection === 'knowledge' && (
        <KnowledgeBasePage onNavigate={handleNavigate} />
      )}

      {activeSection === 'settings' && (
        <SettingsPage onStatusChange={setChromaStatus} />
      )}
    </LayoutShell>
  );
}
