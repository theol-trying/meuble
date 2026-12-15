import { useCallback, useReducer } from 'react';
import type { FurnitureConfig } from '../core/types';
import { createHistory, historyReducer, type HistoryAction, type HistoryState } from '../lib/history';

const reducer = (state: HistoryState<FurnitureConfig>, action: HistoryAction<FurnitureConfig>) =>
  historyReducer(state, action);

/** Meuble en cours + annuler / rétablir (40 pas). En lecture seule, seules les actions `replace` passent. */
export function useConfigHistory(initial: () => FurnitureConfig, readOnly: boolean) {
  const [state, dispatch] = useReducer(reducer, undefined, () => createHistory(initial()));

  const change = useCallback(
    (updater: (prev: FurnitureConfig) => FurnitureConfig) => {
      if (!readOnly) dispatch({ type: 'apply', updater });
    },
    [readOnly],
  );
  const replace = useCallback((value: FurnitureConfig, record = false) => dispatch({ type: 'replace', value, record }), []);
  const undo = useCallback(() => {
    if (!readOnly) dispatch({ type: 'undo' });
  }, [readOnly]);
  const redo = useCallback(() => {
    if (!readOnly) dispatch({ type: 'redo' });
  }, [readOnly]);

  return {
    config: state.present,
    canUndo: !readOnly && state.past.length > 0,
    canRedo: !readOnly && state.future.length > 0,
    change,
    replace,
    undo,
    redo,
  };
}
