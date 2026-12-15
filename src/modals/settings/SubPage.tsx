import type { ReactNode } from "react";
import { Page } from "../../components/ui/Page";

// A settings sub-page stacks over the hub, so back pops one level.
export function SubPage({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return <Page title={title} onBack={onBack} layer="over">{children}</Page>;
}
