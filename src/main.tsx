import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { Component, type ReactNode } from "react";
import { restoreSession } from "./shared/api/privateSession";
import { ThemeProvider } from "./shared/theme";
import { Toaster } from "./shared/ui/sonner";
import { ConfirmHost } from "./shared/ui/ConfirmDialog";

class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert">
        <h1>Thalas could not display this screen</h1>
        <p>
          Unsaved changes may be lost. Check recent records before submitting
          again.
        </p>
        <button onClick={() => window.location.reload()}>Reload Thalas</button>
      </main>
    );
  }
}
const root = createRoot(document.getElementById("root")!);
void restoreSession().then(
  () =>
    root.render(
      <ThemeProvider>
        <Boundary>
          <App />
        </Boundary>
        <Toaster position="bottom-right" closeButton />
        <ConfirmHost />
      </ThemeProvider>,
    ),
  () =>
    root.render(
      <main role="alert">
        Storage unavailable. Restart Thalas to sign in securely.
      </main>,
    ),
);
