import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { WidgetPreview, type WidgetSize } from "../../components/WidgetPreview";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { RadioTile } from "../../components/ui/RadioTile";
import { buildHomeWidgetPayload, homeWidgetStatus, requestWidgetPin, type HomeWidgetInput, type HomeWidgetStatus } from "../../widget/homeWidget";
import { widgetEntryFor } from "../../utils/homeWidget";

const SIZES: WidgetSize[] = ["small", "medium", "large"];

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
    <div className="space-y-4">
      <p className="text-sm text-fg-soft">{t("settings.widget.intro")}</p>
      <Card>
        <p className="text-sm font-semibold text-fg">{t("settings.widget.expectTitle")}</p>
        <ul className="mt-2 space-y-1.5 list-disc pl-4 text-sm text-fg-muted">
          {(t("settings.widget.expect", { returnObjects: true }) as string[]).map(line => <li key={line}>{line}</li>)}
        </ul>
      </Card>
      <div role="radiogroup" aria-label={t("settings.widget.choose")} className="space-y-2">
        <p className="text-sm font-semibold text-fg">{t("settings.widget.choose")}</p>
        {SIZES.map(s => {
          const selected = s === size;
          return (
            <RadioTile key={s} checked={selected} onClick={() => setSize(s)} center={false} className="w-full"
              title={t(`settings.widget.sizes.${s}`)}
              description={<span aria-hidden className="block mt-2"><WidgetPreview entry={entry} size={s}/></span>}/>
          );
        })}
        <p className="text-xs text-fg-faint">{t("settings.widget.resize")}</p>
      </div>
      {added && <p role="status" className="text-sm text-fg-soft">{t("settings.widget.added")}</p>}
      {manual ? (
        <Card>
          <p className="text-sm text-fg-soft">{t("settings.widget.manual")}</p>
        </Card>
      ) : status && (
        <Button fullWidth variant={added ? "secondary" : "primary"}
          onClick={() => void requestWidgetPin(size).then(ok => { if (!ok) setRefused(true); })}>
          {t(added ? "settings.widget.addAnother" : "settings.widget.add")}
        </Button>
      )}
    </div>
  );
}
