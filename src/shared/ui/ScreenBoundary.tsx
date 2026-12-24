import { Component, type ReactNode } from "react";
import { Button } from "./button";

/**
 * Keeps a render error inside one screen: the sidebar, the search, the CSV desk
 * and open work elsewhere stay usable, and the screen can be drawn again.
 */
export class ScreenBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section
        className="overflow-hidden rounded-xl border bg-card shadow-xs p-6"
        role="alert"
      >
        <h1>This screen could not be displayed</h1>
        <p>
          Your other work is kept. Try the screen again, or open another screen
          from the menu. If it keeps failing, reload Thalas.
        </p>
        <Button onClick={() => this.setState({ failed: false })}>
          Try this screen again
        </Button>
      </section>
    );
  }
}
