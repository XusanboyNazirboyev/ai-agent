'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import {
  EMPTY_GUIDE_LOCAL,
  currentStep,
  guideSteps,
  guideVisible,
  parseGuideLocal,
  type GuideKey,
  type GuideLocal,
} from '@/lib/setup-guide';
import type { AssistantLight, TodaySummary } from '@/lib/today';
import { Button, buttonClass } from './ui/button';

export function SetupChannelLinks(): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2">
      <Link href="/channels/telegram" className={buttonClass('secondary')}>
        {t('channels.tab.telegram')}
      </Link>
      <Link href="/channels/instagram" className={buttonClass('secondary')}>
        {t('channels.tab.instagram')}
      </Link>
    </div>
  );
}

function readLocal(key: string): GuideLocal {
  try {
    return parseGuideLocal(localStorage.getItem(key));
  } catch {
    return EMPTY_GUIDE_LOCAL;
  }
}

function writeLocal(key: string, value: GuideLocal): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked: the choice lasts for this page view */
  }
}

/**
 * Guided setup for a new owner (ADR 080): one step per card, plain words.
 * Done states come from the server. Skips belong to the signed-in operator.
 */
export function SetupGuide(props: {
  operatorId: string;
  checklist: NonNullable<TodaySummary['checklist']>;
  light: AssistantLight;
  welcome: boolean;
}): ReactNode {
  const { t } = useI18n();
  const storageKey = `ac_setup_guide:${props.operatorId}`;
  const [local, setLocal] = useState<GuideLocal>(EMPTY_GUIDE_LOCAL);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setLocal(readLocal(storageKey));
    setReady(true);
  }, [storageKey]);
  const steps = guideSteps(props.checklist, props.light, local);
  const step = currentStep(steps);
  if (
    !ready ||
    !guideVisible({
      welcome: props.welcome,
      selfSignup: props.checklist.selfSignup === true,
      steps,
      local,
    })
  )
    return null;

  function update(next: GuideLocal): void {
    setLocal(next);
    writeLocal(storageKey, next);
  }
  function skip(key: GuideKey): void {
    update({ ...local, skipped: [...new Set([...local.skipped, key])] });
  }
  const done = steps.filter((s) => s.done).length;

  return (
    <section
      data-testid="setup-guide"
      aria-label={t('signup.guide.title')}
      className="flex flex-col gap-3 rounded-2xl border border-primary bg-surface p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">{t('signup.guide.title')}</h3>
        <span className="text-sm text-muted" data-testid="setup-guide-progress">
          {t('signup.guide.progress', { done, total: steps.length })}
        </span>
      </div>
      {step ? (
        <div
          data-testid={`setup-guide-${step.key}`}
          className="flex flex-col gap-3"
        >
          <p className="text-lg font-medium">
            {t(`signup.guide.${step.key}.title`)}
          </p>
          <p className="text-sm text-muted">
            {t(`signup.guide.${step.key}.body`)}
          </p>
          <div className="flex flex-wrap gap-2">
            {step.key === 'channel' ? (
              <SetupChannelLinks />
            ) : step.key === 'content' ? (
              <>
                <Link href={step.href} className={buttonClass('primary')}>
                  {t('signup.guide.content.catalog')}
                </Link>
                <Link
                  href="/agent/knowledge"
                  className={buttonClass('secondary')}
                >
                  {t('signup.guide.content.knowledge')}
                </Link>
              </>
            ) : (
              <Link
                href={step.href}
                data-testid="setup-guide-do"
                className={buttonClass('primary')}
              >
                {step.key === 'assistant'
                  ? t('today.assistant.manage')
                  : t('signup.guide.test.open')}
              </Link>
            )}
            <Button
              variant="secondary"
              data-testid="setup-guide-skip"
              onClick={() => skip(step.key)}
            >
              {t('signup.guide.skip')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted">{t('signup.guide.later')}</p>
          <Button
            variant="secondary"
            data-testid="setup-guide-reset"
            onClick={() => update({ ...local, skipped: [] })}
          >
            {t('signup.guide.showSkipped')}
          </Button>
        </div>
      )}
    </section>
  );
}
