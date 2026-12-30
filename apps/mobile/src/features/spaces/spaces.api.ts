import {
  listSpacesResponseSchema,
  spaceResponseSchema,
  type CreateSpaceRequest,
  type ListSpacesResponse,
  type SpaceResponse,
  type SpaceStatusFilter,
  type UpdateSpaceRequest,
} from '@ai-companion/shared';
import { baseApi } from '@/core/api/base-api';

export interface ListSpacesArgs {
  readonly status?: SpaceStatusFilter;
  readonly limit?: number;
  readonly cursor?: string;
}

export const spacesApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getSpace: builder.query<SpaceResponse, string>({
      query: (spaceId) => `/v1/spaces/${spaceId}`,
      transformResponse: (raw: unknown) => spaceResponseSchema.parse(raw),
      providesTags: (_result, _error, spaceId) => [{ type: 'Space' as const, id: spaceId }],
    }),
    listSpaces: builder.query<ListSpacesResponse, ListSpacesArgs | void>({
      query: (args) => {
        const params = new URLSearchParams();
        params.set('status', args?.status ?? 'active');
        if (args?.limit) {
          params.set('limit', String(args.limit));
        }
        if (args?.cursor) {
          params.set('cursor', args.cursor);
        }
        return `/v1/spaces?${params.toString()}`;
      },
      transformResponse: (raw: unknown) => listSpacesResponseSchema.parse(raw),
      providesTags: (result) =>
        result
          ? [
              ...result.items.map((item) => ({ type: 'Space' as const, id: item.id })),
              { type: 'Space' as const, id: 'LIST' },
            ]
          : [{ type: 'Space' as const, id: 'LIST' }],
    }),
    createSpace: builder.mutation<SpaceResponse, CreateSpaceRequest>({
      query: (body) => ({
        url: '/v1/spaces',
        method: 'POST',
        body,
      }),
      transformResponse: (raw: unknown) => spaceResponseSchema.parse(raw),
      invalidatesTags: [{ type: 'Space', id: 'LIST' }],
    }),
    updateSpace: builder.mutation<SpaceResponse, { spaceId: string; body: UpdateSpaceRequest }>({
      query: ({ spaceId, body }) => ({
        url: `/v1/spaces/${spaceId}`,
        method: 'PATCH',
        body,
      }),
      transformResponse: (raw: unknown) => spaceResponseSchema.parse(raw),
      invalidatesTags: (_result, _error, arg) => [
        { type: 'Space', id: arg.spaceId },
        { type: 'Space', id: 'LIST' },
      ],
    }),
    archiveSpace: builder.mutation<SpaceResponse, string>({
      query: (spaceId) => ({
        url: `/v1/spaces/${spaceId}/archive`,
        method: 'POST',
      }),
      transformResponse: (raw: unknown) => spaceResponseSchema.parse(raw),
      invalidatesTags: (_result, _error, spaceId) => [
        { type: 'Space', id: spaceId },
        { type: 'Space', id: 'LIST' },
      ],
    }),
    restoreSpace: builder.mutation<SpaceResponse, string>({
      query: (spaceId) => ({
        url: `/v1/spaces/${spaceId}/restore`,
        method: 'POST',
      }),
      transformResponse: (raw: unknown) => spaceResponseSchema.parse(raw),
      invalidatesTags: (_result, _error, spaceId) => [
        { type: 'Space', id: spaceId },
        { type: 'Space', id: 'LIST' },
      ],
    }),
  }),
});

export const {
  useGetSpaceQuery,
  useListSpacesQuery,
  useCreateSpaceMutation,
  useUpdateSpaceMutation,
  useArchiveSpaceMutation,
  useRestoreSpaceMutation,
} = spacesApi;
