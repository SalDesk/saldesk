import { Component } from 'react';
import { TriangleAlert } from 'lucide-react';
import { getT } from '../i18n';
import { linguaActual } from '../utils/formatoLingua';

export default class ErrorBoundary extends Component {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      /* classe: nao ha hooks; le a lingua do painel no momento de desenhar */
      const t = getT(linguaActual());
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
          <div className="card max-w-md w-full text-center">
            <div className="flex items-center justify-center w-9 h-9 rounded-sm bg-red-50 text-red-600 mx-auto mb-4">
              <TriangleAlert size={18} strokeWidth={1.5} aria-hidden="true" />
            </div>
            <h1 className="text-xl font-bold text-gray-900 mb-2">{t('errorBoundary.title')}</h1>
            <p className="text-sm text-gray-500 mb-1">{t('errorBoundary.text')}</p>
            {this.state.error?.message && (
              <code className="block text-xs bg-gray-100 rounded p-2 text-red-600 mb-4 text-left break-all">
                {this.state.error.message}
              </code>
            )}
            <button
              onClick={() => window.location.reload()}
              className="btn-primary px-6"
            >
              {t('errorBoundary.reload')}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
