import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode; fallback?: ReactNode };
type State = { failed: boolean };

/**
 * Izoluje błąd renderowania jednego elementu (np. spreparowanej wiadomości),
 * żeby nie wywrócił całej aplikacji. Bez tego jedna wiadomość z błędnym
 * polem odmontowywała cały React przy każdym otwarciu czatu.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("render error isolated:", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.failed) {
      return this.props.fallback ?? <span className="text-terminal-err text-xs">[nie można wyświetlić]</span>;
    }
    return this.props.children;
  }
}
