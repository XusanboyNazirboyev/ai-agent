'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api, errorKey } from '@/lib/api';
import { CURRENCIES } from '@/lib/currencies';
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_EXTENSIONS,
  DocumentImportError,
  readDocument,
} from '@/lib/import-document';
import {
  sheetFieldsFor,
  SHEET_PRICING_BASES,
  missingSheetFields,
  sheetConfigQuery,
  withMapping,
  type SheetField,
  type SheetMapping,
  type SheetPreview,
  type SheetPricingBasis,
  type SheetStatus,
  type SheetUploadResult,
} from '@/lib/sheet-catalog';
import { useShell } from './app-shell';
import { AgentSubPage } from './agent-section-nav';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { ConfirmDialog } from './ui/confirm-dialog';
import { fieldClass } from './ui/fields';
import { Icon } from './ui/icons';
import { FilePicker } from './ui/file-picker';
import { Select } from './ui/select';
import { SkeletonRows } from './ui/skeleton';
import { useToast } from './ui/toast';
import { dateFormat } from '@/lib/date-format';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const REQUIRED_FIELDS: readonly SheetField[] = ['price'];
const LINK_SOURCE_NAME = 'Google Sheets';

interface PickedFile {
  selection: number;
  name: string;
  /** The sheet as CSV (the file itself for a CSV file). */
  text: string;
  /** Index of the chosen sheet of an Excel file; 0 for CSV. */
  sheet: number;
}

interface PickedWorkbook {
  sheets: Array<{ name: string; hasData: boolean; csv: string }>;
}

function canManage(role: string): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

export function CatalogSheetPage(): ReactNode {
  const { t, locale } = useI18n();
  const { operator, packKey } = useShell();
  const travel = packKey === 'travel';
  const toast = useToast();
  const qc = useQueryClient();
  const fileId = useId();
  const selection = useRef(0);
  const linkId = useId();
  const manage = canManage(operator.role);

  const [file, setFile] = useState<PickedFile | null>(null);
  const [workbook, setWorkbook] = useState<PickedWorkbook | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  /** `null`: the server suggests the columns; set once the admin changes one. */
  const [mapping, setMapping] = useState<SheetMapping | null>(null);
  // Shops and services in Uzbekistan price in so‘m; a tour list often in
  // dollars, so there the operator picks. The preview shows it before saving.
  const [currency, setCurrency] = useState(travel ? '' : 'UZS');
  const [pickedBasis, setPricingBasis] = useState<SheetPricingBasis>();
  // A stale list stops the bot quoting prices: tours change daily, a shop's
  // prices rarely (owner 2026-12-01).
  const [days, setDays] = useState(travel ? 3 : 30);
  const [bound, setBound] = useState<SheetUploadResult | null>(null);
  /** A Google Sheets link the loaded text came from; `null` for a file. */
  const [linkUrl, setLinkUrl] = useState<string | null>(null);
  const [linkText, setLinkText] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const status = useQuery({
    queryKey: ['sheet-status'],
    queryFn: () => api<SheetStatus>('/api/v1/catalog/sheet'),
    enabled: manage,
  });

  const pricingBasis =
    pickedBasis ??
    status.data?.pricingBasis ??
    (travel ? 'PER_PERSON' : 'PER_UNIT');
  const config = sheetConfigQuery({
    mapping: mapping ?? undefined,
    defaultCurrency: currency,
    pricingBasis,
    freshnessDays: days,
  });
  const saveConfig = sheetConfigQuery({
    mapping: mapping ?? undefined,
    defaultCurrency: currency,
    pricingBasis,
    freshnessDays: days,
    ...(linkUrl ? { sourceUrl: linkUrl, autoRefresh } : {}),
  });
  const preview = useQuery({
    queryKey: ['sheet-preview', fileId, file?.selection, file?.sheet, config],
    enabled: manage && file !== null,
    retry: false,
    // A changed column keeps the form on screen while the preview reloads.
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<SheetPreview>(
        `/api/v1/catalog/sheet/preview?config=${encodeURIComponent(config)}`,
        {
          method: 'POST',
          rawBody: file!.text,
          contentType: 'text/csv',
        },
      ),
  });

  // The columns the server suggested are the starting point of the form.
  const shown: SheetMapping = mapping ?? preview.data?.mapping ?? {};

  const upload = useMutation({
    mutationFn: () =>
      api<SheetUploadResult>(
        `/api/v1/catalog/sheet?config=${encodeURIComponent(saveConfig)}&filename=${encodeURIComponent(file?.name ?? '')}`,
        { method: 'POST', rawBody: file!.text, contentType: 'text/csv' },
      ),
    onSuccess: (result) => {
      toast(t('sheet.saved'));
      setFile(null);
      setWorkbook(null);
      setMapping(null);
      setLinkUrl(null);
      setLinkText('');
      void qc.invalidateQueries({ queryKey: ['sheet-status'] });
      void qc.invalidateQueries({ queryKey: ['connector-roles'] });
      setBound(result);
    },
  });
  const loadLink = useMutation({
    mutationFn: () =>
      api<{ csv: string; sourceUrl: string }>(
        '/api/v1/catalog/sheet/from-link',
        { method: 'POST', body: { url: linkText.trim() } },
      ),
    onSuccess: (read) => {
      setBound(null);
      setFileError(null);
      setWorkbook(null);
      setMapping(null);
      setLinkUrl(read.sourceUrl);
      setFile({
        selection: ++selection.current,
        name: LINK_SOURCE_NAME,
        text: read.csv,
        sheet: 0,
      });
    },
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = useMutation({
    mutationFn: () =>
      api<{ deleted: boolean }>('/api/v1/catalog/sheet', { method: 'DELETE' }),
    onSuccess: () => {
      setConfirmDelete(false);
      setBound(null);
      toast(t('sheet.deleted'));
      void qc.invalidateQueries({ queryKey: ['sheet-status'] });
    },
  });

  /** A file with the columns already named, which the server maps itself. */
  function downloadTemplate(): void {
    const lines = [
      t('sheet.template.cols'),
      t('sheet.template.row1'),
      t('sheet.template.row2'),
    ];
    // The BOM lets Excel open the Cyrillic and Uzbek letters correctly.
    const blob = new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = t('sheet.template.file');
    link.click();
    URL.revokeObjectURL(url);
  }

  // A chosen file replaces the upload area with its review, which starts at
  // the top of the page (it used to scroll the reader away, owner 2026-12-01).
  const scroller = useRef<HTMLDivElement>(null);
  const chosen = file?.selection;
  useEffect(() => {
    if (chosen !== undefined) scroller.current?.scrollTo?.({ top: 0 });
  }, [chosen]);

  /** Back to the start: nothing chosen, nothing saved (owner 2026-12-01). */
  function cancelFile(): void {
    selection.current += 1;
    setFile(null);
    setWorkbook(null);
    setMapping(null);
    setLinkUrl(null);
    setFileError(null);
    upload.reset();
  }

  const refresh = useMutation({
    mutationFn: () =>
      api<{ accepted: number; rejected: number }>(
        '/api/v1/catalog/sheet/refresh',
        { method: 'POST' },
      ),
    onSuccess: (done) => {
      toast(t('sheet.refreshed', { accepted: done.accepted }));
      void qc.invalidateQueries({ queryKey: ['sheet-status'] });
    },
    onError: () => {
      // The failure reason is shown in the status card.
      void qc.invalidateQueries({ queryKey: ['sheet-status'] });
    },
  });

  async function pick(picked: File | undefined): Promise<void> {
    if (!picked) return;
    setBound(null);
    setFile(null);
    setFileError(null);
    setLinkUrl(null);
    setMapping(null);
    setWorkbook(null);
    if (picked.size > MAX_FILE_BYTES) {
      setFileError(t('errors.SHEET_TOO_LARGE'));
      return;
    }
    const id = ++selection.current;
    const lower = picked.name.toLowerCase();
    setReading(true);
    try {
      if (lower.endsWith('.xlsx')) {
        // Excel is turned into CSV here in the browser; the server reads CSV only.
        const { readXlsx, XlsxError } = await import('@/lib/xlsx-to-csv');
        try {
          const sheets = readXlsx(new Uint8Array(await picked.arrayBuffer()));
          const first = Math.max(
            0,
            sheets.findIndex((sheet) => sheet.hasData),
          );
          setWorkbook({ sheets });
          setFile({
            selection: id,
            name: picked.name,
            text: sheets[first]!.csv,
            sheet: first,
          });
        } catch (error) {
          setFileError(
            t(
              error instanceof XlsxError
                ? `errors.${error.code}`
                : 'sheet.readFailed',
            ),
          );
        }
        return;
      }
      if (lower.endsWith('.xls')) {
        setFileError(t('errors.XLSX_OLD_FORMAT'));
        return;
      }
      const text = DOCUMENT_EXTENSIONS.test(lower)
        ? await readDocument(picked, 'table', MAX_FILE_BYTES)
        : await picked.text();
      setFile({ selection: id, name: picked.name, text, sheet: 0 });
    } catch (error) {
      setFileError(
        t(
          error instanceof DocumentImportError
            ? `documentImport.${error.code}`
            : 'sheet.readFailed',
        ),
      );
    } finally {
      setReading(false);
    }
  }

  function chooseSheet(index: number): void {
    const sheet = workbook?.sheets[index];
    if (!file || !sheet) return;
    setMapping(null);
    setFile({ ...file, text: sheet.csv, sheet: index });
  }

  if (!manage)
    return (
      <AgentSubPage active="prices">
        <p className="p-4 text-sm text-muted">{t('settings.readOnly')}</p>
      </AgentSubPage>
    );

  const data = preview.data;
  const showDate =
    travel || (data?.sample.some((row) => row.departureDate) ?? false);
  const showStock =
    travel ||
    (data?.sample.some((row) => row.availability !== 'UNKNOWN') ?? false);
  const money = (amount: string): string => {
    const value = Number(amount);
    return Number.isFinite(value)
      ? // Some browsers ship no Uzbek number data and fall back to "189,000";
        // Uzbek writes "189 000" like Russian.
        new Intl.NumberFormat(locale === 'en' ? 'en' : 'ru').format(value)
      : amount;
  };
  const missing = missingSheetFields(shown);
  const canSave = !!data && missing.length === 0 && data.accepted > 0;
  const date = (iso: string): string =>
    dateFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));

  return (
    <AgentSubPage active="prices">
      <div
        ref={scroller}
        role="region"
        tabIndex={0}
        aria-label={t('settings.section.catalog')}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-3 sm:p-6">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">{t('sheet.title')}</h2>
            <p className="text-sm text-muted">{t('sheet.intro')}</p>
          </div>

          <section
            aria-label={t('sheet.status.title')}
            data-testid="sheet-status"
            className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4"
          >
            {status.isPending ? <SkeletonRows rows={1} /> : null}
            {status.data && !status.data.uploaded ? (
              <p className="text-sm text-muted">{t('sheet.status.none')}</p>
            ) : null}
            {status.data?.uploaded ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={status.data.stale ? 'warning' : 'success'}>
                    {status.data.stale
                      ? t('sheet.stale.badge')
                      : t('sheet.fresh.badge')}
                  </Badge>
                  <span className="text-sm">
                    {t('sheet.status.updated', {
                      date: date(status.data.uploadedAt!),
                      accepted: status.data.acceptedCount ?? 0,
                      rejected: status.data.rejectedCount ?? 0,
                    })}
                  </span>
                </div>
                <p className="text-sm text-muted">
                  {status.data.stale
                    ? t('sheet.stale.body', {
                        days: status.data.freshnessDays ?? 3,
                      })
                    : t('sheet.fresh.body', {
                        date: date(status.data.validUntil!),
                      })}
                </p>
                {status.data.sourceUrl ? (
                  <div
                    className="flex flex-col gap-2 border-t border-line pt-2"
                    data-testid="sheet-link-status"
                  >
                    <p className="text-sm">
                      {t('sheet.status.link')}.{' '}
                      {status.data.autoRefresh
                        ? t('sheet.status.auto')
                        : t('sheet.status.manualLink')}{' '}
                      <a
                        href={status.data.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary-fg underline"
                      >
                        {t('sheet.status.open')}
                      </a>
                    </p>
                    {status.data.refreshError ? (
                      <p
                        role="alert"
                        data-testid="sheet-refresh-error"
                        className="text-sm text-danger-fg"
                      >
                        {t('sheet.refreshFailed', {
                          reason: t(`errors.${status.data.refreshError}`),
                        })}
                      </p>
                    ) : null}
                    {refresh.isError && !status.data.refreshError ? (
                      <p role="alert" className="text-sm text-danger-fg">
                        {t(errorKey(refresh.error))}
                      </p>
                    ) : null}
                    <div>
                      <Button
                        variant="secondary"
                        loading={refresh.isPending}
                        onClick={() => refresh.mutate()}
                        data-testid="sheet-refresh"
                      >
                        <Icon name="clock" />
                        {t('sheet.refresh')}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
            {status.data?.uploaded ? (
              <p
                className="text-sm text-muted"
                data-testid="sheet-replace-hint"
              >
                {t('sheet.replaceHint')}
              </p>
            ) : null}
            {status.data?.uploaded ? (
              <div className="border-t border-line pt-2">
                <Button
                  variant="ghost"
                  onClick={() => setConfirmDelete(true)}
                  data-testid="sheet-delete"
                >
                  <Icon name="trash" />
                  {t('sheet.delete.button')}
                </Button>
              </div>
            ) : null}
            {bound ? (
              <p className="text-sm" data-testid="sheet-bound">
                {bound.catalogBound
                  ? t('sheet.bound')
                  : t('sheet.boundOther', { name: bound.boundTo ?? '' })}
              </p>
            ) : null}
          </section>

          {/* A file that cannot be read keeps the upload area, so another
              one can be chosen straight away. */}
          {file && !preview.isError ? (
            <section
              data-testid="sheet-chosen"
              className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 text-sm">
                  {t('sheet.chosen', { name: file.name })}
                </p>
                <Button
                  variant="ghost"
                  onClick={cancelFile}
                  disabled={upload.isPending}
                  data-testid="sheet-cancel-top"
                >
                  {t('sheet.cancel')}
                </Button>
              </div>
              {workbook &&
              workbook.sheets.filter((sheet) => sheet.hasData).length > 1 ? (
                <label className="flex min-w-0 flex-col gap-1 text-sm font-medium sm:max-w-xs">
                  {t('sheet.sheet')}
                  <Select
                    field
                    value={file?.sheet ?? 0}
                    onChange={(event) =>
                      chooseSheet(Number(event.target.value))
                    }
                    data-testid="sheet-select"
                    className="w-full"
                  >
                    {workbook.sheets.map((sheet, index) =>
                      sheet.hasData ? (
                        <option key={sheet.name} value={index}>
                          {sheet.name}
                        </option>
                      ) : null,
                    )}
                  </Select>
                </label>
              ) : null}
            </section>
          ) : (
            <>
              <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">{t('sheet.choose')}</h3>
                  <Button
                    variant="ghost"
                    onClick={downloadTemplate}
                    data-testid="sheet-template"
                  >
                    <Icon name="note" />
                    {t('sheet.template.button')}
                  </Button>
                </div>
                <FilePicker
                  id={fileId}
                  accept={`.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,${DOCUMENT_ACCEPT}`}
                  disabled={reading || loadLink.isPending || upload.isPending}
                  testId="sheet-file"
                  buttonLabel={t('filePicker.button')}
                  emptyLabel={t('filePicker.empty')}
                  dropLabel={t('filePicker.drop')}
                  hint={t('sheet.chooseHint')}
                  onFile={(picked) => void pick(picked)}
                />
                {reading ? (
                  <p role="status" className="text-sm text-muted">
                    {t('documentImport.reading')}
                  </p>
                ) : null}
                {fileError ? (
                  <p
                    role="alert"
                    data-testid="sheet-file-error"
                    className="text-sm text-danger-fg"
                  >
                    {fileError}
                  </p>
                ) : null}
              </section>

              <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4">
                <label htmlFor={linkId} className="text-sm font-medium">
                  {t('sheet.link.label')}
                </label>
                <div className="flex min-w-0 flex-wrap gap-2">
                  <input
                    id={linkId}
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    value={linkText}
                    onChange={(event) => setLinkText(event.target.value)}
                    placeholder={t('sheet.link.placeholder')}
                    data-testid="sheet-link"
                    className={`${fieldClass} min-w-0 flex-1 basis-64`}
                  />
                  <Button
                    variant="secondary"
                    loading={loadLink.isPending}
                    disabled={
                      linkText.trim() === '' || reading || upload.isPending
                    }
                    onClick={() => loadLink.mutate()}
                    data-testid="sheet-link-load"
                  >
                    {t('sheet.link.load')}
                  </Button>
                </div>
                <p className="text-xs text-muted">{t('sheet.link.hint')}</p>
                {loadLink.isError ? (
                  <p
                    role="alert"
                    data-testid="sheet-link-error"
                    className="text-sm text-danger-fg"
                  >
                    {t(errorKey(loadLink.error))}
                  </p>
                ) : null}
              </section>
            </>
          )}

          {file && preview.isPending && !preview.data ? (
            <SkeletonRows rows={3} />
          ) : null}
          {preview.isError ? (
            <p
              role="alert"
              data-testid="sheet-error"
              className="text-sm text-danger-fg"
            >
              {t(errorKey(preview.error))}
            </p>
          ) : null}

          {file && data ? (
            <>
              <section
                aria-label={t('sheet.columns.title')}
                data-testid="sheet-columns"
                className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4"
              >
                <div className="flex flex-col gap-1">
                  <h3 className="font-semibold">{t('sheet.columns.title')}</h3>
                  <p className="text-sm text-muted">
                    {t('sheet.columns.hint')}
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {sheetFieldsFor(packKey).map((field) => (
                    <label
                      key={field}
                      className="flex min-w-0 flex-col gap-1 text-sm font-medium"
                    >
                      <span>
                        {t(
                          field === 'departureDate' && !travel
                            ? 'sheet.field.startDate'
                            : `sheet.field.${field}`,
                        )}
                        {REQUIRED_FIELDS.includes(field) ? (
                          <span className="text-danger-fg"> *</span>
                        ) : null}
                      </span>
                      <Select
                        field
                        value={shown[field] ?? ''}
                        onChange={(event) =>
                          setMapping(
                            withMapping(
                              shown,
                              field,
                              event.target.value === ''
                                ? null
                                : Number(event.target.value),
                            ),
                          )
                        }
                        data-testid={`sheet-map-${field}`}
                        className="w-full"
                      >
                        <option value="">{t('sheet.notUsed')}</option>
                        {data.header.map((name, index) => (
                          <option key={index} value={index}>
                            {name || t('sheet.column', { n: index + 1 })}
                          </option>
                        ))}
                      </Select>
                    </label>
                  ))}
                </div>
                <div className="flex min-w-0 flex-wrap items-end gap-3">
                  <label className="flex min-w-0 basis-48 flex-col gap-1 text-sm font-medium">
                    {t('sheet.options.pricingBasis')}
                    <Select
                      field
                      value={pricingBasis}
                      onChange={(event) =>
                        setPricingBasis(event.target.value as SheetPricingBasis)
                      }
                      data-testid="sheet-pricing-basis"
                      className="w-full"
                    >
                      {SHEET_PRICING_BASES.map((basis) => (
                        <option key={basis} value={basis}>
                          {t(`sheet.options.pricingBasis.${basis}`)}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="flex min-w-0 basis-48 flex-col gap-1 text-sm font-medium">
                    {t('sheet.options.currency')}
                    <Select
                      field
                      value={currency}
                      onChange={(event) => setCurrency(event.target.value)}
                      data-testid="sheet-currency"
                      className="w-full"
                    >
                      <option value="">{t('sheet.notUsed')}</option>
                      {CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="flex min-w-0 basis-48 flex-col gap-1 text-sm font-medium">
                    {t('sheet.options.days')}
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={days}
                      onChange={(event) =>
                        setDays(
                          Math.min(
                            30,
                            Math.max(1, Number(event.target.value) || 1),
                          ),
                        )
                      }
                      data-testid="sheet-days"
                      className={fieldClass}
                    />
                  </label>
                </div>
                {missing.length > 0 ? (
                  <p
                    role="alert"
                    data-testid="sheet-missing"
                    className="text-sm text-danger-fg"
                  >
                    {t('sheet.missing', {
                      fields: missing
                        .map((field) => t(`sheet.field.${field}`))
                        .join(', '),
                    })}
                  </p>
                ) : null}
              </section>

              <section
                aria-label={t('sheet.preview.title')}
                data-testid="sheet-preview"
                className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{t('sheet.preview.title')}</h3>
                  {preview.isFetching ? (
                    <span
                      role="status"
                      data-testid="sheet-updating"
                      className="text-xs text-muted"
                    >
                      {t('sheet.updating')}
                    </span>
                  ) : null}
                </div>
                <p className="text-sm" data-testid="sheet-counts">
                  {t('sheet.preview.counts', {
                    accepted: data.accepted,
                    rejected: data.rejected,
                  })}
                </p>
                {data.sample.length > 0 ? (
                  <div
                    role="region"
                    tabIndex={0}
                    aria-label={t('sheet.preview.table')}
                    className="overflow-x-auto"
                  >
                    <table className="w-full min-w-[28rem] text-left text-sm">
                      <thead className="text-xs text-muted">
                        <tr>
                          <th className="py-1 pr-3">{t('sheet.col.line')}</th>
                          <th className="py-1 pr-3">{t('sheet.col.name')}</th>
                          <th className="py-1 pr-3">{t('sheet.col.price')}</th>
                          {showDate ? (
                            <th className="py-1 pr-3">
                              {t(
                                travel
                                  ? 'sheet.col.date'
                                  : 'sheet.field.startDate',
                              )}
                            </th>
                          ) : null}
                          {showStock ? (
                            <th className="py-1">{t('sheet.col.seats')}</th>
                          ) : null}
                        </tr>
                      </thead>
                      <tbody>
                        {data.sample.map((row) => (
                          <tr
                            key={row.line}
                            data-testid="sheet-sample-row"
                            className="border-t border-line"
                          >
                            <td className="py-1 pr-3 text-muted">{row.line}</td>
                            <td className="py-1 pr-3">{row.title}</td>
                            <td className="py-1 pr-3 tabular-nums">
                              {money(row.price)} {row.currency}
                            </td>
                            {showDate ? (
                              <td className="py-1 pr-3">
                                {row.departureDate ?? '—'}
                              </td>
                            ) : null}
                            {showStock ? (
                              <td className="py-1">
                                {t(`sheet.avail.${row.availability}`)}
                                {row.seatsLeft !== null
                                  ? ` (${row.seatsLeft})`
                                  : ''}
                              </td>
                            ) : null}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {data.errors.length > 0 ? (
                  <div
                    className="flex flex-col gap-1"
                    data-testid="sheet-skipped"
                  >
                    <h4 className="text-sm font-medium">
                      {t('sheet.skipped.title')}
                    </h4>
                    <p className="text-sm text-muted">
                      {t('sheet.skipped.note', { count: data.rejected })}
                    </p>
                    <div
                      role="region"
                      tabIndex={0}
                      aria-label={t('sheet.skipped.title')}
                      className="overflow-x-auto"
                    >
                      <table className="w-full min-w-[28rem] text-left text-sm">
                        <thead className="text-xs text-muted">
                          <tr>
                            <th className="py-1 pr-3">{t('sheet.col.line')}</th>
                            <th className="py-1 pr-3">{t('sheet.col.name')}</th>
                            <th className="py-1 pr-3">
                              {t('sheet.skipped.value')}
                            </th>
                            <th className="py-1">{t('sheet.skipped.fix')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.errors.map((error, index) => (
                            <tr
                              key={`${error.line}-${index}`}
                              data-testid="sheet-skipped-row"
                              className="border-t border-line align-top"
                            >
                              <td className="py-1 pr-3 text-muted">
                                {error.line}
                              </td>
                              <td className="py-1 pr-3">
                                {error.title ?? '—'}
                              </td>
                              <td className="py-1 pr-3">
                                {error.value ?? '—'}
                              </td>
                              <td className="py-1 text-danger-fg">
                                {t(`sheet.rowError.${error.code}`)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {data.errorsTruncated ? (
                      <p className="text-xs text-muted">
                        {t('sheet.skipped.more')}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {linkUrl ? (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={autoRefresh}
                    onChange={(event) => setAutoRefresh(event.target.checked)}
                    data-testid="sheet-auto-refresh"
                    className="mt-1"
                  />
                  <span className="flex flex-col">
                    <span className="font-medium">{t('sheet.auto.label')}</span>
                    <span className="text-xs text-muted">
                      {t('sheet.auto.hint')}
                    </span>
                  </span>
                </label>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                {file && DOCUMENT_EXTENSIONS.test(file.name) ? (
                  <p className="w-full text-sm text-muted">
                    {t('sheet.documentReview')}
                  </p>
                ) : null}
                <Button
                  variant="primary"
                  loading={upload.isPending}
                  disabled={!canSave || loadLink.isPending}
                  onClick={() => upload.mutate()}
                  data-testid="sheet-save"
                >
                  <Icon name="check" />
                  {t('sheet.save')}
                </Button>
                <Button
                  variant="ghost"
                  disabled={upload.isPending}
                  onClick={cancelFile}
                  data-testid="sheet-cancel"
                >
                  {t('sheet.cancel')}
                </Button>
                {upload.isError ? (
                  <p
                    role="alert"
                    data-testid="sheet-save-error"
                    className="text-sm text-danger-fg"
                  >
                    {t(errorKey(upload.error))}
                  </p>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title={t('sheet.delete.title')}
        body={t('sheet.delete.body')}
        confirmLabel={t('sheet.delete.confirm')}
        cancelLabel={t('confirm.cancel')}
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={() => setConfirmDelete(false)}
      />
    </AgentSubPage>
  );
}
