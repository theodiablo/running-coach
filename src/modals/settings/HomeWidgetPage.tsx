import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Heart, Pointer, Sun } from "lucide-react";
import { WidgetPreview, type WidgetSize } from "../../components/WidgetPreview";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { RadioTile } from "../../components/ui/RadioTile";
import { buildHomeWidgetPayload, homeWidgetStatus, requestWidgetPin, type HomeWidgetInput, type HomeWidgetStatus } from "../../widget/homeWidget";
import { widgetEntryFor } from "../../utils/homeWidget";

const SIZES: WidgetSize[] = ["small", "medium", "large"];
// The shape each size takes on a home screen: a short tile, a banner, a block.
const SHAPE: Record<WidgetSize, string> = { small: "w-6 h-6", medium: "w-14 h-6", large: "w-14 h-11" };
const ICONS = [Sun, Pointer, Heart];

export function HomeWidgetPage({ input }: { input: HomeWidgetInput }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<HomeWidgetStatus | null>(null);
  const [refused, setRefused] = useState(false);
  const [size, setSize] = useState<WidgetSize>("medium");
  // Android's pin dialog sits over the app: coming back is when the count changes.
  useEffect(() => {
    let alive = true;
    const refresh = () => void homeWidgetStatus().then(s => { if (alive) setStatus(s); });
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  const entry = widgetEntryFor(buildHomeWidgetPayload(input), input.today);
  const added = (status?.count ?? 0) > 0;
  const manual = refused || (!!status && !status.pinSupported);

  return (
    <div className="space-y-5">
      <div aria-hidden className="rounded-3xl bg-line p-3 space-y-3">
        <div className="min-h-44 flex items-center justify-center">
          <WidgetPreview entry={entry} size={size}/>
        </div>
        <div className="flex justify-around">
          {[0, 1, 2, 3].map(n => <span key={n} className="w-8 h-8 rounded-lg bg-line-strong"/>)}
        </div>
      </div>
      <div className="space-y-1">
        <h3 className="text-2xl font-extrabold text-fg leading-tight">{t("settings.widget.headline")}</h3>
        <p className="text-sm text-fg-muted">{t("settings.widget.intro")}</p>
      </div>
      <div className="space-y-2">
        <div role="radiogroup" aria-label={t("settings.widget.choose")} className="grid grid-cols-3 gap-2">
          {SIZES.map(s => (
            <RadioTile key={s} checked={s === size} onClick={() => setSize(s)}
              title={<>
                <span aria-hidden className="h-12 flex items-center justify-center">
                  <span className={"block rounded-md bg-current opacity-80 " + SHAPE[s]}/>
                </span>
                {t(`settings.widget.sizes.${s}`)}
              </>}/>
          ))}
        </div>
        <p className="text-xs text-fg-faint">{t("settings.widget.sizeHint")}</p>
      </div>
      <ul className="space-y-3">
        {(t("settings.widget.benefits", { returnObjects: true }) as { title: string; body: string }[]).map((b, n) => {
          const Icon = ICONS[n] ?? Sun;
          return (
            <li key={b.title} className="flex gap-3">
              <span aria-hidden className="shrink-0 w-9 h-9 rounded-xl bg-accent/15 text-accent-fg flex items-center justify-center"><Icon size={18}/></span>
              <span>
                <span className="block text-sm font-semibold text-fg">{b.title}</span>
                <span className="block text-sm text-fg-muted">{b.body}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-fg-faint">{t("settings.widget.resize")}</p>
      {manual ? (
        <Card className="space-y-2">
          {added && <p role="status" className="text-sm text-fg-soft">{t("settings.widget.added")}</p>}
          <p className="text-sm text-fg-soft">{t("settings.widget.manual")}</p>
        </Card>
      ) : status && (
        // Pinned to the bottom of the page's scroll area, over the text, so the action is always in view.
        <div className="sticky bottom-0 -mx-4 px-4 pt-3 bg-page border-t border-line-subtle space-y-2"
          style={{ paddingBottom: "calc(1rem + var(--safe-bottom))", marginBottom: "calc(-1rem - var(--safe-bottom))" }}>
          {added && <p role="status" className="text-xs text-fg-soft text-center">{t("settings.widget.added")}</p>}
          <Button fullWidth variant={added ? "secondary" : "primary"}
            onClick={() => void requestWidgetPin(size).then(ok => { if (!ok) setRefused(true); })}>
            {t(added ? "settings.widget.addAnother" : "settings.widget.add")}
          </Button>
        </div>
      )}
    </div>
  );
}
