// Crew's host resolves these modules at runtime through an import map, so none is
// installed here. These declarations cover only what the page uses.
declare module 'react' {
  export type ReactNode = unknown;
  export function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useCallback<F extends (...args: never[]) => unknown>(fn: F, deps: readonly unknown[]): F;
}

declare module 'react/jsx-runtime' {
  export namespace JSX {
    type Element = unknown;
    interface IntrinsicElements {
      [tag: string]: Record<string, unknown>;
    }
    interface ElementChildrenAttribute {
      children: unknown;
    }
  }
  export function jsx(type: unknown, props: unknown, key?: unknown): JSX.Element;
  export function jsxs(type: unknown, props: unknown, key?: unknown): JSX.Element;
  export const Fragment: unique symbol;
}

declare module '@kirocrew/app-sdk' {
  export interface AppApiClient {
    get(path: string): Promise<unknown>;
    post(path: string, body?: unknown): Promise<unknown>;
  }
  export function useAppApi(): AppApiClient;
}

declare module '@kirocrew/app-sdk/ui' {
  import type { ReactNode } from 'react';
  interface Common {
    children?: ReactNode;
    className?: string;
  }
  export function Card(props: Common): unknown;
  export function CardTitle(props: Common): unknown;
  export function Badge(props: Common): unknown;
  export function Skeleton(props: { className?: string }): unknown;
  export function EmptyState(props: { title?: string; description?: string }): unknown;
  export function PageHeader(props: { title: string; subtitle?: string }): unknown;
  export function Btn(props: Common & { onClick?: () => void; disabled?: boolean }): unknown;
}
