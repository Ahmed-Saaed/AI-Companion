import React from 'react';
import { Redirect } from 'expo-router';
import { useAppSelector } from '@/core/store/hooks';

export default function IndexRoute() {
  const authStatus = useAppSelector((state) => state.auth.status);
  if (authStatus === 'authenticated') {
    return <Redirect href="/(app)" />;
  }
  return <Redirect href="/(auth)/sign-in" />;
}
