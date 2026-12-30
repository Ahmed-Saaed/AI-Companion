import 'i18next';
import type common from './locales/en/common.json';
import type navigation from './locales/en/navigation.json';
import type states from './locales/en/states.json';
import type showcase from './locales/en/showcase.json';
import type auth from './locales/en/auth.json';
import type spaces from './locales/en/spaces.json';
import type documents from './locales/en/documents.json';
import type chat from './locales/en/chat.json';
import type saved from './locales/en/saved.json';
import type search from './locales/en/search.json';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: {
      common: typeof common;
      navigation: typeof navigation;
      states: typeof states;
      showcase: typeof showcase;
      auth: typeof auth;
      spaces: typeof spaces;
      documents: typeof documents;
      chat: typeof chat;
      saved: typeof saved;
      search: typeof search;
    };
  }
}
