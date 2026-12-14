/**
 * A fault inside a sheet, or Source Code Mode, closes that view and says so; it
 * must not take the window, and the note in it, down with it. React unmounts the whole tree on
 * an error nothing catches, which turned one bad inventory row into a blank
 * window.
 */

import { Component, type ReactNode } from 'react';

export class SheetBoundary extends Component<{ readonly name: string; readonly onFault: () => void; readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    console.error(`[${this.props.name}]`, error instanceof Error ? error.message : error);
    window.dispatchEvent(new CustomEvent('noto:notice', { detail: `${this.props.name} could not be shown. The Developer Console has why.` }));
    this.props.onFault();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
