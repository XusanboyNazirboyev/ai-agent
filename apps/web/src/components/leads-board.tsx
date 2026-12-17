'use client';

import {
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api, errorKey } from '@/lib/api';
import { pipelinesQuery } from '@/lib/queries';
import { downloadCsv } from '@/lib/export-csv';
import { useToast } from '@/components/ui/toast';
import type {
  BoardStageView,
  LeadPipelineItem,
  LeadPipelinePage,
  PipelineView,
} from '@/lib/types';
import { useShell } from './app-shell';
import { Button } from './ui/button';
import { fieldClass } from './ui/fields';
import { FormDialog } from './ui/form-dialog';
import { Icon } from './ui/icons';
import { SkeletonRows } from './ui/skeleton';
import {
  NO_FILTERS,
  currentStageId,
  filterParams,
  findCachedLead,
  readCollapsed,
  stageLabel,
  writeCollapsed,
  type LeadFilters,
} from './lead-board-utils';
import { AddLeadDialog } from './add-lead-dialog';
import { LeadColumn } from './lead-column';
import { useLeadMove } from './lead-move';
import { BulkAssignDialog, BulkMoveDialog } from './leads-bulk-dialogs';
import { FilterChips, FiltersMenu } from './leads-filters';
import { LeadsImportDialog } from './leads-import-dialog';
import { LeadsArchive } from './leads-archive';
import { LeadsList } from './leads-list';

const MOBILE_BREAKPOINT = 768;
const SEARCH_DEBOUNCE_MS = 300;

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return isMobile;
}

function toggleClass(selected: boolean): string {
  return `min-h-9 rounded-lg px-3 text-sm font-medium transition-colors ${
    selected
      ? 'bg-primary text-white'
      : 'text-muted hover:bg-surface-2 hover:text-fg'
  }`;
}

/** The sales funnel: a Kanban to scan and move leads (ADR 058, UX standard).
 * Editing happens in the lead panel; the board has no inline controls. */

type BoardView = 'board' | 'list' | 'archive';
const BOARD_VIEW_KEY = 'leads-board-view';
export function LeadsBoard(): ReactNode {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const { operator } = useShell();
  const queryClient = useQueryClient();
  const toast = useToast();
  const isMobile = useIsMobile();
  const [exporting, setExporting] = useState(false);
  const canExport = operator.role === 'OWNER' || operator.role === 'ADMIN';
  const canAdd = operator.role !== 'VIEWER';
  // The add-lead dialog: open flag and the stage to preselect (column "+").
  const [adding, setAdding] = useState<{ stageId: string | null } | null>(null);

  const pipelines = useQuery(pipelinesQuery);
  const list = pipelines.data?.items ?? [];
  const urlPipeline = params.get('pipeline');
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    if (list.length === 0) return;
    const valid = list.find((p) => p.id === urlPipeline);
    if (valid) {
      setActiveId(valid.id);
      return;
    }
    const def = list.find((p) => p.isDefault);
    setActiveId((def ?? list[0]).id);
  }, [list, urlPipeline]);

  const [filters, setFilters] = useState<LeadFilters>(NO_FILTERS);
  // ADR 076: the search box asks the API after a pause in typing.
  const [search, setSearch] = useState('');
  useEffect(() => {
    if (search === filters.q) return;
    const timer = setTimeout(
      () => setFilters((current) => ({ ...current, q: search })),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [search, filters.q]);

  const active = list.find((p) => p.id === activeId) ?? list[0];
  const totalLeads = list.reduce((sum, p) => sum + p.leadCount, 0);
  // The board counts with every filter, so a column says what it lists.
  const board = useQuery({
    queryKey: ['board', active?.id, filters],
    enabled: !!active,
    queryFn: () => {
      const qs = new URLSearchParams();
      filterParams(filters, qs);
      return api<{ stages: BoardStageView[] }>(
        `/api/v1/pipelines/${active!.id}/board?${qs.toString()}`,
      );
    },
  });
  const columns = board.data?.stages ?? [];
  const boardTotal = columns.reduce((sum, stage) => sum + stage.count, 0);

  const [view, setViewState] = useState<BoardView>('board');
  // The chosen view outlives a visit to a lead page (back link or the
  // browser's back button) within this tab.
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(BOARD_VIEW_KEY);
      if (saved === 'list' || saved === 'archive') setViewState(saved);
    } catch {
      // Storage blocked: the board view.
    }
  }, []);
  function setView(next: BoardView): void {
    setViewState(next);
    try {
      window.sessionStorage.setItem(BOARD_VIEW_KEY, next);
    } catch {
      // Storage blocked: the choice lasts until the page is left.
    }
  }
  const [mobileStageId, setMobileStageId] = useState<string | null>(null);
  const [funnelOpen, setFunnelOpen] = useState<boolean | null>(null);
  const showFunnel = funnelOpen ?? !isMobile;

  // WON and LOST columns collapse; the choice is remembered per user.
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setCollapsedMap(readCollapsed(operator.id));
  }, [operator.id]);
  function isCollapsed(stage: BoardStageView): boolean {
    if (stage.kind === 'OPEN') return false;
    return !isMobile && (collapsedMap[stage.id] ?? false);
  }
  function toggleCollapsed(stage: BoardStageView): void {
    const next = { ...collapsedMap, [stage.id]: !isCollapsed(stage) };
    setCollapsedMap(next);
    writeCollapsed(operator.id, next);
  }
  /** A moved-to column is opened, so the card lands somewhere visible
   * instead of seeming to vanish into a closed WON/LOST column. */
  function ensureExpanded(stageId: string): void {
    if (!collapsedMap[stageId]) return;
    const next = { ...collapsedMap, [stageId]: false };
    setCollapsedMap(next);
    writeCollapsed(operator.id, next);
  }

  // Drag-and-drop state. `draggedId` is the lead being moved;
  // `draggedToStageId` is the column the drop would target.
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [draggedToStageId, setDraggedToStageId] = useState<string | null>(null);
  const [dragStatus, setDragStatus] = useState('');

  // Moving into a LOST stage asks for the reason first.
  const [lost, setLost] = useState<{
    leadId: string;
    fromStageId: string;
    toStageId: string;
  } | null>(null);
  const [lostReasonDraft, setLostReasonDraft] = useState('');
  const move = useLeadMove();

  // ADR 076 select mode: pick leads, then change their owner or stage.
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [bulk, setBulk] = useState<'move' | 'assign' | null>(null);
  const [importing, setImporting] = useState(false);
  function toggleSelect(id: string): void {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function stopSelecting(): void {
    setSelecting(false);
    setSelectedIds(new Set());
    setBulk(null);
  }

  function requestMove(item: LeadPipelineItem, toStageId: string): void {
    const from = currentStageId(item, columns);
    if (from === toStageId) return;
    const target = columns.find((s) => s.id === toStageId);
    // The card is about to land in this column: make sure it is open so the
    // move is visible, not just a count going up in a closed column.
    ensureExpanded(toStageId);
    if (target?.kind === 'LOST') {
      setLostReasonDraft('');
      setLost({ leadId: item.id, fromStageId: from, toStageId });
      return;
    }
    move.mutate({ leadId: item.id, fromStageId: from, toStageId });
  }

  function choose(next: PipelineView): void {
    setSelectedIds(new Set());
    setActiveId(next.id);
    router.replace(`/leads?view=funnel&pipeline=${next.id}`, { scroll: false });
  }

  function handleDragStart(id: string): void {
    setDraggedId(id);
    setDragStatus(t('leads.dragPickedUp'));
  }
  function handleDragEnd(): void {
    setDraggedId(null);
    setDraggedToStageId(null);
    setDragStatus('');
  }
  function handleDrop(targetStageId: string): void {
    const item = draggedId ? findCachedLead(queryClient, draggedId) : undefined;
    setDraggedId(null);
    setDraggedToStageId(null);
    if (!item) return;
    const target = columns.find((s) => s.id === targetStageId);
    if (currentStageId(item, columns) === targetStageId) return;
    requestMove(item, targetStageId);
    if (target?.kind === 'LOST') {
      setDragStatus(t('leads.dragDroppedLost'));
    } else {
      // A drag has no success state of its own (unlike a click action), so
      // say out loud, visibly, where the card went.
      const message = t('leads.movedTo', {
        stage: target ? stageLabel(target, t) : '',
      });
      setDragStatus(message);
      toast(message);
    }
  }

  /** Mobile swipe: the next stage to the right, the previous to the left. */
  function handleSwipe(
    item: LeadPipelineItem,
    direction: 'next' | 'prev',
  ): void {
    const index = columns.findIndex(
      (s) => s.id === currentStageId(item, columns),
    );
    const target = columns[index + (direction === 'next' ? 1 : -1)];
    if (!target) return;
    requestMove(item, target.id);
    if (target.kind === 'LOST') {
      setDragStatus(t('leads.dragDroppedLost'));
    } else {
      const message = t('leads.movedTo', { stage: stageLabel(target, t) });
      setDragStatus(message);
      toast(message);
    }
  }

  const switcher =
    list.length > 1 ? (
      <div
        role="group"
        aria-label={t('pipelines.switcher')}
        className="flex min-w-0 flex-wrap items-center gap-1 rounded-xl border border-line bg-surface p-1"
      >
        {list.map((pipeline) => (
          <button
            key={pipeline.id}
            type="button"
            aria-pressed={pipeline.id === active?.id}
            disabled={pipeline.id === active?.id}
            onClick={() => choose(pipeline)}
            aria-label={t('leads.pipelineCount', {
              name: pipeline.name ?? t('pipeline.defaultName'),
              count: pipeline.leadCount,
            })}
            data-testid="pipeline-switch"
            className={`${toggleClass(pipeline.id === active?.id)} inline-flex max-w-[16rem] items-center gap-1.5`}
          >
            <span className="min-w-0 truncate">
              {pipeline.name ?? t('pipeline.defaultName')}
            </span>
            <span
              aria-hidden="true"
              data-testid="pipeline-switch-count"
              className={`shrink-0 rounded-full px-1.5 text-xs font-semibold ${
                pipeline.id === active?.id ? 'bg-white/25' : 'bg-surface-2'
              }`}
            >
              {pipeline.leadCount}
            </span>
          </button>
        ))}
      </div>
    ) : null;

  // Below md the board shows one stage at a time, picked from the tab bar.
  const selectedStageId =
    columns.find((s) => s.id === mobileStageId)?.id ?? columns[0]?.id ?? null;
  const visibleColumns =
    view === 'board' && isMobile
      ? columns.filter((stage) => stage.id === selectedStageId)
      : columns;

  /** Selects every lead loaded in the view (open columns, or the list). */
  function selectShown(): void {
    const shown = new Set(
      visibleColumns.filter((s) => !isCollapsed(s)).map((s) => s.id),
    );
    const wanted = JSON.stringify(filters);
    const next = new Set(selectedIds);
    for (const [key, data] of queryClient.getQueriesData<
      InfiniteData<LeadPipelinePage>
    >({ queryKey: ['leads'] })) {
      if (!key.includes(active?.id) || JSON.stringify(key.at(-1)) !== wanted)
        continue;
      const fits =
        view === 'list'
          ? key[1] === 'list'
          : key[1] === 'stage' && shown.has(String(key[2]));
      if (!fits) continue;
      for (const page of data?.pages ?? [])
        for (const item of page.items) next.add(item.id);
    }
    setSelectedIds(next);
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-4">
      <div aria-live="polite" data-testid="leads-live" className="sr-only">
        {dragStatus}
      </div>
      <div
        data-testid="leads-toolbar"
        className="flex min-w-0 flex-wrap items-center gap-2"
      >
        {switcher}
        <div
          role="group"
          aria-label={t('leads.views')}
          className="flex min-w-0 gap-1 rounded-xl border border-line bg-surface p-1"
          data-testid="leads-view-toggle"
        >
          <button
            type="button"
            aria-pressed={view === 'board'}
            onClick={() => setView('board')}
            className={toggleClass(view === 'board')}
          >
            {t('leads.view.board')}
          </button>
          <button
            type="button"
            aria-pressed={view === 'list'}
            onClick={() => setView('list')}
            className={toggleClass(view === 'list')}
          >
            {t('leads.view.table')}
          </button>
          {canExport ? (
            <button
              type="button"
              aria-pressed={view === 'archive'}
              onClick={() => setView('archive')}
              data-testid="leads-view-archive"
              className={toggleClass(view === 'archive')}
            >
              {t('leads.view.archive')}
            </button>
          ) : null}
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:contents">
          {view !== 'archive' ? (
            <label className="relative flex w-full min-w-0 items-center sm:w-auto sm:flex-1 sm:basis-48 sm:max-w-xs">
              <span className="sr-only">{t('leads.search')}</span>
              <Icon
                name="search"
                className="pointer-events-none absolute left-3 h-4 w-4 text-muted"
              />
              <input
                type="search"
                data-testid="leads-search"
                value={search}
                maxLength={80}
                placeholder={t('leads.search')}
                onChange={(e) => setSearch(e.target.value)}
                className={`${fieldClass} w-full pl-9`}
              />
            </label>
          ) : null}
          <FiltersMenu
            filters={filters}
            onChange={setFilters}
            isMobile={isMobile}
          />
          {canAdd ? (
            <Button
              size="sm"
              variant="primary"
              icon="plus"
              data-testid="lead-add"
              className="ml-auto min-w-0 max-w-full"
              onClick={() => setAdding({ stageId: null })}
            >
              {t('leads.add')}
            </Button>
          ) : null}
        </div>
        {canAdd && view !== 'archive' ? (
          <Button
            size="sm"
            variant={selecting ? 'primary' : 'secondary'}
            data-testid="leads-select-toggle"
            aria-pressed={selecting}
            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
          >
            {selecting ? t('leads.selectDone') : t('leads.select')}
          </Button>
        ) : null}
        {pipelines.isSuccess ? (
          <span
            data-testid="leads-total"
            title={t('leads.totalLabel', { count: totalLeads })}
            className="inline-flex min-h-9 items-center px-1 text-sm text-muted tabular-nums"
          >
            <span aria-hidden="true">
              {t('leads.total', { count: totalLeads })}
            </span>
            <span className="sr-only">
              {t('leads.totalLabel', { count: totalLeads })}
            </span>
          </span>
        ) : null}
        {canExport && active ? (
          <Button
            size="sm"
            variant="ghost"
            data-testid="leads-import"
            className="min-w-0 max-w-full"
            onClick={() => setImporting(true)}
          >
            {t('leadsImport.open')}
          </Button>
        ) : null}
        {canExport ? (
          <Button
            size="sm"
            variant="ghost"
            loading={exporting}
            data-testid="leads-export"
            className={`min-w-0 max-w-full ${canAdd ? '' : 'ml-auto'}`}
            onClick={() => {
              const qs = new URLSearchParams();
              if (filters.tagId) qs.set('tagId', filters.tagId);
              const query = qs.toString();
              setExporting(true);
              void downloadCsv(
                `/api/v1/exports/leads.csv${query ? `?${query}` : ''}`,
                'leads.csv',
              )
                .then(() => toast(t('toast.exportStarted')))
                .catch((e: unknown) => toast(t(errorKey(e))))
                .finally(() => setExporting(false));
            }}
          >
            {t('export.leads')}
          </Button>
        ) : null}
      </div>
      <FilterChips filters={filters} onChange={setFilters} />
      {selecting && view !== 'archive' ? (
        <div
          role="region"
          aria-label={t('leads.bulkActions')}
          data-testid="leads-bulk-bar"
          className="sticky top-0 z-30 flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-primary bg-primary-soft px-3 py-2"
        >
          <span
            aria-live="polite"
            data-testid="leads-selected-count"
            className="text-sm font-semibold text-primary-fg"
          >
            {t('leads.selectedCount', { count: selectedIds.size })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            data-testid="leads-select-shown"
            onClick={selectShown}
          >
            {t('leads.selectVisible')}
          </Button>
          {selectedIds.size > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelectedIds(new Set())}
            >
              {t('leads.clearSelection')}
            </Button>
          ) : null}
          <div className="ml-auto flex min-w-0 flex-wrap gap-2">
            {canExport ? (
              <Button
                size="sm"
                variant="secondary"
                data-testid="leads-bulk-assign-open"
                disabled={selectedIds.size === 0}
                onClick={() => setBulk('assign')}
              >
                {t('leads.bulkAssign')}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="primary"
              data-testid="leads-bulk-move-open"
              disabled={selectedIds.size === 0}
              onClick={() => setBulk('move')}
            >
              {t('leads.bulkMove')}
            </Button>
          </div>
        </div>
      ) : null}
      {board.isSuccess && columns.length > 0 && (
        <section
          aria-label={t('leads.funnelTitle')}
          className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface p-2"
        >
          <button
            type="button"
            data-testid="funnel-toggle"
            aria-expanded={showFunnel}
            onClick={() => setFunnelOpen(!showFunnel)}
            className="flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm font-semibold hover:bg-surface-2"
          >
            <span aria-hidden="true" className={showFunnel ? '' : '-rotate-90'}>
              ▾
            </span>
            {t('leads.funnelTitle')}
            <span
              data-testid="leads-board-total"
              className="font-normal text-muted"
            >
              · {t('leads.boardCount', { count: boardTotal })}
            </span>
          </button>
          {showFunnel ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1 px-2 pb-1">
              <div className="flex min-w-0 flex-wrap gap-1">
                {columns.map((stage) => {
                  const total = columns.reduce((sum, s) => sum + s.count, 0);
                  const share =
                    total === 0 ? 0 : Math.round((stage.count / total) * 100);
                  const selected = mobileStageId === stage.id;
                  return (
                    <button
                      type="button"
                      key={stage.id}
                      onClick={() =>
                        setMobileStageId(selected ? null : stage.id)
                      }
                      className={`flex min-w-0 items-baseline gap-1.5 rounded-lg px-2 py-1 text-xs ${selected ? 'bg-primary-soft text-primary-fg' : 'bg-surface-2'}`}
                      data-testid="funnel-stage"
                      aria-pressed={selected}
                    >
                      <span className="truncate" title={stageLabel(stage, t)}>
                        {stageLabel(stage, t)}
                      </span>
                      <span className="font-semibold">{stage.count}</span>
                      <span className="text-muted">{share}%</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>
      )}
      {board.isPending ? (
        <div role="status">
          <span className="sr-only">{t('app.loading')}</span>
          <SkeletonRows rows={3} />
        </div>
      ) : null}
      {board.isError ? (
        <div className="flex flex-col items-start gap-3">
          <p
            role="alert"
            className="flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-fg"
          >
            <Icon name="alert" />
            {t(errorKey(board.error))}
          </p>
          <Button size="sm" onClick={() => void board.refetch()}>
            {t('app.retry')}
          </Button>
        </div>
      ) : null}
      {board.isSuccess && columns.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">
          {t('leads.empty')}
        </p>
      ) : null}
      {view === 'archive' && canExport && active ? (
        <LeadsArchive pipelineId={active.id} />
      ) : null}
      {board.isSuccess && columns.length > 0 && view === 'list' ? (
        <LeadsList
          pipelineId={active!.id}
          stages={columns}
          filters={filters}
          selecting={selecting}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
        />
      ) : null}
      {board.isSuccess && columns.length > 0 && view === 'board' && isMobile ? (
        <div
          role="group"
          aria-label={t('leads.stageTabs')}
          data-testid="leads-stage-tabs"
          className="flex min-w-0 gap-1 overflow-x-auto pb-1"
        >
          {columns.map((stage) => {
            const selected = stage.id === selectedStageId;
            const tone =
              stage.kind === 'WON'
                ? 'bg-success-soft text-success-fg'
                : stage.kind === 'LOST'
                  ? 'bg-danger-soft text-danger-fg'
                  : 'bg-surface text-fg';
            return (
              <button
                key={stage.id}
                type="button"
                data-testid="leads-stage-tab"
                aria-pressed={selected}
                onClick={() => setMobileStageId(stage.id)}
                className={`flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-sm font-medium ${tone} ${selected ? 'border-primary ring-2 ring-primary' : 'border-line'}`}
              >
                {stageLabel(stage, t)}
                <span className="rounded-full bg-surface-2 px-1.5 text-xs text-muted">
                  {stage.count}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {board.isSuccess && columns.length > 0 && view === 'board' ? (
        <div
          aria-label={t('leads.columns')}
          data-testid="leads-board-scroller"
          className="relative flex min-h-0 min-w-0 max-w-full items-start gap-3 overflow-x-auto pb-2 md:max-h-[calc(100dvh-14rem)]"
        >
          {visibleColumns.map((stage) => (
            <LeadColumn
              key={stage.id}
              stage={stage}
              pipelineId={active!.id}
              stages={columns}
              filters={filters}
              collapsed={isCollapsed(stage)}
              single={isMobile}
              onToggleCollapsed={() => toggleCollapsed(stage)}
              draggedId={draggedId}
              draggedToStageId={draggedToStageId}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
              onDragOver={setDraggedToStageId}
              onSwipe={handleSwipe}
              onDrop={handleDrop}
              onRequestMove={requestMove}
              onAnnounce={setDragStatus}
              onAdd={canAdd ? (id) => setAdding({ stageId: id }) : undefined}
              selecting={selecting}
              selectedIds={selectedIds}
              onToggleSelect={toggleSelect}
            />
          ))}
        </div>
      ) : null}

      {/* Mounted only while open, so its fields are not on the page otherwise. */}
      {active && adding ? (
        <AddLeadDialog
          open
          pipelineId={active.id}
          stages={columns}
          stageId={adding?.stageId ?? mobileStageId}
          onClose={() => setAdding(null)}
        />
      ) : null}

      {bulk === 'move' && active ? (
        <BulkMoveDialog
          leadIds={[...selectedIds]}
          pipelines={list}
          pipelineId={active.id}
          onClose={() => setBulk(null)}
          onDone={stopSelecting}
        />
      ) : null}
      {bulk === 'assign' ? (
        <BulkAssignDialog
          leadIds={[...selectedIds]}
          onClose={() => setBulk(null)}
          onDone={stopSelecting}
        />
      ) : null}
      {importing && active ? (
        <LeadsImportDialog
          open
          pipelineId={active.id}
          stages={columns}
          onClose={() => setImporting(false)}
        />
      ) : null}

      <FormDialog
        open={lost !== null}
        title={t('opportunity.lostReason')}
        description={t('opportunity.lostReasonBody')}
        testId="lead-lost-dialog"
        onClose={() => setLost(null)}
        onSubmit={() => {
          const reason = lostReasonDraft.trim();
          if (!reason || !lost) return;
          move.mutate({ ...lost, lostReason: reason });
          setLost(null);
          const message = t('leads.dragDroppedLost');
          setDragStatus(message);
          toast(message);
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setLost(null)}>
              {t('app.cancel')}
            </Button>
            <Button type="submit" variant="primary">
              {t('app.save')}
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t('opportunity.lostReason')}
          <input
            value={lostReasonDraft}
            onChange={(e) => setLostReasonDraft(e.target.value)}
            maxLength={200}
            className={fieldClass}
            autoFocus
            aria-label={t('opportunity.lostReason')}
          />
        </label>
      </FormDialog>
    </div>
  );
}
