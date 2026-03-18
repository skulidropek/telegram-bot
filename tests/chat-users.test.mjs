import { describe, expect, it } from 'bun:test';
import {
  compareTelegramIds,
  escapeCsvCell,
  extractDirectChatReference,
  isTruthyValue,
  normalizeChatInput,
  parseCliArgs,
  parseParticipantLimit,
} from '../chat-users.mjs';

describe('normalizeChatInput', () => {
  it('extracts username from web.telegram.org links', () => {
    expect(
      normalizeChatInput('https://web.telegram.org/k/#@unicornembassy_georgia')
    ).toBe('@unicornembassy_georgia');
  });

  it('extracts username from tgaddr hash payloads', () => {
    expect(
      normalizeChatInput('https://web.telegram.org/a/#?tgaddr=t.me/unicornembassy_georgia')
    ).toBe('unicornembassy_georgia');
  });

  it('extracts username from t.me links', () => {
    expect(normalizeChatInput('https://t.me/unicornembassy_georgia')).toBe('unicornembassy_georgia');
  });

  it('keeps numeric ids intact', () => {
    expect(normalizeChatInput('-1001234567890')).toBe('-1001234567890');
  });
});

describe('extractDirectChatReference', () => {
  it('normalizes plain usernames to @username', () => {
    expect(extractDirectChatReference('unicornembassy_georgia')).toBe('@unicornembassy_georgia');
  });

  it('returns numeric ids unchanged', () => {
    expect(extractDirectChatReference('-1001234567890')).toBe('-1001234567890');
  });
});

describe('parseParticipantLimit', () => {
  it('treats 0 as unlimited', () => {
    expect(parseParticipantLimit('0')).toBeNull();
  });

  it('parses positive values', () => {
    expect(parseParticipantLimit('250')).toBe(250);
  });

  it('throws on invalid values', () => {
    expect(() => parseParticipantLimit('-1')).toThrow();
    expect(() => parseParticipantLimit('abc')).toThrow();
  });
});

describe('parseCliArgs', () => {
  it('parses --chat and --participant-limit', () => {
    expect(
      parseCliArgs(['--chat', 'https://web.telegram.org/k/#@unicornembassy_georgia', '--participant-limit', '50', '--with-about'])
    ).toEqual({
      showHelp: false,
      verbose: false,
      withAbout: true,
      chatArg: 'https://web.telegram.org/k/#@unicornembassy_georgia',
      participantLimitArg: '50',
    });
  });
});

describe('compareTelegramIds', () => {
  it('sorts bigint-like values safely', () => {
    expect(compareTelegramIds('9007199254740993', '9007199254740992')).toBe(1);
    expect(compareTelegramIds(1n, 2n)).toBe(-1);
    expect(compareTelegramIds(5, 5n)).toBe(0);
  });
});

describe('isTruthyValue', () => {
  it('accepts common truthy env values', () => {
    expect(isTruthyValue('1')).toBeTrue();
    expect(isTruthyValue('true')).toBeTrue();
    expect(isTruthyValue('yes')).toBeTrue();
    expect(isTruthyValue('0')).toBeFalse();
  });
});

describe('escapeCsvCell', () => {
  it('escapes commas, quotes, and newlines', () => {
    expect(escapeCsvCell('hello,world')).toBe('"hello,world"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('a\nb')).toBe('"a\nb"');
  });
});
