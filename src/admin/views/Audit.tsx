import { Card } from "../../components/ui/Card";
import type { AuditRow } from "../api";
import { stamp } from "../format";
import { LoadState, Section } from "../ui";
import { useLoad } from "../useLoad";

export function Audit() {
  const { data, error, loading, reload } = useLoad<AuditRow[]>("audit");
  return (
    <Section title="Sign-ins and changes asked for">
      <LoadState loading={loading && !data} error={error} onRetry={reload} />
      {data && (
        <Card variant="bordered" padding="none" className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-fg-muted">
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">Action</th>
                <th className="px-3 py-2 font-medium">Target</th>
                <th className="px-3 py-2 font-medium">Session</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r, i) => (
                <tr key={`${r.at}-${i}`} className="border-t border-line">
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{stamp(r.at)}</td>
                  <td className="px-3 py-2">{r.action}</td>
                  <td className="px-3 py-2 break-all text-fg-subtle">{r.target ?? ""}</td>
                  <td className="px-3 py-2 tabular-nums text-fg-muted">{r.session ? `…${r.session}` : ""}</td>
                </tr>
              ))}
              {data.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-fg-muted">Nothing yet.</td></tr>}
            </tbody>
          </table>
        </Card>
      )}
      <p className="text-xs text-fg-muted">Sign-ins and every change, newest first. Rows can be added, never edited or removed.</p>
    </Section>
  );
}
