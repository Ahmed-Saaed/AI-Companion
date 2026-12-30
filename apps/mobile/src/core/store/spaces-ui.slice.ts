/**
 * WHY spacesUiSlice STORES ONLY CLIENT UI SELECTION (NOT SERVER SPACE LISTS):
 * Server-authoritative space lists live in RTK Query's in-memory cache so they wipe
 * atomically on sign-out or 401. This slice tracks only the active selected space ID
 * and active/archived tab filter.
 */
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { SpaceStatusFilter } from '@ai-companion/shared';

export interface SpacesUiState {
  activeSpaceId: string | null;
  statusFilter: SpaceStatusFilter;
}

const initialState: SpacesUiState = {
  activeSpaceId: null,
  statusFilter: 'active',
};

export const spacesUiSlice = createSlice({
  name: 'spacesUi',
  initialState,
  reducers: {
    setActiveSpaceId(state, action: PayloadAction<string | null>) {
      state.activeSpaceId = action.payload;
    },
    setSpacesStatusFilter(state, action: PayloadAction<SpaceStatusFilter>) {
      state.statusFilter = action.payload;
    },
    resetSpacesUiState(state) {
      state.activeSpaceId = null;
      state.statusFilter = 'active';
    },
  },
});

export const { setActiveSpaceId, setSpacesStatusFilter, resetSpacesUiState } =
  spacesUiSlice.actions;
