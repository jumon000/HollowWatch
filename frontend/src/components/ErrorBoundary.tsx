import { Component, type ReactNode } from 'react';
import { reportError } from '../report-error';

interface Props {
  children: ReactNode;
  /** What to show instead of the crashed part. */
  label?: string;
  /** Layout wrapper class so the fallback fills the same space. */
  className?: string;
}

/** A crash in one part never blanks the page: it shows MAP UNAVAILABLE (or a label) and a retry. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    reportError(error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className={this.props.className ?? 'map-loading'} role="alert" data-testid="map-unavailable">
        <p>{this.props.label ?? 'MAP UNAVAILABLE'}</p>
        <button type="button" data-testid="map-retry" onClick={() => this.setState({ error: null })}>
          RETRY
        </button>
      </div>
    );
  }
}
