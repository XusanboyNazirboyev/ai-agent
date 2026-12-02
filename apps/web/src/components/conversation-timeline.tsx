'use client';

import { memo, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { isStartCommand } from '@/lib/bot-command';
import { isSameDay, shortTime } from '@/lib/inbox-row';
import { describeShownOffer } from '@/lib/shown-offer';
import type { ConversationView } from '@/lib/types';
import { ShownOfferCard } from './shown-offer-card';
import { Icon, type IconName } from './ui/icons';

const AUTHOR_ICON: Record<string, IconName> = {
  CUSTOMER: 'user',
  BOT: 'bot',
  OPERATOR: 'headset',
  SYSTEM: 'info',
};

const BUBBLE: Record<string, string> = {
  CUSTOMER:
    'self-start rounded-2xl rounded-bl-md border border-line bg-surface text-fg',
  BOT: 'self-end rounded-2xl rounded-br-md border border-line bg-surface-2 text-fg',
  OPERATOR: 'self-end rounded-2xl rounded-br-md bg-primary text-white',
  SYSTEM: 'self-center rounded-full bg-surface-2 px-4 text-muted',
};

function groupByMessage<T>(
  rows: readonly T[],
  messageId: (row: T) => string | null,
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = messageId(row);
    if (id === null) continue;
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

/** Draft edits rerender the composer without rebuilding the message history. */
export const ConversationTimeline = memo(function ConversationTimeline({
  messages,
  shownOffers,
  quotes,
  now,
  timeZone,
}: Pick<ConversationView, 'messages' | 'shownOffers' | 'quotes'> & {
  now: number;
  timeZone?: string;
}): ReactNode {
  const { t, formatDateTime, locale } = useI18n();
  const offersByMessage = groupByMessage(
    shownOffers,
    (offer) => offer.messageId,
  );
  const quotesByMessage = groupByMessage(
    quotes,
    (quote) => quote.shownInMessageId,
  );

  return (
    <ol className="flex flex-col gap-3" data-testid="timeline">
      {messages.map((message) => {
        const own = message.authorType === 'OPERATOR';
        const offers = offersByMessage.get(message.id) ?? [];
        const quotes = quotesByMessage.get(message.id) ?? [];
        const failed =
          message.deliveryState === 'FAILED' ||
          message.deliveryState === 'UNKNOWN';
        return (
          <li
            key={message.id}
            data-author={message.authorType}
            className={`flex max-w-[88%] min-w-0 flex-col gap-0.5 px-3 py-2 sm:max-w-[78%] ${BUBBLE[message.authorType] ?? BUBBLE.CUSTOMER}`}
          >
            <p
              className={`flex items-center gap-1.5 text-xs ${own ? 'text-on-primary-muted' : 'text-muted'}`}
            >
              <Icon
                name={AUTHOR_ICON[message.authorType] ?? 'user'}
                className="h-3 w-3"
              />
              {t(`author.${message.authorType}`)} ·{' '}
              {isSameDay(message.createdAt, now, timeZone)
                ? shortTime(message.createdAt, now, locale, timeZone)
                : formatDateTime(message.createdAt, timeZone)}
            </p>
            {message.type === 'VOICE' ? (
              <p
                data-testid="voice-label"
                className="flex items-center gap-1.5 text-xs font-medium"
              >
                <span aria-hidden="true">🎤</span>
                {t(
                  message.voiceStatus === 'FAILED'
                    ? 'voice.failed'
                    : message.voiceStatus === 'PENDING'
                      ? 'voice.pending'
                      : 'voice.transcript',
                )}
              </p>
            ) : null}
            {message.videoAttachment ? (
              <p
                data-testid="video-attachment-label"
                className="text-xs font-medium"
              >
                {t('message.videoAttachment')}
              </p>
            ) : null}
            {message.photoAttachment ? (
              <p
                data-testid="photo-attachment-label"
                className="text-xs font-medium"
              >
                {t('message.photoAttachment')}
              </p>
            ) : null}
            {message.storyReply ? (
              <p
                data-testid="story-reply-label"
                className="flex items-center gap-1.5 text-xs font-medium"
              >
                <span aria-hidden="true">📷</span>
                {t('story.replyLabel')}
              </p>
            ) : null}
            {message.type === 'COMMENT' ? (
              <p
                data-testid="comment-label"
                className="flex items-center gap-1.5 text-xs font-medium"
              >
                <span aria-hidden="true">💬</span>
                {t('comment.label')}
              </p>
            ) : null}
            {/* Customer text is untrusted: plain text only, never HTML. */}
            {message.text && isStartCommand(message.text) ? (
              <p className="text-muted italic">{t('message.botStarted')}</p>
            ) : message.text ? (
              <p className="break-words whitespace-pre-wrap">{message.text}</p>
            ) : null}
            {offers.map((offer) => (
              <ShownOfferCard
                key={offer.id}
                offerRef={offer.offerRef}
                facts={offer.facts}
                timeZone={timeZone}
              />
            ))}
            {quotes.length > 0 && !cardShowsConfirmedPrice(offers) ? (
              <>
                {quotes.map((quote) => (
                  <p
                    key={quote.id}
                    className="mt-1 rounded-lg bg-surface p-2 text-sm text-fg"
                  >
                    {t('view.quote', {
                      amount: quote.amount,
                      currency: quote.currency,
                    })}
                    {quote.validUntil
                      ? ` · ${t('view.validUntil', { date: formatDateTime(quote.validUntil, timeZone) })}`
                      : ''}
                  </p>
                ))}
              </>
            ) : null}
            {message.authorType === 'OPERATOR' ? (
              <p
                className={`flex items-center gap-1 text-xs ${
                  failed
                    ? 'font-semibold text-warning-fg'
                    : 'text-on-primary-muted'
                }`}
              >
                {failed ? (
                  <span className="rounded bg-warning-soft px-1.5 py-0.5 text-warning-fg">
                    <Icon name="alert" className="mr-1 inline h-3 w-3" />
                    {t(`delivery.${message.deliveryState}`)}
                  </span>
                ) : (
                  <>
                    <Icon name="check" className="h-3 w-3" />
                    {t(`delivery.${message.deliveryState}`)}
                  </>
                )}
              </p>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
});

/** A card that already shows the confirmed price makes the separate quote line redundant. */
function cardShowsConfirmedPrice(
  offers: ReadonlyArray<{ offerRef: string; facts: unknown }>,
): boolean {
  return offers.some(
    (offer) =>
      describeShownOffer(offer.offerRef, offer.facts).price?.confirmed === true,
  );
}
