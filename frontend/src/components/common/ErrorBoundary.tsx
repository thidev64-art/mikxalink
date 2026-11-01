import { Component, ErrorInfo, ReactNode } from 'react';
import { WarningIcon, RefreshIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackDescription?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[TikWiFi ErrorBoundary caught error]:', error, errorInfo);
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[300px] flex items-center justify-center p-6">
          <div className="max-w-md w-full p-6 rounded-2xl bg-white border border-amber-200 shadow-md text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <WarningIcon className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {this.props.fallbackTitle || 'Un incident d\'affichage est survenu'}
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {this.props.fallbackDescription ||
                  'Une erreur inattendue est survenue dans cette vue. L\'application reste sécurisée.'}
              </p>
            </div>
            {this.state.error?.message && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-left">
                <span className="text-[10px] font-mono text-slate-400 block mb-0.5">Détail technique :</span>
                <p className="text-xs font-mono text-amber-900 break-words line-clamp-3">
                  {this.state.error.message}
                </p>
              </div>
            )}
            <div className="flex items-center justify-center gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => (window.location.href = '/')}
                className="text-xs"
              >
                Retour à l'accueil
              </Button>
              <Button
                size="sm"
                onClick={this.handleReset}
                className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
              >
                <RefreshIcon className="w-3.5 h-3.5 mr-1" />
                Actualiser la page
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
export default ErrorBoundary;
