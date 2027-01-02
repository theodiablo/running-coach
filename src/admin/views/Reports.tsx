import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Modal } from "../../components/ui/Modal";
import { Notice } from "../../components/ui/Notice";
import { call, type Report } from "../api";
import { stamp } from "../format";
import { ExtLink, LoadState, Pill, Section } from "../ui";
import { useAction, useLoad } from "../useLoad";

const SITE = "https://run.camboulive.solutions";

function ReportRow({ r, onChanged }: { r: Report; onChanged: () => void }) {
  const { busy, error, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const resolve = (takedown: boolean) => {
    setConfirming(false);
    void run(() => call("report.resolve", { id: r.id, takedown })).then((ok) => { if (ok) onChanged(); });
  };
  const token = r.card ? encodeURIComponent(r.card.token) : null;
  return (
    <li className="px-3 py-3 border-t border-line first:border-t-0 space-y-2">
      <div className="flex flex-wrap items-start gap-3">
        <Pill tone={r.card ? "bad" : "warn"}>{r.card ? "shared card" : "race"}</Pill>
        <div className="flex-1 min-w-0 text-sm space-y-0.5">
          {r.card
            ? <p>
                {r.card.live ? <ExtLink href={`${SITE}/c/${token}`}>Open the card page</ExtLink> : "The card is already offline."}
                <span className="text-fg-muted"> · {r.card.style}</span>
              </p>
            : <>
                <p className="font-medium break-words">{r.race_name ?? r.race_slug ?? "Unknown race"}</p>
                <p className="text-fg-subtle break-words">{r.reason}{r.note ? `: ${r.note}` : ""}</p>
              </>}
          <p className="text-xs text-fg-muted">{stamp(r.created_at)}</p>
        </div>
      </div>
      {r.card?.live && r.card.has_image && token && (
        <img src={`${SITE}/c/${token}.png`} alt="The reported card's preview" loading="lazy" className="max-w-full w-80 rounded-xl border border-line" />
      )}
      <div className="flex flex-wrap gap-2">
        {r.card?.live && <Button size="sm" variant="danger" disabled={busy} onClick={() => setConfirming(true)}>Take down</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => resolve(false)}>Dismiss</Button>
      </div>
      {error && <Notice tone="error" live>{error}</Notice>}
      {confirming && (
        <Modal onClose={() => setConfirming(false)} label="Take this card down" spacing="loose">
          <h3 className="font-semibold">Take this card down?</h3>
          <p className="text-sm text-fg-muted">The card and its image are erased for good. Its link will read “no longer shared”.</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="danger" onClick={() => resolve(true)}>Take down</Button>
          </div>
        </Modal>
      )}
    </li>
  );
}

export function Reports() {
  const { data, error, loading, reload } = useLoad<Report[]>("reports");
  return (
    <Section title="Reports">
      <LoadState loading={loading && !data} error={error} onRetry={reload} />
      {data && (
        <Card variant="bordered" padding="none">
          <ul>
            {data.map((r) => <ReportRow key={r.id} r={r} onChanged={reload} />)}
            {data.length === 0 && <li className="px-3 py-4 text-sm text-fg-muted">No open report.</li>}
          </ul>
        </Card>
      )}
      <p className="text-xs text-fg-muted">
        Taking a card down erases it and its image; the link then reads “no longer shared”. Who filed a report is not shown.
      </p>
    </Section>
  );
}
