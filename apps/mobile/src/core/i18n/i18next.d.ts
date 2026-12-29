import 'i18next';
import type common from './locales/en/common.json';
import type navigation from './locales/en/navigation.json';
import type states from './locales/en/states.json';
import type showcase from './locales/en/showcase.json';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: {
      common: typeof common;
      navigation: typeof navigation;
      states: typeof states;
      showcase: typeof showcase;
    };
  }
}
