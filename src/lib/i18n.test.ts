import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { m } from './paraglide/messages.js';
import { cookieName, getLocale, locales } from './paraglide/runtime.js';
import { paraglideMiddleware } from './paraglide/server.js';
import settings from '../../project.inlang/settings.json';

const catalogs = Object.fromEntries(locales.map((locale) => [locale, JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8')) as Record<string, unknown>]));

describe('translation catalogs', () => {
  test('all shipped languages have the same non-empty keys and parameters', () => {
    expect([...locales]).toEqual(['pl', 'en', 'it']);
    expect(settings.locales).toEqual([...locales]);
    const base = catalogs.pl!;
    for (const locale of locales) {
      const catalog = catalogs[locale]!;
      expect(Object.keys(catalog).sort()).toEqual(Object.keys(base).sort());
      for (const [key, value] of Object.entries(catalog)) {
        expect(typeof value === 'string' ? value.trim().length > 0 : Array.isArray(value) && value.length > 0).toBe(true);
        // Compiler validates variant syntax; this also catches missing interpolation inputs.
        const parameters = [...JSON.stringify(value).matchAll(/\{([a-zA-Z_][a-zA-Z_0-9]*)\}/g)].map((match) => match[1]);
        const baseParameters = [...JSON.stringify(base[key]).matchAll(/\{([a-zA-Z_][a-zA-Z_0-9]*)\}/g)].map((match) => match[1]);
        expect([...new Set(parameters)].sort()).toEqual([...new Set(baseParameters)].sort());
      }
    }
  });

  test('build configuration loads only an installed local format plugin', () => {
    expect(settings.modules).toEqual(['./node_modules/@inlang/plugin-message-format/dist/index.js']);
    expect(settings.baseLocale).toBe('pl');
  });

  test('counts use each language’s plural rules', () => {
    const counts = [1, 2, 5, 12, 22];
    const expected = {
      pl: ['1 element aranżacji', '2 elementy aranżacji', '5 elementów aranżacji', '12 elementów aranżacji', '22 elementy aranżacji'],
      en: ['1 furnishing', '2 furnishings', '5 furnishings', '12 furnishings', '22 furnishings'],
      it: ['1 elemento d’arredo', '2 elementi d’arredo', '5 elementi d’arredo', '12 elementi d’arredo', '22 elementi d’arredo']
    };

    for (const locale of locales) {
      const messages: string[] = counts.map((count) => m.ui_furnishing_count({ count }, { locale }));
      expect(messages).toEqual(expected[locale]);
    }

    expect(m.ui_operations_applied({ count: 1 }, { locale: 'en' })).toStartWith('Applied 1 operation ·');
    expect(m.ui_operations_applied({ count: 2 }, { locale: 'it' })).toStartWith('Applicate 2 operazioni ·');
    expect(m.ui_operations_applied({ count: 22 }, { locale: 'pl' })).toStartWith('Zastosowano 22 operacje ·');
  });
});

describe('request-local language', () => {
  test('parallel asynchronous requests cannot exchange locale or translated errors', async () => {
    const expected = {
      pl: ['Język interfejsu', 'Architektura źródłowa jest zablokowana.'],
      en: ['Interface language', 'Source architecture is locked.'],
      it: ['Lingua dell’interfaccia', 'L’architettura originale è bloccata.']
    };
    await Promise.all(Array.from({ length: 24 }, async (_, index) => {
      const locale = locales[index % locales.length]!;
      const response = await paraglideMiddleware(new Request('http://127.0.0.1:5173/', {
        headers: { cookie: `${cookieName}=${locale}` }
      }), async () => {
        await new Promise((resolve) => setTimeout(resolve, index % 3));
        expect(getLocale()).toBe(locale);
        const messages: string[] = [m.language_label(), m.err_architecture_locked()];
        expect(messages).toEqual(expected[locale]);
        return new Response(locale);
      });
      expect(await response.text()).toBe(locale);
    }));
  });

  test('invalid or absent cookies keep Polish as the default regardless of browser language', async () => {
    for (const cookie of ['', `${cookieName}=de`, `${cookieName}=<script>`]) {
      const response = await paraglideMiddleware(new Request('http://127.0.0.1:5173/', {
        headers: { cookie, 'accept-language': 'it-IT,it;q=0.9' }
      }), () => new Response(getLocale()));
      expect(await response.text()).toBe('pl');
    }
  });
});
