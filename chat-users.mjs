#!/usr/bin/env bun
// chat-users.mjs
//
// Usage:
// 1. Just run: bun chat-users.mjs
// 2. Pass a direct chat reference: bun chat-users.mjs --chat https://web.telegram.org/k/#@example
// 3. Run with verbose output: bun chat-users.mjs --verbose
// 4. Show help: bun chat-users.mjs --help
//
// This script will prompt for your API credentials and the chat name to search.
// It will find all unique users from a chat using multiple methods:
//   - Channel/supergroup participants (via getParticipants API)
//   - Message authors, joins/leaves, mentions, forwards
// It will save the users list as JSON in 'data/{chat_username}/users.json'.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const HELP_TEXT = `
chat-users.mjs - Extract unique users from a Telegram chat

USAGE:
  bun chat-users.mjs [OPTIONS]

OPTIONS:
  -h, --help                 Show this help message and exit
  -v, --verbose              Enable verbose output for debugging
  -c, --chat <value>         Chat username, numeric ID, t.me URL, or web.telegram.org URL
      --with-about           Fetch full user profiles to enrich records with bio/about and extra metadata
      --participant-limit N  Limit participant enumeration (0 = no limit, default)

ENVIRONMENT VARIABLES:
  TELEGRAM_API_ID            Your Telegram API ID
  TELEGRAM_API_HASH          Your Telegram API Hash
  TELEGRAM_PHONE             Your phone number (for authentication)
  TELEGRAM_CHAT_USERNAME     Chat username, title, or Telegram URL
  TELEGRAM_CHAT_ID           Alternative: Chat ID to use directly
  TELEGRAM_INCLUDE_ABOUT     Set to 1/true to fetch full user profiles and include bio/about
  TELEGRAM_PARTICIPANTS_LIMIT
                             Optional participant limit (0 = all available participants)

DESCRIPTION:
  This script extracts all unique users from a Telegram chat by:
  1. For channels/supergroups: Using the getParticipants API
  2. For all chats: Scanning message authors, service messages,
     forwarded message sources, mentions, and shared contacts

  Results are saved to data/{chat_username}/users.json

EXAMPLES:
  # Interactive mode (prompts for credentials and chat name)
  bun chat-users.mjs

  # Directly target a public channel by URL
  bun chat-users.mjs --chat https://web.telegram.org/k/#@mychannel

  # With verbose debugging output
  bun chat-users.mjs --verbose

  # Using environment variables
  TELEGRAM_CHAT_USERNAME=@mychat bun chat-users.mjs
`;

export function parseCliArgs(argv = []) {
  const positional = [];
  let chatArg = '';
  let participantLimitArg = '';
  let withAbout = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      return { showHelp: true, verbose: false, chatArg: '', participantLimitArg: '' };
    }
    if (arg === '--verbose' || arg === '-v') {
      continue;
    }
    if (arg === '--chat' || arg === '-c') {
      chatArg = argv[i + 1] || '';
      i++;
      continue;
    }
    if (arg.startsWith('--chat=')) {
      chatArg = arg.slice('--chat='.length);
      continue;
    }
    if (arg === '--participant-limit') {
      participantLimitArg = argv[i + 1] || '';
      i++;
      continue;
    }
    if (arg === '--with-about') {
      withAbout = true;
      continue;
    }
    if (arg.startsWith('--participant-limit=')) {
      participantLimitArg = arg.slice('--participant-limit='.length);
      continue;
    }

    positional.push(arg);
  }

  return {
    showHelp: false,
    verbose: argv.includes('--verbose') || argv.includes('-v'),
    withAbout,
    chatArg: chatArg || positional[0] || '',
    participantLimitArg,
  };
}

export function parseParticipantLimit(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return null;
  }

  const parsed = Number.parseInt(String(rawValue).trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`Invalid participant limit "${rawValue}". Use 0 or a positive integer.`);
  }

  return parsed === 0 ? null : parsed;
}

export function normalizeTelegramReference(rawValue) {
  if (typeof rawValue !== 'string') {
    return '';
  }

  let value = rawValue.trim();
  if (!value) {
    return '';
  }

  if (value.startsWith('?')) {
    const params = new URLSearchParams(value.slice(1));
    const tgAddr = params.get('tgaddr') || params.get('domain');
    if (tgAddr) {
      const maybeUrl = /^(https?:\/\/|tg:\/\/)/i.test(tgAddr)
        ? tgAddr
        : tgAddr.includes('/')
          ? `https://${tgAddr.replace(/^\/+/, '')}`
          : `https://t.me/${tgAddr.replace(/^@/, '')}`;
      return normalizeChatInput(maybeUrl);
    }
  }

  value = value.replace(/^#/, '').trim();
  value = value.replace(/^\/+/, '');
  value = value.replace(/[?#].*$/, '');

  const segments = value.split('/').filter(Boolean);
  if (segments[0] === 's' && segments[1]) {
    value = segments[1];
  } else if (segments.length > 0) {
    value = segments[0];
  }

  if (!value) {
    return '';
  }

  if (/^-?\d+$/.test(value)) {
    return value;
  }

  if (value.startsWith('@')) {
    return value;
  }

  return value;
}

export function normalizeChatInput(rawInput) {
  if (typeof rawInput !== 'string') {
    return '';
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    return '';
  }

  if (/^tg:\/\//i.test(trimmed)) {
    try {
      const tgUrl = new URL(trimmed);
      const domain = tgUrl.searchParams.get('domain');
      if (domain) {
        return `@${domain.replace(/^@/, '')}`;
      }
    } catch {
      return normalizeTelegramReference(trimmed);
    }
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    return normalizeTelegramReference(trimmed);
  }

  try {
    const url = new URL(trimmed);
    const hostname = url.hostname.toLowerCase().replace(/^www\./, '');

    if (hostname === 't.me' || hostname === 'telegram.me') {
      return normalizeTelegramReference(url.pathname);
    }

    if (hostname.endsWith('web.telegram.org')) {
      const hashReference = normalizeTelegramReference(decodeURIComponent(url.hash.slice(1)));
      if (hashReference) {
        return hashReference;
      }
      return normalizeTelegramReference(decodeURIComponent(url.pathname));
    }

    return trimmed;
  } catch {
    return normalizeTelegramReference(trimmed);
  }
}

export function extractDirectChatReference(rawInput) {
  const normalized = normalizeChatInput(rawInput);
  if (!normalized) {
    return null;
  }

  if (/^-?\d+$/.test(normalized)) {
    return normalized;
  }

  if (normalized.startsWith('@')) {
    return normalized;
  }

  if (/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(normalized)) {
    return `@${normalized}`;
  }

  return null;
}

export function getEntityDisplayName(entity) {
  if (!entity) {
    return 'Unknown';
  }

  return (
    entity.title ||
    entity.username ||
    `${entity.firstName || ''} ${entity.lastName || ''}`.trim() ||
    String(entity.id || 'Unknown')
  );
}

export function compareTelegramIds(left, right) {
  const toBigInt = (value) => {
    if (typeof value === 'bigint') {
      return value;
    }
    if (typeof value === 'number') {
      return BigInt(Math.trunc(value));
    }
    if (typeof value === 'string' && /^-?\d+$/.test(value)) {
      return BigInt(value);
    }
    return 0n;
  };

  const leftId = toBigInt(left);
  const rightId = toBigInt(right);

  if (leftId === rightId) {
    return 0;
  }
  return leftId < rightId ? -1 : 1;
}

export function isTruthyValue(value) {
  if (value === undefined || value === null) {
    return false;
  }

  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

export function escapeCsvCell(value) {
  if (value === undefined || value === null) {
    return '';
  }

  const stringValue = String(value);
  if (!/[",\n]/.test(stringValue)) {
    return stringValue;
  }

  return `"${stringValue.replace(/"/g, '""')}"`;
}

function createLogger(verbose = false) {
  return {
    verbose: (...msgs) => { if (verbose) console.log('[VERBOSE]', ...msgs); },
    info: (...msgs) => console.log(...msgs),
    warn: (...msgs) => console.warn(...msgs),
    error: (...msgs) => console.error(...msgs),
  };
}

function installWarningSuppression() {
  const originalWarningListeners = process.listeners('warning');
  process.removeAllListeners('warning');
  process.on('warning', (warning) => {
    if (warning.name === 'TimeoutNegativeWarning') {
      return;
    }
    originalWarningListeners.forEach(listener => listener(warning));
  });
}

function isMainModule(meta) {
  if (typeof meta?.main === 'boolean') {
    return meta.main;
  }

  if (!meta?.url || !process.argv[1]) {
    return false;
  }

  return fileURLToPath(meta.url) === path.resolve(process.argv[1]);
}

export async function resolveChatEntity({ client, rawInput, log }) {
  const normalizedInput = normalizeChatInput(rawInput);
  if (!normalizedInput) {
    throw new Error('Chat reference is empty.');
  }

  const directReference = extractDirectChatReference(normalizedInput);
  if (directReference) {
    try {
      const entity = await client.getEntity(directReference);
      log.verbose(`Resolved "${rawInput}" directly as "${directReference}"`);
      return { entity, normalizedInput, resolution: 'direct' };
    } catch (err) {
      log.verbose(`Direct resolve failed for "${directReference}": ${err.message}`);
    }
  }

  const dialogs = await client.getDialogs({});
  log.verbose(`Found ${dialogs.length} total dialogs`);

  const searchLower = normalizedInput.toLowerCase().replace(/^@/, '');
  const matchingChats = dialogs.filter(dialog => {
    const entity = dialog.entity;
    if (!entity) {
      return false;
    }

    const title = entity.title || '';
    const username = entity.username || '';
    const firstName = entity.firstName || '';
    const lastName = entity.lastName || '';

    return (
      title.toLowerCase().includes(searchLower) ||
      username.toLowerCase().includes(searchLower) ||
      firstName.toLowerCase().includes(searchLower) ||
      lastName.toLowerCase().includes(searchLower)
    );
  });

  if (matchingChats.length === 0) {
    return { entity: null, normalizedInput, resolution: 'not_found' };
  }

  if (matchingChats.length === 1) {
    return {
      entity: matchingChats[0].entity,
      normalizedInput,
      resolution: 'dialogs-single',
    };
  }

  return {
    entity: null,
    normalizedInput,
    resolution: 'dialogs-multiple',
    matchingChats,
  };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  installWarningSuppression();

  const {
    showHelp,
    verbose,
    withAbout,
    chatArg,
    participantLimitArg,
  } = parseCliArgs(argv);
  const log = createLogger(verbose);

  if (showHelp) {
    console.log(HELP_TEXT);
    return 0;
  }

  const { usingTelegram, use } = await import('./utils.mjs');
  const input = await use('readline-sync');

  try {
    await usingTelegram(async ({ client, Api }) => {
      let searchQuery = chatArg || env.TELEGRAM_CHAT_USERNAME || env.TELEGRAM_CHAT_ID;
      if (!searchQuery) {
        searchQuery = input.question('Enter chat name, @username, URL, or ID: ');
      }
      searchQuery = searchQuery.trim();

      const participantLimit = parseParticipantLimit(
        participantLimitArg || env.TELEGRAM_PARTICIPANTS_LIMIT || ''
      );
      const includeAbout = withAbout || isTruthyValue(env.TELEGRAM_INCLUDE_ABOUT);

      const resolution = await resolveChatEntity({ client, rawInput: searchQuery, log });
      if (!resolution.entity) {
        if (resolution.resolution === 'dialogs-multiple') {
          log.info(`\nFound ${resolution.matchingChats.length} chats matching "${resolution.normalizedInput}":\n`);
          resolution.matchingChats.forEach((dialog, idx) => {
            const entity = dialog.entity;
            const displayName = getEntityDisplayName(entity);
            const username = entity.username ? `@${entity.username}` : '';
            const chatType = entity.className || 'Unknown';
            log.info(`  ${idx + 1}. ${displayName} ${username} (${chatType})`);
          });
          log.info('\nPlease use a more specific search query, username, numeric ID, or direct Telegram URL.');
          return;
        }

        log.info(`No chats found matching "${resolution.normalizedInput}".`);
        log.info('Tip: pass @username, a numeric chat ID, https://t.me/... or https://web.telegram.org/... URL.');
        return;
      }

      const entity = resolution.entity;
      const entityType = entity.className || 'Unknown';
      const isChannel = entityType === 'Channel';
      const isMegagroup = entity.megagroup === true;
      const isGroup = entityType === 'Chat';

      log.info(`Found chat: ${getEntityDisplayName(entity)}`);
      log.verbose(`Resolution strategy: ${resolution.resolution}`);
      log.verbose(`Entity type: ${entityType}`);
      log.verbose(`Is channel: ${isChannel}`);
      log.verbose(`Is megagroup (supergroup): ${isMegagroup}`);
      log.verbose(`Is regular group: ${isGroup}`);
      log.verbose(`Entity ID: ${entity.id}`);
      if (entity.username) {
        log.verbose(`Entity username: @${entity.username}`);
      }

      const uniqueUsers = new Map();

      const addUser = (user, source = 'unknown') => {
        if (!user) {
          return false;
        }

        let id;
        if (typeof user === 'object') {
          id = typeof user.id === 'object' && 'value' in user.id ? user.id.value : user.id;
        } else {
          id = user;
        }

        if (!id) {
          return false;
        }

        const idStr = String(id);

        if (typeof user !== 'object') {
          if (!uniqueUsers.has(idStr)) {
            uniqueUsers.set(idStr, {
              id,
              about: null,
              commonChatsCount: null,
              privateForwardName: null,
              _entityLike: null,
              _source: source,
            });
            log.verbose(`Added user ID ${id} from ${source}`);
            return true;
          }
          return false;
        }

        if (user.className === 'Channel' || user.className === 'Chat') {
          log.verbose(`Skipping non-user entity: ${user.className} (ID: ${id})`);
          return false;
        }

        const existing = uniqueUsers.get(idStr);
        const isNew = !existing;
        const newInfo = {
          id,
          username: user.username || existing?.username || null,
          firstName: user.firstName || existing?.firstName || null,
          lastName: user.lastName || existing?.lastName || null,
          phone: user.phone || existing?.phone || null,
          bot: user.bot || existing?.bot || false,
          deleted: user.deleted || existing?.deleted || false,
          premium: user.premium || existing?.premium || false,
          verified: user.verified || existing?.verified || false,
          fake: user.fake || existing?.fake || false,
          scam: user.scam || existing?.scam || false,
          restricted: user.restricted || existing?.restricted || false,
          langCode: user.langCode || existing?.langCode || null,
          about: existing?.about || null,
          commonChatsCount: existing?.commonChatsCount || null,
          privateForwardName: existing?.privateForwardName || null,
          _entityLike: user,
          _source: existing?._source ? `${existing._source}, ${source}` : source,
        };
        uniqueUsers.set(idStr, newInfo);
        if (isNew) {
          log.verbose(`Added user ${user.username ? '@' + user.username : 'ID:' + id} from ${source}`);
        }
        return isNew;
      };

      if (isChannel || isMegagroup) {
        const participantOptions = participantLimit ? { limit: participantLimit } : {};
        const participantLimitText = participantLimit ? ` (limit ${participantLimit})` : '';
        log.info(`Fetching channel/supergroup participants${participantLimitText}...`);
        try {
          let participantCount = 0;
          for await (const participant of client.iterParticipants(entity, participantOptions)) {
            addUser(participant, 'participants');
            participantCount++;
            if (participantCount % 100 === 0) {
              log.verbose(`Fetched ${participantCount} participants, ${uniqueUsers.size} unique users so far...`);
            }
          }
          log.info(`Fetched ${participantCount} participants from channel/supergroup.`);
        } catch (err) {
          const adminHint = isChannel && !isMegagroup
            ? ' Broadcast channel subscriber lists are typically visible only to channel admins or owners.'
            : '';
          log.warn(`Could not fetch participants (this can be normal depending on Telegram permissions): ${err.message}${adminHint}`);
          log.verbose(`Full error: ${err.stack}`);
        }
      }

      const userIdsToResolve = new Set();

      log.info('Collecting users from chat messages...');

      let messageCount = 0;
      let messagesWithSender = 0;
      let messagesWithoutSender = 0;

      for await (const message of client.iterMessages(entity, { limit: 100000 })) {
        messageCount++;
        if (messageCount % 1000 === 0) {
          log.info(`Processed ${messageCount} messages, found ${uniqueUsers.size} unique users so far...`);
        }

        if (message.sender) {
          addUser(message.sender, 'message.sender');
          messagesWithSender++;
        } else if (message.senderId) {
          messagesWithSender++;
          const added = addUser(message.senderId, 'message.senderId');
          if (added) {
            userIdsToResolve.add(String(message.senderId));
          }
        } else {
          messagesWithoutSender++;
          if (verbose && messageCount <= 10) {
            log.verbose(`Message ${messageCount} has no senderId (likely anonymous channel post)`);
          }
        }

        if (message.action) {
          const action = message.action;
          log.verbose(`Message ${messageCount} has action: ${action.className}`);

          if (
            action.className === 'MessageActionChatJoinedByLink' ||
            action.className === 'MessageActionChatJoinedByRequest'
          ) {
            if (message.senderId) {
              addUser(message.senderId, `action.${action.className}`);
            }
          }

          if (action.className === 'MessageActionChatAddUser' && action.users) {
            for (const userId of action.users) {
              const added = addUser(userId, 'action.ChatAddUser');
              if (added) {
                userIdsToResolve.add(String(userId));
              }
            }
          }

          if (action.className === 'MessageActionChatDeleteUser' && action.userId) {
            const added = addUser(action.userId, 'action.ChatDeleteUser');
            if (added) {
              userIdsToResolve.add(String(action.userId));
            }
          }

          if (action.className === 'MessageActionChatCreate' && action.users) {
            for (const userId of action.users) {
              const added = addUser(userId, 'action.ChatCreate');
              if (added) {
                userIdsToResolve.add(String(userId));
              }
            }
          }

          if (action.className === 'MessageActionChannelMigrateFrom' && action.chatId) {
            log.verbose(`Channel migrated from chat ${action.chatId}`);
          }
        }

        if (message.fwdFrom) {
          if (message.fwdFrom.fromId) {
            const fromId = message.fwdFrom.fromId;
            if (fromId.userId) {
              addUser(fromId.userId, 'fwdFrom.userId');
            } else if (fromId.className === 'PeerUser' && fromId.userId) {
              addUser(fromId.userId, 'fwdFrom.PeerUser');
            }
          }
          if (message.fwdFrom.postAuthor) {
            log.verbose(`Forward has postAuthor (string name, not ID): "${message.fwdFrom.postAuthor}"`);
          }
        }

        if (message.entities) {
          for (const ent of message.entities) {
            if (ent.className === 'MessageEntityMentionName' && ent.userId) {
              addUser(ent.userId, 'entity.MentionName');
            }
            if (ent.className === 'InputMessageEntityMentionName' && ent.userId) {
              addUser(ent.userId.userId || ent.userId, 'entity.InputMentionName');
            }
          }
        }

        if (message.media) {
          if (message.media.className === 'MessageMediaContact' && message.media.userId) {
            addUser(message.media.userId, 'media.contact');
          }
        }
      }

      log.info(`\nProcessed ${messageCount} messages total.`);
      log.verbose(`Messages with senderId: ${messagesWithSender}`);
      log.verbose(`Messages without senderId: ${messagesWithoutSender} (anonymous posts)`);
      log.verbose(`User IDs collected for resolution: ${userIdsToResolve.size}`);

      log.info('Resolving user details...');
      const usersToResolve = [];
      for (const [, userInfo] of uniqueUsers) {
        if (!userInfo.username && !userInfo.firstName && !userInfo.lastName && userInfo.id) {
          usersToResolve.push(userInfo.id);
        }
      }

      if (usersToResolve.length > 0) {
        log.info(`Resolving ${usersToResolve.length} user IDs (with rate limiting)...`);
        let resolved = 0;
        let failed = 0;
        const rateLimitDelay = 100;

        for (const userId of usersToResolve) {
          try {
            const userEntity = await client.getEntity(userId);
            addUser(userEntity, 'resolved');
            resolved++;
          } catch (err) {
            failed++;
            log.verbose(`Could not resolve user ${userId}: ${err.message}`);
          }

          if ((resolved + failed) % 50 === 0) {
            log.info(`Resolved ${resolved}/${usersToResolve.length} users (${failed} failed)...`);
          }

          if (usersToResolve.length > 10) {
            await new Promise(resolve => setTimeout(resolve, rateLimitDelay));
          }
        }
        log.info(`Resolution complete: ${resolved} resolved, ${failed} failed.`);
      }

      if (includeAbout) {
        log.info('Fetching full user profiles for bio/about...');
        const usersToEnrich = Array.from(uniqueUsers.values()).filter(userInfo => {
          if (!userInfo?.id || userInfo.deleted) {
            return false;
          }
          return userInfo.about === null || userInfo.about === undefined;
        });

        let enriched = 0;
        let failed = 0;
        const fullProfileDelay = 200;

        for (const userInfo of usersToEnrich) {
          try {
            const entityLike = userInfo._entityLike || userInfo.username || userInfo.id;
            const fullProfile = await client.invoke(new Api.users.GetFullUser({ id: entityLike }));
            const existing = uniqueUsers.get(String(userInfo.id)) || userInfo;
            const fullUser = fullProfile.fullUser || null;
            const fullUserEntity = Array.isArray(fullProfile.users)
              ? fullProfile.users.find(candidate => compareTelegramIds(candidate.id, userInfo.id) === 0)
              : null;

            if (fullUserEntity) {
              addUser(fullUserEntity, 'fullUser.user');
            }

            uniqueUsers.set(String(userInfo.id), {
              ...existing,
              about: fullUser?.about ?? existing.about ?? null,
              commonChatsCount: fullUser?.commonChatsCount ?? existing.commonChatsCount ?? null,
              privateForwardName: fullUser?.privateForwardName ?? existing.privateForwardName ?? null,
              _entityLike: fullUserEntity || existing._entityLike || entityLike,
              _source: existing._source ? `${existing._source}, fullUser` : 'fullUser',
            });
            enriched++;
          } catch (err) {
            failed++;
            log.verbose(`Could not fetch full profile for ${userInfo.id}: ${err.message}`);
          }

          if ((enriched + failed) % 25 === 0) {
            log.info(`Fetched full profiles for ${enriched}/${usersToEnrich.length} users (${failed} failed)...`);
          }

          if (usersToEnrich.length > 5) {
            await new Promise(resolve => setTimeout(resolve, fullProfileDelay));
          }
        }

        log.info(`Full profile enrichment complete: ${enriched} enriched, ${failed} failed.`);
      }

      const usersArray = Array.from(uniqueUsers.values())
        .map(userInfo => {
          const { _source, _entityLike, ...userWithoutSource } = userInfo;
          userWithoutSource.fullName = `${userWithoutSource.firstName || ''} ${userWithoutSource.lastName || ''}`.trim() || null;
          if (userWithoutSource.username) {
            userWithoutSource.telegramUrl = `https://t.me/${userWithoutSource.username}`;
          } else {
            userWithoutSource.telegramUrl = null;
          }
          return userWithoutSource;
        })
        .sort((left, right) => compareTelegramIds(left.id, right.id));

      log.info(`\nFound ${usersArray.length} unique users.`);

      const withUsername = usersArray.filter(user => user.username).length;
      const withTelegramUrl = usersArray.filter(user => user.telegramUrl).length;
      const bots = usersArray.filter(user => user.bot).length;
      const deleted = usersArray.filter(user => user.deleted).length;
      log.info(`  - With username: ${withUsername}`);
      log.info(`  - With Telegram URL: ${withTelegramUrl}`);
      log.info(`  - Bots: ${bots}`);
      log.info(`  - Deleted accounts: ${deleted}`);
      log.info(`  - With about/bio: ${usersArray.filter(user => user.about).length}`);

      if (verbose) {
        const sourceStats = {};
        for (const [, userInfo] of uniqueUsers) {
          const sources = userInfo._source?.split(', ') || ['unknown'];
          for (const source of sources) {
            sourceStats[source] = (sourceStats[source] || 0) + 1;
          }
        }
        log.verbose('User sources:');
        for (const [source, count] of Object.entries(sourceStats).sort((a, b) => b[1] - a[1])) {
          log.verbose(`  - ${source}: ${count}`);
        }
      }

      let chatUsername = entity.username || '';
      if (!chatUsername && entity.title) {
        chatUsername = entity.title.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
      }
      if (!chatUsername) {
        chatUsername = String(entity.id || 'unknown_chat');
      }

      const outDir = `data/${chatUsername}`;
      const outPath = `${outDir}/users.json`;
      const csvPath = `${outDir}/users.csv`;
      fs.mkdirSync(outDir, { recursive: true });
      const bigIntReplacer = (key, value) => (
        typeof value === 'bigint' ? value.toString() : value
      );
      fs.writeFileSync(outPath, JSON.stringify(usersArray, bigIntReplacer, 2));
      const csvColumns = [
        'id',
        'username',
        'firstName',
        'lastName',
        'fullName',
        'about',
        'phone',
        'bot',
        'deleted',
        'premium',
        'verified',
        'fake',
        'scam',
        'restricted',
        'langCode',
        'commonChatsCount',
        'privateForwardName',
        'telegramUrl',
      ];
      const csvLines = [
        csvColumns.join(','),
        ...usersArray.map(user => csvColumns.map(column => escapeCsvCell(user[column])).join(',')),
      ];
      fs.writeFileSync(csvPath, csvLines.join('\n'));
      log.info(`\nUsers list saved to ${outPath}`);
      log.info(`CSV list saved to ${csvPath}`);

      log.info('\nSample users:');
      usersArray.slice(0, 10).forEach(user => {
        const display = user.username
          ? `@${user.username}`
          : (user.firstName || user.lastName
            ? `${user.firstName || ''} ${user.lastName || ''}`.trim()
            : `ID:${user.id}`);
        const tags = [];
        if (user.bot) {
          tags.push('bot');
        }
        if (user.deleted) {
          tags.push('deleted');
        }
        const tagStr = tags.length > 0 ? ` [${tags.join(', ')}]` : '';
        log.info(`  - ${display}${tagStr}`);
      });
      if (usersArray.length > 10) {
        log.info(`  ... and ${usersArray.length - 10} more`);
      }
    });

    return 0;
  } catch (err) {
    if (err && err.message && err.message.includes('TIMEOUT')) {
      log.warn('Warning: Telegram client timeout after disconnect. This can be safely ignored.');
      return 0;
    }

    log.error('Error:', err);
    return 1;
  }
}

if (isMainModule(import.meta)) {
  process.exit(await main());
}
