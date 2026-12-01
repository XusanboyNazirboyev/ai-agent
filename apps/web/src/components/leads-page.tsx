'use client';

import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { ContactsPage } from './contacts-page';
import { LeadsBoard } from './leads-board';

type View = 'list' | 'funnel';

export function LeadsPage(): ReactNode {
  const params = useSearchParams();
  const view: View = params.get('view') === 'list' ? 'list' : 'funnel';

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {view === 'list' ? <ContactsPage /> : <LeadsBoard />}
    </div>
  );
}
