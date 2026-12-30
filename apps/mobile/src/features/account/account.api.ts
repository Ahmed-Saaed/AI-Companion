import {
  meResponseSchema,
  registerPushTokenResponseSchema,
  unregisterPushTokenResponseSchema,
  type MeResponse,
  type RegisterPushTokenRequest,
  type RegisterPushTokenResponse,
  type UnregisterPushTokenRequest,
  type UnregisterPushTokenResponse,
  type UpdateMeRequest,
} from '@ai-companion/shared';
import { baseApi } from '@/core/api/base-api';

export const accountApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getMe: builder.query<MeResponse, void>({
      query: () => '/v1/me',
      transformResponse: (raw: unknown) => meResponseSchema.parse(raw),
      providesTags: ['Me'],
    }),
    updateMe: builder.mutation<MeResponse, UpdateMeRequest>({
      query: (body) => ({
        url: '/v1/me',
        method: 'PATCH',
        body,
      }),
      transformResponse: (raw: unknown) => meResponseSchema.parse(raw),
      invalidatesTags: ['Me'],
    }),
    registerPushToken: builder.mutation<RegisterPushTokenResponse, RegisterPushTokenRequest>({
      query: (body) => ({
        url: '/v1/me/push-tokens',
        method: 'PUT',
        body,
      }),
      transformResponse: (raw: unknown) => registerPushTokenResponseSchema.parse(raw),
      invalidatesTags: ['Me'],
    }),
    unregisterPushToken: builder.mutation<UnregisterPushTokenResponse, UnregisterPushTokenRequest>({
      query: (body) => ({
        url: '/v1/me/push-tokens/unregister',
        method: 'POST',
        body,
      }),
      transformResponse: (raw: unknown) => unregisterPushTokenResponseSchema.parse(raw),
      invalidatesTags: ['Me'],
    }),
  }),
});

export const {
  useGetMeQuery,
  useUpdateMeMutation,
  useRegisterPushTokenMutation,
  useUnregisterPushTokenMutation,
} = accountApi;
