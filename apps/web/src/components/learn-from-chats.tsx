'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api, errorKey } from '@/lib/api';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { ConfirmDialog } from './ui/confirm-dialog';
import { Icon } from './ui/icons';
import { SkeletonRows } from './ui/skeleton';

/** ADR 104: learning from chats; the owner reviews, the agent uses only approved items. */
const BASE = '/api/v1/knowledge/suggestions';

export interface ScanRecord {
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';
  requestedAt?: string;
  startedAt?: string;
  finishedAt?: string;
  conversations?: number;
  suggestions?: number;
  error?: string;
}

export interface ScanStatus {
  consentAt: string | null;
  weekly: boolean;
  notifyAdmins?: boolean;
  scans: Record<string, ScanRecord>;
}

export interface Suggestion {
  id: string;
  source: 'IMPORT_INSTAGRAM' | 'IMPORT_FACEBOOK' | 'CONVERSATIONS';
  question: string;
  answer: string | null;
  language: string;
  evidenceCount: number;
  hasHardFact: boolean;
  status: 'PENDING' | 'APPROVED' | 'DISMISSED';
  createdAt: string;
}

const STATUS_KEY = ['learning-scan-status'];
const LIST_KEY = ['knowledge-suggestions'];

function isRunning(scan?: ScanRecord): boolean {
  return scan?.status === 'QUEUED' || scan?.status === 'RUNNING';
}

function useScanStatus(): ReturnType<typeof useQuery<ScanStatus>> {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api<ScanStatus>(`${BASE}/scan-status`),
    // Poll only while a scan is queued or running.
    refetchInterval: (query) =>
      Object.values(query.state.data?.scans ?? {}).some(isRunning)
        ? 4000
        : false,
  });
}

/** Maps a scan error code to the i18n suffix of its friendly message. */
export function scanErrorKey(code: string | undefined): string {
  if (code === 'META_rate_limited') return 'RATE_LIMITED';
  if (code?.startsWith('META_')) return 'META';
  if (
    code === 'NO_CONSENT' ||
    code === 'DATA_PROTECTION' ||
    code === 'NOT_CONFIGURED' ||
    code === 'LLM_UNAVAILABLE'
  )
    return code;
  return 'OTHER';
}

/** The button and the status of one Instagram or Messenger account. */
export function LearnFromChats(props: { accountId: string }): ReactNode {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const status = useScanStatus();
  const [asking, setAsking] = useState(false);
  const scan = status.data?.scans[props.accountId];
  const consented = Boolean(status.data?.consentAt);
  const start = useMutation({
    mutationFn: (consent: boolean) =>
      api(`${BASE}/scan`, {
        method: 'POST',
        body: {
          channelAccountId: props.accountId,
          ...(consent ? { confirmProviderMayReadText: true } : {}),
        },
      }),
    onSuccess: () => {
      setAsking(false);
      void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    },
    onError: () => setAsking(false),
  });
  const running = isRunning(scan) || start.isPending;

  return (
    <div
      data-testid="learn-from-chats"
      className="flex min-w-0 flex-col gap-2 border-t border-line pt-3"
    >
      <p className="text-sm text-muted">{t('learn.hint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          icon="book"
          data-testid="learn-scan"
          disabled={!status.isSuccess || running}
          loading={start.isPending}
          onClick={() => (consented ? start.mutate(false) : setAsking(true))}
        >
          {t(scan ? 'learn.rescan' : 'learn.start')}
        </Button>
        {scan ? (
          <span data-testid="learn-status" data-status={scan.status}>
            {scan.status === 'DONE' ? (
              <Badge tone="success" dot>
                {t('learn.done', {
                  conversations: scan.conversations ?? 0,
                  suggestions: scan.suggestions ?? 0,
                })}
              </Badge>
            ) : scan.status === 'FAILED' ? (
              <Badge tone="danger" dot>
                {t(`learn.error.${scanErrorKey(scan.error)}`)}
              </Badge>
            ) : (
              <Badge tone="accent" dot>
                {t(scan.status === 'QUEUED' ? 'learn.queued' : 'learn.running')}
              </Badge>
            )}
          </span>
        ) : null}
        {scan?.status === 'DONE' && (scan.suggestions ?? 0) > 0 ? (
          <Link
            href="/agent/knowledge"
            data-testid="learn-review"
            className="text-sm font-medium text-primary-fg underline"
          >
            {t('learn.review')}
          </Link>
        ) : null}
      </div>
      {start.isError ? (
        <p role="alert" className="text-sm text-danger-fg">
          {t(errorKey(start.error))}
        </p>
      ) : null}
      <ConfirmDialog
        open={asking}
        title={t('learn.consentTitle')}
        body={t('learn.consentBody')}
        confirmLabel={t('learn.consentConfirm')}
        cancelLabel={t('confirm.cancel')}
        busy={start.isPending}
        onConfirm={() => start.mutate(true)}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}

function SuggestionCard(props: {
  item: Suggestion;
  onChanged: () => void;
}): ReactNode {
  const { t } = useI18n();
  const { item } = props;
  const [question, setQuestion] = useState(item.question);
  const [answer, setAnswer] = useState(item.answer ?? '');
  const dirty = question !== item.question || answer !== (item.answer ?? '');
  const save = useMutation({
    mutationFn: () =>
      api(`${BASE}/${item.id}`, {
        method: 'PATCH',
        body: { question, answer },
      }),
    onSuccess: props.onChanged,
  });
  // Approving uses what is on screen: unsaved edits are saved first.
  const approve = useMutation({
    mutationFn: async () => {
      if (dirty) await save.mutateAsync();
      await api(`${BASE}/${item.id}/approve`, { method: 'POST' });
    },
    onSuccess: props.onChanged,
  });
  const dismiss = useMutation({
    mutationFn: () => api(`${BASE}/${item.id}/dismiss`, { method: 'POST' }),
    onSuccess: props.onChanged,
  });
  const busy = save.isPending || approve.isPending || dismiss.isPending;
  const error = save.error ?? approve.error ?? dismiss.error;

  return (
    <li
      data-testid="sugg-item"
      className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
        <Badge tone="neutral">{t(`suggest.source.${item.source}`)}</Badge>
        <span data-testid="sugg-evidence">
          {t('suggest.seen', { count: item.evidenceCount })}
        </span>
      </div>
      {/* Customer and staff text: untrusted, only ever placed in form values. */}
      <input
        data-testid="sugg-question"
        aria-label={t('suggest.question')}
        value={question}
        maxLength={200}
        onChange={(event) => setQuestion(event.target.value)}
        className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm font-medium"
      />
      <textarea
        data-testid="sugg-answer"
        aria-label={t('suggest.answer')}
        value={answer}
        maxLength={600}
        rows={3}
        onChange={(event) => setAnswer(event.target.value)}
        className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm"
      />
      {item.hasHardFact ? (
        <p
          data-testid="sugg-hint"
          className="flex items-start gap-2 text-sm text-warning-fg"
        >
          <Icon name="info" className="mt-0.5 h-4 w-4 shrink-0" />
          {t('suggest.hardFact')}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger-fg">
          {t(errorKey(error))}
        </p>
      ) : null}
      <span className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          icon="check"
          data-testid="sugg-approve"
          disabled={busy || !answer.trim()}
          loading={approve.isPending}
          onClick={() => approve.mutate()}
        >
          {t('suggest.approve')}
        </Button>
        <Button
          size="sm"
          data-testid="sugg-save"
          disabled={busy || !dirty}
          loading={save.isPending && !approve.isPending}
          onClick={() => save.mutate()}
        >
          {t('suggest.save')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-testid="sugg-dismiss"
          disabled={busy}
          loading={dismiss.isPending}
          onClick={() => dismiss.mutate()}
        >
          {t('suggest.dismiss')}
        </Button>
      </span>
    </li>
  );
}

/** Owner and admin only: pending suggestions, approve-all and the weekly switch. */
export function SuggestionsPanel({
  isOwner = false,
}: {
  isOwner?: boolean;
}): ReactNode {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const status = useScanStatus();
  const list = useQuery({
    queryKey: LIST_KEY,
    queryFn: () => api<{ items: Suggestion[] }>(`${BASE}?status=PENDING`),
  });
  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: LIST_KEY });
    void queryClient.invalidateQueries({ queryKey: ['faq'] });
  };
  const [asking, setAsking] = useState(false);
  const consented = Boolean(status.data?.consentAt);
  const weekly = useMutation({
    mutationFn: (value: { weekly: boolean; consent?: boolean }) =>
      api<{ weekly: boolean }>(`${BASE}/weekly`, {
        method: 'PATCH',
        body: {
          weekly: value.weekly,
          ...(value.consent ? { confirmProviderMayReadText: true } : {}),
        },
      }),
    onSuccess: () => {
      setAsking(false);
      void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
  const notifyAdmins = useMutation({
    mutationFn: (value: boolean) =>
      api<{ notifyAdmins: boolean }>(`${BASE}/notify-admins`, {
        method: 'PATCH',
        body: { notifyAdmins: value },
      }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
  });
  const approveAll = useMutation({
    mutationFn: () =>
      api<{ approved: number; skippedNoAnswer: number; failed: number }>(
        `${BASE}/approve-all`,
        { method: 'POST' },
      ),
    onSuccess: refresh,
  });
  const items = list.data?.items ?? [];

  return (
    <div className="flex flex-col gap-3" data-testid="suggestions-panel">
      <p className="text-sm text-muted">{t('suggest.intro')}</p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          data-testid="sugg-weekly"
          className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
          checked={consented && (status.data?.weekly ?? true)}
          disabled={!status.isSuccess || weekly.isPending}
          onChange={(event) => {
            if (event.target.checked && !consented) setAsking(true);
            else weekly.mutate({ weekly: event.target.checked });
          }}
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">{t('suggest.weekly')}</span>
          <span className="text-muted">{t('suggest.weeklyHint')}</span>
        </span>
      </label>
      <ConfirmDialog
        open={asking}
        title={t('learn.consentTitle')}
        body={t('suggest.consentBody')}
        confirmLabel={t('suggest.consentConfirm')}
        cancelLabel={t('confirm.cancel')}
        busy={weekly.isPending}
        onConfirm={() => weekly.mutate({ weekly: true, consent: true })}
        onCancel={() => setAsking(false)}
      />
      {weekly.isError ? (
        <p role="alert" className="text-sm text-danger-fg">
          {t(errorKey(weekly.error))}
        </p>
      ) : null}
      {isOwner ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            role="switch"
            data-testid="sugg-notify-admins"
            className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
            checked={status.data?.notifyAdmins ?? false}
            disabled={!status.isSuccess || notifyAdmins.isPending}
            onChange={(event) => notifyAdmins.mutate(event.target.checked)}
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">{t('suggest.notifyAdmins')}</span>
            <span className="text-muted">{t('suggest.notifyAdminsHint')}</span>
          </span>
        </label>
      ) : null}
      {notifyAdmins.isError ? (
        <p role="alert" className="text-sm text-danger-fg">
          {t(errorKey(notifyAdmins.error))}
        </p>
      ) : null}
      {weekly.isError ? (
        <p role="alert" className="text-sm text-danger-fg">
          {t(errorKey(weekly.error))}
        </p>
      ) : null}
      {list.isPending ? <SkeletonRows rows={3} /> : null}
      {list.isError ? (
        <p role="alert" className="text-sm text-danger-fg">
          {t(errorKey(list.error))}
        </p>
      ) : null}
      {items.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="primary"
            icon="check"
            data-testid="sugg-approve-all"
            loading={approveAll.isPending}
            onClick={() => approveAll.mutate()}
          >
            {t('suggest.approveAll')}
          </Button>
          <span className="text-xs text-muted">
            {t('suggest.approveAllHint')}
          </span>
        </div>
      ) : null}
      {approveAll.isSuccess ? (
        <p
          role="status"
          data-testid="sugg-approve-all-result"
          className="text-sm"
        >
          {t('suggest.approveAllResult', {
            approved: approveAll.data.approved,
            skipped: approveAll.data.skippedNoAnswer,
            failed: approveAll.data.failed,
          })}
        </p>
      ) : null}
      {approveAll.isError ? (
        <p role="alert" className="text-sm text-danger-fg">
          {t(errorKey(approveAll.error))}
        </p>
      ) : null}
      {list.isSuccess && items.length === 0 ? (
        <p
          data-testid="sugg-empty"
          className="rounded-2xl border border-dashed border-line bg-surface p-6 text-center text-sm text-muted"
        >
          {t('suggest.empty')}
        </p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <SuggestionCard key={item.id} item={item} onChanged={refresh} />
        ))}
      </ul>
    </div>
  );
}
