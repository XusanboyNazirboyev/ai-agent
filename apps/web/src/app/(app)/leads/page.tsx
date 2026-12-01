'use client';

import type { ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { CrmSubPage } from '@/components/crm-section-nav';
import { LeadsPage as LeadsHomePage } from '@/components/leads-page';

export default function LeadsPage(): ReactNode {
  const params = useSearchParams();
  const active = params.get('view') === 'list' ? 'people' : 'leads';
  return (
    <CrmSubPage active={active}>
      <LeadsHomePage />
    </CrmSubPage>
  );
}
