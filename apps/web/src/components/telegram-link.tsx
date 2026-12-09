'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { ErrorNote } from './ui/error-note';
import { fieldClass } from './ui/fields';
import { FormDialog } from './ui/form-dialog';

interface IssuedLink {
  code: string;
  expiresAt: string;
  botUsername: string | null;
  url: string | null;
}

/**
 * "Link Telegram" for one OWNER or ADMIN (ADR 110): makes a one-time,
 * 10-minute challenge and shows the t.me link (or the `/start` message when
 * no bot has a username), plus the linked status and an unlink action. The
 * code is shown once; the API never returns it again.
 */
export function TelegramLink(props: {
  memberId: string;
  name: string;
  linked: boolean;
  canLink: boolean;
  canUnlink: boolean;
}): ReactNode {
  const { t, formatDateTime } = useI18n();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['team'] });
  };
  const base = `/api/v1/team/operators/${props.memberId}`;
  const issue = useMutation({
    mutationFn: () =>
      api<IssuedLink>(`${base}/telegram-link`, { method: 'POST' }),
  });
  const unlink = useMutation({
    mutationFn: () => api(`${base}/telegram`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
  useEffect(() => {
    if (!open) {
      issue.reset();
      refresh();
    }
  }, [open]);
  const created = issue.data;

  return (
    <>
      {props.linked ? (
        <span data-testid="telegram-linked">
          <Badge tone="success">{t('telegramLink.linked')}</Badge>
        </span>
      ) : null}
      {props.canLink ? (
        <Button
          size="sm"
          variant="ghost"
          data-testid="telegram-link-open"
          onClick={() => setOpen(true)}
        >
          {t('telegramLink.button')}
        </Button>
      ) : null}
      {props.linked && props.canUnlink ? (
        <Button
          size="sm"
          variant="ghost"
          data-testid="telegram-unlink"
          loading={unlink.isPending}
          onClick={() => unlink.mutate()}
        >
          {t('telegramLink.unlink')}
        </Button>
      ) : null}
      <FormDialog
        open={open}
        title={t('telegramLink.title', { name: props.name })}
        description={created ? undefined : t('telegramLink.body')}
        testId="telegram-link-dialog"
        onClose={() => setOpen(false)}
        onSubmit={() => {
          if (created) setOpen(false);
          else if (!issue.isPending) issue.mutate();
        }}
        footer={
          created ? (
            <Button type="submit" variant="primary" data-testid="dialog-done">
              {t('action.done')}
            </Button>
          ) : (
            <>
              <Button
                onClick={() => setOpen(false)}
                data-testid="dialog-cancel"
              >
                {t('confirm.cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={issue.isPending}
                data-testid="telegram-link-create"
              >
                {t('telegramLink.create')}
              </Button>
            </>
          )
        }
      >
        {created ? (
          <div className="flex flex-col gap-2 text-sm">
            {created.url ? (
              <label className="flex flex-col gap-1.5">
                <span className="font-medium">
                  {t('telegramLink.linkLabel')}
                </span>
                <input
                  readOnly
                  data-testid="telegram-link-url"
                  className={fieldClass}
                  value={created.url}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
            ) : (
              <>
                <p>{t('telegramLink.noBot')}</p>
                <input
                  readOnly
                  data-testid="telegram-link-command"
                  aria-label={t('telegramLink.codeLabel')}
                  className={fieldClass}
                  value={`/start ${created.code}`}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </>
            )}
            <p className="text-muted">
              {t('telegramLink.expires', {
                time: formatDateTime(created.expiresAt),
              })}
            </p>
          </div>
        ) : (
          <ErrorNote error={issue.error} />
        )}
      </FormDialog>
    </>
  );
}
