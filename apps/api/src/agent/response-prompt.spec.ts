import { describe, expect, it } from 'vitest';
import { EDUCATION_PACK } from '../packs/education/education.pack.js';
import { TRAVEL_PACK } from '../packs/travel/travel.pack.js';
import { UZ_LATN } from '../locales/locale-packs.js';
import {
  conversationalSystemPrompt,
  responseSystemPrompt,
  responseUserMessage,
} from '../core/agent/prompts.js';

describe('responseSystemPrompt', () => {
  it('tells the model not to greet again inside a conversation (staging 2026-11-23)', () => {
    expect(responseSystemPrompt(EDUCATION_PACK, UZ_LATN)).toContain(
      'Once the conversation has started, never greet again',
    );
  });

  it('forbids claiming a finished enrolment and denying voice (staging 2026-11-23)', () => {
    const prompt = responseSystemPrompt(EDUCATION_PACK, UZ_LATN);
    expect(prompt).toContain('Never say that an enrolment');
    expect(prompt).toContain('Never say you cannot send voice');
  });

  it('includes natural consultant tone guidance instead of stiff formal Uzbek', () => {
    const prompt = responseSystemPrompt(TRAVEL_PACK, UZ_LATN);
    expect(prompt).toContain('natural conversational Uzbek');
    expect(prompt).not.toContain('formal Uzbek');
    expect(prompt).toContain(
      'Request contact details only when needed for an agreed next step',
    );
  });
});

describe('conversationalSystemPrompt', () => {
  it('guides ask_detail replies to greet warmly only on empty history and avoid pushing contact info', () => {
    const prompt = conversationalSystemPrompt(TRAVEL_PACK, UZ_LATN, {
      kind: 'ask_detail',
      convey: '',
      ask: 'Qayerga sayohat qilmoqchisiz?',
    });
    expect(prompt).toContain('if <history> is empty and they greeted you');
    expect(prompt).toContain('otherwise skip greetings');
    expect(prompt).toContain('avoid robotic scripts');
    expect(prompt).toContain('never push for phone or contact details');
  });

  it('tells responseUserMessage to answer first and not append extra contact requests', () => {
    const message = responseUserMessage({
      history: [{ role: 'customer', text: 'Assalomu alaykum' }],
      latest: 'Narxi qancha?',
      slots: {},
      searchResults: 'Antalya 7 nights',
      nextQuestion: 'Necha kishi bo‘lib borasiz?',
    });
    expect(message).toContain(
      "Answer the customer's latest message directly first",
    );
    expect(message).toContain('do not add a contact request on top of it');
  });
});
