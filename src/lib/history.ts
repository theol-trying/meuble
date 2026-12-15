// Historique annuler / rétablir, sous forme de réducteur pur (testable, sans effets de bord :
// compatible avec le double appel des réducteurs en mode strict de React).

export const HISTORY_LIMIT = 40;

export interface HistoryState<T> {
  present: T;
  past: T[];
  future: T[];
}

export type HistoryAction<T> =
  /** Modification par l'utilisateur : enregistrée dans l'historique si elle change quelque chose. */
  | { type: 'apply'; updater: (prev: T) => T }
  /** Remplacement complet (projet chargé, lien partagé…) ; `record` pour pouvoir l'annuler. */
  | { type: 'replace'; value: T; record: boolean }
  | { type: 'undo' }
  | { type: 'redo' };

export function createHistory<T>(present: T): HistoryState<T> {
  return { present, past: [], future: [] };
}

function pushPast<T>(past: T[], value: T): T[] {
  return [...past.slice(-(HISTORY_LIMIT - 1)), value];
}

export function historyReducer<T>(state: HistoryState<T>, action: HistoryAction<T>): HistoryState<T> {
  switch (action.type) {
    case 'apply': {
      const next = action.updater(state.present);
      if (next === state.present) return state;
      return { present: next, past: pushPast(state.past, state.present), future: [] };
    }
    case 'replace':
      if (action.value === state.present) return state;
      return action.record
        ? { present: action.value, past: pushPast(state.past, state.present), future: [] }
        : { ...state, present: action.value };
    case 'undo': {
      if (state.past.length === 0) return state;
      return {
        present: state.past[state.past.length - 1],
        past: state.past.slice(0, -1),
        future: [state.present, ...state.future].slice(0, HISTORY_LIMIT),
      };
    }
    case 'redo': {
      if (state.future.length === 0) return state;
      return {
        present: state.future[0],
        past: pushPast(state.past, state.present),
        future: state.future.slice(1),
      };
    }
    default:
      return state;
  }
}
