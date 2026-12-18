import type { TFunction } from "i18next";
import { isAndroid, isIos } from "../native";
import type { RunsWithPath, RunsWithPlatform } from "../utils/runsWith";
import type { WatchBrand } from "../types";

export const PLATFORM: RunsWithPlatform = isAndroid ? "android" : isIos ? "ios" : "web";

// The one sentence a recommended path gets, in the picker and on Home's nudge.
// `guideFollows`: the vendor guide sits under the sentence (Settings), which Home cannot say.
export function pathSentence(path: RunsWithPath, brand: WatchBrand | undefined, t: TFunction, guideFollows = true): string {
  switch (path.kind) {
    case "nothing": return t("runsWith.paths.nothing");
    case "cloud": return t("runsWith.paths.cloud", { name: t(`runsWith.brands.${path.provider}`) });
    case "healthStore": return t(isAndroid ? "runsWith.paths.storeAndroid" : "runsWith.paths.storeIos");
    case "ble": return t("runsWith.paths.ble");
    case "fileImport": return t(brand === "other" ? "runsWith.paths.fileOther" : "runsWith.paths.file", { name: t(`runsWith.brands.${brand ?? "other"}`) })
      + (path.guide && guideFollows ? " " + t("runsWith.paths.guideBelow") : "");
    case "getTheApp": return t(path.need === "ble" ? "runsWith.paths.appBle" : "runsWith.paths.appIphone");
  }
}
