import { configureStore } from '@reduxjs/toolkit';
import { baseApi } from '@/core/api/base-api';
import { uiPreferencesSlice } from '@/core/store/ui-preferences.slice';

export const store = configureStore({
  reducer: {
    [baseApi.reducerPath]: baseApi.reducer,
    [uiPreferencesSlice.name]: uiPreferencesSlice.reducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().concat(baseApi.middleware),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
