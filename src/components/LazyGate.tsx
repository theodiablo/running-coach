import { Suspense, type ReactNode } from "react";
import { ChunkLoadBoundary } from "./ChunkLoadBoundary";

// Suspense + chunk-load handling for a lazy surface. `onError` fires once if its chunk
// can't load (close the surface and toast); `cover` holds a full-screen backdrop meanwhile.
export function LazyGate({ children, onError, cover = false }: { children: ReactNode; onError: () => void; cover?: boolean }) {
  return (
    <ChunkLoadBoundary fallback={null} onError={onError}>
      <Suspense fallback={cover ? <div className="fixed inset-0 bg-page z-50"/> : null}>{children}</Suspense>
    </ChunkLoadBoundary>
  );
}
