import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { App } from './App';
import { ToastProvider, ConfirmProvider } from './components/ui';
import './styles.css';

class Boundary extends React.Component<{ children: React.ReactNode }, { error: any }> {
  state = { error: null as any };
  static getDerivedStateFromError(error: any) { return { error }; }
  componentDidCatch(error: any, info: any) { console.error(error, info); }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 40 }}>
          <h1>Something went wrong</h1>
          <p className="muted">{String(this.state.error?.message || this.state.error)}</p>
          <button className="btn primary" onClick={() => { this.setState({ error: null }); location.hash = '#/'; }}>Back to dashboard</button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <ToastProvider>
        <ConfirmProvider>
          <Boundary>
            <App />
          </Boundary>
        </ConfirmProvider>
      </ToastProvider>
    </HashRouter>
  </React.StrictMode>,
);
