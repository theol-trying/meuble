import { Component, type ErrorInfo, type ReactNode } from 'react';
import { readJson, removeKey, STORAGE_KEYS, triggerBlobDownload } from '../lib/browserStorage';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Variante compacte pour une zone (vue 3D) au lieu de l'écran entier. */
  scope?: 'app' | 'scene';
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Filet de sécurité : une erreur inattendue affiche un message et des actions de secours au lieu
 * d'un écran blanc. Les projets enregistrés ne sont jamais effacés par ces actions.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[atelier] erreur d’affichage', error, info.componentStack);
  }

  private exportProjects = () => {
    const projects = readJson(STORAGE_KEYS.projects);
    triggerBlobDownload(
      new Blob([JSON.stringify({ format: 'atelier-modul3d-projets', version: 1, projects: Array.isArray(projects) ? projects : [] }, null, 2)], {
        type: 'application/json',
      }),
      'mes-projets-atelier-modul3d-secours.json',
    );
  };

  private resetCurrentDesign = () => {
    removeKey(STORAGE_KEYS.config);
    window.location.replace(window.location.pathname);
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    if (this.props.scope === 'scene') {
      return (
        <div role="alert" className="flex-1 min-h-[460px] rounded-2xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-amber-950 dark:text-amber-100">
          <strong>Vue 3D indisponible</strong>
          <span className="text-xs max-w-md">
            Le navigateur n’a pas pu afficher la scène 3D (WebGL désactivé ou carte graphique non prise en charge). Le
            reste de l’atelier (dimensions, débit, devis, notice) fonctionne normalement.
          </span>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-900 text-white cursor-pointer"
          >
            Réessayer
          </button>
        </div>
      );
    }

    return (
      <div role="alert" className="min-h-screen flex items-center justify-center bg-[#F6F5F1] p-6 text-zinc-900">
        <div className="max-w-lg w-full bg-white border border-zinc-200 rounded-2xl shadow-xl p-6 space-y-4">
          <h1 className="text-lg font-bold">Oups, l’atelier a rencontré une erreur</h1>
          <p className="text-sm text-zinc-600">
            Vos projets enregistrés sont intacts. Vous pouvez recharger la page ou, si l’erreur revient, repartir du meuble
            par défaut (le meuble en cours de modification sera remplacé, pas vos projets enregistrés).
          </p>
          <pre className="text-[11px] bg-zinc-50 border border-zinc-200 rounded-lg p-2 overflow-auto max-h-28 text-zinc-500">
            {error.message}
          </pre>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-2 text-xs font-semibold rounded-lg bg-zinc-900 text-white cursor-pointer"
            >
              Recharger la page
            </button>
            <button
              type="button"
              onClick={this.resetCurrentDesign}
              className="px-3 py-2 text-xs font-semibold rounded-lg border border-zinc-300 cursor-pointer"
            >
              Repartir du meuble par défaut
            </button>
            <button
              type="button"
              onClick={this.exportProjects}
              className="px-3 py-2 text-xs font-semibold rounded-lg border border-zinc-300 cursor-pointer"
            >
              Télécharger mes projets (.json)
            </button>
          </div>
        </div>
      </div>
    );
  }
}
