/**
 * WHY src/app/_layout.tsx ONLY WRAPS PROVIDERS AND NAVIGATION:
 * Every file inside src/app/ is an Expo Router route. Keeping Redux Provider and navigation
 * framing here while placing business state in src/core/* and screens in src/features/*
 * prevents non-route helpers from accidentally becoming deep-linkable URLs.
 */
import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Provider } from 'react-redux';
import { store } from '@/core/store/store';

export default function RootLayout() {
  return (
    <Provider store={store}>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
        }}
      />
    </Provider>
  );
}
