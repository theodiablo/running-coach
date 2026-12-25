import { Card } from "../../components/ui/Card";
import { LINK_GROUPS } from "../links";
import { ExtLink, Section } from "../ui";

export function Links() {
  return (
    <Section title="Logs and jobs">
      <p className="text-sm text-fg-muted">Links only. Each destination asks for its own sign-in; the panel holds no log data and no token for them.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {LINK_GROUPS.map((g) => (
          <Card key={g.title} variant="bordered" className="space-y-2">
            <h3 className="font-semibold">{g.title}</h3>
            {g.note && <p className="text-xs text-fg-muted">{g.note}</p>}
            <ul className="space-y-1 text-sm">
              {g.links.map((l) => <li key={l.href}><ExtLink href={l.href}>{l.label}</ExtLink></li>)}
            </ul>
          </Card>
        ))}
      </div>
    </Section>
  );
}
