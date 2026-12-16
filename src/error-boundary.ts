// A render error in one of the app's own screens (flowplan#1241: the
// settings sheet) closed the whole app in release builds: React unmounts
// everything below a component that throws while rendering, unless an
// error boundary above it catches the error. ErrorBoundary catches it and
// shows a fallback instead (screens/ErrorScreen.tsx): the settings sheet's
// content, or the whole app as a last resort. The error is only written to
// the device's log; nothing is sent anywhere.
//
// Only React here (no react-native), so the tests can load it.
import { Component, type ErrorInfo, type ReactNode } from "react";

// The longest message shown: enough for a stack's first lines, not a wall.
const MAX_MESSAGE = 2000;

// What the error screen shows of whatever was thrown (not always an Error).
export function errorMessage(error: unknown): string {
  let text: string;
  if (error instanceof Error) text = error.name && error.name !== "Error" && !error.message.startsWith(error.name) ? `${error.name}: ${error.message}` : error.message || error.name;
  else if (typeof error === "string") text = error;
  else {
    try {
      text = JSON.stringify(error) ?? String(error);
    } catch {
      text = String(error);
    }
  }
  text = (text || "").trim() || "Unknown error";
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}…` : text;
}

type Props = {
  children?: ReactNode;
  // What shows instead of the children once they threw; `reset` renders the
  // children again.
  fallback: (message: string, reset: () => void) => ReactNode;
  // Where the boundary sits, for the log line.
  name: string;
};
type State = { message: string | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { message: null };

  static getDerivedStateFromError(error: unknown): State {
    return { message: errorMessage(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`[${this.props.name}] render error`, error, info?.componentStack ?? "");
  }

  reset = () => this.setState({ message: null });

  render() {
    return this.state.message === null ? this.props.children : this.props.fallback(this.state.message, this.reset);
  }
}
