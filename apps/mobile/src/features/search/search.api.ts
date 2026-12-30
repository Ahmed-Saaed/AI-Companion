import {
  searchSpaceResponseSchema,
  type SearchSpaceRequest,
  type SearchSpaceResponse,
} from '@ai-companion/shared';
import { baseApi } from '@/core/api/base-api';

export interface SearchSpaceArgs {
  readonly spaceId: string;
  readonly body: SearchSpaceRequest;
}

/**
 * WHY searchSpace IS A MUTATION ON baseApi:
 * Search is explicitly submitted on button/keyboard press (never on every keystroke)
 * and results stay strictly in memory so performLocalSessionWipe() evicts private
 * excerpts immediately on Sign Out or 401.
 */
export const searchApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    searchSpace: builder.mutation<SearchSpaceResponse, SearchSpaceArgs>({
      query: ({ spaceId, body }) => ({
        url: `/v1/spaces/${spaceId}/search`,
        method: 'POST',
        body,
      }),
      transformResponse: (raw: unknown) => searchSpaceResponseSchema.parse(raw),
    }),
  }),
});

export const { useSearchSpaceMutation } = searchApi;
