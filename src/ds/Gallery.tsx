import { useState, type ReactNode } from "react";
import { Bell, CalendarDays, HeartPulse, MapPin, Settings, Trash2, X } from "lucide-react";
import { Button, type ButtonSize, type ButtonVariant } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Chip } from "../components/ui/Chip";
import { Disclosure } from "../components/ui/Disclosure";
import { Eyebrow } from "../components/ui/Eyebrow";
import { Field } from "../components/ui/Field";
import { Modal } from "../components/ui/Modal";
import { Notice, type NoticeTone } from "../components/ui/Notice";
import { Page } from "../components/ui/Page";
import { PanelSheet } from "../components/ui/PanelSheet";
import { PromptCard } from "../components/ui/PromptCard";
import { RadioTile } from "../components/ui/RadioTile";
import { RadioRow, RowButton } from "../components/ui/RowButton";
import { Segmented } from "../components/ui/Segmented";
import { Tag } from "../components/ui/Tag";
import { Sheet } from "../components/ui/Sheet";
import { ConfirmButtons } from "../components/ModalPrimitives";
import { INPUT_CLS, INPUT_ERR_CLS } from "../constants";
import { TextButton, type TextButtonTone } from "../components/ui/TextButton";

// Dev and PR-preview only (`?ds`): a living catalogue of the tokens and ui/ primitives. docs/design-system.md.

const COLOURS: [string, string[]][] = [
  ["Surfaces", ["bg-page", "bg-surface", "bg-raised", "bg-raised-hover", "bg-ink", "bg-navy", "bg-navy-raised"]],
  ["Lines", ["bg-line-subtle", "bg-line", "bg-line-strong", "bg-line-hover"]],
  ["Text", ["bg-fg", "bg-fg-strong", "bg-fg-soft", "bg-fg-subtle", "bg-fg-muted", "bg-fg-faint", "bg-fg-dim", "bg-on-accent", "bg-scrim", "bg-backdrop"]],
  ["Accent", ["bg-accent", "bg-accent-strong", "bg-accent-stronger", "bg-accent-fg", "bg-accent-fg-soft", "bg-accent-fg-pale"]],
  ["Status", ["bg-ok", "bg-ok-strong", "bg-ok-bright", "bg-ok-fg", "bg-ok-fg-pale", "bg-warn", "bg-warn-bright", "bg-warn-fg", "bg-warn-fg-pale", "bg-danger", "bg-danger-strong", "bg-danger-stronger", "bg-danger-fg", "bg-danger-fg-soft", "bg-danger-fg-pale", "bg-info", "bg-info-bright", "bg-info-fg", "bg-info-fg-pale"]],
  ["Stretching", ["bg-stretch", "bg-stretch-bright", "bg-stretch-fg", "bg-stretch-fg-pale"]],
  ["Session types", [
    "bg-type-easy", "bg-type-easy-tint", "bg-type-tempo", "bg-type-tempo-tint", "bg-type-intervals", "bg-type-intervals-tint",
    "bg-type-long", "bg-type-long-tint", "bg-type-race", "bg-type-race-tint", "bg-type-walk", "bg-type-walk-tint",
    "bg-type-other", "bg-type-other-tint",
  ]],
  ["Plan phase", ["bg-phase-build", "bg-phase-build-tint"]],
];
const SIZES = ["text-2xs", "text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl", "text-3xl"];
const VARIANTS: ButtonVariant[] = ["primary", "secondary", "outline", "tint", "ghost", "danger", "quiet-danger", "success", "ok"];
const BTN_SIZES: ButtonSize[] = ["sm", "md", "lg", "xl"];
const TEXT_TONES: TextButtonTone[] = ["muted", "faint", "soft", "accent", "accent-soft", "info", "stretch", "inherit"];
const TAGS = ["neutral", "accent", "ok", "warn", "solid", "info", "danger", "stretch", "build"] as const;
const TONES: NoticeTone[] = ["info", "accent", "warn", "error", "success"];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} data-ds-section={id} className="space-y-3 scroll-mt-4">
      <h2 className="text-lg font-bold text-fg">{title}</h2>
      {children}
    </section>
  );
}

const Label = ({ children }: { children: ReactNode }) => <p className="text-2xs uppercase tracking-widest text-fg-faint">{children}</p>;

export default function Gallery() {
  const [chips, setChips] = useState<Record<string, boolean>>({ Road: true, Trail: false, Track: false });
  const [unit, setUnit] = useState<"km" | "mi">("km");
  const [period, setPeriod] = useState<"week" | "month" | "year">("month");
  const [radio, setRadio] = useState<"in" | "out">("in");
  const [secs, setSecs] = useState(60);
  const [name, setName] = useState("");
  const [open, setOpen] = useState<null | "sheet" | "panel" | "modal" | "page">(null);
  const close = () => setOpen(null);

  return (
    <div className="min-h-screen bg-page text-fg">
      <div className="max-w-lg mx-auto p-4 space-y-8" style={{ paddingTop: "calc(1rem + var(--safe-top))", paddingBottom: "calc(2rem + var(--safe-bottom))" }}>
        <header className="space-y-1">
          <h1 className="text-2xl font-bold">Design system</h1>
          <p className="text-sm text-fg-muted">Tokens and <code>src/components/ui/</code>. Rules: <code>docs/design-system.md</code>.</p>
        </header>

        <Section id="colours" title="Colour tokens">
          {COLOURS.map(([group, list]) => (
            <div key={group} className="space-y-1.5">
              <Label>{group}</Label>
              <div className="grid grid-cols-4 gap-2">
                {list.map(c => (
                  <div key={c} className="space-y-1">
                    <div className={`${c} h-10 rounded-lg border border-line`} />
                    <p className="text-2xs text-fg-muted break-all">{c.replace("bg-", "")}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </Section>

        <Section id="type" title="Type scale">
          <Card className="space-y-2">
            {SIZES.map(s => <p key={s} className={`${s} text-fg-soft truncate`}><span className="text-fg-faint">{s.replace("text-", "")}</span> Easy run, 8 km</p>)}
          </Card>
        </Section>

        <Section id="buttons" title="Button">
          {BTN_SIZES.map(size => (
            <div key={size} className="space-y-1.5">
              <Label>size {size}</Label>
              <div className="flex flex-wrap gap-2">
                {VARIANTS.map(v => <Button key={v} variant={v} size={size}>{v}</Button>)}
              </div>
            </div>
          ))}
          <Label>icon-only · disabled · full width</Label>
          <div className="flex flex-wrap gap-2 items-center">
            <Button iconOnly variant="secondary" aria-label="Settings"><Settings size={16} /></Button>
            <Button iconOnly variant="ghost" size="sm" aria-label="Close"><X size={16} /></Button>
            <Button variant="danger" size="sm"><Trash2 size={14} />Delete</Button>
            <Button disabled>Disabled</Button>
          </div>
          <Button fullWidth size="lg">Start run</Button>
        </Section>

        <Section id="chips" title="Chip">
          <Label>tint (filters)</Label>
          <div className="flex flex-wrap gap-1.5">
            {Object.keys(chips).map(k => <Chip key={k} on={!!chips[k]} onClick={() => setChips(c => ({ ...c, [k]: !c[k] }))}>{k}</Chip>)}
          </div>
          <Label>solid · size md · pill</Label>
          <div className="flex flex-wrap gap-1.5">
            <Chip on={false} variant="solid" suggested>1:00</Chip><Chip on variant="solid">1:30</Chip><Chip on={false} variant="solid">2:00</Chip>
            <Chip on variant="info">Somewhere new</Chip><Chip on variant="stretch">Standing</Chip>
            <Chip on size="md">Near me</Chip><Chip on={false} size="md">Anywhere</Chip>
            <Chip on size="pill">Spring</Chip><Chip on={false} size="pill">Summer</Chip>
            <Chip action on size="pill" aria-label="Remove filter: Trail">Trail<X size={12} /></Chip>
          </div>
        </Section>

        <Section id="segmented" title="Segmented">
          <Segmented label="Units" value={unit} onChange={setUnit} options={[{ value: "km", label: "km" }, { value: "mi", label: "miles" }]} />
          <Segmented label="Period" value={period} onChange={setPeriod}
            options={[{ value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" }]} />
          <Label>track (tabs) · track-inset, inside a card</Label>
          <Segmented tabs variant="track" label="View" value={period} onChange={setPeriod}
            options={[{ value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" }]} />
          <Card><Segmented variant="track-inset" label="Distance unit" value={unit} onChange={setUnit} options={[{ value: "km", label: "km" }, { value: "mi", label: "miles" }]} /></Card>
          <Card><Segmented variant="track-inset" size="sm" label="Small" value={secs} onChange={setSecs} options={[30, 60, 90, 120].map(v => ({ value: v, label: v + " s" }))} /></Card>
          <Card><Segmented variant="track-inset" size="sm" disabled label="Unavailable" value={unit} onChange={setUnit} options={[{ value: "km", label: "km" }, { value: "mi", label: "miles" }]} /></Card>
        </Section>

        <Section id="tags" title="Tag">
          <div className="flex flex-wrap items-center gap-1.5">
            {TAGS.map(t => <Tag key={t} tone={t}>{t}</Tag>)}
            {TAGS.map(t => <Tag key={t} tone={t} size="md">{t}</Tag>)}
          </div>
        </Section>

        <Section id="disclosure" title="Disclosure">
          <Disclosure title="Other distances"><Card><p className="text-sm text-fg-soft">Unfolded content</p></Card></Disclosure>
        </Section>

        <Section id="tiles" title="RadioTile">
          <div role="radiogroup" aria-label="Tiles" className="grid grid-cols-2 gap-2">
            <RadioTile checked={radio === "in"} onClick={() => setRadio("in")} title="Regular runner" description="2 to 3 times a week" />
            <RadioTile checked={radio === "out"} onClick={() => setRadio("out")} title="Not yet" description="Starting from scratch" />
          </div>
          <div role="radiogroup" aria-label="Good news tile" className="mt-2 grid"><RadioTile tone="ok" checked title="No, none apply" /></div>
          <div role="radiogroup" aria-label="Bad news tile" className="mt-2 grid"><RadioTile tone="danger" checked title="Yes, one or more" /></div>
        </Section>

        <Section id="text-buttons" title="TextButton">
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {TEXT_TONES.map(tone => <TextButton key={tone} tone={tone} size="sm">{tone}</TextButton>)}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <TextButton tone="accent" size="xs" underline={false} strong>No underline, strong</TextButton>
            <TextButton size="xs" disabled>Disabled</TextButton>
          </div>
        </Section>

        <Section id="rows" title="RowButton · RadioRow">
          <Card padding="none" className="divide-y divide-line overflow-hidden">
            <RowButton icon={<Settings size={18} className="text-accent-fg" />} title="Account" description="Email, password, language" />
            <RowButton icon={<HeartPulse size={18} className="text-accent-fg" />} title="Training profile" description="Heart-rate zones, coach memory" />
          </Card>
          <Card><RowButton variant="inset" icon={<Bell size={16} className="text-accent-fg" />} title="Public name" description="Off" /></Card>
          <RowButton variant="boxed" icon={<CalendarDays size={18} />} title="Change the days" description="Pick which days you train" />
          <div role="radiogroup" aria-label="Race field" className="space-y-2">
            <RadioRow checked={radio === "in"} onClick={() => setRadio("in")} title="Count me in" description="Others see that one more runner is going" />
            <RadioRow checked={radio === "out"} onClick={() => setRadio("out")} title="Just me" description="Nobody else sees it" />
          </div>
        </Section>

        <Section id="cards" title="Card">
          <Card><p className="text-sm text-fg-soft">default</p></Card>
          <Card variant="bordered"><p className="text-sm text-fg-soft">bordered</p></Card>
          <Card variant="highlight"><p className="text-sm text-fg-soft">highlight</p></Card>
          <Card variant="hero"><Eyebrow>Race day</Eyebrow><p className="text-sm text-fg-soft">hero</p></Card>
          <Card variant="hero-ok"><Eyebrow tone="ok">Recovery</Eyebrow><p className="text-sm text-fg-soft">hero-ok</p></Card>
          <Card variant="hero-live"><Eyebrow>Race day</Eyebrow><p className="text-sm text-fg-soft">hero-live</p></Card>
          <Card variant="warn"><p className="text-sm text-fg-soft">warn</p></Card>
          <Eyebrow tone="muted">Recent runs</Eyebrow>
          <Card><Card variant="inset"><p className="text-sm text-fg-soft">inset, inside a card</p></Card></Card>
        </Section>

        <Section id="prompts" title="PromptCard">
          {(["accent", "ok", "info", "warn"] as const).map(tone => (
            <PromptCard key={tone} tone={tone} icon={<Bell size={17} />} title={`Something to say (${tone})`} body="One or two short lines on why it is here."
              actions={<><Button size="sm">Set it up</Button><Button size="sm" variant="ghost">Not now</Button></>} />
          ))}
        </Section>

        <Section id="notices" title="Notice">
          {TONES.map(t => <Notice key={t} tone={t} icon={<Bell size={14} />}>{t}: missed sessions are warn, never error.</Notice>)}
        </Section>

        <Section id="fields" title="Field">
          <Field id="ds-name" label="Name shown to others" hint="Up to 30 characters">
            <input id="ds-name" className={INPUT_CLS} value={name} onChange={e => setName(e.target.value)} />
          </Field>
          <Field id="ds-km" label="Distance (km)" error="Enter a distance">
            <input id="ds-km" className={INPUT_ERR_CLS} inputMode="decimal" aria-invalid aria-describedby="ds-km-err" />
          </Field>
        </Section>

        <Section id="overlays" title="Overlays">
          <div className="grid grid-cols-4 gap-2">
            <Button variant="secondary" onClick={() => setOpen("sheet")}>Sheet</Button>
            <Button variant="secondary" onClick={() => setOpen("panel")}>Panel</Button>
            <Button variant="secondary" onClick={() => setOpen("modal")}>Modal</Button>
            <Button variant="secondary" onClick={() => setOpen("page")}>Page</Button>
          </div>
        </Section>
      </div>

      {open === "sheet" && (
        <Sheet onClose={close} label="What happened?" title="What happened?" subtitle="Easy run · Tue 8 km">
          <RowButton variant="boxed" icon={<MapPin size={18} />} title="Add the run's details" description="Distance, time, how it felt" onClick={close} />
          <RowButton variant="boxed" icon={<CalendarDays size={18} />} title="Just tick it off" onClick={close} />
        </Sheet>
      )}
      {open === "panel" && (
        <PanelSheet title="Edit run" subtitle="Easy run · Tue 8 km" onClose={close}>
          <Field id="ds-panel-km" label="Distance (km)"><input id="ds-panel-km" className={INPUT_CLS} /></Field>
          <Button size="xl" fullWidth onClick={close}>Save changes</Button>
        </PanelSheet>
      )}
      {open === "modal" && (
        <Modal onClose={close} label="Discard this run?">
          <h3 className="text-base font-bold text-fg">Discard this run?</h3>
          <p className="text-sm text-fg-subtle">The recording is deleted and can't be brought back.</p>
          <ConfirmButtons cancelLabel="Cancel" acceptLabel="Discard" onCancel={close} onAccept={close} />
        </Modal>
      )}
      {open === "page" && (
        <Page title="Training profile" onBack={close}>
          <Notice tone="info">A full-screen page: back header, safe areas, width-capped body.</Notice>
        </Page>
      )}
    </div>
  );
}
