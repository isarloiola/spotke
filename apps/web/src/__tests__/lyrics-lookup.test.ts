import { describe, expect, it, vi } from 'vitest';
import { searchTrackLyrics, stripLrcTimestamps } from '../lib/lyrics-lookup';

describe('Busca automática de letras (LRCLIB + Lyrics.ovh)', () => {
  it('remove timestamps LRC e espaços extras preservando a quebra de versos', () => {
    const rawLrc = [
      '[00:12.34] Wait right here',
      '[00:15.10][01:02.00] I will be back in the morning',
      '',
      '[00:18.55] I know that I am not that important to you',
    ].join('\n');

    expect(stripLrcTimestamps(rawLrc)).toBe(
      'Wait right here\nI will be back in the morning\n\nI know that I am not that important to you',
    );
  });

  it('seleciona a versão cuja duração é mais próxima do áudio local no LRCLIB', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            id: 101,
            trackName: 'Star Shopping',
            artistName: 'Lil Peep',
            albumName: 'Live Version',
            duration: 210,
            instrumental: false,
            plainLyrics: 'Versao longa ao vivo com fala no meio do show\nSegunda linha ao vivo',
          },
          {
            id: 102,
            trackName: 'Star Shopping',
            artistName: 'Lil Peep',
            albumName: 'Star Shopping',
            duration: 142,
            instrumental: false,
            plainLyrics: 'Wait right here\nI will be back in the morning',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    try {
      const result = await searchTrackLyrics({
        title: 'Star Shopping',
        artist: 'Lil Peep',
        durationMs: 142_000,
      });

      expect(result.best?.id).toBe('lrclib-102');
      expect(result.best?.lyrics).toContain('Wait right here');
      expect(result.candidates).toHaveLength(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('faz fallback para lyrics.ovh quando LRCLIB não retorna letras', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('lrclib.net')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('api.lyrics.ovh')) {
        return new Response(
          JSON.stringify({
            lyrics: 'Linha um da letra fallback\nLinha dois da letra fallback',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const result = await searchTrackLyrics({
        title: 'Música Rara',
        artist: 'Artista Teste',
      });

      expect(result.best?.source).toBe('lyrics.ovh');
      expect(result.best?.lyrics).toBe(
        'Linha um da letra fallback\nLinha dois da letra fallback',
      );
      expect(result.candidates).toHaveLength(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
