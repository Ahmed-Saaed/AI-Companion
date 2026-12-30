import { configureStore } from '@reduxjs/toolkit';
import { baseApi } from '@/core/api/base-api';
import { registerAuthLanguageProvider } from '@/core/auth/auth-client';
import { authSlice } from '@/core/store/auth.slice';
import { chatStreamSlice } from '@/core/store/chat-stream.slice';
import { spacesUiSlice } from '@/core/store/spaces-ui.slice';
import { uiPreferencesSlice } from '@/core/store/ui-preferences.slice';

export const store = configureStore({
  reducer: {
    [baseApi.reducerPath]: baseApi.reducer,
    [uiPreferencesSlice.name]: uiPreferencesSlice.reducer,
    [authSlice.name]: authSlice.reducer,
    [spacesUiSlice.name]: spacesUiSlice.reducer,
    [chatStreamSlice.name]: chatStreamSlice.reducer,
  },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(baseApi.middleware),
});

registerAuthLanguageProvider(() => store.getState().uiPreferences.language);

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
