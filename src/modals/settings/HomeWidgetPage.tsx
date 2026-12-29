import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { WidgetPreview, type WidgetSize } from "../../components/WidgetPreview";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { buildHomeWidgetPayload, homeWidgetStatus, requestWidgetPin, type HomeWidgetInput, type HomeWidgetStatus } from "../../widget/homeWidget";
import { widgetEntryFor } from "../../utils/homeWidget";

const SIZES: WidgetSize[] = ["small", "medium", "large"];

export function HomeWidgetPage({ input }: { input: HomeWidgetInput }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<HomeWidgetStatus | null>(null);
  const [refused, setRefused] = useState(false);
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
      <p className="text-sm text-fg-muted">{t("settings.widget.intro")}</p>
      <div className="space-y-3">
        {SIZES.map(size => (
          <figure key={size} className="space-y-1">
            <figcaption className="text-xs text-fg-faint">{t(`settings.widget.sizes.${size}`)}</figcaption>
            <WidgetPreview entry={entry} size={size}/>
          </figure>
        ))}
      </div>
      {added && <p role="status" className="text-sm text-fg-soft">{t("settings.widget.added")}</p>}
      {manual ? (
        <Card>
          <p className="text-sm text-fg-soft">{t("settings.widget.manual")}</p>
        </Card>
      ) : status && (
        <Button fullWidth variant={added ? "secondary" : "primary"}
          onClick={() => void requestWidgetPin().then(ok => { if (!ok) setRefused(true); })}>
          {t(added ? "settings.widget.addAnother" : "settings.widget.add")}
        </Button>
      )}
    </div>
  );
}
