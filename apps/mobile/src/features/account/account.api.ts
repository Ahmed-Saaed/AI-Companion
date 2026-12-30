import { meResponseSchema, type MeResponse, type UpdateMeRequest } from '@ai-companion/shared';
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
  }),
});

export const { useGetMeQuery, useUpdateMeMutation } = accountApi;
