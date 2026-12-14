import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import {
  runTurn,
  tourismConnector,
} from '../src/agent/testing/agent-harness.js';
import type { KnowledgeSearch } from '../src/core/knowledge/passage.js';
import { presetFor } from '../src/llm/provider-presets.js';
import { OpenAiCompatibleLlmProvider } from '../src/llm/openai-compatible/openai-compatible-provider.js';
import { createEmbeddingProvider } from '../src/knowledge/embedding.factory.js';
import { TRAVEL_PACK_V2 } from '../src/packs/travel/travel.pack.js';
import { UZ_LATN } from '../src/locales/locale-packs.js';

/**
 * Real customer messages against travel@2 with a real model and real
 * embeddings; search is the same cosine ranking, in memory. FICTIONAL data.
 *
 *   LIVE_FAQ_EVAL=1 pnpm --filter @agentcore/api exec tsx scripts/travel-faq-eval.ts
 */
loadEnv({
  path: process.env.ENV_FILE ?? resolve(process.cwd(), '../../.env'),
  quiet: true,
});

interface Turn {
  text: string;
  expect: string;
  month?: string;
}
interface Data {
  entries: { id: string; q: string; a: string; regulated?: boolean }[];
  messages: Turn[];
  dialogues: { name: string; turns: Turn[] }[];
}

const cosine = (a: readonly number[], b: readonly number[]): number => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na * nb) || 1);
};

async function main(): Promise<void> {
  if (process.env.LIVE_FAQ_EVAL !== '1')
    throw new Error('Live calls are opt-in: set LIVE_FAQ_EVAL=1.');
  const data = JSON.parse(
    readFileSync(
      resolve(process.cwd(), '../../eval/knowledge/travel-agency-faq.json'),
      'utf8',
    ),
  ) as Data;
  const embedder = createEmbeddingProvider({
    KNOWLEDGE_EMBEDDINGS: 'gemini',
    KNOWLEDGE_EMBEDDING_MODEL: 'gemini-embedding-2',
    NODE_ENV: 'test',
    ...{ GEMINI_API_KEY: process.env.GEMINI_API_KEY },
  });
  const preset = presetFor('gemini')!;
  const model = process.env.LLM_MODEL_FAST ?? preset.defaultModels!.FAST!;
  const provider = new OpenAiCompatibleLlmProvider({
    baseUrl: preset.baseUrl,
    apiKey: process.env.GEMINI_API_KEY,
    models: { FAST: model, STRONG: model },
    structuredOutput: 'json_object',
    maxTokensParam: preset.maxTokensParam,
    reasoningEffort: 'low',
    requestTimeoutMs: 60_000,
    maxRetries: 3,
  });

  // As the FAQ import stores them: one entry each, embedded with its question.
  const chunks = data.entries.map((entry) => ({
    text: entry.a,
    key: `${entry.q}\n${entry.a}`,
  }));
  const { vectors } = await embedder!.embed(chunks.map((c) => c.key));
  let last = '';
  const knowledge: KnowledgeSearch = {
    search: async (query) => {
      const embedded = await embedder!.embed([query]);
      const passages = chunks
        .map((chunk, i) => ({
          documentId: `doc-${i}`,
          text: chunk.text,
          title: 'FAQ',
          // As a panel Q&A entry: the choice sees the stored question.
          question: data.entries.find((e) => e.a === chunk.text)!.q,
          source: 'FAQ',
          updatedAt: '2026-12-01T00:00:00.000Z',
          regulated:
            data.entries.find((e) => e.a === chunk.text)?.regulated === true,
          topic: null,
          score: cosine(embedded.vectors[0], vectors[i]),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
      last = passages
        .slice(0, 2)
        .map(
          (p) =>
            `${data.entries.find((e) => e.a === p.text)?.id}:${p.score.toFixed(2)}`,
        )
        .join(' ');
      return { ok: true, passages };
    },
  };

  // A customer who writes another language gets the stored answer translated:
  // what was handed to the translation is the answer that was chosen.
  let translated = '';
  const generate = provider.generateWithTools.bind(provider);
  provider.generateWithTools = (request): ReturnType<typeof generate> => {
    if (request.system.startsWith('Translate the business'))
      translated = request.messages
        .map((m) => ('text' in m ? m.text : ''))
        .join('');
    return generate(request);
  };

  let failed = 0;
  let total = 0;
  const conversation = async (turns: Turn[]): Promise<void> => {
    let history: { role: 'customer' | 'agent'; text: string }[] = [];
    let slots = {};
    let phoneRequested = false;
    for (const turn of turns) {
      last = '-';
      translated = '';
      const { result } = await runTurn({
        provider,
        text: turn.text,
        pack: TRAVEL_PACK_V2,
        connector: tourismConnector({ items: [] }),
        knowledge,
        toolTimeoutMs: 30_000,
        pricingVersion: 'routing-free-2026-10-23',
        input: {
          history,
          slots,
          contact: { hasPhone: false, givenNow: false, phoneRequested },
        },
      });
      // A stored answer is sent without its contact ask when one is not due.
      const fact = (answer: string): string =>
        answer
          .split(/(?<=[.!?…])\s+/u)
          .filter((s) => !/telefon raqam|raqamingizni/iu.test(s))
          .join(' ') || answer;
      const sent = data.entries.filter(
        (e) => result.reply.includes(fact(e.a)) || translated === fact(e.a),
      );
      const offer = data.entries.find((e) => e.id === 'offer')!.a;
      // 'own': off-script, so the bot words it itself, not with a canned line.
      const canned = [
        UZ_LATN.templates.contactPurpose,
        UZ_LATN.templates.knowledgeClarification,
      ].some((line) => result.reply.includes(line));
      const ok =
        turn.expect === 'own'
          ? sent.length === 0 && !canned
          : turn.expect === 'none'
            ? sent.length === 0
            : turn.expect === 'offer'
              ? result.reply.includes(
                  fact(offer).replace('Dekabr oxiriga', `${turn.month}ga`),
                )
              : sent.some((e) => e.id === turn.expect);
      total += 1;
      if (!ok) failed += 1;
      process.stdout.write(
        `${ok ? 'ok  ' : 'FAIL'} ${turn.text} => want ${turn.expect} | ${result.outcome} ${result.handover ?? ''} | search ${last}${ok ? '' : `\n       reply: ${result.reply.replace(/\n+/gu, ' / ').slice(0, 220)}`}\n`,
      );
      history = [
        ...history,
        { role: 'customer', text: turn.text },
        { role: 'agent', text: result.reply },
      ];
      slots = result.slots;
      phoneRequested ||= result.phoneRequested === true;
    }
  };
  for (const message of data.messages) await conversation([message]);
  for (const dialogue of data.dialogues) {
    process.stdout.write(`\n# ${dialogue.name}\n`);
    await conversation(dialogue.turns);
  }
  process.stdout.write(`\n${total - failed}/${total} passed\n`);
}

await main();
