import { z } from 'zod';

export const lyricWordSchema = z
  .object({
    text: z.string().trim().min(1, 'Palavra não pode ser vazia'),
    t0: z.number().int().nonnegative(),
    t1: z.number().int().positive(),
  })
  .refine((w) => w.t1 >= w.t0, {
    message: 't1 deve ser maior ou igual a t0',
  });

export const instrumentalBreakSchema = z
  .object({
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    showCountdown: z.boolean().default(true),
  })
  .refine((b) => b.endMs > b.startMs, {
    message: 'endMs da pausa instrumental deve ser maior que startMs',
  });

export const lyricLineSchema = z
  .object({
    index: z.number().int().nonnegative(),
    section: z.string().trim().min(1).max(64).optional(),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    text: z.string().trim().min(1, 'Texto da linha não pode ser vazio'),
    words: z.array(lyricWordSchema).min(1, 'Cada linha precisa de ao menos uma palavra sincronizada'),
  })
  .superRefine((line, ctx) => {
    if (line.endMs < line.startMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'endMs da linha deve ser maior ou igual a startMs',
        path: ['endMs'],
      });
    }

    let previousT0 = -1;
    for (let i = 0; i < line.words.length; i++) {
      const word = line.words[i];
      if (!word) continue;

      if (word.t0 < line.startMs || word.t1 > line.endMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Timestamps da palavra devem estar contidos no intervalo da linha',
          path: ['words', i],
        });
      }

      if (word.t0 < previousT0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Palavras da linha devem estar ordenadas cronologicamente por t0',
          path: ['words', i, 't0'],
        });
      }

      previousT0 = word.t0;
    }
  });

export const lyricsDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    trackId: z.string().uuid(),
    language: z.string().trim().min(2).max(16).default('pt-BR'),
    durationMs: z.number().int().positive(),
    instrumentalBreaks: z.array(instrumentalBreakSchema).default([]),
    lines: z.array(lyricLineSchema).min(1, 'Letra sincronizada precisa de ao menos uma linha'),
  })
  .superRefine((doc, ctx) => {
    for (let i = 0; i < doc.instrumentalBreaks.length; i++) {
      const brk = doc.instrumentalBreaks[i];
      if (brk && brk.endMs > doc.durationMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Pausa instrumental ultrapassa durationMs da música',
          path: ['instrumentalBreaks', i, 'endMs'],
        });
      }
    }

    let previousStart = -1;
    for (let i = 0; i < doc.lines.length; i++) {
      const line = doc.lines[i];
      if (!line) continue;

      if (line.endMs > doc.durationMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Linha ultrapassa durationMs da música',
          path: ['lines', i, 'endMs'],
        });
      }

      if (line.index !== i) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `index da linha deve ser sequencial (esperado ${i})`,
          path: ['lines', i, 'index'],
        });
      }

      if (line.startMs < previousStart) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Linhas devem estar em ordem cronológica por startMs',
          path: ['lines', i, 'startMs'],
        });
      }

      previousStart = line.startMs;
    }
  });

export type LyricWord = z.infer<typeof lyricWordSchema>;
export type InstrumentalBreak = z.infer<typeof instrumentalBreakSchema>;
export type LyricLine = z.infer<typeof lyricLineSchema>;
export type LyricsDocument = z.infer<typeof lyricsDocumentSchema>;
