'use client';

import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api, errorKey } from '@/lib/api';
import { useShell } from './app-shell';
import { MfaSecurityPanel } from './mfa';
import { SettingsSubPage } from './settings-section-nav';
import { Button } from './ui/button';
import { ConfirmDialog } from './ui/confirm-dialog';
import { useToast } from './ui/toast';

/** The signed-in operator’s two-step sign-in and session controls. */
export function SecurityPage(): ReactNode {
  const { t } = useI18n();
  const { operator } = useShell();
  const recommended = operator.role === 'OWNER' || operator.role === 'ADMIN';
  const [confirm, setConfirm] = useState(false);
  const toast = useToast();
  const revoke = useMutation({
    mutationFn: () =>
      api<void>('/api/v1/auth/sessions/revoke-others', { method: 'POST' }),
    onSuccess: () => toast(t('sessions.security.revoked')),
    onSettled: () => setConfirm(false),
  });
  return (
    <SettingsSubPage active="security">
      <div
        role="region"
        tabIndex={0}
        aria-label={t('settings.section.security')}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-3 sm:p-6">
          <h2 className="text-lg font-semibold">{t('mfa.security.title')}</h2>
          {recommended ? (
            <p role="note" className="text-sm text-muted">
              {t('mfa.security.recommended')}
            </p>
          ) : null}
          <MfaSecurityPanel
            call={api}
            prefix="/api/v1/auth/mfa"
            queryKey={['mfa', 'tenant']}
          />
          <section className="flex flex-col items-start gap-2 rounded-xl border border-line bg-surface p-4">
            <h2 className="font-semibold">{t('sessions.security.title')}</h2>
            <p className="text-sm text-muted">
              {t('sessions.security.description')}
            </p>
            <Button
              size="sm"
              onClick={() => {
                revoke.reset();
                setConfirm(true);
              }}
              data-testid="revoke-other-sessions"
            >
              {t('sessions.security.revoke')}
            </Button>
            {revoke.isError ? (
              <p role="alert" className="text-sm text-danger-fg">
                {t(errorKey(revoke.error))}
              </p>
            ) : null}
            <ConfirmDialog
              open={confirm}
              title={t('sessions.security.revoke')}
              body={t('sessions.security.description')}
              confirmLabel={t('sessions.security.revoke')}
              cancelLabel={t('confirm.cancel')}
              tone="danger"
              busy={revoke.isPending}
              onConfirm={() => revoke.mutate()}
              onCancel={() => {
                if (!revoke.isPending) setConfirm(false);
              }}
            />
          </section>
        </div>
      </div>
    </SettingsSubPage>
  );
}
